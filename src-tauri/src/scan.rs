//! The scan: a parallel walk that builds a tree in memory, and the questions asked of it.
//!
//! Sizes are allocated blocks, not apparent length. A hard-linked file counts once.
//! The walk stays on the volumes it was given, never follows a symlink, and does not
//! enter cloud placeholders (reading one would download it).

use crate::kinds::{KINDS, Kind};
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap, HashSet};
use std::fs;
use std::os::macos::fs::MetadataExt as _;
use std::os::unix::fs::MetadataExt as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering::Relaxed};
use std::sync::{Arc, Mutex, RwLock, Weak};
use std::time::Instant;

/// Files smaller than this are folded into one "small files" entry per folder.
pub const KEEP_FILE_MIN: u64 = 32 * 1024;
/// `st_flags` bit macOS sets on a file or folder whose data lives in the cloud.
const SF_DATALESS: u32 = 0x4000_0000;

pub const PENDING: u8 = 0;
pub const DONE: u8 = 1;
pub const NO_ACCESS: u8 = 2;
pub const CLOUD: u8 = 3;
pub const OTHER_VOLUME: u8 = 4;

pub struct FileEntry {
    pub name: Box<str>,
    pub size: u64,
    pub mtime: i64,
    pub kind: Kind,
}

#[derive(Default)]
pub struct Children {
    pub dirs: Vec<Arc<Dir>>,
    pub files: Vec<FileEntry>,
    pub small_bytes: u64,
    pub small_count: u64,
}

pub struct Dir {
    pub name: Box<str>,
    pub parent: Weak<Dir>,
    /// Kind forced on everything inside, when a folder above settled it.
    pub ctx: Option<Kind>,
    pub mtime: i64,
    own: u64,
    pub size: AtomicU64,
    pub items: AtomicU64,
    pub kinds: [AtomicU64; KINDS],
    pub state: AtomicU8,
    /// Something inside could not be read, so the size is a floor.
    pub incomplete: AtomicBool,
    pub children: RwLock<Option<Children>>,
}

impl Dir {
    fn new(name: &str, parent: Weak<Dir>, ctx: Option<Kind>, mtime: i64, own: u64) -> Dir {
        Dir {
            name: name.into(),
            parent,
            ctx,
            mtime,
            own,
            size: AtomicU64::new(0),
            items: AtomicU64::new(0),
            kinds: Default::default(),
            state: AtomicU8::new(PENDING),
            incomplete: AtomicBool::new(false),
            children: RwLock::new(None),
        }
    }

    pub fn size(&self) -> u64 {
        self.size.load(Relaxed)
    }

    pub fn state(&self) -> u8 {
        self.state.load(Relaxed)
    }

    /// The kind holding the most bytes inside.
    pub fn kind(&self) -> Kind {
        if let Some(k) = self.ctx {
            return k;
        }
        let mut best = (0u64, Kind::Other);
        for (i, k) in self.kinds.iter().enumerate() {
            let v = k.load(Relaxed);
            if v > best.0 {
                best = (v, Kind::from_index(i));
            }
        }
        best.1
    }

    fn key(self: &Arc<Dir>) -> usize {
        Arc::as_ptr(self) as usize
    }
}

fn bump(dir: &Arc<Dir>, size: u64, items: u64, kinds: &[u64; KINDS]) {
    let mut cur = Some(dir.clone());
    while let Some(d) = cur {
        d.size.fetch_add(size, Relaxed);
        d.items.fetch_add(items, Relaxed);
        for (slot, v) in d.kinds.iter().zip(kinds) {
            if *v > 0 {
                slot.fetch_add(*v, Relaxed);
            }
        }
        cur = d.parent.upgrade();
    }
}

fn unbump(from: Option<Arc<Dir>>, size: u64, items: u64, kinds: &[u64; KINDS]) {
    let sub = |a: &AtomicU64, v: u64| {
        let _ = a.try_update(Relaxed, Relaxed, |x| Some(x.saturating_sub(v)));
    };
    let mut cur = from;
    while let Some(d) = cur {
        sub(&d.size, size);
        sub(&d.items, items);
        for (slot, v) in d.kinds.iter().zip(kinds) {
            sub(slot, *v);
        }
        cur = d.parent.upgrade();
    }
}

fn mark_incomplete(dir: &Arc<Dir>) {
    let mut cur = Some(dir.clone());
    while let Some(d) = cur {
        if d.incomplete.swap(true, Relaxed) {
            break;
        }
        cur = d.parent.upgrade();
    }
}

