# Contributing

## Set up

You need Node.js 22.12 or newer.

```bash
npm ci
npx prisma generate
npm run db:migrate
npm run dev
```

The app opens on `http://localhost:3000` with demo data, so you don't need any hardware.

## Before you open a pull request

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run test:smoke
```

The smoke test starts the production build on a random local port with a temporary database. It never touches `./data`.

Every change that people will notice also needs a new version: update it in `package.json` and `package-lock.json` (`npm version 1.2.3 --no-git-tag-version`) and add a matching entry at the top of `CHANGELOG.md`. The app shows those lines as plain text, so leave out Markdown. The unit tests check that the versions match.

Once a git tag exists, `scripts/update.sh` and the Proxmox installer follow the newest tag instead of `main`.

## Where things are

| Path | What it does |
|---|---|
| `server.mjs` | HTTP server; sets the trusted client address |
| `src/lib/collector.ts` | Polls integrations, stores metrics, raises alerts |
| `src/lib/integrations.ts` | UniFi, Proxmox, Docker, AdGuard Home and Pi-hole clients |
| `src/lib/actions.ts` | The only place that changes anything on the network |
| `src/lib/tools.ts` | Tools shared by the MCP server and the assistant |
| `src/lib/notify.ts` | Notification channels |
| `src/lib/demo.ts` | The simulated lab |
| `src/components/topology/` | Hardware drawings, cables and layouts |

## Common changes

- **New integration**: write a collector that returns part of a `Snapshot`, add it to `collectors`, `INTEGRATION_TYPES` and `testConnection`, then add its form to `TYPES` in `settings-view.tsx`.
- **New notification channel**: add an entry to `PLUGINS`. The form builds itself.
- **New tool**: add it to `TOOLS`. Anything that changes the network must be `kind: "write"` and go through `runAction`, so it gets approval and an audit entry.
- **Schema change**: edit `prisma/schema.prisma` and run `npx prisma migrate dev --name what-changed`. Never edit a migration that has been released.

## Rules

- No real domains, addresses, MACs or credentials in code, tests or screenshots.
- Don't log secrets or return them from an API.
- Report security problems privately, as described in [docs/SECURITY.md](docs/SECURITY.md).
