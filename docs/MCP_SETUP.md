# Connect an MCP client

HomeLab's MCP server is at `http://<homelab-address>:3000/api/mcp`. It uses Streamable HTTP with a bearer token.

## 1. Create a token

In **Settings > MCP**, name the token after the client, limit it to that computer's IP if you can, and copy it. It's shown once, along with a ready-made command for Claude Code.

A tool that changes something runs only if **both** are on:

1. the token has **Allow changes**
2. the tool's **Allowed to run** switch

MCP clients don't show HomeLab's approval card, so an allowed tool runs as soon as the client calls it. Leave these off unless you need them.

## 2. Add it to your client

Replace `YOUR_TOKEN` and the address. Use HTTPS if the traffic leaves your own network, because the token is sent with every request. Client settings change over time, so check the client's own documentation if an example doesn't work.

### Claude Code

```bash
claude mcp add --transport http homelab http://192.168.1.50:3000/api/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

This needs the `claude` command. Without it, and with Node.js installed, replace that word with `npx -y "@anthropic-ai/claude-code"` (in PowerShell, `npx.cmd`). Start a new session afterwards.

### Claude Desktop

This uses `mcp-remote`, a third-party bridge, and needs Node.js. In **Settings > Developer > Edit Config**:

```json
{
  "mcpServers": {
    "homelab": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://192.168.1.50:3000/api/mcp", "--allow-http", "--header", "Authorization:${AUTH}"],
      "env": { "AUTH": "Bearer YOUR_TOKEN" }
    }
  }
}
```

`--allow-http` isn't needed with HTTPS.

### Gemini CLI

`~/.gemini/settings.json`:

```json
{
  "mcpServers": {
    "homelab": {
      "httpUrl": "http://192.168.1.50:3000/api/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" }
    }
  }
}
```

### Cursor

`~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "homelab": {
      "url": "http://192.168.1.50:3000/api/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" }
    }
  }
}
```

### Anything else

Choose "Streamable HTTP" and add the header `Authorization: Bearer YOUR_TOKEN`. Services that connect from the cloud can only reach HomeLab if it's on the internet, which isn't recommended.

## Tools

| Tool | Does | Changes something |
|---|---|---|
| `get_network_topology` | Devices, parents and cables | |
| `get_switch_port_map` | What is on each port, with speed, PoE and errors | |
| `list_clients` | Connected devices, optionally only untrusted ones | |
| `get_client_traffic_and_sites` | One client's bandwidth and recent domains | |
| `list_intrusions_and_alerts` | Alerts and gateway events | |
| `list_proxmox_nodes_vms` | Nodes, VMs, LXCs and backups | |
| `list_docker_containers` | Hosts and containers | |
| `get_container_logs` | Latest log lines | |
| `check_pending_updates` | Available updates | |
| `search_memory` | Saved notes | |
| `save_memory` | Saves a note | yes |
| `block_client` | Blocks or unblocks a device | yes |
| `restart_vm_or_lxc` | Reboots, starts or stops a guest | yes |
| `restart_docker_container` | Restarts, starts or stops a container | yes |
| `cycle_port_poe` | Power-cycles a PoE port | yes |

## If it doesn't connect

- **401**: the token is wrong or revoked.
- **403**: the client's IP isn't on the token's list. Behind a proxy, check `TRUST_PROXY`.
- **405**: the client tried a GET. HomeLab has no event stream and works without one, so this is harmless.
- **429**: too many failed attempts from that address. Wait 15 minutes.
- **A tool is missing**: check its switches and the token's access.

Calls that change something are in **Settings > Audit log** under the token's name.
