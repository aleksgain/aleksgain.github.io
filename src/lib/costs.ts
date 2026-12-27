// What this site costs and how close it is to costing more. The amounts and the
// usage come from the providers; the limits and prices below come from their
// price lists, because no API returns those for a free plan.

export interface Money {
  amount: number;
  currency: string;
}

export type MeterId = 'worker-requests' | 'object-requests' | 'rows-written' | 'rows-read' | 'run-requests' | 'run-cpu';

export interface ProviderCosts {
  /** When the provider last answered. */
  checkedAt: string;
  /** Charged so far this month, one entry per currency. null if it would not say. */
  spend: Money[] | null;
  /** The bill is late, so `spend` is measured usage at list prices. */
  estimated?: true;
  usage: Partial<Record<MeterId, number>>;
}

/** null until a provider has answered once. */
export interface Costs {
  cloudflare: ProviderCosts | null;
  oracle: ProviderCosts | null;
  google: ProviderCosts | null;
}

/** `stop` is how the account is set up, so it is typed in. Update it if a plan or the cap changes. */
export const PROVIDERS = [
  { id: 'cloudflare', name: 'Cloudflare', what: 'Site, Worker, DNS and tunnel', stop: 'Free plan. Past the daily limits it returns errors, not invoices.' },
  { id: 'oracle', name: 'Oracle', what: 'One small server, its disk and a vault', stop: 'Always Free account. It cannot be charged unless I upgrade it.' },
  { id: 'google', name: 'Google', what: 'Cloud Run, asleep between checks', stop: 'The only one that would bill. One small instance at most, and a spend cap that switches it off.' },
] as const satisfies { id: keyof Costs; name: string; what: string; stop: string }[];

/** Free allowances. Checked on 26 December 2026. */
export const METERS: Record<MeterId, { name: string; free: number; per: 'day' | 'month' }> = {
  'worker-requests': { name: 'Worker requests', free: 100_000, per: 'day' },
  'object-requests': { name: 'Durable Object requests', free: 100_000, per: 'day' },
  'rows-written': { name: 'Database rows written', free: 100_000, per: 'day' },
  'rows-read': { name: 'Database rows read', free: 5_000_000, per: 'day' },
  'run-requests': { name: 'Cloud Run requests', free: 2_000_000, per: 'month' },
  'run-cpu': { name: 'Cloud Run vCPU-seconds', free: 180_000, per: 'month' },
};

/** Cloudflare's price for a .net, paid once a year. Its API only prices domains that are still for sale. */
export const DOMAIN: Money = { amount: 11.86, currency: 'USD' };

const STALE_MS = 3 * 86_400_000;

/** A figure nobody has confirmed for days is no longer an answer. */
export const spendOf = (p: ProviderCosts | null | undefined, now = Date.now()): Money[] | null =>
  p && now - Date.parse(p.checkedAt) < STALE_MS ? p.spend : null;

export const sum = (money: Money[]): Money[] => {
  const by = new Map<string, number>();
  for (const m of money) by.set(m.currency, (by.get(m.currency) ?? 0) + m.amount);
  return [...by].filter(([, amount]) => Math.abs(amount) > 1e-6) // adding up floats leaves dust
    .map(([currency, amount]) => ({ amount, currency }));
};

/** "$0.99", or "$0.99 + €0.10": adding currencies up would need an exchange rate nobody charged. */
export function format(money: Money[]): string {
  const one = ({ amount, currency }: Money): string =>
    amount > 0 && amount < 0.005 ? `<${one({ amount: 0.01, currency })}` : new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
  const list = sum(money);
  return list.length ? list.map(one).join(' + ') : one({ amount: 0, currency: 'USD' });
}

/** The whole bill per month, or null while a provider has not answered. */
export function monthly(costs: Costs | null | undefined, now = Date.now()): Money[] | null {
  const parts = PROVIDERS.map((p) => spendOf(costs?.[p.id], now));
  return parts.every((m) => m !== null) ? sum([...parts.flat(), { ...DOMAIN, amount: DOMAIN.amount / 12 }]) : null;
}

const DAYS = 30;
const roundUp = (n: number) => Math.ceil(Math.max(0, n) / 1e6);

export interface WhatIf {
  /** Requests per day that visitors would cause. */
  visits: number;
  /** Extra dollars a month on top of today's bill. */
  extra: number;
}

/** From release-api.yml. Google rounds a request up to 0.1 s. */
export const RUN = { vcpu: 0.08, gib: 0.125, secondsPerRequest: 0.1 };

/** What the site uses in a day by itself, however many people come. */
export interface Fixed {
  worker: number;
  object: number;
  rows: number;
}

/**
 * Database rows one request can write: two counters, each with its index. The
 * Worker groups them by the minute, so a busy site writes fewer.
 */
const ROWS = 4;

export const fixedUse = (visits: number, usage: ProviderCosts['usage']): Fixed | null => {
  const { 'worker-requests': worker, 'object-requests': object, 'rows-written': rows = 0 } = usage;
  if (worker === undefined || object === undefined) return null;
  return { worker: Math.max(0, worker - visits), object: Math.max(0, object - visits), rows: Math.max(0, rows - visits * ROWS) };
};

/** At least this many times today's traffic fits before Cloudflare's free plan is full. */
export const headroom = (visits: number, fixed: Fixed): number =>
  Math.floor(
    Math.min(
      METERS['worker-requests'].free - fixed.worker,
      METERS['object-requests'].free - fixed.object,
      (METERS['rows-written'].free - fixed.rows) / ROWS
    ) / Math.max(1, visits)
  );

export function whatIf(times: number, visits: number, fixed: Fixed): WhatIf & { overFree: boolean } {
  const v = visits * times;
  const overFree = times > headroom(visits, fixed);
  // Workers Paid: $5 with 10 million requests, 1 million object requests and 50 million rows a month.
  const extra = overFree
    ? 5 + Math.max(0, ((v + fixed.worker) * DAYS) / 1e6 - 10) * 0.3 + roundUp((v + fixed.object) * DAYS - 1e6) * 0.15 + roundUp((v * ROWS + fixed.rows) * DAYS - 50e6)
    : 0;
  return { visits: v, extra, overFree };
}

/** What a month of Cloud Run costs in dollars: Google's free tier, then its list prices. */
export function cloudRunPrice(requests: number, vcpuSeconds: number): number {
  const gibSeconds = (vcpuSeconds / RUN.vcpu) * RUN.gib;
  return (
    Math.max(0, vcpuSeconds - METERS['run-cpu'].free) * 0.000024 +
    Math.max(0, gibSeconds - 360_000) * 0.0000025 +
    (Math.max(0, requests - METERS['run-requests'].free) / 1e6) * 0.4
  );
}

/**
 * The same traffic with the Worker and the server both gone for a month. The
 * service is capped at one instance, which limits compute but not requests:
 * Google charges for every one that is answered.
 */
export function onlyCloudRun(times: number, visits: number): WhatIf {
  const v = visits * times;
  const month = v * DAYS;
  const busy = Math.min(month * RUN.secondsPerRequest, DAYS * 86_400);
  const extra = cloudRunPrice(month, busy * RUN.vcpu);
  return { visits: v, extra };
}
