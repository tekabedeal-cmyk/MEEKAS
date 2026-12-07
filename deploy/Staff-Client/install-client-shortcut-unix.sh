#!/usr/bin/env bash
set -e

read -r -p "Enter the server computer IP address, for example 192.168.1.25: " SERVER_IP

if [ -z "$SERVER_IP" ]; then
    echo "Server IP is required."
    exit 1
fi

URL="http://${SERVER_IP}:8000/index.html"
DESKTOP_DIR="$HOME/Desktop"
mkdir -p "$DESKTOP_DIR"

if [ "$(uname -s)" = "Darwin" ]; then
    SHORTCUT="$DESKTOP_DIR/MEEKA'S ERP.command"
    cat > "$SHORTCUT" <<EOF
#!/usr/bin/env bash
open "$URL"
EOF
    chmod +x "$SHORTCUT"
else
    SHORTCUT="$DESKTOP_DIR/meekas-erp.desktop"
    cat > "$SHORTCUT" <<EOF
[Desktop Entry]
Type=Application
Name=MEEKA'S ERP
Comment=Open MEEKA'S ERP from the local server
Exec=xdg-open $URL
Terminal=false
Categories=Office;
EOF
    chmod +x "$SHORTCUT"
fi

echo "MEEKA'S ERP client shortcut created on the Desktop."
