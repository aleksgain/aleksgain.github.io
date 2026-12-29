import React, { useEffect, useState } from 'react';
import knownProbes from '../../../services/telemetry-api/probes.json';
import type { PathStats, ZoneStats } from '../../lib/cloudflare';
import { FAULT, LIMIT_SECONDS, goneFor, outcome, runs, span, target, type Backend, type Drill, type Evidence, type Observation, type ProbeCount, type Verdict } from '../../lib/evidence';
import { useEvidence } from '../../lib/useEvidence';
import { useTelemetry } from '../../lib/useTelemetry';

const MIN_SAMPLES = 20;
const BACKENDS: { id: Backend; name: string; color: string }[] = [
  { id: 'edge', name: 'Worker', color: 'var(--edge)' },
  { id: 'oci', name: 'Server', color: 'var(--oci)' },
];
const HOPING = new Map(knownProbes.map((p) => [p.path, p.hoping]));
const MARK: Record<Verdict, { icon: string; label: string; color: string }> = {
  passed: { icon: '✓', label: 'As predicted', color: 'var(--green)' },
  failed: { icon: '✕', label: 'Worse than predicted', color: 'var(--red)' },
  inconclusive: { icon: '?', label: 'No verdict', color: 'var(--ink3)' },
  skipped: { icon: '–', label: 'Called off', color: 'var(--ink3)' },
};

const num = (n: number) => n.toLocaleString('en-GB');
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const ms = (v: number | null) => (v === null ? '—' : `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`);

/** Two lanes, so the outage is readable by position as well as by colour. */
function Strip({ o, of }: { o: Observation; of: { name: string; color: string } }) {
  const lanes = [
    { marks: 'o', label: of.name, color: of.color },
    { marks: 'x!', label: 'Gone', color: 'var(--red)' },
  ];
  const n = o.timeline.length;
  const all = runs(o.timeline);
  const secondsAt = (probe: number) => Math.round(((probe - o.faultAtProbe) * o.intervalMs) / 1000);
  const at = (probe: number) => `${secondsAt(probe) < 0 ? '−' : '+'}${span(Math.abs(secondsAt(probe)))}`;
  const ticks = [0, o.faultAtProbe, Math.round((o.faultAtProbe + n) / 2), n - 1];
  return (
    <div className="cr-strip">
      {lanes.map((lane) => (
        <div key={lane.label} className="cr-lane">
          <span className="mono cr-lane__label"><i style={{ background: lane.color }} />{lane.label}</span>
          <svg viewBox={`0 0 ${n} 10`} preserveAspectRatio="none" role="img" aria-label={`${lane.label}: ${[...o.timeline].filter((c) => lane.marks.includes(c)).length} of ${n} requests`}>
            <rect width={n} height="10" fill="var(--bg2)" />
            {all.filter((r) => lane.marks.includes(r.mark)).map((r) => (
              <rect key={r.start} x={r.start} width={r.length} height="10" fill={lane.color}>
                <title>{`${at(r.start)}: ${r.length} request${r.length > 1 ? 's' : ''}${r.mark === '!' ? ' served by the broken release' : ''}`}</title>
              </rect>
            ))}
            <line x1={o.faultAtProbe} x2={o.faultAtProbe} y1="0" y2="10" stroke="var(--ink)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
      ))}
      <div className="mono cr-ticks" aria-hidden="true">
        {ticks.map((t, i) => (i !== 0 || o.faultAtProbe / n > 0.1) && (
          <span key={i} style={{ left: `${(t / Math.max(1, n)) * 100}%` }}>{i === 1 ? 'BROKEN' : at(t)}</span>
        ))}
      </div>
    </div>
  );
}

