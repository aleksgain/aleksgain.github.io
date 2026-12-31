import { DurableObject } from 'cloudflare:workers';
import type { DrillKind, DrillPlan, Evidence, NodeEvent, Observation, ProbeCount } from '../../../src/lib/evidence.ts';
import type { Costs, ProviderCosts } from '../../../src/lib/costs.ts';
import { GCP_URL } from '../../../src/lib/gcp.ts';
import { askCloudflare, askGoogle, askOracle } from './costs.ts';
import { ABSENT_MS, LEAD_MS, intervalMs, joinDrills, nextPlan, planFor, summarise, watchMs, type Mark } from './drills.ts';
import type { Env } from './index.ts';
import { startRebuild } from './rebuild.ts';
import { latencyRows, slotFor } from './stats.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;
export const PROBE_AGENT = 'alexkri-drill'; // both backends leave these out of their traffic figures
const BURST_MS = 40_000; // the free plan allows 50 requests per invocation

export interface Hit {
  colo: string | null;
  ms: number | null;
  probe: { category: string; path: string } | null;
}

interface State {
  up: boolean;
  since: string;
  version: string | null;
}

interface Watch {
  id: string;
  kind: DrillKind;
  at: number;
  start: number;
  end: number;
  marks: Mark[];
}

/**
 * The one place that remembers. It checks the OCI node every minute, watches the
 * nightly drill from outside, and keeps the results when that node is rebuilt.
 */
