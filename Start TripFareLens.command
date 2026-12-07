#!/bin/zsh
# Double-click to start TripFareLens locally. Always runs from this folder,
# so it works even if the folder was replaced or Terminal was somewhere else.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")" || { echo "Could not open the TripFareLens folder."; read; exit 1; }
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found. Install it with: brew install node"; read; exit 1
fi
echo "Starting TripFareLens from: $(pwd)"
( sleep 2; open "http://localhost:8080" ) &
node scripts/serve.mjs
echo; echo "Server stopped. Press Return to close."; read
