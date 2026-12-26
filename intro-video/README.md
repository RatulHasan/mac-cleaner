# Intro video

A 57 second introduction to Mac Cleaner: a title card, the app filmed on a
pretend home folder, and an end card. The full size file is not kept in git; a 720p copy is at
[`docs/intro.mp4`](../docs/intro.mp4), and the README links to it.

## How it was made

- **Picture.** The debug build, run against a sandboxed pretend home folder
  (`MACCLEANER_HOME`), recorded and edited in FramioCam. No real file was
  removed, and no real path is on screen. The disk meter in the sidebar shows
  the real disk's size.
- **Voice.** Kokoro 82M, voice `af_heart`, levelled to -16 LUFS. The lines are
  in [`lines.json`](lines.json).
- **Music.** "Dreamer" by Kevin MacLeod, about 11 dB under the voice.

## Script

| At | Line |
| --- | --- |
| 0:00 | Your Mac fills up quietly. Caches. Old builds. Downloads you forgot. |
| 0:06 | Mac Cleaner finds what is safe to remove, and tells you what each thing is. |
| 0:14 | The map shows your whole home folder. The bigger the tile, the more space it takes. |
| 0:23 | Go inside any folder. Pick a file, and see how deep it is buried. |
| 0:34 | Nothing is removed until you have read the list. |
| 0:39 | It asks once more. Then everything goes to the Trash, so you can always put it back. |
| 0:46 | No account. No tracking. Nothing leaves your Mac. |
| 0:52 | Mac Cleaner. Free, and open source. |

## Music credit

This credit goes wherever the video is posted:

> "Dreamer" Kevin MacLeod (incompetech.com)
> Licensed under Creative Commons: By Attribution 4.0 License
> http://creativecommons.org/licenses/by/4.0/