export class Witness extends DurableObject<Env> {
  private sql = this.ctx.storage.sql;
  private pending = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events (k TEXT PRIMARY KEY, at TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS observations (id TEXT PRIMARY KEY, kind TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS counts (metric TEXT, bucket INTEGER, a TEXT, b TEXT, n INTEGER NOT NULL, PRIMARY KEY (metric, bucket, a, b));
    `);
  }

  private get<T>(k: string): T | null {
    const row = this.sql.exec<{ v: string }>('SELECT v FROM kv WHERE k = ?', k).toArray()[0];
    return row ? (JSON.parse(row.v) as T) : null;
  }

  private put(k: string, v: unknown) {
    this.sql.exec('INSERT INTO kv VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, JSON.stringify(v));
  }

  // Counted in memory and written once a minute, to stay far below the free
  // plan's daily row limit. An eviction loses at most that minute.
  private count(metric: string, bucket: number, a: string, b: string) {
    const key = JSON.stringify([metric, bucket, a, b]);
    this.pending.set(key, (this.pending.get(key) ?? 0) + 1);
  }

  private flush() {
    for (const [key, n] of this.pending) {
      const [metric, bucket, a, b] = JSON.parse(key);
      this.sql.exec('INSERT INTO counts VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET n = n + excluded.n', metric, bucket, a, b, n);
    }
    this.pending.clear();
  }

  hit({ colo, ms, probe }: Hit) {
    const now = Date.now();
    const day = Math.floor(now / DAY);
    this.count('requests', Math.floor(now / HOUR), '', '');
    if (colo && ms !== null) this.count('latency', day, colo, String(slotFor(ms)));
    if (probe) this.count('probes', day, probe.category, probe.path);
  }

  /** Runs every minute from the Worker's cron trigger. */
  async tick(override?: DrillPlan, watch?: number) {
    const now = Date.now();
    this.flush();
    const day = Math.floor(now / DAY);
    this.sql.exec("DELETE FROM counts WHERE (metric = 'requests' AND bucket < ?) OR (metric != 'requests' AND bucket < ?)", Math.floor(now / HOUR) - 24, day - 7);

    const plan = override ?? planFor(now); // only the rehearsal passes one
    const at = Date.parse(plan.at);
    // The cron tick before the fault leaves at least LEAD_MS of normal service on record.
    const up = this.get<State>('state')?.up === true;
    if (this.env.DRILLS === 'on' && up && now >= at - 2 * 60_000 && now < at - (override ? 0 : LEAD_MS) && this.get<Watch>('watch')?.id !== plan.id) {
      this.put('watch', { id: plan.id, kind: plan.kind, at, start: now, end: at + (watch ?? watchMs(plan.kind)), marks: [] } satisfies Watch);
      await this.ctx.storage.setAlarm(now);
      // Only now, so that nothing is deleted unwatched.
      if (plan.kind === 'rebuild' && !override) await startRebuild(this.env.REBUILD_TOKEN);
    }
    await Promise.all([this.checkNode(now), this.checkCloudRun(now)]);
    if (!this.get<Watch>('watch')) await this.askForCosts(now);
  }

  /** During a `worker-gone` drill. Visitors get nothing, only this clock keeps running. */
  absent(): boolean {
    const w = this.get<Watch>('watch');
    return w?.kind === 'worker-gone' && Date.now() >= w.at && Date.now() < Math.min(w.at + ABSENT_MS, w.end - (w.end - w.at) / 2);
  }

  private async checkNode(now: number) {
    let report: Evidence & { events?: NodeEvent[] };
    try {
      const res = await fetch(`${this.env.OCI_URL}/api/evidence`, { headers: { 'User-Agent': PROBE_AGENT }, signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(String(res.status));
      report = await res.json();
      if (report.source !== 'oci') throw new Error('unexpected response');
    } catch {
      // One miss can be a blip; two in a row is an outage.
      const misses = (this.get<number>('misses') ?? 0) + 1;
      this.put('misses', misses);
      if (misses >= 2) this.setUp('state', false, now);
      return;
    }
    this.put('misses', 0);
    this.setUp('state', true, now);
    this.noteReturn(now);
    const { events = [], ...rest } = report;
    this.put('oci', rest);
    for (const e of events) {
      this.sql.exec('INSERT INTO events VALUES (?, ?, ?) ON CONFLICT DO NOTHING', `${e.type} ${e.at}`, e.at, JSON.stringify(e));
    }
    this.sql.exec('DELETE FROM events WHERE k NOT IN (SELECT k FROM events ORDER BY at DESC LIMIT 200)');
  }

  /** A drill that went wrong stays open until the node is back, however that came about. */
  private noteReturn(now: number) {
    const lost = this.get<{ id: string; at: number }>('lost');
    if (!lost) return;
    this.sql.exec("UPDATE observations SET body = json_set(body, '$.restoredAfterSeconds', ?) WHERE id = ?", Math.round((now - lost.at) / 1000), lost.id);
    this.sql.exec("DELETE FROM kv WHERE k = 'lost'");
  }

  private setUp(key: string, up: boolean, now: number, version: string | null = null) {
    const old = this.get<State>(key);
    if (old?.up !== up || old.version !== version) this.put(key, { up, since: old?.up === up ? old.since : new Date(now).toISOString(), version });
  }

  /** Cloud Run sleeps until somebody calls, so this also proves that it wakes up. */
  private async checkCloudRun(now: number) {
    let version: string | null = null;
    for (let i = 0; i < 2 && !version; i++) {
      version = await fetch(`${this.env.GCP_URL ?? GCP_URL}/api/trace`, { headers: { 'User-Agent': PROBE_AGENT }, signal: AbortSignal.timeout(10_000) })
        .then((res) => (res.ok ? res.json<{ node?: string; version?: string }>() : null))
        .then((body) => (body?.node === 'gcp' ? (body.version ?? 'unknown') : null))
        .catch(() => null);
    }
    this.setUp('gcp', version !== null, now, version ?? this.get<State>('gcp')?.version ?? null);
  }

  /** Once an hour. After the check above, because Cloud Run takes one request at a time. */
  private async askForCosts(now: number) {
    if (now - (this.get<number>('costsAsked') ?? 0) < HOUR) return;
    this.put('costsAsked', now);
    const { CF_ACCOUNT, CF_COSTS_TOKEN, OCI_COSTS } = this.env;
    const answers: Record<keyof Costs, ProviderCosts | null> = {
      cloudflare: CF_ACCOUNT && CF_COSTS_TOKEN ? await askCloudflare({ account: CF_ACCOUNT, token: CF_COSTS_TOKEN }, now) : null,
      oracle: OCI_COSTS ? await askOracle(JSON.parse(OCI_COSTS), now) : null,
      google: await askGoogle(this.env.GCP_URL ?? GCP_URL, PROBE_AGENT, now),
    };
    // No answer keeps the last one, which carries its own date.
    this.put('costs', { ...this.get<Costs>('costs'), ...Object.fromEntries(Object.entries(answers).filter(([, v]) => v)) });
  }

  /** One burst of probes; it schedules the next one until the drill is over. */
  async alarm() {
    const w = this.get<Watch>('watch');
    if (!w) return;
    const interval = intervalMs(w.kind);
    const total = Math.round((w.end - w.start) / interval);
    // A late alarm leaves holes, and they are recorded as holes.
    while (w.marks.length < Math.min(total, Math.floor((Date.now() - w.start) / interval))) w.marks.push({ mark: '?' });
    for (let i = 0; i < BURST_MS / interval && w.marks.length < total; i++) {
      const wait = w.start + w.marks.length * interval - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      w.marks.push(await this.probe());
    }
    if (w.marks.length < total) {
      this.put('watch', w);
      await this.ctx.storage.setAlarm(Date.now());
      return;
    }
    const seen = summarise(w.marks, Math.round((w.at - w.start) / interval), interval);
    this.sql.exec('INSERT INTO observations VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body', w.id, w.kind, JSON.stringify(seen));
    this.sql.exec('DELETE FROM observations WHERE id NOT IN (SELECT id FROM observations ORDER BY id DESC LIMIT 60)');
    this.sql.exec("DELETE FROM kv WHERE k = 'watch'");
    if (seen.timeline.endsWith('x')) this.put('lost', { id: w.id, at: w.at });
  }

  private async probe(): Promise<Mark> {
    const t0 = Date.now();
    try {
      const res = await fetch(`${this.env.OCI_URL}/api/trace?${t0}`, { headers: { 'User-Agent': PROBE_AGENT }, signal: AbortSignal.timeout(900) });
      const body = await res.json<{ node?: string; version?: string }>();
      if (!res.ok || body.node !== 'oci') return { mark: 'x' };
      return { mark: body.version === 'drill-broken' ? '!' : 'o', ms: Date.now() - t0 };
    } catch {
      return { mark: 'x' };
    }
  }

  evidence(): Evidence {
    this.flush();
    const now = Date.now();
    const oci = this.get<Evidence>('oci');
    const state = this.get<State>('state');
    const gcp = this.get<State>('gcp');
    const events = this.sql.exec<{ body: string }>('SELECT body FROM events ORDER BY at DESC').toArray().map((r) => JSON.parse(r.body) as NodeEvent);
    const observed = new Map(
      this.sql.exec<{ id: string; kind: DrillKind; body: string }>('SELECT * FROM observations').toArray()
        .map((r) => [r.id, { kind: r.kind, observation: JSON.parse(r.body) as Observation }])
    );

    const hour = Math.floor(now / HOUR);
    const hourly = new Array<number>(24).fill(0);
    for (const r of this.sql.exec<{ bucket: number; n: number }>("SELECT bucket, n FROM counts WHERE metric = 'requests' AND bucket > ?", hour - 24)) hourly[r.bucket - hour + 23] = r.n;

    const probes = new Map<string, ProbeCount>();
    const add = (p: ProbeCount) => {
      const key = `${p.category} ${p.path}`;
      probes.set(key, { ...p, count: p.count + (probes.get(key)?.count ?? 0) });
    };
    this.sql.exec<{ category: string; path: string; count: number }>("SELECT a AS category, b AS path, SUM(n) AS count FROM counts WHERE metric = 'probes' GROUP BY a, b").toArray().forEach(add);
    oci?.probes.forEach(add);

    return {
      generatedAt: new Date(now).toISOString(),
      source: 'edge',
      backends: {
        edge: { up: true, since: null, version: this.env.VERSION, hourlyRequests: hourly },
        oci: { ...(oci?.backends.oci ?? { version: null, hourlyRequests: null }), up: state?.up ?? null, since: state?.since ?? null },
        gcp: { up: gcp?.up ?? null, since: gcp?.since ?? null, version: gcp?.version ?? null, hourlyRequests: null },
      },
      drillsEnabled: this.env.DRILLS === 'on',
      watching: this.get<Watch>('watch')?.id ?? null,
      nextDrill: nextPlan(now),
      drills: joinDrills(events, observed).slice(0, 30),
      releases: events.filter((e) => e.type === 'release').slice(0, 20),
      latency: {
        edge: latencyRows(this.sql.exec<{ colo: string; slot: number; n: number }>("SELECT a AS colo, CAST(b AS INTEGER) AS slot, SUM(n) AS n FROM counts WHERE metric = 'latency' GROUP BY a, b").toArray()),
        oci: oci?.latency.oci ?? [],
      },
      probes: [...probes.values()].sort((a, b) => b.count - a.count || a.path.localeCompare(b.path)),
      costs: { cloudflare: null, oracle: null, google: null, ...this.get<Costs>('costs') },
    };
  }
}