/** One bar per night. Height is how long something was gone, as a square root, so that a rebuild does not flatten the rest; picking a bar opens that night. */
function Nights({ drills, shown, onPick }: { drills: Drill[]; shown: string; onPick: (id: string) => void }) {
  const nights = [...drills].reverse();
  const max = Math.max(5, ...nights.map((d) => d.observation ? goneFor(d.observation) : 0));
  return (
    <div className="cr-nights">
      <div className="cr-nights__bars" role="group" aria-label="Nights, oldest first">
        {nights.map((d) => {
          const gap = d.observation ? goneFor(d.observation) : null;
          const m = MARK[d.verdict];
          return (
            <button
              key={d.id}
              type="button"
              aria-pressed={d.id === shown}
              aria-label={`${day(d.id)}, ${FAULT[d.kind].label}: ${m.label}${gap === null ? '' : `, gone for ${span(gap)}`}`}
              title={`${day(d.id)} · ${FAULT[d.kind].label} · ${gap === null ? m.label : span(gap)}`}
              onClick={() => onPick(d.id)}
            >
              <span className="cr-nights__track">
                <i style={{ height: gap === null ? 0 : `max(2px, ${Math.sqrt(gap / max) * 100}%)`, background: m.color }} />
              </span>
              <span aria-hidden="true" style={{ color: m.color }}>{m.icon}</span>
            </button>
          );
        })}
      </div>
      <p className="cr-dim">How long it was gone each night, up to {span(max)}. The scale is squeezed, so short nights stay visible. Pick one to replay it.</p>
    </div>
  );
}

function Countdown({ next }: { next: Evidence['nextDrill'] }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const left = Math.max(0, Math.floor((Date.parse(next.at) - now) / 1000));
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    <div className="cr-next">
      <div className="mono cr-next__time" role="timer">{pad(Math.floor(left / 3600))}:{pad(Math.floor(left / 60) % 60)}:{pad(left % 60)}</div>
      <div className="cr-dim">until I {FAULT[next.kind].next}</div>
      <div className="cr-dim">One of {Object.keys(FAULT).length} ways to break it, picked at random</div>
    </div>
  );
}

function Drills({ e }: { e: Evidence }) {
  const [picked, setPicked] = useState<string | null>(null);
  const d = e.drills.find((x) => x.id === picked) ?? e.drills.find((x) => x.observation) ?? e.drills[0];
  const o = d?.observation ?? null;
  const of = BACKENDS.find((b) => d && b.id === target(d.kind)) ?? BACKENDS[1];
  // A server that never reported a version has never existed.
  const noServer = e.source === 'edge' && !e.backends.oci?.version;
  return (
    <div className="cr-card cr-drill">
      <div className="cr-drill__top">
        <div>
          {d ? (
            <>
              <div className="cr-dim">{day(d.id)}, 02:20 UTC</div>
              <h3 className="serif cr-story">{FAULT[d.kind].did}.</h3>
              <p className="cr-outcome">{outcome(d)}</p>
            </>
          ) : (
            <>
              <h3 className="serif cr-story">{e.source === 'oci' ? 'The Worker is down, and it keeps the results.' : noServer ? 'There is no server to break yet.' : 'Nothing has been broken yet.'}</h3>
              <p className="cr-outcome">{e.source === 'oci' ? 'The server is answering in its place.' : noServer ? 'Oracle is out of free machines and I am in the queue. Until then the Worker answers alone.' : 'The first drill is on the clock.'}</p>
            </>
          )}
        </div>
        {e.drillsEnabled !== false && !noServer && <Countdown next={e.nextDrill} />}
      </div>
      {d && o && (
        <>
          <Strip o={o} of={of} />
          <dl className="cr-facts">
            <div><dt>{of.name} gone for</dt><dd>{span(goneFor(o))}</dd></div>
            <div><dt>Predicted at most</dt><dd>{span(LIMIT_SECONDS[d.kind])}</dd></div>
            <div><dt>Checks from outside</dt><dd>{o.probes}</dd></div>
            <div><dt>Verdict</dt><dd><span aria-hidden="true" style={{ color: MARK[d.verdict].color }}>{MARK[d.verdict].icon}</span> {MARK[d.verdict].label}</dd></div>
          </dl>
        </>
      )}
      {d && e.drills.length > 1 && <Nights drills={e.drills} shown={d.id} onPick={setPicked} />}
    </div>
  );
}

function Card({ title, lead, children }: { title: string; lead: React.ReactNode; children: React.ReactNode }) {
  return (
    <article className="cr-card">
      <h3 className="serif cr-h">{title}</h3>
      <p className="cr-lead">{lead}</p>
      {children}
    </article>
  );
}

