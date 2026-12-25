//! The nine kinds of data. One kind per file, the same in every view.

use serde::{Deserialize, Serialize};

pub const KINDS: usize = 9;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[repr(u8)]
pub enum Kind {
    Caches = 0,
    Developer = 1,
    Video = 2,
    Images = 3,
    Audio = 4,
    Archives = 5,
    Documents = 6,
    System = 7,
    Other = 8,
}

impl Kind {
    pub const ALL: [Kind; KINDS] = [
        Kind::Caches,
        Kind::Developer,
        Kind::Video,
        Kind::Images,
        Kind::Audio,
        Kind::Archives,
        Kind::Documents,
        Kind::System,
        Kind::Other,
    ];

    pub fn from_index(i: usize) -> Kind {
        Kind::ALL[i.min(KINDS - 1)]
    }

    /// Kind of a file from its name alone.
    pub fn of_file(name: &str) -> Kind {
        let ext = match name.rsplit_once('.') {
            Some((stem, ext)) if !stem.is_empty() && ext.len() <= 12 => ext,
            _ => return Kind::Other,
        };
        let mut buf = [0u8; 12];
        let lower = &mut buf[..ext.len()];
        lower.copy_from_slice(ext.as_bytes());
        lower.make_ascii_lowercase();
        match &*lower {
            b"mp4" | b"mov" | b"mkv" | b"avi" | b"m4v" | b"webm" | b"wmv" | b"flv" | b"mpg"
            | b"mpeg" | b"mts" | b"m2ts" | b"prores" | b"braw" | b"r3d" => Kind::Video,
            b"jpg" | b"jpeg" | b"png" | b"heic" | b"heif" | b"gif" | b"tif" | b"tiff" | b"raw"
            | b"cr2" | b"cr3" | b"nef" | b"arw" | b"dng" | b"psd" | b"psb" | b"webp" | b"bmp"
            | b"svg" | b"ico" | b"icns" | b"avif" | b"sketch" | b"fig" | b"xcf" | b"ai" => {
                Kind::Images
            }
            b"mp3" | b"m4a" | b"aac" | b"wav" | b"aiff" | b"aif" | b"flac" | b"ogg" | b"opus"
            | b"wma" | b"caf" | b"mid" | b"midi" | b"band" | b"logicx" => Kind::Audio,
            b"zip" | b"tar" | b"gz" | b"tgz" | b"bz2" | b"xz" | b"zst" | b"7z" | b"rar"
            | b"dmg" | b"iso" | b"pkg" | b"xip" | b"ipa" | b"apk" | b"jar" | b"war"
            | b"sparseimage" | b"sparsebundle" | b"img" | b"vmdk" | b"qcow2" | b"vdi" => {
                Kind::Archives
            }
            b"pdf" | b"doc" | b"docx" | b"xls" | b"xlsx" | b"ppt" | b"pptx" | b"pages"
            | b"numbers" | b"key" | b"txt" | b"rtf" | b"rtfd" | b"md" | b"epub" | b"mobi"
            | b"csv" | b"odt" | b"ods" | b"odp" | b"tex" | b"eml" | b"emlx" => Kind::Documents,
            b"rs" | b"js" | b"mjs" | b"cjs" | b"ts" | b"tsx" | b"jsx" | b"py" | b"rb" | b"go"
            | b"c" | b"h" | b"cc" | b"cpp" | b"hpp" | b"m" | b"mm" | b"swift" | b"java" | b"kt"
            | b"php" | b"cs" | b"sh" | b"zsh" | b"lua" | b"sql" | b"json" | b"yaml" | b"yml"
            | b"toml" | b"xml" | b"html" | b"css" | b"scss" | b"vue" | b"svelte" | b"lock"
            | b"map" | b"wasm" | b"o" | b"a" | b"rlib" | b"rmeta" | b"dylib" | b"so" | b"node"
            | b"pyc" | b"class" | b"dsym" | b"pack" | b"idx" | b"sqlite" | b"sqlite3" | b"db"
            | b"ibd" | b"gguf" | b"safetensors" | b"onnx" | b"bin" | b"pt" | b"ckpt" => {
                Kind::Developer
            }
            b"cache" | b"tmp" | b"temp" => Kind::Caches,
            b"log" => Kind::System,
            _ => Kind::Other,
        }
    }

    /// Kind a folder gives to everything inside it, if its name settles the question.
    /// `inherited` is what the parent already decided; it wins.
    pub fn of_folder(name: &str, inherited: Option<Kind>) -> Option<Kind> {
        if inherited.is_some() {
            return inherited;
        }
        match name {
            "Caches" | "Cache" | ".cache" | "GPUCache" | "Code Cache" | "CachedData"
            | "_cacache" | "CacheStorage" | "ShaderCache" | "Service Worker" => Some(Kind::Caches),
            "node_modules" | "DerivedData" | ".git" | ".cargo" | ".rustup" | ".gradle" | "Pods"
            | ".venv" | "venv" | "__pycache__" | ".next" | ".nuxt" | ".turbo" | ".npm"
            | ".pnpm-store" | ".yarn" | ".m2" | ".nvm" | ".pyenv" | ".rbenv" | "CoreSimulator"
            | "Xcode" | ".docker" | ".ollama" | ".lmstudio" | "com.docker.docker" => {
                Some(Kind::Developer)
            }
            "Logs" => Some(Kind::System),
            _ if name.ends_with(".app") || name.ends_with(".framework") => Some(Kind::System),
            _ => None,
        }
    }

    /// Kind for a top-level system location, by absolute path.
    pub fn of_system_path(path: &str) -> Option<Kind> {
        const SYSTEM: [&str; 9] = [
            "/System",
            "/usr",
            "/bin",
            "/sbin",
            "/Library",
            "/private",
            "/opt",
            "/Applications",
            "/cores",
        ];
        // Temp areas hold whatever people put there: judge those files by what they are.
        const TEMP: [&str; 3] = ["/private/var/folders", "/private/tmp", "/private/var/tmp"];
        let under = |root: &str| path == root || path.starts_with(&format!("{root}/"));
        if TEMP.iter().any(|t| under(t)) {
            return None;
        }
        SYSTEM.iter().any(|s| under(s)).then_some(Kind::System)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extensions_ignore_case_and_dotfiles() {
        assert_eq!(Kind::of_file("Holiday.MOV"), Kind::Video);
        assert_eq!(Kind::of_file("a.tar.gz"), Kind::Archives);
        assert_eq!(Kind::of_file(".zip"), Kind::Other);
        assert_eq!(Kind::of_file("README"), Kind::Other);
        assert_eq!(Kind::of_file("report.pdf"), Kind::Documents);
    }

    #[test]
    fn folder_context_is_inherited() {
        assert_eq!(Kind::of_folder("Caches", None), Some(Kind::Caches));
        assert_eq!(
            Kind::of_folder("node_modules", Some(Kind::Caches)),
            Some(Kind::Caches)
        );
        assert_eq!(Kind::of_folder("Safari.app", None), Some(Kind::System));
        assert_eq!(Kind::of_folder("Projects", None), None);
    }
}
