#!/usr/bin/env bash
# Double-click this file to start Nova (macOS / Linux).
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js isn't installed. Get it from https://nodejs.org (pick the LTS button), then run this again."
  read -r -p "Press Enter to close..." _
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "First run — installing Nova's dependencies (about 30 seconds)..."
  npm install
fi

if [ ! -f .env ]; then
  echo "No settings found yet — let's set Nova up."
  node desk/setup.js
fi

# Open the browser once the server has had a moment to bind its port.
PORT="$(grep -E '^NOVA_DESK_PORT=' .env 2>/dev/null | cut -d= -f2)"
PORT="${PORT:-4321}"
( sleep 2
  if command -v open >/dev/null 2>&1; then open "http://localhost:$PORT"
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "http://localhost:$PORT"
  fi ) &

npm start