function BreakIns({ api, site }: { api: ProbeCount[]; site: ProbeCount[] }) {
  const [source, setSource] = useState<'site' | 'api'>(site.length > 0 ? 'site' : 'api');
  const both = site.length > 0 && api.length > 0;
  const list = source === 'site' && site.length > 0 ? site : api.length > 0 ? api : site;
  const total = list.reduce((sum, p) => sum + p.count, 0);
  const named = list.filter((p) => p.path).slice(0, 7);
  const max = Math.max(1, ...named.map((p) => p.count));
  return (
    <Card title="Break-in attempts" lead={<><strong>{num(total)}</strong> requests {list === site ? 'in 24 hours' : 'in 7 days'} for things that were never here.</>}>
      {both && (
        <div className="cr-toggle" role="group" aria-label="Where">
          {(['site', 'api'] as const).map((s) => (
            <button key={s} type="button" aria-pressed={source === s} onClick={() => setSource(s)}>{s === 'site' ? 'Website' : 'API'}</button>
          ))}
        </div>
      )}
      <ol className="cr-rows">
        {named.map((p) => (
          <li key={p.path}>
            <span className="mono cr-path">{p.path}</span>
            <span className="cr-num">{num(p.count)}</span>
            <span className="cr-dim">hoping for {HOPING.get(p.path) ?? 'something'}</span>
            <span className="cr-bar"><i style={{ width: `${(p.count / max) * 100}%` }} /></span>
          </li>
        ))}
      </ol>
      {named.length === 0 && <p className="cr-dim">Nothing from the usual list, just odd guesses.</p>}
    </Card>
  );
}

