//! What the app remembers between runs: a few settings and one summary line.
//! No paths, no file names, nothing from the scan but three numbers.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Settings {
    /// "auto", "dark" or "light".
    pub theme: String,
    pub menu_bar: bool,
    /// Ask the person's own signed-in `gh` about worktree branches. Off unless they turn it on.
    pub gh_check: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            theme: "auto".into(),
            menu_bar: false,
            gh_check: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Default, Debug, PartialEq)]
#[serde(default)]
pub struct Summary {
    /// Bytes the last scan found safe to free. None until a scan finishes.
    pub freeable: Option<u64>,
    /// When that scan finished, Unix seconds.
    pub scan_time: i64,
    /// Free space at that moment.
    pub free: u64,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(default)]
pub struct Stored {
    pub settings: Settings,
    pub summary: Summary,
}

pub struct Store {
    pub path: PathBuf,
    pub data: Stored,
}

impl Store {
    pub fn load(path: PathBuf) -> Store {
        let data = fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        Store { path, data }
    }

    pub fn save(&self) {
        if let Some(dir) = self.path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        if let Ok(text) = serde_json::to_string_pretty(&self.data) {
            let _ = fs::write(&self.path, text);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_and_survives_a_bad_file() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("nested/state.json");
        let mut store = Store::load(path.clone());
        assert_eq!(store.data, Stored::default());
        store.data.settings.menu_bar = true;
        store.data.summary.freeable = Some(42);
        store.save();
        assert_eq!(Store::load(path.clone()).data, store.data);
        fs::write(&path, "{ not json").unwrap();
        assert_eq!(Store::load(path).data, Stored::default());
    }

    #[test]
    fn the_stored_file_holds_no_paths() {
        let text = serde_json::to_string(&Stored::default()).unwrap();
        assert!(!text.contains('/'));
    }
}
