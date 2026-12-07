#!/usr/bin/env bash
set -e

LAUNCHER_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$LAUNCHER_DIR/../.." && pwd)"
SHORTCUT="$HOME/Desktop/MEEKA'S ERP.command"

chmod +x "$PROJECT_DIR/setup-unix.sh" "$PROJECT_DIR/start-server.sh" "$LAUNCHER_DIR/MEEKAS-ERP-macOS.command"
ln -sf "$LAUNCHER_DIR/MEEKAS-ERP-macOS.command" "$SHORTCUT"
chmod +x "$SHORTCUT"

echo "MEEKA'S ERP shortcut created on the Desktop."
