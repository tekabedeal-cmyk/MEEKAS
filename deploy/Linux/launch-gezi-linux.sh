#!/usr/bin/env bash
set -e

PROJECT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$PROJECT_DIR"

mkdir -p logs

if [ ! -x ".venv/bin/python" ]; then
    ./setup-unix.sh
fi

if ! curl -fsS "http://127.0.0.1:8000/index.html" >/dev/null 2>&1; then
    GEZI_AUTH_SECRET="${GEZI_AUTH_SECRET:-change-this-local-server-secret}" \
        nohup ".venv/bin/python" -m uvicorn backend.main:app --host 0.0.0.0 --port 8000 \
        > "logs/gezi-server.log" 2>&1 &
fi

for attempt in {1..20}; do
    if curl -fsS "http://127.0.0.1:8000/index.html" >/dev/null 2>&1; then
        if command -v xdg-open >/dev/null 2>&1; then
            xdg-open "http://127.0.0.1:8000/index.html"
        else
            echo "Open http://127.0.0.1:8000/index.html in your browser."
        fi
        exit 0
    fi
    sleep 1
done

if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "http://127.0.0.1:8000/index.html"
else
    echo "Open http://127.0.0.1:8000/index.html in your browser."
fi
