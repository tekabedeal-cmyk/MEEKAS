#!/usr/bin/env sh
set -eu

cd "$(dirname "$0")"

HOST="${HOST:-0.0.0.0}"
PORT="${PORT:-8000}"
GEZI_AUTH_SECRET="${GEZI_AUTH_SECRET:-change-this-local-server-secret}"
export GEZI_AUTH_SECRET

if [ ! -x ".venv/bin/python" ]; then
    echo "Virtual environment not found."
    echo "Run ./setup-unix.sh first."
    exit 1
fi

echo "Starting MEEKA'S ERP local server..."
echo
echo "Open this on the server computer:"
echo "  http://127.0.0.1:${PORT}/index.html"
echo
echo "Open this on other devices on the same Wi-Fi/LAN:"
echo "  http://SERVER-IP:${PORT}/index.html"
echo
echo "Find SERVER-IP with:"
echo "  macOS:  ipconfig getifaddr en0"
echo "  Linux:  hostname -I"
echo
echo "Keep this terminal open while the system is in use."
echo

exec ".venv/bin/python" -m uvicorn backend.main:app --host "$HOST" --port "$PORT"
