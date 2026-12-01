#!/bin/bash
# Downloads the Mac tools ClipGrab needs into ../bin (skips any already there):
#   yt-dlp  - reads and downloads videos from YouTube and 1000+ other sites
#   ffmpeg  - trims, merges and converts (MP4/H.264, MP3)
#   deno    - JavaScript runtime yt-dlp needs for YouTube
set -euo pipefail

BIN="$(cd "$(dirname "$0")/.." && pwd)/bin"
mkdir -p "$BIN"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

case "$(uname -m)" in
  arm64)  FF_ARCH=arm64;  DENO_ARCH=aarch64 ;;
  x86_64) FF_ARCH=amd64;  DENO_ARCH=x86_64 ;;
  *) echo "Unsupported Mac CPU: $(uname -m)"; exit 1 ;;
esac

get() { curl -fL --retry 3 --progress-bar -o "$2" "$1"; }

if [ ! -x "$BIN/yt-dlp" ]; then
  echo "• Downloading yt-dlp…"
  get "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos" "$BIN/yt-dlp"
  chmod +x "$BIN/yt-dlp"
fi

if [ ! -x "$BIN/ffmpeg" ]; then
  echo "• Downloading ffmpeg ($FF_ARCH)…"
  if get "https://ffmpeg.martin-riedl.de/redirect/latest/macos/$FF_ARCH/release/ffmpeg.zip" "$TMP/ffmpeg.zip" \
     || { [ "$FF_ARCH" = amd64 ] && get "https://evermeet.cx/ffmpeg/getrelease/zip" "$TMP/ffmpeg.zip"; }; then
    unzip -o -q "$TMP/ffmpeg.zip" -d "$TMP/ff"
    cp "$(find "$TMP/ff" -type f -name ffmpeg | head -1)" "$BIN/ffmpeg"
  elif command -v ffmpeg >/dev/null; then
    echo "  Download failed; copying your installed ffmpeg instead."
    cp "$(command -v ffmpeg)" "$BIN/ffmpeg"
  else
    echo "  Couldn't download ffmpeg. Install it with Homebrew (brew install ffmpeg) and run this again."
    exit 1
  fi
  chmod +x "$BIN/ffmpeg"
fi

if [ ! -x "$BIN/deno" ]; then
  echo "• Downloading deno ($DENO_ARCH)…"
  get "https://github.com/denoland/deno/releases/latest/download/deno-$DENO_ARCH-apple-darwin.zip" "$TMP/deno.zip"
  unzip -o -q "$TMP/deno.zip" -d "$BIN"
  chmod +x "$BIN/deno"
fi

# Files fetched by a script aren't quarantined, but clear the flag in case they were copied in by hand.
xattr -dr com.apple.quarantine "$BIN" 2>/dev/null || true

echo "✓ Tools ready:"
"$BIN/yt-dlp" --version | sed 's/^/  yt-dlp /'
"$BIN/ffmpeg" -version | head -1 | sed 's/^/  /'
"$BIN/deno" --version | head -1 | sed 's/^/  /'
