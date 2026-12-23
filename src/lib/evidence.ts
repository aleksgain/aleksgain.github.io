// Mirrors evidence in services/telemetry-api/evidence.go. Everything here was
// measured in production; null means nobody measured it.

export type NodeId = 'a' | 'b';
export type DrillKind = 'connector-kill' | 'api-crash' | 'bad-release';
export type Verdict = 'passed' | 'failed' | 'inconclusive' | 'skipped';

export interface Observation {
  intervalMs: number;
  probes: number;
  failed: number;
  longestGapSeconds: number;
  p50Ms: number | null;
  p95Ms: number | null;
  faultAtProbe: number;
  /** One character per probe: "a" or "b" answered, "x" failed, "!" served the broken release. */
  timeline: string;
}

export interface Drill {
  id: string;
  kind: DrillKind;
  victim: NodeId;
  verdict: Verdict;
  reason?: string;
  observation: Observation | null;
  victimBackSeconds: number | null;
}

export interface Release {
  node: NodeId;
  at: string;
  from?: string;
  to?: string;
  outcome: 'ok' | 'rolled_back' | 'failed';
  drill?: boolean;
  drainSeconds?: number;
  healthSeconds?: number;
}

export interface NodeSummary {
  node: NodeId;
  generatedAt: string;
  version: string;
  stale: boolean;
  hourlyRequests: number[] | null;
  tunnel: { connections: number; locations: string[]; rttMs: number | null } | null;
}

/** `path` is empty unless it is one of the well-known ones in probes.json. */
export interface ProbeCount {
  path: string;
  category: string;
  count: number;
}

export interface Evidence {
  generatedAt: string;
  nodes: NodeSummary[];
  nextDrill: { id: string; kind: DrillKind; victim: NodeId; at: string };
  drills: Drill[];
  releases: Release[];
  latency: { colo: string; samples: number; p50Ms: number | null; p95Ms: number | null }[];
  probes: ProbeCount[];
}

/** Longest outage each drill may cause. Same limits as maxGapSeconds in drill.go. */
export const PREDICTED_GAP: Record<DrillKind, number> = { 'connector-kill': 30, 'api-crash': 10, 'bad-release': 5 };

/** What was done to the node, as a sentence and as a short label. */
export const FAULT: Record<DrillKind, { did: (node: string) => string; next: (node: string) => string; label: string }> = {
  'connector-kill': { did: (n) => `I cut node ${n} off from Cloudflare`, next: (n) => `cut node ${n} off from Cloudflare`, label: 'Cut off' },
  'api-crash': { did: (n) => `I crashed the API on node ${n}`, next: (n) => `crash the API on node ${n}`, label: 'Crash' },
  'bad-release': { did: (n) => `I shipped node ${n} a broken release`, next: (n) => `ship node ${n} a broken release`, label: 'Bad release' },
};

/** One sentence on how the night went, from the measurements alone. */
export function outcome(d: Drill): string {
  const other = d.victim === 'a' ? 'B' : 'A';
  const o = d.observation;
  if (d.verdict === 'skipped') return `Called off: ${d.reason}.`;
  if (d.verdict === 'inconclusive' || !o) return `No verdict: ${d.reason ?? 'nothing was measured'}.`;
  if (d.verdict === 'failed') return `That did not go to plan: ${d.reason}.`;
  if (o.failed === 0) return `Not one request failed. Node ${other} covered.`;
  return `Node ${other} covered. ${o.failed} of ${o.probes} requests failed.`;
}

export interface Run {
  mark: string;
  start: number;
  length: number;
}

/** Collapses a timeline into runs of equal marks, so a strip needs few SVG nodes. */
export function runs(timeline: string): Run[] {
  const out: Run[] = [];
  for (let i = 0; i < timeline.length; i++) {
    const last = out.at(-1);
    if (last && last.mark === timeline[i]) last.length++;
    else out.push({ mark: timeline[i], start: i, length: 1 });
  }
  return out;
}
