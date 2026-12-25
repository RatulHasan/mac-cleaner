//! Shows removal working, on a folder made for the purpose and nowhere else.
//!
//!     cargo run --example removal_demo
//!
//! It builds a small pretend home inside a new temporary folder, asks the same module
//! the app uses what it would remove (a dry run), checks that nothing changed, then
//! removes for real and prints what is left. The temporary folder is the sandbox: the
//! guard refuses every path outside it, so nothing on the Mac running this is touched.

use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};

use mac_cleaner_lib::guard::Ctx;
use mac_cleaner_lib::remove::{self, Mode, Outcome, Request, SystemEnv};
use mac_cleaner_lib::rules;
use mac_cleaner_lib::scan::Scan;

fn write(path: &Path, kb: usize) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, vec![7u8; kb * 1024]).unwrap();
}

/// Every file under `dir`, relative to it, sorted.
fn listing(dir: &Path) -> Vec<String> {
    fn walk(base: &Path, dir: &Path, out: &mut Vec<String>) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for e in entries.flatten() {
            let p = e.path();
            let meta = fs::symlink_metadata(&p).unwrap();
            let rel = p.strip_prefix(base).unwrap().display().to_string();
            if meta.is_dir() {
                walk(base, &p, out);
            } else if meta.file_type().is_symlink() {
                out.push(format!("{rel} -> (link)"));
            } else {
                out.push(rel);
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, dir, &mut out);
    out.sort();
    out
}

fn show(outcome: &Outcome) {
    for item in &outcome.items {
        println!(
            "  {:<9} {:<34} {:>7} KB  {}",
            format!("{:?}", item.state).to_lowercase(),
            item.title,
            item.size / 1024,
            item.how
        );
        for note in &item.notes {
            println!("            · {note}");
        }
    }
    println!(
        "  deleted for good: {} KB · to the Trash: {} KB",
        outcome.freed / 1024,
        outcome.trashed / 1024
    );
}

fn main() {
    let tmp = tempfile::tempdir().expect("temp folder");
    let home = tmp.path().join("home");
    let outside = tmp.path().join("outside");
    write(&outside.join("not-ours.txt"), 4);

    // What a rule may clear. Rows under a megabyte are not worth showing, so these are bigger.
    write(
        &home.join("Library/Caches/com.example.editor/data.bin"),
        3000,
    );
    write(
        &home.join("Library/Caches/Google/Chrome/Default/Cache/f_1"),
        2000,
    );
    write(&home.join(".npm/_cacache/content-v2/blob"), 2500);
    write(&home.join("code/api/Cargo.toml"), 1);
    write(&home.join("code/api/src/main.rs"), 1);
    write(&home.join("code/api/target/debug/api"), 4000);
    // Cargo marks its own output folder; the rule wants to see that mark.
    write(&home.join("code/api/target/CACHEDIR.TAG"), 1);
    // What must stay.
    write(&home.join("Documents/thesis.pdf"), 50);
    write(&home.join("Downloads/old-installer.dmg"), 120);
    write(&home.join(".ssh/id_ed25519"), 1);
    write(&home.join("code/api/.env"), 1);
    symlink(&outside, home.join("Downloads/shortcut")).unwrap();

    let ctx = Ctx::sandboxed(&home);
    let env = SystemEnv {
        trash_dir: Some(ctx.home.join(".Trash")),
    };
    let scan = Scan::new(1, &ctx.home);
    scan.run();
    let findings = rules::evaluate(&ctx, Some(&scan));

    let home = ctx.home.clone();
    let request = Request {
        rules: findings.iter().map(|f| f.id.clone()).collect(),
        manual: [
            "Downloads/old-installer.dmg", // allowed: goes to the Trash
            ".ssh",                        // never
            "Documents",                   // a standard folder itself: never
            "code/api/.env",               // never
            "Downloads/shortcut",          // a link that leads out: never
        ]
        .iter()
        .map(|p| home.join(p))
        .chain([PathBuf::from("/usr/bin/true"), outside.join("not-ours.txt")])
        .collect(),
    };

    println!("Pretend home: {}\n", home.display());
    let before = listing(&home);
    println!("Before ({} files):", before.len());
    before.iter().for_each(|f| println!("  {f}"));

    println!("\nDry run: what would be removed");
    let plan = remove::run(&ctx, &env, &findings, &request, Mode::DryRun, &|_, _, _| {});
    show(&plan);
    assert_eq!(before, listing(&home), "a dry run must change nothing");
    println!("  checked: every file is still there after the dry run");

    println!("\nReal run");
    let done = remove::run(&ctx, &env, &findings, &request, Mode::Real, &|_, _, _| {});
    show(&done);

    let after = listing(&home);
    println!("\nAfter ({} files):", after.len());
    after.iter().for_each(|f| println!("  {f}"));

    for kept in [
        "Documents/thesis.pdf",
        ".ssh/id_ed25519",
        "code/api/.env",
        "code/api/src/main.rs",
        "code/api/Cargo.toml",
    ] {
        assert!(home.join(kept).exists(), "{kept} must stay");
    }
    assert!(outside.join("not-ours.txt").exists(), "outside must stay");
    assert!(Path::new("/usr/bin/true").exists());
    for gone in [
        "code/api/target/debug/api",
        "Library/Caches/com.example.editor/data.bin",
        "Library/Caches/Google/Chrome/Default/Cache/f_1",
        ".npm/_cacache/content-v2/blob",
    ] {
        assert!(!home.join(gone).exists(), "{gone} should be gone");
    }
    assert!(home.join(".Trash/old-installer.dmg").exists());
    println!("\nchecked: protected files, the linked folder and everything outside are untouched");
}
