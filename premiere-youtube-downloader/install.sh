#!/bin/bash
# Installs ClipGrab into Premiere Pro on this Mac.
# Usage:  ./install.sh        (then restart Premiere Pro → Window ▸ Extensions ▸ ClipGrab)
set -euo pipefail

SRC="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/Library/Application Support/Adobe/CEP/extensions/com.clipgrab.premiere"

"$SRC/scripts/fetch-binaries.sh"

echo "• Copying panel to $DEST"
mkdir -p "$(dirname "$DEST")"
rm -rf "$DEST"
rsync -a --exclude '.git' --exclude 'test' --exclude 'scripts' --exclude '.debug' "$SRC/" "$DEST/"
xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true

# The panel isn't signed by Adobe's exchange, so let Premiere load unsigned panels.
for v in 9 10 11 12 13; do defaults write "com.adobe.CSXS.$v" PlayerDebugMode 1; done

echo "✓ Installed. Restart Premiere Pro, then open Window ▸ Extensions ▸ ClipGrab."
