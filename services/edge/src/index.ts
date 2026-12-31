// The Cloudflare half of alexkri.net's live API. It answers by itself when the
// OCI node is gone, and shares nothing with it but the visitor's browser.
import type { Evidence } from '../../../src/lib/evidence.ts';
import { ABSENT_MS, planFor } from './drills.ts';
import { classify } from './stats.ts';
import { PROBE_AGENT, Witness, type Hit } from './witness.ts';

export { Witness };

export interface Env {
  WITNESS: DurableObjectNamespace<Witness>;
  OCI_URL: string;
  /** Only the rehearsal sets this. Production derives it from infra/gcp/project.json. */
  GCP_URL?: string;
  DRILLS: string;
  VERSION: string;
  CF_ACCOUNT?: string;
  /** Secrets. Without them the costs are unknown, and the site says so. */
  CF_COSTS_TOKEN?: string;
  OCI_COSTS?: string;
  /** Secret. Starts the rebuild drill on GitHub. Without it, that drill is called off. */
  REBUILD_TOKEN?: string;
}

const HEADERS = {
  'Access-Control-Allow-Origin': '*', // public data, no credentials
  'Timing-Allow-Origin': '*',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: HEADERS });

export const turnAway = () => json({ error: 'switched off for a drill' }, 503);

const witness = (env: Env) => env.WITNESS.get(env.WITNESS.idFromName('witness'), { locationHint: 'weur' });

/** Asks the clock first, so that this costs nothing on any other day. */
async function absent(env: Env): Promise<boolean> {
  const { kind, at } = planFor(Date.now());
  const since = Date.now() - Date.parse(at);
  return kind === 'worker-gone' && since >= 0 && since < ABSENT_MS && witness(env).absent().then(Boolean, () => false);
}

let cached: { at: number; body: Evidence } | null = null;

export default {
  async fetch(request, env, ctx) {
    if (await absent(env)) return turnAway();
    const url = new URL(request.url);
    const colo = /^[A-Z]{3}$/.test(String(request.cf?.colo)) ? String(request.cf?.colo) : null;
    // Counting must never cost a visitor their answer.
    const drill = request.headers.get('User-Agent') === PROBE_AGENT; // the node, watching this Worker
    const count = (hit: Partial<Hit>) => drill || ctx.waitUntil(witness(env).hit({ colo, ms: null, probe: null, ...hit }).then(() => {}, () => {}));

    if (request.method !== 'GET') {
      count({});
      return json({ error: 'not found' }, 404);
    }
    switch (url.pathname) {
      case '/api/infra/live': {
        const ms = Number(url.searchParams.get('ms'));
        count({ ms: ms >= 1 && ms <= 10_000 ? ms : null });
        return json({ node: 'edge', colo, version: env.VERSION, timestamp: new Date().toISOString() });
      }
      case '/api/trace':
        count({});
        return json({ node: 'edge', region: 'cloudflare', version: env.VERSION, edgePop: colo, country: request.cf?.country ?? null, viaTunnel: false, timestamp: new Date().toISOString() });
      case '/api/evidence': {
        if (!cached || Date.now() - cached.at > 20_000) {
          try {
            cached = { at: Date.now(), body: await witness(env).evidence() };
          } catch {
            return json({ error: 'history is unavailable' }, 503);
          }
        }
        return json(cached.body);
      }
    }
    count({ probe: classify(url.pathname) });
    return json({ error: 'not found' }, 404);
  },

  async scheduled(_event, env) {
    await witness(env).tick();
  },
} satisfies ExportedHandler<Env>;
