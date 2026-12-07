#!/usr/bin/env sh
set -eu

cd "$(dirname "$0")"

echo "Setting up MEEKA'S ERP for macOS/Linux..."

if command -v python3 >/dev/null 2>&1; then
    PYTHON_BIN="python3"
elif command -v python >/dev/null 2>&1; then
    PYTHON_BIN="python"
else
    echo "Python 3.11 or newer is required."
    exit 1
fi

"$PYTHON_BIN" -m venv .venv

if [ ! -x ".venv/bin/python" ]; then
    echo "Could not create the Python virtual environment."
    exit 1
fi

".venv/bin/python" -m pip install --upgrade pip
".venv/bin/python" -m pip install -r requirements.txt

echo
echo "Setup complete. Run ./start-server.sh on the server computer."
