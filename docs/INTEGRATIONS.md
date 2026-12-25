# Integrations

Add these in **Settings > Integrations**, press **Test connection**, then **Save**. Once one works, HomeLab offers to switch from demo data to your real network. You can also turn off **Demo data** in Settings > General.

Credentials are encrypted before they are stored and never shown again. Give HomeLab its own accounts with only the access described here. Menu names can differ between vendor versions.

## UniFi

HomeLab uses an API key against a UniFi OS console, such as a Dream Machine or Cloud Gateway. Self-hosted controllers without UniFi OS aren't supported.

1. Open your gateway directly at `https://<gateway-ip>`, not through unifi.ui.com. In UniFi Network, go to **Settings > Control Plane > Integrations** and create an API key. Keys made in Site Manager don't work here.
2. Address: `https://<gateway-ip>`. Site ID: `default`, unless you have several sites.
3. The console normally has a self-signed certificate, so turn off **Verify the TLS certificate** unless you installed your own.

The Security page shows the newest 100 security events and the newest 100 internet, device and power events from the last 7 days of UniFi's event log, or the alarm list on older versions. If neither can be read, the page says so. Threats UniFi already blocked are listed there, but only the most severe also raise an alert.

Threats are sorted into categories by the name of the rule that matched. Newer UniFi versions leave that name out of the event log, so HomeLab looks for it in the traffic flows. **Show all events** opens the full list. For each category, repeats from one device share one alert. After you acknowledge it, that alert stays quiet for a day unless the threat becomes critical. Threats marked "Unidentified threat" show what UniFi sent.

The key has the rights of the account that made it. HomeLab uses it to read devices, clients and alarms, and to block clients, cycle PoE and start a speed test when someone asks.

## Proxmox VE

On the node:

```bash
pveum user add homelab@pve
pveum role add HomeLab -privs "Sys.Audit VM.Audit Datastore.Audit"
pveum acl modify / -user homelab@pve -role HomeLab
pveum user token add homelab@pve dashboard --privsep 0
```

- Address: `https://<node-ip>:8006`. One node is enough for a whole cluster.
- Token ID: `homelab@pve!dashboard`. Token secret: the value printed by the last command.
- If you create the token in the web page instead, untick **Privilege Separation**. Otherwise the token has no rights of its own, and HomeLab sees only the names of your nodes.
- HomeLab reads each guest's network cards and storage from its configuration for the Proxmox map. It keeps nothing else from it.
- Last backups come from Proxmox's task history and backup logs, and the history charts from Proxmox's own measurements. Both need only `Sys.Audit` and `VM.Audit`.
- Disk usage inside a VM needs the QEMU guest agent, installed in the VM and turned on under its **Options**. On Proxmox 9 and later, HomeLab's role also needs `VM.GuestAgent.Audit`, on older versions `VM.Monitor`. Without it you see only the size of the disk. LXC containers need nothing extra.
- Proxmox's API doesn't report temperatures, so HomeLab can't show them.
- To allow start, stop and reboot, add `VM.PowerMgmt` to the role.
- Listing pending updates needs `Sys.Modify`, which can also change node settings. Leave it out if you don't want updates listed.

"Stop" asks the guest to shut down cleanly. It doesn't pull the plug.

## Docker

**Don't expose the Docker socket directly.** Anyone who can use it is root on that machine. Use a socket proxy that allows only certain calls.

**Same machine as HomeLab:** run `docker compose --profile docker up -d`, then add the address `http://docker-proxy:2375`.

**Another host:**

```yaml
services:
  docker-proxy:
    image: tecnativa/docker-socket-proxy:latest
    restart: unless-stopped
    environment:
      CONTAINERS: 1
      IMAGES: 1
      VOLUMES: 1
      DISTRIBUTION: 1
      ALLOW_START: 1
      ALLOW_STOP: 1
      ALLOW_RESTARTS: 1
      POST: 0
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    ports:
      - "192.168.1.20:2375:2375"   # this host's LAN address
```

The proxy has no password. Use a firewall rule so only HomeLab can reach port 2375. Ports published by Docker bypass `ufw`, so put the rule on your gateway or in the `DOCKER-USER` chain.

- `CONTAINERS: 1` also makes logs and container settings readable, and those can contain secrets.
- Pulling images from HomeLab needs `POST: 1`. That allows creating containers too, which is as good as root. It's safer to leave it off and update by hand.
- Remove the three `ALLOW_` lines for read-only access.

## AdGuard Home

Address, username and password of the web interface. This is an admin login, because AdGuard Home has no limited accounts. The query log must be on. Domains blocked from HomeLab become custom filtering rules.

## Pi-hole

Needs Pi-hole 6. Create an app password in its web interface settings and use it as the secret. Blocked domains go on the exact deny list.

## Notifications

**Settings > Notifications**. Add a channel, press **Test**, then tick which events it should get.

- **WhatsApp, `meta`**: Meta's Cloud API. You need a business phone number ID and an access token. Meta only delivers free-form messages to people who wrote to that number in the last 24 hours.
- **WhatsApp, `generic`**: for other gateways. Sends JSON to your URL.
- **Webhook**: `discord`, `slack`, `ntfy`, `gotify`, or plain `json`.

## AI assistant

**Settings > AI**. For Anthropic, OpenAI and Gemini, create an API key with the provider. For Ollama, use `http://<host>:11434/v1` and a model that supports tool calling.

Cloud providers receive your question and whatever the assistant looks up to answer it. That can include device names, addresses, visited domains and logs. The default Anthropic model, Claude Opus 5.6, requires 30-day data retention. Use Ollama to keep everything at home.
