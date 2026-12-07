#!/usr/bin/env bash
set -e

LAUNCHER_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$LAUNCHER_DIR/../.." && pwd)"
DESKTOP_DIR="$HOME/Desktop"
APPLICATIONS_DIR="$HOME/.local/share/applications"
DESKTOP_FILE="$DESKTOP_DIR/meekas-erp.desktop"
APPLICATION_FILE="$APPLICATIONS_DIR/meekas-erp.desktop"

mkdir -p "$DESKTOP_DIR" "$APPLICATIONS_DIR"
chmod +x "$PROJECT_DIR/setup-unix.sh" "$PROJECT_DIR/start-server.sh" "$LAUNCHER_DIR/launch-gezi-linux.sh"

cat > "$APPLICATION_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=MEEKA'S ERP
Comment=Open MEEKA'S ERP Restaurant ERP
Exec=$LAUNCHER_DIR/launch-gezi-linux.sh
Path=$PROJECT_DIR
Terminal=false
Categories=Office;
EOF

cp "$APPLICATION_FILE" "$DESKTOP_FILE"
chmod +x "$APPLICATION_FILE" "$DESKTOP_FILE"

echo "MEEKA'S ERP launcher created on the Desktop and application menu."