pub struct Scan {
    pub id: u64,
    pub root_path: PathBuf,
    pub root: Arc<Dir>,
    pub cancel: AtomicBool,
    pub done: AtomicBool,
    pub started: Instant,
    pub elapsed_ms: AtomicU64,
    pub files: AtomicU64,
    pub dirs: AtomicU64,
    pub current: Mutex<String>,
    pub no_access: Mutex<Vec<PathBuf>>,
    /// Folders holding a `.git` (a checkout or a linked worktree).
    pub repos: Mutex<Vec<PathBuf>>,
    /// `target` folders with a `Cargo.toml` beside them.
    pub cargo_targets: Mutex<Vec<PathBuf>>,
    /// Outermost `node_modules` folders with their modification time.
    pub node_modules: Mutex<Vec<(PathBuf, i64)>>,
    devs: Vec<u64>,
    skip: Vec<PathBuf>,
    hardlinks: Mutex<HashSet<(u64, u64)>>,
}

#[derive(Serialize, Clone)]
pub struct Progress {
    pub id: u64,
    pub root: String,
    pub bytes: u64,
    pub files: u64,
    pub dirs: u64,
    pub current: String,
    pub done: bool,
    pub cancelled: bool,
    pub elapsed_ms: u64,
    pub no_access: usize,
}

fn root_ctx(path: &Path) -> Option<Kind> {
    if let Some(k) = path.to_str().and_then(Kind::of_system_path) {
        return Some(k);
    }
    path.components()
        .filter_map(|c| c.as_os_str().to_str())
        .fold(None, |ctx, name| Kind::of_folder(name, ctx))
}

impl Scan {
    /// Build a scan of `root_path` without starting it.
    pub fn new(id: u64, root_path: &Path) -> Arc<Scan> {
        let dev = |p: &str| fs::metadata(p).map(|m| m.dev()).ok();
        let mut devs: Vec<u64> = fs::metadata(root_path)
            .map(|m| m.dev())
            .into_iter()
            .collect();
        let mut skip = Vec::new();
        if root_path == Path::new("/") {
            // The sealed system volume and the data volume are one disk to the person.
            devs.extend(dev("/System/Volumes/Data"));
            for p in [
                "/System/Volumes",
                "/Volumes",
                "/dev",
                "/.vol",
                "/.nofollow",
                "/.resolve",
                "/.file",
            ] {
                skip.push(PathBuf::from(p));
            }
        }
        let meta = fs::symlink_metadata(root_path).ok();
        let name = root_path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "This Mac".into());
        let root = Arc::new(Dir::new(
            &name,
            Weak::new(),
            root_ctx(root_path),
            meta.as_ref().map(|m| m.mtime()).unwrap_or(0),
            meta.as_ref().map(|m| m.blocks() * 512).unwrap_or(0),
        ));
        Arc::new(Scan {
            id,
            root_path: root_path.to_path_buf(),
            root,
            cancel: AtomicBool::new(false),
            done: AtomicBool::new(false),
            started: Instant::now(),
            elapsed_ms: AtomicU64::new(0),
            files: AtomicU64::new(0),
            dirs: AtomicU64::new(0),
            current: Mutex::new(String::new()),
            no_access: Mutex::new(Vec::new()),
            repos: Mutex::new(Vec::new()),
            cargo_targets: Mutex::new(Vec::new()),
            node_modules: Mutex::new(Vec::new()),
            devs,
            skip,
            hardlinks: Mutex::new(HashSet::new()),
        })
    }

    /// Walk the tree. Blocks until finished or cancelled.
    pub fn run(self: &Arc<Scan>) {
        let threads = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .clamp(2, 12);
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(threads)
            .thread_name(|i| format!("scan-{i}"))
            .build();
        let scan: &Scan = self;
        let root = self.root.clone();
        let path = self.root_path.clone();
        let in_nm = path.components().any(|c| c.as_os_str() == "node_modules");
        match pool {
            Ok(pool) => pool.scope(|s| scan_dir(scan, root, path, in_nm, s)),
            Err(_) => rayon::scope(|s| scan_dir(scan, root, path, in_nm, s)),
        }
        self.elapsed_ms
            .store(self.started.elapsed().as_millis() as u64, Relaxed);
        self.done.store(true, Relaxed);
    }

    pub fn progress(&self) -> Progress {
        let done = self.done.load(Relaxed);
        Progress {
            id: self.id,
            root: self.root_path.to_string_lossy().into_owned(),
            bytes: self.root.size(),
            files: self.files.load(Relaxed),
            dirs: self.dirs.load(Relaxed),
            current: self.current.lock().map(|c| c.clone()).unwrap_or_default(),
            done,
            cancelled: self.cancel.load(Relaxed),
            elapsed_ms: if done {
                self.elapsed_ms.load(Relaxed)
            } else {
                self.started.elapsed().as_millis() as u64
            },
            no_access: self.no_access.lock().map(|v| v.len()).unwrap_or(0),
        }
    }

    pub fn covers(&self, path: &Path) -> bool {
        path.starts_with(&self.root_path)
    }

    pub fn find_dir(&self, path: &Path) -> Option<Arc<Dir>> {
        let rel = path.strip_prefix(&self.root_path).ok()?;
        let mut cur = self.root.clone();
        for comp in rel.components() {
            let name = comp.as_os_str().to_str()?;
            let next = {
                let guard = cur.children.read().ok()?;
                guard
                    .as_ref()?
                    .dirs
                    .iter()
                    .find(|d| &*d.name == name)
                    .cloned()?
            };
            cur = next;
        }
        Some(cur)
    }

    /// Size of a file or folder in the tree, with whether it is a floor.
    pub fn size_of(&self, path: &Path) -> Option<(u64, bool)> {
        if let Some(d) = self.find_dir(path) {
            let blocked = d.state() == NO_ACCESS || d.incomplete.load(Relaxed);
            return Some((d.size(), blocked));
        }
        let parent = self.find_dir(path.parent()?)?;
        let name = path.file_name()?.to_str()?;
        let guard = parent.children.read().ok()?;
        let f = guard.as_ref()?.files.iter().find(|f| &*f.name == name)?;
        Some((f.size, false))
    }

    /// Bring the tree up to date for one path after it was removed or emptied.
    pub fn refresh(self: &Arc<Scan>, path: &Path) {
        let (Some(parent_path), Some(name)) = (path.parent(), path.file_name()) else {
            return;
        };
        let Some(name) = name.to_str() else { return };
        let Some(parent) = self.find_dir(parent_path) else {
            return;
        };
        let mut removed_dir = None;
        if let Ok(mut guard) = parent.children.write()
            && let Some(ch) = guard.as_mut()
        {
            if let Some(i) = ch.dirs.iter().position(|d| &*d.name == name) {
                removed_dir = Some(ch.dirs.remove(i));
            } else if let Some(i) = ch.files.iter().position(|f| &*f.name == name)
                && fs::symlink_metadata(path).is_err()
            {
                let f = ch.files.remove(i);
                let mut kinds = [0u64; KINDS];
                kinds[f.kind as usize] = f.size;
                drop(guard);
                unbump(Some(parent.clone()), f.size, 1, &kinds);
                return;
            }
        }
        let Some(old) = removed_dir else { return };
        let mut kinds = [0u64; KINDS];
        for (k, slot) in kinds.iter_mut().zip(&old.kinds) {
            *k = slot.load(Relaxed);
        }
        unbump(
            Some(parent.clone()),
            old.size(),
            old.items.load(Relaxed),
            &kinds,
        );
        let Ok(meta) = fs::symlink_metadata(path) else {
            return;
        };
        if !meta.is_dir() {
            return;
        }
        let fresh = Arc::new(Dir::new(
            name,
            Arc::downgrade(&parent),
            old.ctx,
            meta.mtime(),
            meta.blocks() * 512,
        ));
        if let Ok(mut guard) = parent.children.write()
            && let Some(ch) = guard.as_mut()
        {
            ch.dirs.push(fresh.clone());
        }
        let scan: &Scan = self;
        let in_nm = path.components().any(|c| c.as_os_str() == "node_modules");
        let path = path.to_path_buf();
        rayon::scope(|s| scan_dir(scan, fresh, path, in_nm, s));
    }
}

