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

# Optional off-site replication (no-op unless MEEKAS_RCLONE_REMOTE is set).
# Example: MEEKAS_RCLONE_REMOTE=r2-crypt:meekas-backups/prod
if [[ -n "${MEEKAS_RCLONE_REMOTE:-}" ]]; then
  if command -v rclone >/dev/null 2>&1; then
    rclone copy "$DEST" "$MEEKAS_RCLONE_REMOTE" --transfers=1 --quiet
    printf 'Uploaded %s to %s\n' "$(basename "$DEST")" "$MEEKAS_RCLONE_REMOTE"
  else
    echo "Warning: MEEKAS_RCLONE_REMOTE is set but rclone is not installed; skipping off-site copy." >&2
  fi
fi
