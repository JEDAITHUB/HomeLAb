# HomeLab

A self-hosted command center for your home network and servers: UniFi, Proxmox, Docker and DNS filtering in one place, with an animated hardware map, alerts, a built-in MCP server and an AI assistant that asks before it changes anything.

It starts with a simulated home lab, so you can try every screen before connecting real equipment.

> **Status: early.** The integrations are tested against small stand-in APIs, not yet across real firmware versions. See [What doesn't work yet](#what-doesnt-work-yet).

| Dashboard | Topology | Rack view |
|---|---|---|
| _screenshot: `docs/images/dashboard.png`_ | _screenshot: `docs/images/topology.png`_ | _screenshot: `docs/images/rack.png`_ |

## Features

- **Dashboard**: gateway status, live throughput, history for an hour to a month, top clients and domains, Wi-Fi health, alerts and updates.
- **Topology**: hardware drawn port by port, with cables that move faster as traffic rises. Color by speed, PoE, VLAN or health. Hierarchy, rack with patch panel, or a canvas you arrange yourself. A separate Proxmox map shows nodes, guests, storage and what each one is connected to. Wallboard mode for a TV.
- **Ports**: speed, PoE draw, VLANs, errors, connected device and live traffic. Cycle PoE, label ports, record patch panel runs.
- **Security**: new-device detection, known-device list, IDS and firewall events, duplicate-IP (ARP spoofing) warnings, one-click block.
- **Proxmox**: every node, VM and LXC with live usage, history charts, storage, disk health, replication and backups.
- **Docker and checks**: several Docker hosts with logs and controls; ping, web and TCP checks for everything else.
- **Updates**: Proxmox packages, Docker images and UniFi firmware, sorted by severity. Mark as reviewed or mute a version.
- **MCP server** at `/api/mcp` with scoped tokens, IP allowlists and a switch per tool.
- **AI assistant**: Anthropic, OpenAI, Gemini, or Ollama for fully local use. Network changes need a click on an approval card.
- **Notifications**: WhatsApp and webhooks (Discord, Slack, ntfy, Gotify, JSON), routed per event, with mute windows.
- **Accounts**: Super Admin, Operator and Viewer roles, Argon2 passwords, optional two-factor sign-in, audit log.

## Quick start

### Docker Compose

```bash
git clone https://github.com/JEDAITHUB/HomeLAb.git
cd HomeLAb
docker compose up -d --build
```

Open `http://<server-ip>:3000` and create the admin account right away: until you do, anyone who can reach the page can. To require a code, set `HOMELAB_SETUP_TOKEN` in `.env` first.

### Proxmox LXC

In the Proxmox node's shell, download the installer, read it, then run it:

```bash
curl -fsSLO https://raw.githubusercontent.com/JEDAITHUB/HomeLAb/main/install/proxmox-lxc.sh
less proxmox-lxc.sh
bash proxmox-lxc.sh
```

It creates an unprivileged Debian container, installs HomeLab as a systemd service, and prints the address and a one-time setup code.

More options, including a manual install and reverse proxies: [docs/INSTALLATION.md](docs/INSTALLATION.md).

## Architecture

```mermaid
flowchart LR
  subgraph Users["People and agents"]
    B[Browser]
    M[MCP clients]
  end
  subgraph App["HomeLab"]
    S["server.mjs<br/>trusted client address"]
    W[Next.js pages and API]
    P["/api/mcp"]
    T[Tool registry]
    A[Actions and audit log]
    C[Collector]
    N[Notifications]
    D[("SQLite<br/>encrypted secrets, memory")]
  end
  subgraph Net["Your network"]
    U[UniFi]
    X[Proxmox VE]
    K[Docker socket proxy]
    G[AdGuard Home or Pi-hole]
  end
  L[AI provider or Ollama]
  B --> S
  M --> S
  S --> W
  S --> P
  P --> T
  W --> T
  W --> A
  T --> A
  W <--> L
  C --> U & X & K & G
  A --> U & X & K & G
  C --> D
  C --> N
  W --> D
```

## Configuration

Integrations, AI keys and notifications are set up in the web interface. The environment only covers how the app runs, and every variable is optional.

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `0.0.0.0` | Address to listen on (not used by Compose) |
| `PORT` | `3000` | Port. With Compose, the port on the host |
| `APP_URL` | empty | Public URL. Needed only if a proxy rewrites the `Host` header |
| `TRUST_PROXY` | `false` | Set to `true` only behind a reverse proxy you control |
| `DATA_DIR` | `./data` | Database and encryption key (not used by Compose) |
| `DATABASE_URL` | empty | Different SQLite location, such as `file:/srv/homelab.db` (not used by Compose) |
| `HOMELAB_ENCRYPTION_KEY` | generated | 32-byte key, base64 or hex |
| `HOMELAB_SETUP_TOKEN` | empty | Code required to create the first admin |

## What doesn't work yet

- **Real hardware**: disabling a port, locking a MAC and installing OS, UniFi or app updates only work in the demo. On real equipment HomeLab says so and does nothing.
- **Docker updates** pull the new image. Recreate the container yourself (`docker compose up -d`).
- **UniFi**: API key sign-in only, and no per-app traffic totals. Port scans and rogue devices are reported only if UniFi raises an alarm.
- **Links to servers**: HomeLab finds the switch port of a Proxmox node when UniFi lists the node as a wired client. For other servers, add the cable by hand on the Topology page.
- **Proxmox map**: roles such as "Media" are guessed from names.
- **Proxmox** doesn't report temperatures through its API.
- **Other servers**: reachability checks only. No agent, SSH or package checks.
- **Database**: SQLite only. The shipped migrations and memory search don't run on PostgreSQL. Memory search is full-text; vector search is not implemented.

## Documentation

[Installation](docs/INSTALLATION.md) | [Integrations](docs/INTEGRATIONS.md) | [MCP clients](docs/MCP_SETUP.md) | [Security](docs/SECURITY.md) | [Changelog](CHANGELOG.md) | [Contributing](CONTRIBUTING.md)

## License

[MIT](LICENSE). Not affiliated with Ubiquiti, Proxmox, Docker or any other vendor named here.