fn scan_dir<'s>(scan: &'s Scan, dir: Arc<Dir>, path: PathBuf, in_nm: bool, s: &rayon::Scope<'s>) {
    if scan.cancel.load(Relaxed) {
        return;
    }
    let rd = match fs::read_dir(&path) {
        Ok(rd) => rd,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            dir.state.store(DONE, Relaxed);
            return;
        }
        Err(_) => {
            dir.state.store(NO_ACCESS, Relaxed);
            mark_incomplete(&dir);
            if let Ok(mut v) = scan.no_access.lock() {
                v.push(path);
            }
            return;
        }
    };
    if scan.dirs.fetch_add(1, Relaxed).is_multiple_of(48)
        && let Ok(mut c) = scan.current.try_lock()
    {
        c.clear();
        c.push_str(&path.to_string_lossy());
    }

    let at_fs_root = path == Path::new("/");
    let mut subdirs: Vec<(Arc<Dir>, PathBuf, u8)> = Vec::new();
    let mut ch = Children::default();
    let mut kinds = [0u64; KINDS];
    let (mut total, mut count) = (0u64, 0u64);
    let (mut has_git, mut has_cargo, mut has_target) = (false, false, false);

    for entry in rd.flatten() {
        if scan.cancel.load(Relaxed) {
            return;
        }
        let Ok(md) = entry.metadata() else { continue };
        let name_os = entry.file_name();
        let name = name_os.to_string_lossy();
        if md.file_type().is_dir() {
            let child_path = path.join(&name_os);
            if scan.skip.contains(&child_path) {
                continue;
            }
            match &*name {
                ".git" => has_git = true,
                "target" => has_target = true,
                _ => {}
            }
            let mut ctx = Kind::of_folder(&name, dir.ctx);
            if ctx.is_none() && at_fs_root {
                ctx = child_path.to_str().and_then(Kind::of_system_path);
            }
            let child = Arc::new(Dir::new(
                &name,
                Arc::downgrade(&dir),
                ctx,
                md.mtime(),
                md.blocks() * 512,
            ));
            let state = if !scan.devs.contains(&md.dev()) {
                OTHER_VOLUME
            } else if md.st_flags() & SF_DATALESS != 0 {
                CLOUD
            } else {
                PENDING
            };
            child.state.store(state, Relaxed);
            subdirs.push((child, child_path, state));
        } else {
            match &*name {
                ".git" => has_git = true,
                "Cargo.toml" => has_cargo = true,
                _ => {}
            }
            let mut size = md.blocks() * 512;
            if size > 0 && md.nlink() > 1 && md.file_type().is_file() {
                let first = scan
                    .hardlinks
                    .lock()
                    .map(|mut set| set.insert((md.dev(), md.ino())))
                    .unwrap_or(true);
                if !first {
                    size = 0;
                }
            }
            let kind = dir.ctx.unwrap_or_else(|| Kind::of_file(&name));
            kinds[kind as usize] += size;
            total += size;
            count += 1;
            if size >= KEEP_FILE_MIN {
                ch.files.push(FileEntry {
                    name: name.as_ref().into(),
                    size,
                    mtime: md.mtime(),
                    kind,
                });
            } else {
                ch.small_bytes += size;
                ch.small_count += 1;
            }
        }
    }

    ch.files.sort_unstable_by_key(|f| Reverse(f.size));
    ch.dirs = subdirs.iter().map(|(d, _, _)| d.clone()).collect();
    if let Ok(mut guard) = dir.children.write() {
        *guard = Some(ch);
    }
    kinds[dir.ctx.unwrap_or(Kind::Other) as usize] += dir.own;
    total += dir.own;
    bump(&dir, total, count, &kinds);
    scan.files.fetch_add(count, Relaxed);
    dir.state.store(DONE, Relaxed);

    if has_git && let Ok(mut v) = scan.repos.lock() {
        v.push(path.clone());
    }
    if has_cargo
        && has_target
        && let Ok(mut v) = scan.cargo_targets.lock()
    {
        v.push(path.join("target"));
    }
    let is_nm = &*dir.name == "node_modules";
    if is_nm
        && !in_nm
        && let Ok(mut v) = scan.node_modules.lock()
    {
        v.push((path.clone(), dir.mtime));
    }
    for (child, child_path, state) in subdirs {
        if state == PENDING {
            s.spawn(move |s| scan_dir(scan, child, child_path, in_nm || is_nm, s));
        }
    }
}

