// Pure drill logic: tonight's plan, and the verdict on what was seen.
import { LIMIT_SECONDS, span, type Drill, type DrillKind, type DrillPlan, type NodeEvent, type Observation } from '../../../src/lib/evidence.ts';

const DAY = 86_400_000;
const KINDS: DrillKind[] = ['connector-kill', 'api-crash', 'bad-release', 'reboot', 'disk-full', 'slow', 'registry-gone', 'worker-gone', 'rebuild'];

export const LEAD_MS = 45_000;
/** How long the Worker turns everybody away in a `worker-gone` drill. */
export const ABSENT_MS = 2 * 60_000;
export const watchMs = (kind: DrillKind) => (kind === 'rebuild' ? 60 : 5) * 60_000;
export const intervalMs = (kind: DrillKind) => (kind === 'rebuild' ? 10_000 : 1000);

/** FNV-1a with a final mix, without which every round had the same order. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Shuffled, but the same for everybody who knows the date, so the node, the
 * Worker and CI need not talk. Each round has every kind once.
 */
function kindFor(day: number): DrillKind {
  const round = Math.floor(day / KINDS.length);
  const order = KINDS.map((kind) => ({ kind, h: hash(`${round} ${kind}`) })).sort((a, b) => a.h - b.h);
  return order[day % KINDS.length].kind;
}

/** 02:20 UTC, clear of the hourly update at :05. Must match planFor in drill.go. */
export function planFor(now: number): DrillPlan {
  const day = Math.floor(now / DAY);
  const at = new Date(day * DAY + (2 * 60 + 20) * 60_000).toISOString().replace('.000', '');
  return { id: at.slice(0, 10), kind: kindFor(day), at };
}

export function nextPlan(now: number): DrillPlan {
  const today = planFor(now);
  return Date.parse(today.at) > now ? today : planFor(now + DAY);
}

export interface Mark {
  mark: 'o' | 'x' | '!' | '?';
  ms?: number;
}

export function summarise(marks: Mark[], faultAtProbe: number, interval = 1000): Observation {
  const timeline = marks.map((m) => m.mark).join('');
  const sorted = marks.flatMap((m) => (m.ms === undefined ? [] : [m.ms])).sort((a, b) => a - b);
  const pick = (q: number) => (sorted.length ? Math.round(sorted[Math.floor((sorted.length - 1) * q)] * 10) / 10 : null);
  const gaps = timeline.match(/x[x?]*/g) ?? [];
  return {
    intervalMs: interval,
    probes: marks.filter((m) => m.mark !== '?').length,
    failed: marks.filter((m) => m.mark === 'x').length,
    longestGapSeconds: (Math.max(0, ...gaps.map((g) => g.replace(/\?+$/, '').length)) * interval) / 1000,
    p50Ms: pick(0.5),
    p95Ms: pick(0.95),
    faultAtProbe: Math.max(0, faultAtProbe),
    timeline,
  };
}

const QUIET = 5; // seconds a backend may miss without anybody calling it an outage
const MUST_SHOW: DrillKind[] = ['connector-kill', 'reboot', 'slow', 'worker-gone', 'rebuild'];

function judge(d: Drill, rolledBack: boolean): Pick<Drill, 'verdict' | 'reason'> {
  const o = d.observation!;
  const [target, watcher] = d.kind === 'worker-gone' ? ['the Worker', 'the server'] : ['the server', 'the Worker'];
  const before = o.timeline.slice(0, o.faultAtProbe);
  const after = o.timeline.slice(o.faultAtProbe);
  if (!before.includes('o') || !after || (o.timeline.match(/\?/g)?.length ?? 0) > o.timeline.length / 10) {
    return { verdict: 'inconclusive', reason: `${watcher} missed too much of it` };
  }
  if (before.includes('x')) return { verdict: 'inconclusive', reason: `${target} was already failing before the fault` };
  if (o.timeline.includes('!')) return { verdict: 'failed', reason: 'the broken release reached visitors' };
  if (after.replace(/\?+$/, '').endsWith('x')) return { verdict: 'failed', reason: `${target} had not come back when ${watcher} stopped watching` };
  const limit = LIMIT_SECONDS[d.kind];
  if (o.longestGapSeconds > limit) return { verdict: 'failed', reason: `${target} was gone for ${span(o.longestGapSeconds)}, predicted at most ${span(limit)}` };
  if (d.kind === 'bad-release' && !rolledBack) return { verdict: 'failed', reason: 'the server did not roll back' };
  if (MUST_SHOW.includes(d.kind) && o.failed === 0) return { verdict: 'inconclusive', reason: 'the fault never showed from outside' };
  return { verdict: 'passed' };
}

/** Joins what the node did with what the Worker saw. A verdict needs both. */
export function joinDrills(events: NodeEvent[], observed: Map<string, { kind: DrillKind; observation: Observation }>): Drill[] {
  const injected = new Map(events.filter((e) => e.type === 'drill' && e.id).map((e) => [e.id!, e]));
  const rolledBack = new Set(events.filter((e) => e.type === 'release' && e.drill && e.outcome === 'rolled_back').map((e) => e.at.slice(0, 10)));
  return [...new Set([...injected.keys(), ...observed.keys()])]
    .sort()
    .reverse()
    .map((id) => {
      const node = injected.get(id);
      const seen = observed.get(id);
      const d: Drill = { id, kind: seen?.kind ?? node!.kind!, verdict: 'inconclusive', observation: seen?.observation ?? null };
      // The old server cannot report its own end, and the new one was not there.
      if (d.kind === 'rebuild' && d.observation?.failed) return { ...d, ...judge(d, false) };
      if (node?.outcome === 'skipped') return { ...d, verdict: 'skipped', reason: node.reason, observation: null };
      if (!node) return { ...d, reason: 'the server did not report what it did' };
      if (!seen) return { ...d, reason: 'the Worker was not watching' };
      if (d.kind === 'worker-gone') {
        // The node watched the Worker while the Worker watched the node.
        if (!node.timeline || !/^[ox?]+$/.test(node.timeline)) return { ...d, observation: null, reason: 'the server did not say what it saw' };
        d.observation = summarise([...node.timeline].map((mark) => ({ mark }) as Mark), node.faultAtProbe ?? 0);
        if (seen.observation.longestGapSeconds > QUIET) return { ...d, verdict: 'failed', reason: 'the server did not hold out alone' };
      }
      return { ...d, ...judge(d, rolledBack.has(id)) };
    });
}
