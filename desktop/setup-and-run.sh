#!/bin/bash
# One-shot setup: pulls the latest code, installs dependencies, and starts
# the app. Run this from inside the cloned Nova repo:
#   bash desktop/setup-and-run.sh
set -e

cd "$(dirname "$0")/.."
echo "Pulling latest changes..."
git pull origin claude/ai-agent-4fqisa

cd desktop
if [ ! -d node_modules ]; then
  echo "Installing dependencies (first run only, may take a minute)..."
  npm install
fi

if [ ! -f .env ]; then
  echo "Creating .env from template — you'll need to fill in a few values before the voice assistant part works."
  cp .env.example .env
fi

echo "Starting Nova..."
npm start