/// Allocated size of a path outside any scan. Returns the bytes and whether part was unreadable.
pub fn measure(path: &Path) -> (u64, bool) {
    fn walk(path: &Path, dev: u64, seen: &mut HashSet<(u64, u64)>, blocked: &mut bool) -> u64 {
        let Ok(md) = fs::symlink_metadata(path) else {
            return 0;
        };
        if !md.is_dir() {
            if md.nlink() > 1 && !seen.insert((md.dev(), md.ino())) {
                return 0;
            }
            return md.blocks() * 512;
        }
        if md.dev() != dev || md.st_flags() & SF_DATALESS != 0 {
            return 0;
        }
        let mut total = md.blocks() * 512;
        match fs::read_dir(path) {
            Ok(rd) => {
                for e in rd.flatten() {
                    total += walk(&e.path(), dev, seen, blocked);
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => *blocked = true,
        }
        total
    }
    let Ok(md) = fs::symlink_metadata(path) else {
        return (0, false);
    };
    let mut blocked = false;
    let bytes = walk(path, md.dev(), &mut HashSet::new(), &mut blocked);
    (bytes, blocked)
}

// ---------------------------------------------------------------- views

/// Paths a rule can clear, and the folders that contain one.
#[derive(Default)]
pub struct Marks {
    pub exact: HashSet<PathBuf>,
    pub within: HashSet<PathBuf>,
}

impl Marks {
    pub fn new(paths: impl IntoIterator<Item = PathBuf>) -> Marks {
        let mut m = Marks::default();
        for p in paths {
            let mut cur = p.parent();
            while let Some(a) = cur {
                if !m.within.insert(a.to_path_buf()) {
                    break;
                }
                cur = a.parent();
            }
            m.exact.insert(p);
        }
        m
    }

    fn of(&self, path: &Path) -> u8 {
        if self.exact.contains(path) {
            1
        } else if self.within.contains(path) {
            2
        } else {
            0
        }
    }
}

fn is_zero(v: &u8) -> bool {
    *v == 0
}

/// One tile. Short field names: thousands cross to the window per view.
/// `t`: d folder, f file, o others, s small files, x no access, c cloud, v other volume.
#[derive(Serialize, Clone)]
pub struct VNode {
    pub n: String,
    pub s: u64,
    pub k: Kind,
    pub t: &'static str,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub c: Vec<VNode>,
    #[serde(skip_serializing_if = "is_zero")]
    pub m: u8,
    pub i: u64,
    pub mt: i64,
}

#[derive(Serialize)]
pub struct View {
    pub path: String,
    pub root: VNode,
    pub scanning: bool,
    pub scan_root: String,
}

#[derive(Deserialize, Clone, Default, Debug)]
pub struct Query {
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub kinds: Vec<Kind>,
    #[serde(default)]
    pub min_size: u64,
    /// Unix seconds; an item matches when it was last changed before this.
    #[serde(default)]
    pub older_than: Option<i64>,
}

impl Query {
    pub fn is_empty(&self) -> bool {
        self.text.trim().is_empty()
            && self.kinds.is_empty()
            && self.min_size == 0
            && self.older_than.is_none()
    }

    fn file_ok(&self, f: &FileEntry) -> bool {
        (self.kinds.is_empty() || self.kinds.contains(&f.kind))
            && f.size >= self.min_size
            && self.older_than.is_none_or(|t| f.mtime < t)
    }

    fn small_ok(&self, dir: &Dir) -> bool {
        self.min_size == 0
            && (self.kinds.is_empty() || self.kinds.contains(&dir.ctx.unwrap_or(Kind::Other)))
            && self.older_than.is_none_or(|t| dir.mtime < t)
    }
}

/// A query applied to the whole tree: matched bytes per folder.
pub struct Filtered {
    q: Query,
    text: String,
    sizes: HashMap<usize, u64>,
    hits: HashSet<usize>,
}

impl Filtered {
    fn hit(&self, dir: &Arc<Dir>) -> bool {
        self.text.is_empty() || self.hits.contains(&dir.key())
    }
    fn file_ok(&self, dir_hit: bool, f: &FileEntry) -> bool {
        (dir_hit || f.name.to_lowercase().contains(&self.text)) && self.q.file_ok(f)
    }
}

#[derive(Serialize, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Hit {
    pub size: u64,
    pub path: String,
    pub name: String,
    pub kind: u8,
    pub dir: bool,
    pub mtime: i64,
}

#[derive(Serialize, Default)]
pub struct SearchResult {
    pub hits: Vec<Hit>,
    pub count: u64,
    pub bytes: u64,
}

const MAX_HITS: usize = 400;

struct Searcher<'a> {
    f: Filtered,
    heap: BinaryHeap<Reverse<Hit>>,
    count: u64,
    cancel: &'a AtomicBool,
}

