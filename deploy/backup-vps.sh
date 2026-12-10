#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${MEEKAS_APP_DIR:-/opt/meekas/app}"
DATA_DIR="$APP_DIR/data"
BACKUP_DIR="${MEEKAS_BACKUP_DIR:-$APP_DIR/backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
SOURCE="$DATA_DIR/gezi.db"
DEST="$BACKUP_DIR/gezi-$STAMP.db"

mkdir -p "$BACKUP_DIR"
if [[ ! -f "$SOURCE" ]]; then
  echo "Database not found: $SOURCE" >&2
  exit 1
fi

# Python's SQLite online backup keeps the POS available while copying live data.
SOURCE="$SOURCE" DEST="$DEST" python3 - <<'PY'
import os, sqlite3
source, dest = os.environ["SOURCE"], os.environ["DEST"]
with sqlite3.connect(source) as src, sqlite3.connect(dest) as dst:
    src.backup(dst)
PY
chmod 600 "$DEST"
find "$BACKUP_DIR" -type f -name 'gezi-*.db' -mtime +14 -delete
printf 'Created %s (%s)\n' "$DEST" "$(du -h "$DEST" | awk '{print $1}')"
