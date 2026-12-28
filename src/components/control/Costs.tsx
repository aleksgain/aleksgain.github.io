import React, { useState } from 'react';
import { DOMAIN, METERS, PROVIDERS, fixedUse, format, headroom, monthly, onlyCloudRun, spendOf, sum, whatIf, type Costs, type Fixed, type MeterId } from '../../lib/costs';
import { useEvidence } from '../../lib/useEvidence';

const num = (n: number) => Math.round(n).toLocaleString('en-GB');
const pct = (share: number) => (share > 0 && share < 0.001 ? '<0.1%' : `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`);
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });

function Bill({ costs }: { costs: Costs }) {
  const total = monthly(costs);
  const clouds = PROVIDERS.map((p) => spendOf(costs[p.id]));
  const charged = sum(clouds.flatMap((m) => m ?? []));
  const cents = charged.reduce((n, m) => n + m.amount, 0) >= 0.005;
  const checked = PROVIDERS.flatMap((p) => costs[p.id]?.checkedAt ?? []).sort()[0];
  return (
    <article className="cr-card">
      <h3 className="serif cr-story">{total ? `${format(total)} a month` : 'Not every bill is in'}</h3>
      <p className="cr-lead">
        {total ? (cents ? 'So far this month, plus the domain name.' : charged.length ? `All but ${format(charged)} of it is the domain name.` : 'All of it is the domain name.') : 'I only show a total when all three providers have answered.'}
      </p>
      <ol className="cr-rows">
        {PROVIDERS.map((p, i) => (
          <li key={p.id}>
            <strong>{p.name}</strong>
            <span className="cr-num">{clouds[i] ? format(clouds[i]) : 'no answer'}</span>
            <span className="cr-dim">{clouds[i] && costs[p.id]?.estimated ? 'Bill not in yet, so worked out from usage' : p.what}</span>
          </li>
        ))}
        <li>
          <strong>alexkri.net</strong>
          <span className="cr-num">{format([DOMAIN])}</span>
          <span className="cr-dim">The name, once a year</span>
        </li>
      </ol>
      {checked && <p className="cr-dim cr-foot">What the providers say they have charged this month. Asked every hour, last at {when(checked)} UTC.</p>}
    </article>
  );
}

function Stops() {
  return (
    <article className="cr-card">
      <h3 className="serif cr-h">What stops the bill</h3>
      <p className="cr-lead">A budget alert is an email. These stop by themselves, and the pages stay up without any of them.</p>
      <dl className="cr-stops">
        {PROVIDERS.map((p) => (
          <div key={p.id}><dt>{p.name}</dt><dd>{p.stop}</dd></div>
        ))}
      </dl>
    </article>
  );
}

function Allowances({ usage }: { usage: [MeterId, number][] }) {
  return (
    <article className="cr-card">
      <h3 className="serif cr-h">How much of “free” is gone</h3>
      <p className="cr-lead">Fullest first. Daily figures are for yesterday, monthly ones are so far.</p>
      <ol className="cr-rows">
        {usage.map(([id, used]) => {
          const m = METERS[id];
          return (
            <li key={id}>
              <span className="cr-page">{m.name}</span>
              <span className="cr-num">{pct(used / m.free)}</span>
              <span className="cr-dim">{num(used)} of {num(m.free)} a {m.per}</span>
              <span className="cr-bar"><i style={{ width: `max(${used > 0 ? 2 : 0}px, ${Math.min(100, (used / m.free) * 100)}%)` }} /></span>
            </li>
          );
        })}
      </ol>
    </article>
  );
}

const STEPS = [1, 10, 100, 1_000, 10_000, 100_000, 1_000_000];

function WhatIf({ visits, fixed }: { visits: number; fixed: Fixed }) {
  const [step, setStep] = useState(2);
  const [alone, setAlone] = useState(false);
  const times = STEPS[step];
  const normal = whatIf(times, visits, fixed);
  const r = alone ? onlyCloudRun(times, visits) : normal;
  const room = headroom(visits, fixed);
  const story = alone
    ? r.extra > 0
      ? 'Cloud Run may only use one small instance, so compute stays under a dollar. Requests have no such limit: $0.40 for every million it answers. The spend cap ends it if that gets out of hand.'
      : 'Still free. The understudy could cover for a whole month.'
    : normal.overFree
      ? 'Cloudflare’s free plan ends here. It would return errors, not a bill; staying up would take the paid plan, from $5. Oracle and Google charge nothing extra: the server costs the same however busy it is. Whether it keeps up is another question, and I have not tested that.'
      : 'Nobody would send a bill.';
  return (
    <article className="cr-card">
      <div className="cr-drill__top">
        <div>
          <h3 className="serif cr-h">What if</h3>
          <p className="cr-lead">
            Today’s traffic is <strong>{num(visits)}</strong> requests a day to the Worker. {room >= 2 ? <>There is room for at least <strong>{num(room)} times</strong> that before the first extra dollar.</> : 'The free plan is nearly full.'}
          </p>
        </div>
        <div className="cr-toggle" role="group" aria-label="Scenario">
          <button type="button" aria-pressed={!alone} onClick={() => setAlone(false)}>Everything works</button>
          <button type="button" aria-pressed={alone} onClick={() => setAlone(true)}>Only Cloud Run is left</button>
        </div>
      </div>
      <label className="cr-slider">
        <span>Traffic</span>
        <input type="range" min={0} max={STEPS.length - 1} step={1} value={step} onChange={(e) => setStep(Number(e.target.value))} aria-valuetext={`${num(times)} times today's traffic`} />
        <output className="mono">×{num(times)}</output>
      </label>
      <dl className="cr-facts" aria-live="polite">
        <div><dt>Requests a day</dt><dd>{num(r.visits)}</dd></div>
        <div><dt>Extra per month, at most</dt><dd>{format([{ amount: r.extra, currency: 'USD' }])}</dd></div>
      </dl>
      <p className="cr-outcome">{story}</p>
      <p className="cr-dim cr-foot">An estimate: measured usage at list prices, for a month at that level.</p>
    </article>
  );
}

export default function CostRoom() {
  const { phase, data } = useEvidence();
  const costs = data?.costs;
  if (!costs) {
    return (
      <p className="cr-card cr-offline" role="status">
        {phase === 'loading' ? 'Asking three clouds for the bill…' : 'The Worker keeps the bills and it is not answering, so there is nothing to show.'}
      </p>
    );
  }
  const all = { ...costs.cloudflare?.usage, ...costs.google?.usage };
  const usage = (Object.entries(all) as [MeterId, number][]).sort(([a, x], [b, y]) => y / METERS[b].free - x / METERS[a].free);
  const visits = data.backends.edge?.hourlyRequests?.reduce((a, b) => a + b, 0) ?? 0;
  const fixed = fixedUse(visits, all);
  return (
    <div className="cr">
      <div className="cr-grid">
        <Bill costs={costs} />
        {usage.length > 0 && <Allowances usage={usage} />}
      </div>
      <Stops />
      {visits > 0 && fixed && <WhatIf visits={visits} fixed={fixed} />}
    </div>
  );
}
