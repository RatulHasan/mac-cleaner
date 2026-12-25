//! Time a scan. Reads only: nothing is changed or removed.
//!
//!     cargo run --release --example scan_time            # the home folder
//!     cargo run --release --example scan_time -- /path   # another folder
//!
//! Prints counts and the time, never a file name.

use std::path::PathBuf;

use mac_cleaner_lib::scan::Scan;

fn main() {
    let root = std::env::args_os()
        .nth(1)
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .expect("a folder to scan");
    let scan = Scan::new(1, &root);
    scan.run();
    let p = scan.progress();
    println!(
        "{} files, {} folders, {:.1} GB on disk, {} folders without access",
        p.files,
        p.dirs,
        p.bytes as f64 / 1e9,
        p.no_access
    );
    println!("scan took {:.2} s", p.elapsed_ms as f64 / 1000.0);
}
