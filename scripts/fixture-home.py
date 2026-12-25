#!/usr/bin/env python3
"""Build a pretend home folder for trying Mac Cleaner without touching real files.

    scripts/fixture-home.py /path/to/new-folder [scale]

It only creates files, and only inside the new folder, which must not exist yet.
Run the app on it with:  MACCLEANER_HOME=/path/to/new-folder pnpm tauri dev
"""
import os
import subprocess
import sys
import time

if len(sys.argv) < 2:
    sys.exit(__doc__)
home = os.path.abspath(sys.argv[1])
scale = float(sys.argv[2]) if len(sys.argv) > 2 else 1.0
if os.path.exists(home):
    sys.exit(f"{home} already exists. Pick a new folder; this script never overwrites.")

MB = 1_000_000
DAY = 86400
now = time.time()
BIGGEST = 400  # MB; no file below asks for more
free = os.statvfs(os.path.dirname(home)).f_bavail * os.statvfs(os.path.dirname(home)).f_frsize
need = int(BIGGEST * MB * scale * 1.6)
if free < need:
    sys.exit(f"Needs about {need // MB} MB free and there is {free // MB} MB. Nothing was written.")

# One real file is written. Every large file is an APFS clone of it, cut to length, so the
# whole pretend home costs about as much disk as its largest file while each file still
# reports its full size.
os.makedirs(home)
base = home + ".base"
with open(base, "wb") as f:
    block = os.urandom(MB)
    for _ in range(int(BIGGEST * scale) + 1):
        f.write(block)


def write(rel, mb, age_days=0):
    path = os.path.join(home, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if mb >= 1:
        subprocess.run(["/bin/cp", "-c", base, path], check=True)
        os.truncate(path, int(mb * MB * scale))
    else:
        with open(path, "wb") as f:
            f.write(b"x" * int(mb * MB))
    if age_days:
        t = now - age_days * DAY
        os.utime(path, (t, t))
        os.utime(os.path.dirname(path), (t, t))


# The person's own things.
write("Movies/Iceland trip.mov", 380, 400)
write("Movies/Screen Recording 2026-03-02.mp4", 220, 290)
write("Movies/Wedding/ceremony.mov", 310, 800)
write("Movies/Wedding/speeches.mov", 140, 800)
for i in range(1, 9):
    write(f"Pictures/Shoots/Lisbon/DSC_{4100 + i}.raw", 28, 200)
write("Pictures/Exports/portfolio.psd", 96, 120)
write("Music/Sets/live-set-may.wav", 130, 240)
write("Music/Sets/rehearsal.flac", 60, 100)
write("Documents/Taxes/2025-return.pdf", 14, 300)
write("Documents/Thesis/thesis-final.docx", 9, 500)
write("Documents/Thesis/data.sqlite", 44, 500)
write("Documents/Archive/old-laptop.zip", 150, 700)
write("Desktop/notes.txt", 0.04)
write("Desktop/mockup.png", 6, 12)

# Downloads: big and old ones are offered, never ticked.
write("Downloads/ubuntu-26.04-desktop-arm64.iso", 260, 300)
write("Downloads/Xcode_27.xip", 210, 210)
write("Downloads/installer.dmg", 130, 150)
write("Downloads/invoice.pdf", 0.4, 3)

# What the rules can clear.
write("Library/Caches/com.spotify.client/Data/cache.bin", 240)
write("Library/Caches/Google/Chrome/Default/Cache/data_1", 170)
write("Library/Caches/Firefox/Profiles/x.default/cache2/entries", 80)
write("Library/Caches/JetBrains/WebStorm2026.2/caches/index.dat", 95)
write("Library/Caches/com.figma.Desktop/Cache/blob", 60)
write("Library/Caches/com.tinyapp/x", 0.3)
write("Library/Caches/pip/http/wheels.bin", 45)
write("Library/Caches/Homebrew/downloads/llvm.tar.gz", 115)
write("Library/Caches/Yarn/v6/pkg.tgz", 55)
write("Library/Logs/DiagnosticReports/app.crash", 9)
write("Library/Logs/JetBrains/idea.log", 24)
write("Library/Developer/Xcode/DerivedData/Shop-abcdef/Build/Products/app.o", 330)
write("Library/Developer/Xcode/DerivedData/Widgets-123456/Index/store.db", 70)
write("Library/Developer/Xcode/Archives/2025-11-02/Shop.xcarchive/app", 64, 400)
write("Library/Application Support/MobileSync/Backup/00008110-000A1D2E3C01801E/Manifest.db", 120, 380)
write(".npm/_cacache/content-v2/sha512/aa/blob", 150)
write(".cache/huggingface/hub/models--llm/blobs/model.safetensors", 300, 90)
write(".ollama/models/blobs/sha256-llama", 280, 60)
write(".Trash/old-export.zip", 75, 20)

# Projects.
write("code/api/Cargo.toml", 0.001)
write("code/api/src/main.rs", 0.002)
write("code/api/target/CACHEDIR.TAG", 0.0001)
write("code/api/target/debug/api", 180)
write("code/api/target/debug/deps/libapi.rlib", 90)
write("code/web/package.json", 0.001)
write("code/web/node_modules/react/index.js", 70, 2)
write("code/blog-2024/package.json", 0.001, 400)
write("code/blog-2024/node_modules/gatsby/index.js", 160, 400)
os.utime(os.path.join(home, "code/blog-2024/node_modules"), (now - 400 * DAY,) * 2)

# A repository with two extra worktrees, one merged and one not.
repo = os.path.join(home, "code/site")
git = ["git", "-c", "user.name=Sam", "-c", "user.email=sam@example.com", "-c", "commit.gpgsign=false"]


def run(*args, cwd=repo):
    subprocess.run([*git, *args], cwd=cwd, check=True, capture_output=True)


os.makedirs(repo, exist_ok=True)
run("init", "-b", "main")
write("code/site/index.html", 0.01)
write("code/site/assets/hero.mp4", 40)
run("add", "-A")
run("commit", "-m", "Start the site")
run("worktree", "add", "-b", "pricing-page", "../site-pricing")
write("code/site-pricing/pricing.html", 0.01)
run("add", "-A", cwd=repo + "-pricing")
run("commit", "-m", "Add the pricing page", cwd=repo + "-pricing")
run("merge", "--no-ff", "-m", "Merge pricing-page", "pricing-page")
run("worktree", "add", "-b", "dark-mode", "../site-dark")
write("code/site-dark/dark.css", 0.01)
write("code/site-dark/assets/preview.mov", 55)
run("add", "-A", cwd=repo + "-dark")
run("commit", "-m", "Try a dark theme", cwd=repo + "-dark")

# A folder the app is not allowed to read, as Mail is without Full Disk Access.
write("Library/Mail/V10/Mailboxes/inbox.mbox", 30)
os.chmod(os.path.join(home, "Library/Mail"), 0)

os.remove(base)  # the clones keep the blocks they share
print(f"Built {home}")
print(f"To remove it later: chmod -R u+rwx '{home}' and move it to the Trash yourself.")
