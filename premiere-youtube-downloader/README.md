# ClipGrab for Premiere Pro (macOS)

A Premiere Pro panel that downloads video from YouTube and 1000+ other sites
(Vimeo, Instagram, X, TikTok…), lets you preview and trim the part you want,
and imports it straight into your project.

<img src="screenshot.png" width="360" alt="ClipGrab panel">

## Features
- Paste a link: fetches title, available qualities and a preview you can play.
- Trim: drag the handles on the filmstrip, type In/Out times, or press **I** / **O** at the playhead (**Space** plays/pauses).
- **MP4** (H.264 + AAC, up to 4K) or **MP3**. Sources Premiere can't read (VP9/AV1) are converted to H.264 automatically.
- Only the selected part is downloaded, not the whole video.
- Imports into a bin (default “ClipGrab Downloads”) and can drop the clip on the active sequence at the playhead.
- Several downloads at once, with progress, cancel, and “Show in Finder”.
- Settings ▸ **Update downloader** updates yt-dlp when a site changes and stops working.

## Install
Needs macOS and Premiere Pro 2022 (22.0) or newer.

```bash
cd premiere-youtube-downloader
./install.sh
```

This downloads the tools into the panel's `bin/` folder (yt-dlp, ffmpeg, deno — about 150 MB),
copies the panel to `~/Library/Application Support/Adobe/CEP/extensions/`, and allows
unsigned panels. Restart Premiere Pro and open **Window ▸ Extensions ▸ ClipGrab**.

To remove it: `./uninstall.sh`.

## Files
| Path | What it does |
|---|---|
| `index.html`, `css/style.css`, `js/main.js` | The panel UI |
| `js/core.js` | Pure logic: time parsing, yt-dlp/ffmpeg arguments, format lists, size estimates |
| `js/runner.js` | Runs yt-dlp and ffmpeg (Node.js) |
| `jsx/host.jsx` | Runs inside Premiere: import into bin, insert at playhead |
| `CSXS/manifest.xml` | Panel definition for Premiere |
| `scripts/fetch-binaries.sh` | Downloads yt-dlp, ffmpeg and deno into `bin/` |

## Tests
```bash
node --test test/*.test.js
```
The end-to-end tests run real yt-dlp and ffmpeg against a local test server (they're skipped if the tools aren't installed).

## Debugging
With the panel open in Premiere, visit `http://localhost:8088` in Chrome to get DevTools for it.
