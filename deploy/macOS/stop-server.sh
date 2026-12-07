#!/usr/bin/env sh
set -eu

if command -v lsof >/dev/null 2>&1; then
    PIDS="$(lsof -ti tcp:8000 || true)"
    if [ -n "$PIDS" ]; then
        kill $PIDS
        echo "MEEKA'S ERP server stopped."
        exit 0
    fi
fi

if command -v fuser >/dev/null 2>&1; then
    fuser -k 8000/tcp >/dev/null 2>&1 || true
    echo "MEEKA'S ERP server stopped."
    exit 0
fi

echo "Could not find a supported tool to stop port 8000."
