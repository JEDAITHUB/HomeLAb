# Security

HomeLab holds credentials for your network. Treat the machine it runs on accordingly.

**Don't put it on the open internet.** Reach it through a VPN such as WireGuard or Tailscale.

## How it's protected

- **Passwords** are hashed with Argon2. Sign-in is rate limited per account and per address. Two-factor codes can't be reused.
- **Sessions** use random tokens in `HttpOnly`, `SameSite=Lax` cookies, stored only as hashes. Changing a password signs out other sessions.
- **Roles** are checked on the server for every request: Viewers look, Operators also act, Super Admins also configure.
- **Credentials** are encrypted with AES-256-GCM, tied to the record they belong to, and never sent back to the browser. If an integration's address changes, its credential must be entered again, so it can't be sent to a new server unnoticed.
- **Cross-site requests** that change something are refused, and a content security policy limits what pages can load.
- **MCP** tokens are stored as hashes, can be limited by IP, and are read-only unless you allow more.
- **Audit log** records sign-ins, settings and every action, with who did it and from where.

## What to know

- **The encryption key sits beside the database** unless you set `HOMELAB_ENCRYPTION_KEY`. Encryption protects a leaked database file, not a compromised server.
- **The first visitor can create the admin account** unless `HOMELAB_SETUP_TOKEN` is set. The Proxmox installer sets one.
- **Plain HTTP can be read on the network.** Use HTTPS through a reverse proxy.
- **Super Admins can make HomeLab contact any address**, including internal ones, through integrations, webhooks and service checks. Give the role only to people you trust.
- **AI prompt injection**: hostnames, logs and domains come from devices you may not control, and could contain text aimed at an AI. The chat needs your click for every network change, so read the card before approving. MCP clients have no such card, so keep write tools off unless you need them.
- **Turning off certificate checks** for an integration means HomeLab can't tell the real device from an impostor. Only do it on a network you trust.
- **DNS history shows what people browse.** Tell the people you live with.

## Checklist

1. Create the admin account immediately and turn on two-factor sign-in.
2. Use HTTPS, and set `TRUST_PROXY=true` only when a proxy is really there.
3. Give integrations the least access that works ([how](INTEGRATIONS.md)).
4. Limit MCP tokens by IP.
5. Back up the data folder somewhere private.
6. Keep HomeLab updated.

## Reporting a vulnerability

Please don't open a public issue. Use **Security > Report a vulnerability** on the GitHub repository, with steps to reproduce it. Repository owners need to turn on private vulnerability reporting for that button to appear.
