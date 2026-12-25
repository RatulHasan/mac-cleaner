//! How full the startup disk is.

use serde::{Deserialize, Serialize};
use std::ffi::CString;
use std::path::Path;

#[derive(Serialize, Deserialize, Clone, Copy, Default, Debug, PartialEq)]
pub struct Disk {
    pub total: u64,
    pub used: u64,
    /// Space a new file could take now. Finder's figure is higher: it adds space macOS
    /// could purge.
    pub free: u64,
}

pub fn usage(path: &Path) -> Option<Disk> {
    let c = CString::new(path.to_str()?).ok()?;
    let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(c.as_ptr(), &mut s) } != 0 {
        return None;
    }
    let block = s.f_frsize as u64;
    let total = s.f_blocks as u64 * block;
    let free = s.f_bavail as u64 * block;
    Some(Disk {
        total,
        used: total.saturating_sub(free),
        free,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_disk_reports_sane_numbers() {
        let d = usage(Path::new("/")).unwrap();
        assert!(d.total > 0 && d.free <= d.total && d.used + d.free == d.total);
    }
}
