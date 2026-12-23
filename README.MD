# alexkri.net

Static site at the edge, with a live control plane that is allowed to fail.

```
Browser ─ Cloudflare ─┬─ alexkri.net      → Pages (this repo's dist/)
                      └─ api.alexkri.net  → Tunnel ─┬─ node A (OCI, AD-1)
                                                    └─ node B (OCI, AD-2)
```

| Path | What it is |
|---|---|
| `src/` | Astro site, fully prerendered |
| `src/lib/evidence.ts` | Drill results on the home page: types, wording, predicted limits |
| `services/telemetry-api/` | Go API that runs on both nodes |
| `infra/node/` | What runs on a node: compose stack, self-update, nightly drill, evidence exchange |
| `infra/terraform/` | OCI, tunnel, vault. Runbook in [infra/README.md](infra/README.md) |

## Develop

```bash
npm ci
npm run dev      # drafts are visible here
npm run check && npm test && npm run build
```

To run every failure drill against two local nodes (Docker, jq and root; about 6 minutes):

```bash
sudo infra/node/test/rehearse.sh
```

With a live API next to the site:

```bash
docker compose -f infra/node/compose.yaml -f infra/node/compose.local.yaml up --build
PUBLIC_API_BASE=http://127.0.0.1:8080 npm run dev
```

## Cloudflare Pages settings

- Build command `npm run build`, output directory `dist`. Node comes from `.node-version`.
- `GITHUB_TOKEN` (optional, encrypted): shows the yearly commit count. A classic token with `read:user` is enough.
- `CLOUDFLARE_ANALYTICS_TOKEN` and `CLOUDFLARE_ZONE_ID` (optional, encrypted): add most requested pages, break-in attempts and weekly traffic to the home page, refreshed on each build. The token needs only Zone › Analytics › Read. Without them those cards show API data only, or stay hidden.
- `PUBLIC_API_BASE` (optional): defaults to `https://api.alexkri.net`. If you change it, update `connect-src` in `public/_headers` too.

## Writing

Posts live in `src/content/blog/`. `draft: true` hides one everywhere except `npm run dev`.

## License

MIT