impl Searcher<'_> {
    fn offer(&mut self, hit: Hit) {
        self.count += 1;
        if self.heap.len() < MAX_HITS {
            self.heap.push(Reverse(hit));
        } else if self.heap.peek().is_some_and(|min| hit.size > min.0.size) {
            self.heap.pop();
            self.heap.push(Reverse(hit));
        }
    }

    fn walk(&mut self, dir: &Arc<Dir>, path: &mut String, inherited: bool, listing: bool) -> u64 {
        if self.cancel.load(Relaxed) {
            return 0;
        }
        let text_given = !self.f.text.is_empty();
        let hit = inherited || (text_given && path.to_lowercase().contains(&self.f.text));
        if hit && text_given {
            self.f.hits.insert(dir.key());
        }
        // A folder whose own path matched is listed once; what is inside is not listed again.
        let list_self = listing && text_given && hit && !inherited;
        let list_below = listing && !list_self;
        let dir_hit = hit || !text_given;
        let mut total = 0u64;
        let subdirs: Vec<Arc<Dir>> = {
            let Ok(guard) = dir.children.read() else {
                return 0;
            };
            let Some(ch) = guard.as_ref() else { return 0 };
            for f in &ch.files {
                if self.f.file_ok(dir_hit, f) {
                    total += f.size;
                    if list_below {
                        self.offer(Hit {
                            size: f.size,
                            path: format!("{path}/{}", f.name),
                            name: f.name.to_string(),
                            kind: f.kind as u8,
                            dir: false,
                            mtime: f.mtime,
                        });
                    }
                }
            }
            if dir_hit && ch.small_bytes > 0 && self.f.q.small_ok(dir) {
                total += ch.small_bytes;
            }
            ch.dirs.clone()
        };
        for d in subdirs {
            let len = path.len();
            if !path.ends_with('/') {
                path.push('/');
            }
            path.push_str(&d.name);
            total += self.walk(&d, path, hit, list_below);
            path.truncate(len);
        }
        if total > 0 {
            self.f.sizes.insert(dir.key(), total);
            if list_self {
                self.offer(Hit {
                    size: total,
                    path: path.clone(),
                    name: dir.name.to_string(),
                    kind: dir.kind() as u8,
                    dir: true,
                    mtime: dir.mtime,
                });
            }
        }
        total
    }
}

