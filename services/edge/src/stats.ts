// Counting without keeping anything personal: a Cloudflare location, a duration,
// or the category of a request for something that was never here.
import knownProbes from '../../telemetry-api/probes.json' with { type: 'json' };
import type { LatencyRow } from '../../../src/lib/evidence.ts';

/** Upper bounds. Same buckets as latencyBucketsMs in services/telemetry-api/stats.go. */
export const BUCKETS = [5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300, 500, 1000, 2500];

export const slotFor = (ms: number): number => {
  const i = BUCKETS.findIndex((b) => ms <= b);
  return i < 0 ? BUCKETS.length : i;
};

export function quantile(q: number, slots: number[]): number | null {
  const total = slots.reduce((a, b) => a + b, 0);
  if (total === 0) return null;
  let seen = 0;
  for (let i = 0; i < BUCKETS.length; i++) {
    if (slots[i] > 0 && seen + slots[i] >= q * total) {
      const low = i > 0 ? BUCKETS[i - 1] : 0;
      return Math.round((low + ((BUCKETS[i] - low) * (q * total - seen)) / slots[i]) * 10) / 10;
    }
    seen += slots[i];
  }
  return BUCKETS.at(-1)!;
}

export function latencyRows(counts: { colo: string; slot: number; n: number }[]): LatencyRow[] {
  const byColo = new Map<string, number[]>();
  for (const { colo, slot, n } of counts) {
    if (!byColo.has(colo)) byColo.set(colo, new Array(BUCKETS.length + 1).fill(0));
    byColo.get(colo)![slot] += n;
  }
  return [...byColo]
    .map(([colo, slots]) => ({ colo, samples: slots.reduce((a, b) => a + b, 0), p50Ms: quantile(0.5, slots), p95Ms: quantile(0.95, slots) }))
    .sort((a, b) => b.samples - a.samples || a.colo.localeCompare(b.colo));
}

const KNOWN = new Map(knownProbes.map((p) => [p.path, p.category]));
// Same patterns, in the same order, as probePatterns in stats.go.
const PATTERNS: [string, RegExp][] = [
  ['secrets', /\.env|\.aws|credential|secret|\.pem|id_rsa|\.npmrc|config\.(json|ya?ml|php)/i],
  ['git', /\/\.(git|svn|hg)/i],
  ['wordpress', /\/wp-|\/wordpress|xmlrpc\.php/i],
  ['admin', /admin|login|phpmyadmin|manager\/html|\/actuator|\/console/i],
  ['backups', /\.(sql|bak|old|zip|tar|t?gz|7z)$/i],
  ['php', /\.php|\/cgi-bin/i],
];

/**
 * null for paths that browsers and crawlers ask for anyway. A path is only kept
 * if it is on our own list: a bot must not get to write on the site.
 */
export function classify(path: string): { category: string; path: string } | null {
  if (path === '/' || path === '/favicon.ico' || path === '/robots.txt') return null;
  const known = path.toLowerCase().replace(/\/$/, '');
  const category = KNOWN.get(known);
  if (category) return { category, path: known };
  return { category: PATTERNS.find(([, re]) => re.test(path))?.[0] ?? 'other', path: '' };
}
