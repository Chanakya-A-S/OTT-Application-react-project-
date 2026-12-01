#!/bin/bash
# Double-click this file in Finder to install ClipGrab into Premiere Pro.
cd "$(dirname "$0")" || exit 1
bash ./install.sh
echo
read -n 1 -s -r -p "Press any key to close this window…"
