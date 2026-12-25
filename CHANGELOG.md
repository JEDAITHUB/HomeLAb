# Changelog

What changed in each version, newest first. HomeLab shows its version and this list in Settings > General.

## 0.7.1 - 2026-12-25

- The automatic tests on GitHub use current versions of GitHub's own steps, because Node 20 was retired there. The app itself is unchanged.

## 0.7.0 - 2026-12-25

- Servers is now called Proxmox and shows only Proxmox. It has four tabs: Overview, Storage, Replication and Backups.
- Overview lists every node, and every VM and container under its node, with bars for CPU, memory and disk, plus uptime, last backup, tags, network and disk activity.
- Search, filter by type, status, node or tag, and click a column to sort.
- Click a machine to see its details and charts for the last 1 hour, 12 hours, 24 hours or 7 days. Start, stop and reboot are there too.
- Last backups are found even when one backup job covers several machines. Before, only recent backups of a single machine were seen.
- Storage lists every storage once, with disk health and wear. Backups lists your jobs and the machines without a backup.
- Checks for other servers moved to Settings > Checks, and their results show on the Dashboard.

## 0.6.0 - 2026-12-25

- Topology has a switch at the top: Everything, UniFi or Proxmox. Your choice is remembered in that browser.
- New Proxmox map: every node with its VMs, containers, storage and disks, plus shared storage, network bridges, Docker hosts and checks. Point at anything to see what it's connected to.
- The Proxmox map can group by host or by role, search, hide names for screenshots, zoom, and point out what needs attention.
- VMs and containers show their IP address, live network and disk traffic, and which storage they use.
- With UniFi connected, HomeLab finds the switch port and link speed of each Proxmox node by itself, and no longer draws the same machine twice under Everything.
- When Proxmox sends only node names, the map says which permission is missing.

## 0.5.0 - 2026-12-23

- Threats get their real name and category from UniFi's traffic flows, because newer UniFi versions leave them out of the event log.
- The Security page shows only Threats by category. The full event list opens when you ask for it.
- A device that UniFi logs under several names is shown once, by its name in the client list.

## 0.4.1 - 2026-12-23

- Threats by category is at the top of the Security page, so a long list of alerts can't push it out of sight.
- The AI tools can see what UniFi sent for a threat that couldn't be identified.

## 0.4.0 - 2026-12-23

- Threats are sorted into categories, such as malware, scanning and file sharing, and grouped by device on the Security page.
- Repeats of one threat share one alert that keeps count, instead of an alert for each.
- Gateway events can be filtered by type, and have readable names.
- Acknowledged alerts are hidden until you ask for them.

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