impl Scan {
    /// Apply a query to the tree. The filter drives "Matches only"; the hits fill the list.
    pub fn search(&self, q: &Query) -> (Filtered, SearchResult) {
        let mut s = Searcher {
            f: Filtered {
                q: q.clone(),
                text: q.text.trim().to_lowercase(),
                sizes: HashMap::new(),
                hits: HashSet::new(),
            },
            heap: BinaryHeap::new(),
            count: 0,
            cancel: &self.cancel,
        };
        let mut path = self.root_path.to_string_lossy().into_owned();
        // The scan root itself is not a result: it would swallow every other one.
        let bytes = {
            let text = std::mem::take(&mut s.f.text);
            let root_hit = !text.is_empty() && path.to_lowercase().contains(&text);
            s.f.text = text;
            if root_hit {
                // Match against the part below the root instead.
                path.clear();
            }
            let total = s.walk(&self.root, &mut path, false, true);
            if root_hit {
                let prefix = self.root_path.to_string_lossy();
                let mut fixed: Vec<Reverse<Hit>> = s.heap.drain().collect();
                for h in &mut fixed {
                    h.0.path = format!("{prefix}{}", h.0.path);
                }
                s.heap.extend(fixed);
            }
            total
        };
        let mut hits: Vec<Hit> = s.heap.into_iter().map(|r| r.0).collect();
        hits.sort_unstable_by(|a, b| b.size.cmp(&a.size).then_with(|| a.path.cmp(&b.path)));
        (
            s.f,
            SearchResult {
                hits,
                count: s.count,
                bytes,
            },
        )
    }

    /// The tiles under `path`, largest first, small ones folded into "Others".
    pub fn view(
        &self,
        path: &Path,
        budget: usize,
        marks: &Marks,
        filter: Option<&Filtered>,
    ) -> Option<View> {
        let dir = self.find_dir(path)?;
        let size = match filter {
            Some(f) => f.sizes.get(&dir.key()).copied().unwrap_or(0),
            None => dir.size(),
        };
        let b = Builder {
            marks,
            filter,
            min: (size / budget.max(50) as u64).max(1),
        };
        let mut left = budget as isize;
        let mut p = path.to_path_buf();
        let c = b.level(&dir, &mut p, 0, &mut left);
        Some(View {
            path: path.to_string_lossy().into_owned(),
            root: VNode {
                n: dir.name.to_string(),
                s: size,
                k: dir.kind(),
                t: state_tag(dir.state()),
                c,
                m: marks.of(path),
                i: dir.items.load(Relaxed),
                mt: dir.mtime,
            },
            scanning: !self.done.load(Relaxed),
            scan_root: self.root_path.to_string_lossy().into_owned(),
        })
    }

    /// The folders from the scan root down to `path`, each with its own tiles, for the depth view.
    pub fn trace(&self, path: &Path, marks: &Marks) -> Vec<Layer> {
        let mut layers = Vec::new();
        let Ok(rel) = path.strip_prefix(&self.root_path) else {
            return layers;
        };
        let mut cur = self.root_path.clone();
        let comps: Vec<_> = rel.components().collect();
        for comp in comps.iter() {
            let Some(dir) = self.find_dir(&cur) else {
                break;
            };
            let b = Builder {
                marks,
                filter: None,
                min: (dir.size() / 28).max(1),
            };
            let mut left = 0isize;
            let mut p = cur.clone();
            let focus = comp.as_os_str().to_string_lossy().into_owned();
            let mut tiles = b.level(&dir, &mut p, 0, &mut left);
            if !tiles.iter().any(|t| t.n == focus && t.t != "o") {
                // The path went through a tile folded into Others: pull it back out.
                let next = cur.join(&focus);
                if let Some((s, _)) = self.size_of(&next) {
                    let (k, t) = match self.find_dir(&next) {
                        Some(d) => (d.kind(), "d"),
                        None => (Kind::of_file(&focus), "f"),
                    };
                    if let Some(o) = tiles.iter_mut().find(|t| t.t == "o") {
                        o.s = o.s.saturating_sub(s);
                        o.i = o.i.saturating_sub(1);
                    }
                    tiles.push(VNode {
                        n: focus.clone(),
                        s,
                        k,
                        t,
                        c: Vec::new(),
                        m: 0,
                        i: 0,
                        mt: 0,
                    });
                }
            }
            layers.push(Layer {
                path: cur.to_string_lossy().into_owned(),
                name: dir.name.to_string(),
                size: dir.size(),
                kind: dir.kind(),
                focus,
                tiles,
            });
            cur.push(comp);
        }
        layers
    }
}

#[derive(Serialize)]
pub struct Layer {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub kind: Kind,
    pub focus: String,
    pub tiles: Vec<VNode>,
}

fn state_tag(state: u8) -> &'static str {
    match state {
        NO_ACCESS => "x",
        CLOUD => "c",
        OTHER_VOLUME => "v",
        _ => "d",
    }
}