function Pages({ paths, zone }: { paths: PathStats; zone: ZoneStats | null }) {
  const max = Math.max(1, ...paths.pages.map((p) => p.requests));
  return (
    <Card
      title="Most requested"
      lead={zone ? <>Pages people opened in the last 24 hours. The whole domain took <strong>{num(zone.requests)}</strong> requests this week, {zone.cachedPct}% from cache.</> : 'Pages people opened in the last 24 hours.'}
    >
      <ol className="cr-rows">
        {paths.pages.map((p) => (
          <li key={p.path}>
            <a href={p.path} className="cr-page">{p.title}</a>
            <span className="cr-num">{num(p.requests)}</span>
            <span className="cr-bar"><i style={{ width: `${(p.requests / max) * 100}%` }} /></span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function Latency({ latency }: { latency: Evidence['latency'] }) {
  const telemetry = useTelemetry();
  const sources = BACKENDS.filter((b) => latency[b.id]?.length);
  const [picked, setPicked] = useState<Backend>('edge');
  const source = sources.find((b) => b.id === picked) ?? sources[0];
  const rows = latency[source.id]!;
  const latencyMs = source.id === 'edge' ? telemetry.edge.latencyMs : telemetry.latencyMs;
  const [colo, setColo] = useState<string | null>(null);
  useEffect(() => {
    // Cloudflare answers this path itself and names the location serving you.
    fetch('/cdn-cgi/trace')
      .then((r) => (r.ok ? r.text() : ''))
      .then((t) => setColo(/^colo=([A-Z]{3})$/m.exec(t)?.[1] ?? null))
      .catch(() => {});
  }, []);
  const top = rows.slice(0, 7);
  const mine = rows.find((r) => r.colo === colo);
  if (mine && !top.includes(mine)) top[top.length - 1] = mine;
  const max = Math.max(1, latencyMs ?? 0, ...top.map((r) => r.p95Ms ?? 0));
  const comparison =
    latencyMs !== null && mine?.p50Ms != null && mine.samples >= MIN_SAMPLES
      ? latencyMs <= mine.p50Ms ? ', faster than most visitors there' : ', slower than most visitors there'
      : '';
  return (
    <Card
      title="How fast it answers"
      lead={latencyMs !== null
        ? <>The {source.name.toLowerCase()} took <strong>{ms(latencyMs)}</strong> to answer you{colo ? ` through ${colo}` : ''}{comparison}. Everyone else, last 7 days:</>
        : 'Time to first byte in visitors’ browsers over 7 days, by Cloudflare location.'}
    >
      {sources.length > 1 && (
        <div className="cr-toggle" role="group" aria-label="Backend">
          {sources.map((b) => (
            <button key={b.id} type="button" aria-pressed={b.id === source.id} onClick={() => setPicked(b.id)}>{b.name}</button>
          ))}
        </div>
      )}
      <ol className="cr-rows cr-rows--lat">
        {top.map((r) => (
          <li key={r.colo} className={r.samples < MIN_SAMPLES ? 'cr-thin' : undefined}>
            <span className="mono">{r.colo}{r.colo === colo && <em> you</em>}</span>
            <span className="cr-range" title={`p50 ${ms(r.p50Ms)}, p95 ${ms(r.p95Ms)}, ${r.samples} samples`}>
              <span style={{ left: `${((r.p50Ms ?? 0) / max) * 100}%`, right: `${100 - ((r.p95Ms ?? 0) / max) * 100}%` }} />
              <i style={{ left: `${((r.p50Ms ?? 0) / max) * 100}%` }} />
              {r.colo === colo && latencyMs !== null && <b style={{ left: `${(latencyMs / max) * 100}%` }} />}
            </span>
            <span className="cr-num">{ms(r.p50Ms)}</span>
            <span className="cr-dim">{r.samples < MIN_SAMPLES ? `only ${r.samples}` : `n ${num(r.samples)}`}</span>
          </li>
        ))}
      </ol>
      <p className="cr-dim">Dot is the median, line runs to the 95th percentile{colo && latencyMs !== null ? ', tick is you' : ''}.</p>
    </Card>
  );
}

function Work({ backends }: { backends: Evidence['backends'] }) {
  const list = BACKENDS.flatMap((b) => {
    const hours = backends[b.id]?.hourlyRequests;
    return hours ? [{ ...b, hours, total: hours.reduce((x, y) => x + y, 0), up: backends[b.id]!.up }] : [];
  });
  const max = Math.max(1, ...list.flatMap((b) => b.hours));
  const all = list.reduce((sum, b) => sum + b.total, 0);
  return (
    <Card title="Who did the work" lead={<><strong>{num(all)}</strong> requests in 24 hours. Every open tab asks both, so a gap on one side is an outage.</>}>
      {list.map((b) => (
        <div key={b.id} className="cr-work">
          <div className="cr-work__head">
            <strong><i style={{ background: b.color }} />{b.name}</strong>
            <span className="cr-dim">{b.up === false ? 'down right now' : num(b.total)}</span>
          </div>
          <div className="cr-hours" role="img" aria-label={`${b.name}: ${b.total} requests in 24 hours`}>
            {b.hours.map((v, i) => (
              <span key={i} title={`${b.hours.length - i} h ago: ${v} requests`}><i style={{ height: `${(v / max) * 100}%`, background: b.color }} /></span>
            ))}
          </div>
        </div>
      ))}
    </Card>
  );
}

/** `zone` and `paths` come from Cloudflare at build time; everything else is live. */
export default function ControlRoom({ zone, paths }: { zone: ZoneStats | null; paths: PathStats | null }) {
  const { phase, data: e } = useEvidence();
  const site = paths?.probes ?? [];
  const cards = [
    (site.length > 0 || (e?.probes.length ?? 0) > 0) && <BreakIns key="probes" api={e?.probes ?? []} site={site} />,
    e && Object.values(e.latency).some((rows) => rows.length > 0) && <Latency key="latency" latency={e.latency} />,
    paths && paths.pages.length > 0 && <Pages key="pages" paths={paths} zone={zone} />,
    e && Object.values(e.backends).some((b) => b.hourlyRequests?.some((n) => n > 0)) && <Work key="work" backends={e.backends} />,
  ].filter(Boolean);
  return (
    <div className="cr">
      {phase === 'offline' && (
        <p className="cr-card cr-offline" role="status">
          {e ? 'The backends that keep records stopped answering. This is the last thing they said.' : 'The backends that keep records are not answering, so there are no results to show. The page you are reading does not need them.'}
        </p>
      )}
      {phase === 'loading' && <p className="cr-card cr-offline" role="status">Asking how last night went…</p>}
      {e && <Drills e={e} />}
      {cards.length > 0 && <div className="cr-grid">{cards}</div>}
    </div>
  );
}
