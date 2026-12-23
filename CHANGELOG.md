# Changelog

What changed in each version, newest first. HomeLab shows its version and this list in Settings > General.

## 0.3.1 - 2026-12-23

- Gateway events are read from UniFi's newer event log. Recent UniFi versions no longer have the old alarm list.
- Threats that UniFi already blocked are listed, but only the most severe also raise an alert.
- New-device alerts read properly when the device has no IP address yet.

## 0.3.0 - 2026-12-23

- See which version is running, and what's new in it, in Settings > General.
- The update script says which version it updated from and to.
- MCP clients are told the real version.

## 0.2.0 - 2026-12-23

- The Security page and the AI tools say when the gateway's events couldn't be read, instead of showing an empty list.
- UniFi alarms are labelled by type. Only firewall alarms are called firewall.
- Connection errors explain what to do, such as turning off the certificate check for a self-signed certificate.
- New MCP tokens come with a ready-made command for Claude Code.
- Saving an integration in demo mode checks the connection, then offers to show your real network.

## 0.1.1 - 2026-12-23

- The Copy button for MCP tokens works on plain http addresses.

## 0.1.0 - 2026-12-23

- First version: dashboard, hardware topology, clients, security, servers, Docker, updates, memory, MCP server, AI chat and notifications.
- Installers for Docker Compose and Proxmox LXC.
