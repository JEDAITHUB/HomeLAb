# Installation

Allow about 2 GB of memory for the build. Running it needs far less.

## Docker Compose

```bash
git clone https://github.com/JEDAITHUB/HomeLAb.git
cd HomeLAb
cp .env.example .env    # optional
docker compose up -d --build
docker compose logs -f homelab
```

Data lives in the `homelab-data` volume. Compose always stores it there, so `DATA_DIR`, `DATABASE_URL` and `HOST` in `.env` have no effect.

To also manage the containers on the same machine, see [Docker in INTEGRATIONS.md](INTEGRATIONS.md#docker).

**Update:** `./scripts/update.sh`

## Proxmox LXC

Run in the shell of the Proxmox node, as root:

```bash
curl -fsSLO https://raw.githubusercontent.com/JEDAITHUB/HomeLAb/main/install/proxmox-lxc.sh
less proxmox-lxc.sh
bash proxmox-lxc.sh
```

| Setting | Default | Notes |
|---|---|---|
| `REPO_URL` | this repository | Set it to install from a fork: its `https://` address |
| `REPO_REF` | latest tag | Tag or branch |
| `CTID` | next free | Container ID |
| `CT_HOSTNAME` | `homelab` | |
| `CORES`, `MEMORY`, `SWAP`, `DISK` | `2`, `3072`, `1024`, `10` | MB for memory and swap, GB for disk |
| `STORAGE` | `local-lvm` | Where the disk goes |
| `TEMPLATE_STORAGE` | `local` | Where templates are kept |
| `BRIDGE`, `VLAN` | `vmbr0`, none | |
| `IP`, `GATEWAY` | `dhcp`, none | For example `IP=192.168.1.50/24 GATEWAY=192.168.1.1` |
| `APP_PORT` | `3000` | |

The installer prints a setup code that you enter when you create the first admin.

- Version: **Settings > General**, with what changed in each one
- Settings: `/etc/homelab.env`, then `systemctl restart homelab`
- Data: `/var/lib/homelab/data`
- Logs: `journalctl -u homelab -f`
- **Update:** `pct exec <CTID> -- /opt/homelab/scripts/update.sh`. It backs up the data first and goes back to the old version if the new one doesn't start. The app is offline while it builds.

## Manual

Needs Node.js 22.12 or newer and Git.

```bash
git clone https://github.com/JEDAITHUB/HomeLAb.git
cd HomeLAb
npm ci
cp .env.example .env    # optional
npm run build
npm run db:migrate
npm start
```

For a systemd service, adapt [install/homelab.service](/install/homelab.service).

**Update:** stop the app, copy your data folder somewhere safe, then run `git pull`, `npm ci`, `npm run build` and `npm run db:migrate`, and start it again.

## Behind a reverse proxy

Set `TRUST_PROXY=true` so rate limits, the audit log and MCP allowlists see the real client address. Then make sure only the proxy can reach the app's own port. Otherwise anyone could send a false address.

HomeLab reads the last entry of `X-Forwarded-For`, so it supports one proxy in front of it. With two (such as a CDN plus your proxy), it sees the address of the outer one.

`APP_URL` is only needed if your proxy changes the `Host` header.

### Nginx Proxy Manager

Add a Proxy Host:

- **Domain:** your hostname, such as `homelab.example.com`
- **Scheme, IP, port:** `http`, the HomeLab server's address, `3000`
- **SSL:** pick a certificate and turn on *Force SSL*

The headers NPM sends by default are enough.

### Traefik

Put this in `docker-compose.override.yml` and set `TRUST_PROXY=true` in `.env`:

```yaml
services:
  homelab:
    ports: !reset []
    networks: [default, docker-api, proxy]
    labels:
      - traefik.enable=true
      - traefik.docker.network=proxy
      - traefik.http.routers.homelab.rule=Host(`homelab.example.com`)
      - traefik.http.routers.homelab.entrypoints=websecure
      - traefik.http.routers.homelab.tls=true
      - traefik.http.services.homelab.loadbalancer.server.port=3000
networks:
  proxy:
    external: true
```

## Backup and restore

Back up the whole data folder while the app is stopped. It holds `homelab.db` and `secret.key`. **Without the key, saved credentials can't be decrypted.** Anyone who has both files can read them, so store backups somewhere safe.

## Locked out?

- **Another Super Admin** can reset your password and two-factor sign-in in Settings > Users.
- **Too many attempts:** wait 15 minutes, or restart the app.
