#!/usr/bin/env bash
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
chmod +x "$SCRIPT_DIR/install-client-shortcut-unix.sh"
"$SCRIPT_DIR/install-client-shortcut-unix.sh"
