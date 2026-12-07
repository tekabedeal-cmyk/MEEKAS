#!/usr/bin/env bash
set -e

PROJECT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$PROJECT_DIR"

if command -v python3 >/dev/null 2>&1; then
    PYTHON_BIN="python3"
elif command -v python >/dev/null 2>&1; then
    PYTHON_BIN="python"
else
    echo "Python 3.11 or newer is required before installing MEEKA'S ERP."
    exit 1
fi

"$PYTHON_BIN" deploy/installer_wizard.py --platform linux --project-dir "$PROJECT_DIR"
