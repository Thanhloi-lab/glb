#!/usr/bin/env bash
set -u
cd "$(dirname "$0")"

echo "=================================================================="
echo "  Gemini Local Bridge (GLB) — Cloud Gemini <-> Local Computer"
echo "=================================================================="

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "[!] Node.js 20+ is required and was not found."
  echo "    Download and install Node.js LTS from: https://nodejs.org"
  if command -v open >/dev/null 2>&1; then open "https://nodejs.org"; fi
  read -r -p "Press Enter to close..." _
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "${NODE_MAJOR:-0}" -lt 20 ]; then
  echo "[!] Node.js 20+ is required (detected Node $(node -v))."
  echo "    Please update from https://nodejs.org"
  read -r -p "Press Enter to close..." _
  exit 1
fi

if [ ! -f "node_modules/@modelcontextprotocol/sdk/package.json" ]; then
  echo ""
  echo "[1/2] First-time setup: installing MCP SDK dependency..."
  npm install --no-audit --no-fund || {
    echo "[!] npm install failed. Check your internet connection and retry."
    read -r -p "Press Enter to close..." _
    exit 1
  }
fi

export BRIDGE_SUPERVISED=1
OPEN_FLAG="--open"

while true; do
  echo ""
  echo "[2/2] Starting Gemini Local Bridge (Dashboard: http://127.0.0.1:8788)..."
  node launcher.mjs $OPEN_FLAG
  CODE=$?
  OPEN_FLAG=""
  if [ "$CODE" -eq 75 ]; then
    echo "[Supervisor] Reloading Gemini Local Bridge after dashboard restart..."
    continue
  fi
  exit "$CODE"
done
