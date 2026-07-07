#!/usr/bin/env bash
set -e

LAUNCHER_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$LAUNCHER_DIR/../.." && pwd)"
SHORTCUT="$HOME/Desktop/MOKA GRAND.command"

chmod +x "$PROJECT_DIR/setup-unix.sh" "$PROJECT_DIR/start-server.sh" "$LAUNCHER_DIR/MOKA-GRAND-macOS.command"
ln -sf "$LAUNCHER_DIR/MOKA-GRAND-macOS.command" "$SHORTCUT"
chmod +x "$SHORTCUT"

echo "MOKA GRAND shortcut created on the Desktop."
