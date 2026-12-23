#!/usr/bin/env bash
# Updates HomeLab to the latest release and restarts it.
#   scripts/update.sh          latest tag, or the current branch if there are no tags
#   scripts/update.sh v1.2.0   a specific tag or branch
# Works for the systemd install (run as root) and for Docker Compose.
set -Eeuo pipefail
cd "$(dirname "$(readlink -f "$0")")/.."
WANT="${1:-}"
say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nError: %s\n' "$*" >&2; exit 1; }
version_of() { as_app git show "$1:package.json" | sed -n 's/^  "version": "\(.*\)",$/\1/p'; }

SYSTEMD=""
[[ -f /etc/systemd/system/homelab.service ]] && SYSTEMD=1
if [[ -n "$SYSTEMD" ]]; then
  [[ $EUID -eq 0 ]] || die "Run this as root."
  set -a; . /etc/homelab.env; set +a
  as_app() { sudo -u homelab -H env DATA_DIR="$DATA_DIR" NEXT_TELEMETRY_DISABLED=1 "$@"; }
else
  command -v docker >/dev/null || die "No systemd service or Docker found. For a manual install, follow docs/INSTALLATION.md."
  as_app() { "$@"; }
fi

[[ -z "$(as_app git status --porcelain --untracked-files=no)" ]] || die "There are local changes in $PWD. Commit or undo them first."
say "Checking for a new version"
as_app git fetch --quiet --tags --prune origin
OLD="$(as_app git rev-parse HEAD)"
TARGET="${WANT:-$(as_app git tag --sort=-v:refname | head -n1)}"
if [[ -z "$TARGET" ]]; then
  BRANCH="$(as_app git symbolic-ref --quiet --short HEAD)" || die "Not on a branch and no releases exist. Name a version."
  TARGET="origin/$BRANCH"
elif as_app git rev-parse --verify --quiet "origin/$TARGET" >/dev/null; then
  TARGET="origin/$TARGET"
fi
NEW="$(as_app git rev-parse --verify "$TARGET^{commit}")" || die "Version $TARGET doesn't exist."
if [[ "$OLD" == "$NEW" ]]; then echo "Already up to date (version $(version_of "$OLD"))."; exit 0; fi
if [[ -z "$WANT" ]] && as_app git merge-base --is-ancestor "$NEW" "$OLD"; then echo "You already run something newer than the latest release."; exit 0; fi

CHANGE="from $(version_of "$OLD") to $(version_of "$NEW")"
say "Updating $CHANGE"

switch_to() { # keeps the branch checked out when following one
  if [[ "$TARGET" == origin/* && "$1" == "$NEW" ]]; then as_app git checkout --quiet -B "${TARGET#origin/}" "$TARGET"; else as_app git checkout --quiet "$1"; fi
}

if [[ -z "$SYSTEMD" ]]; then
  say "Rebuilding with Docker Compose"
  switch_to "$NEW"
  docker compose build || { as_app git checkout --quiet "$OLD"; die "The build failed. The old version is still running."; }
  docker compose up -d
  echo "Updated $CHANGE."
  exit 0
fi

build() { as_app npm ci --no-audit --no-fund && as_app npm run build && as_app npx prisma migrate deploy; }
healthy() { for _ in $(seq 1 30); do curl -fsS "http://127.0.0.1:${PORT:-3000}/api/health" >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }

say "Stopping HomeLab and backing up its data"
systemctl stop homelab
BACKUP="/var/lib/homelab/backups/$(date +%Y%m%d-%H%M%S)"
install -d -m 0700 "$BACKUP"
cp -a "$DATA_DIR/." "$BACKUP/"

say "Installing"
if switch_to "$NEW" && build && install -m 0644 install/homelab.service /etc/systemd/system/homelab.service && systemctl daemon-reload && systemctl start homelab && healthy; then
  echo "Updated $CHANGE. Backup of the old data: $BACKUP"
  exit 0
fi

say "The update failed. Going back to the previous version."
systemctl stop homelab || true
switch_to "$OLD"
# Restore only the database files; everything else in DATA_DIR is unchanged by an update.
rm -f "$DATA_DIR"/homelab.db "$DATA_DIR"/homelab.db-wal "$DATA_DIR"/homelab.db-shm "$DATA_DIR"/homelab.db-journal
cp -a "$BACKUP"/homelab.db* "$DATA_DIR/"
build && systemctl start homelab && healthy && die "Update failed, but the previous version is running again. See the output above."
die "Update failed and the previous version didn't start. Your data is safe in $BACKUP. Check: journalctl -u homelab"