const MAX_DEPTH: usize = 4;
const MAX_PER_FOLDER: usize = 120;

struct Builder<'a> {
    marks: &'a Marks,
    filter: Option<&'a Filtered>,
    min: u64,
}

impl Builder<'_> {
    fn level(
        &self,
        dir: &Arc<Dir>,
        path: &mut PathBuf,
        depth: usize,
        left: &mut isize,
    ) -> Vec<VNode> {
        let Ok(guard) = dir.children.read() else {
            return Vec::new();
        };
        let Some(ch) = guard.as_ref() else {
            return Vec::new();
        };
        let dir_hit = self.filter.is_none_or(|f| f.hit(dir));
        let mut out: Vec<VNode> = Vec::new();
        let (mut other_bytes, mut other_count) = (0u64, 0u64);

        let mut dirs: Vec<(u64, &Arc<Dir>)> = ch
            .dirs
            .iter()
            .map(|d| {
                let s = match self.filter {
                    Some(f) => f.sizes.get(&d.key()).copied().unwrap_or(0),
                    None => d.size(),
                };
                (s, d)
            })
            .collect();
        dirs.sort_unstable_by_key(|(s, _)| Reverse(*s));
        for (s, d) in dirs {
            let state = d.state();
            let special = self.filter.is_none() && state != DONE && state != PENDING;
            if s == 0 && !special {
                continue;
            }
            if (s < self.min && !special) || out.len() >= MAX_PER_FOLDER {
                other_bytes += s;
                other_count += 1;
                continue;
            }
            path.push(&*d.name);
            *left -= 1;
            let c = if depth + 1 < MAX_DEPTH && *left > 0 && s >= self.min * 3 {
                self.level(d, path, depth + 1, left)
            } else {
                Vec::new()
            };
            out.push(VNode {
                n: d.name.to_string(),
                s,
                k: d.kind(),
                t: state_tag(state),
                c,
                m: self.marks.of(path),
                i: d.items.load(Relaxed),
                mt: d.mtime,
            });
            path.pop();
        }

        // Files are already sorted largest first.
        for f in &ch.files {
            if let Some(flt) = self.filter
                && !flt.file_ok(dir_hit, f)
            {
                continue;
            }
            if f.size < self.min || out.len() >= MAX_PER_FOLDER {
                other_bytes += f.size;
                other_count += 1;
                continue;
            }
            *left -= 1;
            path.push(&*f.name);
            out.push(VNode {
                n: f.name.to_string(),
                s: f.size,
                k: f.kind,
                t: "f",
                c: Vec::new(),
                m: self.marks.of(path),
                i: 1,
                mt: f.mtime,
            });
            path.pop();
        }

        let small_ok = self.filter.is_none_or(|f| dir_hit && f.q.small_ok(dir));
        if small_ok && ch.small_bytes > 0 {
            other_bytes += ch.small_bytes;
            other_count += ch.small_count;
        }
        if other_bytes > 0 {
            *left -= 1;
            out.push(VNode {
                n: "Others".into(),
                s: other_bytes,
                k: Kind::Other,
                t: "o",
                c: Vec::new(),
                m: 0,
                i: other_count,
                mt: 0,
            });
        }
        out.sort_by_key(|n| Reverse(n.s));
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    fn write(path: &Path, bytes: usize) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, vec![7u8; bytes]).unwrap();
    }

    fn scanned(root: &Path) -> Arc<Scan> {
        let scan = Scan::new(1, root);
        scan.run();
        scan
    }

    #[test]
    fn sizes_are_allocated_and_add_up() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        write(&root.join("a/big.mov"), 300_000);
        write(&root.join("a/b/doc.pdf"), 100_000);
        write(&root.join("a/b/tiny.txt"), 10);
        let scan = scanned(&root);
        let a = scan.find_dir(&root.join("a")).unwrap();
        let (du, _) = measure(&root.join("a"));
        assert_eq!(a.size(), du);
        assert!(a.size() >= 400_000);
        assert_eq!(a.items.load(Relaxed), 3);
        assert_eq!(a.kind(), Kind::Video);
        assert_eq!(scan.root.size(), measure(&root).0);
    }

    #[test]
    fn hard_links_count_once_and_symlinks_are_not_followed() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let outside = tempfile::tempdir().unwrap();
        write(&outside.path().join("huge.bin"), 900_000);
        write(&root.join("one.bin"), 200_000);
        fs::hard_link(root.join("one.bin"), root.join("two.bin")).unwrap();
        symlink(outside.path(), root.join("link")).unwrap();
        let scan = scanned(&root);
        assert!(scan.root.size() < 300_000, "got {}", scan.root.size());
        assert!(scan.find_dir(&root.join("link")).is_none());
    }

    #[test]
    fn unreadable_folder_is_reported_not_zeroed() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        write(&root.join("locked/secret.bin"), 100_000);
        write(&root.join("open/file.bin"), 100_000);
        fs::set_permissions(root.join("locked"), fs::Permissions::from_mode(0o000)).unwrap();
        let scan = scanned(&root);
        fs::set_permissions(root.join("locked"), fs::Permissions::from_mode(0o755)).unwrap();
        let locked = scan.find_dir(&root.join("locked")).unwrap();
        assert_eq!(locked.state(), NO_ACCESS);
        assert!(scan.root.incomplete.load(Relaxed));
        assert_eq!(scan.no_access.lock().unwrap().len(), 1);
        let view = scan.view(&root, 500, &Marks::default(), None).unwrap();
        assert!(view.root.c.iter().any(|n| n.n == "locked" && n.t == "x"));
    }

    #[test]
    fn cancel_stops_the_walk() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        write(&root.join("a/b/c/file.bin"), 50_000);
        let scan = Scan::new(1, &root);
        scan.cancel.store(true, Relaxed);
        scan.run();
        assert_eq!(scan.root.size(), 0);
        assert!(scan.progress().cancelled);
    }

    #[test]
    fn view_folds_small_items_and_marks_rule_folders() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        write(&root.join("proj/target/debug/app"), 2_000_000);
        write(&root.join("proj/src/main.rs"), 40_000);
        for i in 0..30 {
            write(&root.join(format!("proj/n{i}.txt")), 100);
        }
        let scan = scanned(&root);
        let marks = Marks::new([root.join("proj/target")]);
        let view = scan.view(&root, 100, &marks, None).unwrap();
        let proj = &view.root.c[0];
        assert_eq!((proj.n.as_str(), proj.m), ("proj", 2));
        let target = proj.c.iter().find(|n| n.n == "target").unwrap();
        assert_eq!(target.m, 1);
        let sum: u64 = proj.c.iter().map(|n| n.s).sum();
        assert!(sum <= proj.s && proj.s - sum < 8192, "{sum} vs {}", proj.s);
        assert!(proj.c.iter().any(|n| n.t == "o"));
    }

    #[test]
    fn search_combines_text_kind_size_and_age() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        write(&root.join("Movies/trip.mov"), 500_000);
        write(&root.join("Movies/clip.mov"), 60_000);
        write(&root.join("Docs/trip-plan.pdf"), 80_000);
        write(&root.join("node_modules/pkg/index.js"), 70_000);
        let scan = scanned(&root);

        let (_, r) = scan.search(&Query {
            text: "TRIP".into(),
            ..Default::default()
        });
        assert_eq!(r.hits.len(), 2);
        assert_eq!(r.hits[0].name, "trip.mov");

        let (_, r) = scan.search(&Query {
            kinds: vec![Kind::Video],
            min_size: 100_000,
            ..Default::default()
        });
        assert_eq!(r.hits.len(), 1);

        let (_, r) = scan.search(&Query {
            text: "node_modules".into(),
            ..Default::default()
        });
        assert_eq!(r.hits.len(), 1, "the folder, not each file inside");
        assert!(r.hits[0].dir);

        let (_, r) = scan.search(&Query {
            older_than: Some(1),
            ..Default::default()
        });
        assert_eq!(r.count, 0);

        let (f, r) = scan.search(&Query {
            kinds: vec![Kind::Video],
            ..Default::default()
        });
        let view = scan.view(&root, 100, &Marks::default(), Some(&f)).unwrap();
        assert_eq!(view.root.s, r.bytes);
        assert_eq!(view.root.c.len(), 1);
        assert_eq!(view.root.c[0].n, "Movies");
    }

    #[test]
    fn refresh_follows_a_removal() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        write(&root.join("keep/a.bin"), 100_000);
        write(&root.join("gone/b.bin"), 300_000);
        write(&root.join("emptied/c.bin"), 200_000);
        let scan = scanned(&root);
        fs::remove_dir_all(root.join("gone")).unwrap();
        fs::remove_file(root.join("emptied/c.bin")).unwrap();
        scan.refresh(&root.join("gone"));
        scan.refresh(&root.join("emptied"));
        assert!(scan.find_dir(&root.join("gone")).is_none());
        assert!(scan.find_dir(&root.join("emptied")).is_some());
        assert_eq!(scan.root.size(), measure(&root).0);
    }

    #[test]
    fn trace_lists_each_folder_above_a_file() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        write(&root.join("a/b/film.mkv"), 400_000);
        write(&root.join("a/other.bin"), 100_000);
        let scan = scanned(&root);
        let layers = scan.trace(&root.join("a/b/film.mkv"), &Marks::default());
        let names: Vec<_> = layers.iter().map(|l| l.focus.as_str()).collect();
        assert_eq!(names, ["a", "b", "film.mkv"]);
        assert!(layers[2].tiles.iter().any(|t| t.n == "film.mkv"));
    }
}
