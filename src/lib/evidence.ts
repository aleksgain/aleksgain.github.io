// The evidence both backends publish. The Worker (services/edge) imports these
// types; services/telemetry-api/evidence.go mirrors them. Everything here was
// measured in production; null means nobody measured it.

import type { Costs } from './costs.ts';

export type Backend = 'edge' | 'oci' | 'gcp';
export type DrillKind =
  | 'connector-kill'
  | 'api-crash'
  | 'bad-release'
  | 'reboot'
  | 'disk-full'
  | 'slow'
  | 'registry-gone'
  | 'worker-gone'
  | 'rebuild';
export type Verdict = 'passed' | 'failed' | 'inconclusive' | 'skipped';

export interface Observation {
  intervalMs: number;
  probes: number;
  failed: number;
  longestGapSeconds: number;
  p50Ms: number | null;
  p95Ms: number | null;
  faultAtProbe: number;
  /** One character per probe: "o" answered, "x" failed, "!" served the broken release, "?" not sent. */
  timeline: string;
  /** Only if it was still gone when the watch ended: how long until it answered again. */
  restoredAfterSeconds?: number;
}

export interface Drill {
  id: string;
  kind: DrillKind;
  verdict: Verdict;
  reason?: string;
  observation: Observation | null;
}

export interface DrillPlan {
  id: string;
  kind: DrillKind;
  at: string;
}

/** One line of events.jsonl on the node. */
export interface NodeEvent {
  type: 'release' | 'drill';
  at: string;
  id?: string;
  kind?: DrillKind;
  outcome: 'ok' | 'rolled_back' | 'failed' | 'ran' | 'skipped';
  reason?: string;
  from?: string;
  to?: string;
  drill?: boolean;
  drainSeconds?: number;
  healthSeconds?: number;
  /** Only for `worker-gone`: what the node saw of the Worker, one mark per second. */
  timeline?: string;
  faultAtProbe?: number;
}

export interface BackendSummary {
  /** null until somebody checked. */
  up: boolean | null;
  since: string | null;
  version: string | null;
  /** Last 24 hours, oldest first. */
  hourlyRequests: number[] | null;
  tunnel?: { connections: number; locations: string[]; rttMs: number | null } | null;
}

/** `path` is empty unless it is one of the well-known ones in probes.json. */
export interface ProbeCount {
  path: string;
  category: string;
  count: number;
}

export interface LatencyRow {
  colo: string;
  samples: number;
  p50Ms: number | null;
  p95Ms: number | null;
}

export interface Evidence {
  generatedAt: string;
  /** Who compiled this. Only the Worker sees both sides and judges drills. */
  source: Backend;
  backends: Partial<Record<Backend, BackendSummary>>;
  drillsEnabled: boolean | null;
  /** The drill being watched right now. */
  watching: string | null;
  nextDrill: DrillPlan;
  drills: Drill[];
  releases: NodeEvent[];
  latency: Partial<Record<Backend, LatencyRow[]>>;
  probes: ProbeCount[];
  /** Only the Worker asks the providers. */
  costs?: Costs;
}

/** How long the target may stay away, in seconds. The Worker judges against this. */
export const LIMIT_SECONDS: Record<DrillKind, number> = {
  'connector-kill': 120,
  'api-crash': 20,
  'bad-release': 180,
  reboot: 240,
  'disk-full': 5,
  slow: 120,
  'registry-gone': 5,
  'worker-gone': 150,
  rebuild: 1800,
};

/** What was done, as a sentence and as a short label. */
export const FAULT: Record<DrillKind, { did: string; next: string; label: string }> = {
  'connector-kill': { did: 'I cut the server off from Cloudflare', next: 'cut the server off from Cloudflare', label: 'Cut off' },
  'api-crash': { did: 'I crashed the API on the server', next: 'crash the API on the server', label: 'Crash' },
  'bad-release': { did: 'I shipped the server a broken release', next: 'ship the server a broken release', label: 'Bad release' },
  reboot: { did: 'I rebooted the whole server', next: 'reboot the whole server', label: 'Reboot' },
  'disk-full': { did: 'I filled the server’s disk to the last byte', next: 'fill the server’s disk to the last byte', label: 'Full disk' },
  slow: { did: 'I froze the API, five seconds at a time', next: 'freeze the API, five seconds at a time', label: 'Too slow' },
  'registry-gone': { did: 'I made the server update with its image registry out of reach', next: 'make the server update with its image registry out of reach', label: 'No registry' },
  'worker-gone': { did: 'I switched the Worker off', next: 'switch the Worker off', label: 'Worker off' },
  rebuild: { did: 'I deleted the server and ordered a new one', next: 'delete the server and order a new one', label: 'Rebuild' },
};

/** Which backend the drill takes away. */
export const target = (kind: DrillKind): Backend => (kind === 'worker-gone' ? 'edge' : 'oci');

/** Seconds as a person would say them. */
export function span(seconds: number): string {
  if (seconds < 300) return `${seconds} s`;
  const min = Math.round(seconds / 60);
  return min < 120 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** In full, also when it outlasted the watch. */
export const goneFor = (o: Observation) => o.restoredAfterSeconds ?? o.longestGapSeconds;

/** One sentence on how the night went, from the measurements alone. */
export function outcome(d: Drill): string {
  const o = d.observation;
  if (d.verdict === 'skipped') return `Called off: ${d.reason}.`;
  if (d.verdict === 'inconclusive' || !o) return `No verdict: ${d.reason ?? 'nothing was measured'}.`;
  if (d.verdict === 'failed') {
    return `That did not go to plan: ${d.reason}.${o.restoredAfterSeconds ? ` It took ${span(o.restoredAfterSeconds)} to get it back.` : ''}`;
  }
  if (o.failed === 0) {
    return d.kind === 'api-crash' ? 'It was back before the next check. Nobody could have noticed.' : 'It never missed a check. Nobody could have noticed.';
  }
  const gone = span(o.longestGapSeconds);
  if (d.kind === 'worker-gone') return `It was gone for ${gone}. The server answered in its place and kept watch.`;
  if (d.kind === 'slow') return `${o.failed} checks got no answer within a second. It caught up by itself as soon as I let go.`;
  if (d.kind === 'rebuild') return `The new one was serving after ${gone}. The Worker was up the whole time, watching.`;
  return `It was gone for ${gone} and came back by itself. The Worker was up the whole time, watching.`;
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
