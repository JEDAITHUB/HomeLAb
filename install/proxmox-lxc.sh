#!/usr/bin/env bash
# Creates an unprivileged Debian LXC on a Proxmox VE node and installs HomeLab in it.
# Run it as root in the Proxmox node's shell. Every setting can be overridden:
#   REPO_URL=https://github.com/you/homelab.git CTID=150 MEMORY=4096 bash proxmox-lxc.sh
set -Eeuo pipefail

REPO_URL="${REPO_URL:-https://github.com/OWNER/homelab.git}"
REPO_REF="${REPO_REF:-}"            # tag or branch; empty = latest tag, else the default branch
CTID="${CTID:-}"                    # empty = next free ID
CT_HOSTNAME="${CT_HOSTNAME:-homelab}"
CORES="${CORES:-2}"
MEMORY="${MEMORY:-3072}"            # MB; the build needs about 2 GB
SWAP="${SWAP:-1024}"
DISK="${DISK:-10}"                  # GB
STORAGE="${STORAGE:-local-lvm}"     # where the container disk goes
TEMPLATE_STORAGE="${TEMPLATE_STORAGE:-local}"
BRIDGE="${BRIDGE:-vmbr0}"
VLAN="${VLAN:-}"
IP="${IP:-dhcp}"                    # dhcp, or 192.168.1.50/24
GATEWAY="${GATEWAY:-}"              # needed with a static IP
APP_PORT="${APP_PORT:-3000}"

say() { printf '\n\033[1;34m==>\033[0m %s\n' "$*"; }
die() { printf '\n\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "Run this as root on the Proxmox node."
command -v pct >/dev/null && command -v pveam >/dev/null || die "This isn't a Proxmox VE node (pct not found)."
[[ "$REPO_URL" != *"/OWNER/"* ]] || die "Set REPO_URL to your repository, for example: REPO_URL=https://github.com/you/homelab.git"
[[ "$REPO_URL" =~ ^https://[A-Za-z0-9._/-]+$ ]] || die "REPO_URL must be a plain https:// address."
[[ -z "$REPO_REF" || "$REPO_REF" =~ ^[A-Za-z0-9._/-]+$ ]] || die "REPO_REF contains unexpected characters."
[[ "$APP_PORT" =~ ^[0-9]+$ ]] || die "APP_PORT must be a number."
[[ "$IP" == "dhcp" || -n "$GATEWAY" ]] || die "Set GATEWAY when you use a static IP."
CTID="${CTID:-$(pvesh get /cluster/nextid)}"
[[ "$CTID" =~ ^[0-9]+$ ]] || die "CTID must be a number."
if pct status "$CTID" &>/dev/null || qm status "$CTID" &>/dev/null; then die "ID $CTID is already in use."; fi

say "Finding a Debian template"
pveam update >/dev/null
TEMPLATE="$(pveam available --section system | awk '{print $2}' | grep -E '^debian-1[23]-standard_.*_amd64\.tar\.' | sort -V | tail -n1)"
[[ -n "$TEMPLATE" ]] || die "No Debian template found."
pveam list "$TEMPLATE_STORAGE" | grep -qF "$TEMPLATE" || pveam download "$TEMPLATE_STORAGE" "$TEMPLATE"

NET="name=eth0,bridge=$BRIDGE,ip=$IP"
[[ -z "$GATEWAY" ]] || NET+=",gw=$GATEWAY"
[[ -z "$VLAN" ]] || NET+=",tag=$VLAN"

say "Creating container $CTID ($CORES cores, $MEMORY MB RAM, $DISK GB disk)"
pct create "$CTID" "$TEMPLATE_STORAGE:vztmpl/$TEMPLATE" \
  --hostname "$CT_HOSTNAME" --unprivileged 1 --features nesting=1 \
  --cores "$CORES" --memory "$MEMORY" --swap "$SWAP" --rootfs "$STORAGE:$DISK" \
  --net0 "$NET" --onboot 1 --description "HomeLab network and server command center"
trap 'printf "\nInstall failed. Container %s was kept so you can look inside: pct enter %s\nRemove it with: pct stop %s; pct destroy %s\n" "$CTID" "$CTID" "$CTID" "$CTID" >&2' ERR
pct start "$CTID"

say "Waiting for the network"
online=""
for _ in $(seq 1 45); do
  if pct exec "$CTID" -- getent hosts deb.debian.org >/dev/null 2>&1; then online=1; break; fi
  sleep 2
done
[[ -n "$online" ]] || { echo "The container has no internet access. Check BRIDGE, VLAN and IP." >&2; false; }

SETUP_CODE="$(openssl rand -hex 6)"
say "Installing HomeLab (this takes a few minutes)"
pct exec "$CTID" -- env REPO_URL="$REPO_URL" REPO_REF="$REPO_REF" APP_PORT="$APP_PORT" SETUP_CODE="$SETUP_CODE" bash -Eeuo pipefail -c '
  export DEBIAN_FRONTEND=noninteractive LC_ALL=C
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends ca-certificates curl gnupg git openssl iputils-ping python3 make g++ sudo >/dev/null
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt-get update -qq
  apt-get install -y -qq nodejs >/dev/null

  useradd --system --create-home --home-dir /var/lib/homelab --shell /usr/sbin/nologin homelab
  install -d -o homelab -g homelab /opt/homelab
  install -d -o homelab -g homelab -m 0700 /var/lib/homelab/data
  cat > /etc/homelab.env <<ENV
HOST=0.0.0.0
PORT=$APP_PORT
DATA_DIR=/var/lib/homelab/data
TRUST_PROXY=false
APP_URL=
HOMELAB_SETUP_TOKEN=$SETUP_CODE
NEXT_TELEMETRY_DISABLED=1
ENV
  chown root:homelab /etc/homelab.env && chmod 0640 /etc/homelab.env

  as_app() { sudo -u homelab -H env DATA_DIR=/var/lib/homelab/data NEXT_TELEMETRY_DISABLED=1 "$@"; }
  as_app git clone --quiet "$REPO_URL" /opt/homelab
  cd /opt/homelab
  ref="$REPO_REF"
  [ -n "$ref" ] || ref="$(as_app git tag --sort=-v:refname | head -n1)"
  [ -z "$ref" ] || as_app git checkout --quiet "$ref"
  as_app npm ci --no-audit --no-fund
  as_app npm run build
  as_app npx prisma migrate deploy

  install -m 0644 install/homelab.service /etc/systemd/system/homelab.service
  systemctl daemon-reload
  systemctl enable --now homelab
  for _ in $(seq 1 30); do curl -fsS "http://127.0.0.1:$APP_PORT/api/health" >/dev/null 2>&1 && exit 0; sleep 1; done
  journalctl -u homelab -n 40 --no-pager
  exit 1
'
trap - ERR

ADDR="$(pct exec "$CTID" -- hostname -I | awk '{print $1}')"
cat <<DONE

HomeLab is running.

  Address:     http://$ADDR:$APP_PORT
  Setup code:  $SETUP_CODE   (asked once, when you create the first admin)
  Container:   $CTID   (open a shell: pct enter $CTID)
  Update:      pct exec $CTID -- /opt/homelab/scripts/update.sh

DONE
