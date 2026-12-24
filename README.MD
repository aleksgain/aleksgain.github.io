# alexkri.net

Static site at the edge, with live backends on three clouds that do not need each other. One of them breaks itself every night.

```
Browser ─┬─ Cloudflare ─┬─ alexkri.net       → Pages (this repo's dist/)
         │              ├─ edge.alexkri.net  → Worker + SQLite
         │              └─ api.alexkri.net   → Tunnel → one small VM (OCI)
         └─ only if both APIs are gone       → Cloud Run (Google)
```

| Path | What it is |
|---|---|
| `src/` | Astro site, fully prerendered |
| `src/lib/evidence.ts` | What both backends publish: types, wording, drill limits |
| `services/edge/` | The Worker: answers, checks the VM every minute, watches the drills, keeps the history |
| `services/telemetry-api/` | Go API that runs on the VM and on Cloud Run |
| `infra/node/` | What runs on the VM: compose stack, self-update, nightly drill |
| `infra/gcp/` | Cloud Run: one-time setup and deploy script. See [infra/README.md](infra/README.md#cloud-run) |
| `infra/terraform/` | OCI, tunnel, vault. Runbook in [infra/README.md](infra/README.md) |

## Develop

```bash
npm ci
npm run dev      # drafts are visible here
npm run check && npm test && npm run build
```

To run every failure drill for real, with the VM's stack in Docker and the Worker in `wrangler dev` (Docker, jq and root; about 9 minutes):

```bash
npm --prefix services/edge ci
sudo infra/node/test/rehearse.sh
```

With live backends next to the site:

```bash
docker compose -f infra/node/compose.yaml -f infra/node/compose.local.yaml up --build
npm --prefix services/edge run dev -- --var OCI_URL:http://127.0.0.1:8080 &
PUBLIC_API_BASE=http://127.0.0.1:8080 PUBLIC_EDGE_BASE=http://127.0.0.1:8787 npm run dev
```

## Cloudflare Pages settings

- Build command `npm run build`, output directory `dist`. Node comes from `.node-version`.
- `GITHUB_TOKEN` (optional, encrypted): shows the yearly commit count. A classic token with `read:user` is enough.
- `CLOUDFLARE_ANALYTICS_TOKEN` and `CLOUDFLARE_ZONE_ID` (optional, encrypted): add most requested pages, break-in attempts and weekly traffic to the home page, refreshed on each build. The token needs only Zone › Analytics › Read. Without them those cards show API data only, or stay hidden.
- `PUBLIC_API_BASE`, `PUBLIC_EDGE_BASE` and `PUBLIC_GCP_BASE` (optional): default to `https://api.alexkri.net`, `https://edge.alexkri.net` and the service in `infra/gcp/project.json`. If you change one, update `connect-src` in `public/_headers` too.

## Repository rules

`main` only takes pull requests whose checks pass. That, and every other GitHub setting, lives in [`.github/settings.sh`](.github/settings.sh); change it there and run it again.

## Writing

Posts live in `src/content/blog/`. `draft: true` hides one everywhere except `npm run dev`. A pull request from a `posts/` branch that only adds feed posts merges itself.

## License

MIT
