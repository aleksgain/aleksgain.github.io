// Asks each provider what it has charged this month. Read-only credentials, once
// an hour. Whatever cannot be read is null, never zero.
import { cloudRunPrice, type MeterId, type Money, type ProviderCosts } from '../../../src/lib/costs.ts';

const CF = 'https://api.cloudflare.com/client/v4';
const TIMEOUT = 15_000;

export interface CloudflareAccess {
  account: string;
  token: string;
}

/** The secret that infra/terraform/modules/costs writes. */
export interface OracleAccess {
  region: string;
  tenancy: string;
  compartment: string;
  keyId: string;
  key: string;
}

const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const monthStart = (now: number) => `${isoDay(now).slice(0, 7)}-01`;

async function json<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) throw new Error(`${what}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json() as Promise<T>;
}

/** Keeps what worked when one question fails, and says in the log what did not. */
async function attempt<T>(ask: Promise<T>): Promise<T | null> {
  try {
    return await ask;
  } catch (e) {
    console.warn('costs:', String(e));
    return null;
  }
}

export function addUp(rows: { amount: unknown; currency: unknown }[]): Money[] {
  const by = new Map<string, number>();
  for (const { amount, currency } of rows) {
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || typeof amount !== 'number') continue;
    by.set(currency, (by.get(currency) ?? 0) + amount);
  }
  return [...by].map(([currency, amount]) => ({ amount, currency }));
}

async function cloudflareSpend(a: CloudflareAccess): Promise<Money[]> {
  const res = await fetch(`${CF}/accounts/${a.account}/billable-usage`, { headers: { Authorization: `Bearer ${a.token}` }, signal: AbortSignal.timeout(TIMEOUT) });
  const body = await json<{ result: { ContractedCost: number; BillingCurrency: string }[] }>(res, 'Cloudflare billable usage');
  if (!Array.isArray(body.result)) throw new Error('Cloudflare billable usage: unexpected response');
  return addUp(body.result.map((r) => ({ amount: r.ContractedCost, currency: r.BillingCurrency })));
}

async function cloudflareUsage(a: CloudflareAccess, day: string, dataset: string, fields: string): Promise<Record<string, number>> {
  const query = `query ($a: string!, $d: Date!) { viewer { accounts(filter: { accountTag: $a }) { rows: ${dataset}(limit: 1000, filter: { date: $d }) { sum { ${fields} } } } } }`;
  const res = await fetch(`${CF}/graphql`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { a: a.account, d: day } }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const body = await json<{ data?: { viewer: { accounts: { rows: { sum: Record<string, number> }[] }[] } }; errors?: { message: string }[] | null }>(res, dataset);
  const rows = body.data?.viewer.accounts[0]?.rows;
  if (body.errors?.length || !rows) throw new Error(`${dataset}: ${body.errors?.[0]?.message ?? 'no account'}`);
  const out: Record<string, number> = {};
  for (const f of fields.split(' ')) out[f] = rows.reduce((n, r) => n + r.sum[f], 0);
  return out;
}

/** Usage is for the last whole day in UTC, which is how Cloudflare counts. */
export async function askCloudflare(a: CloudflareAccess, now: number): Promise<ProviderCosts | null> {
  const day = isoDay(now - 86_400_000);
  const [spend, worker, object, rows] = await Promise.all([
    attempt(cloudflareSpend(a)),
    attempt(cloudflareUsage(a, day, 'workersInvocationsAdaptive', 'requests')),
    attempt(cloudflareUsage(a, day, 'durableObjectsInvocationsAdaptiveGroups', 'requests')),
    attempt(cloudflareUsage(a, day, 'durableObjectsPeriodicGroups', 'rowsWritten rowsRead')),
  ]);
  if (!spend && !worker && !object && !rows) return null;
  const usage: Partial<Record<MeterId, number>> = {};
  if (worker) usage['worker-requests'] = worker.requests;
  if (object) usage['object-requests'] = object.requests;
  if (rows) Object.assign(usage, { 'rows-written': rows.rowsWritten, 'rows-read': rows.rowsRead });
  return { checkedAt: new Date(now).toISOString(), spend, usage };
}

const base64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));

/** Oracle signs requests instead of taking a token. */
export async function signOracle(o: OracleAccess, url: URL, body: string, now: number): Promise<Record<string, string>> {
  const der = Uint8Array.from(atob(o.key.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new TextEncoder().encode(body);
  const signed: [string, string][] = [
    ['(request-target)', `post ${url.pathname}`],
    ['host', url.host],
    ['x-date', new Date(now).toUTCString()],
    ['x-content-sha256', base64(await crypto.subtle.digest('SHA-256', bytes))],
    ['content-type', 'application/json'],
    ['content-length', String(bytes.length)],
  ];
  const text = signed.map(([k, v]) => `${k}: ${v}`).join('\n');
  const signature = base64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(text)));
  const headers = Object.fromEntries(signed.filter(([k]) => !['(request-target)', 'host', 'content-length'].includes(k)));
  headers.Authorization = `Signature version="1",keyId="${o.keyId}",algorithm="rsa-sha256",headers="${signed.map(([k]) => k).join(' ')}",signature="${signature}"`;
  return headers;
}

export async function askOracle(o: OracleAccess, now: number): Promise<ProviderCosts | null> {
  const url = new URL(`https://usageapi.${o.region}.oci.oraclecloud.com/20200107/usage`);
  const body = JSON.stringify({
    tenantId: o.tenancy,
    timeUsageStarted: `${monthStart(now)}T00:00:00Z`,
    timeUsageEnded: `${isoDay(now + 86_400_000)}T00:00:00Z`,
    granularity: 'DAILY',
    queryType: 'COST',
    // Same scope as the budget alert in infra/terraform.
    ...(o.compartment === o.tenancy ? {} : { filter: { operator: 'AND', dimensions: [{ key: 'compartmentId', value: o.compartment }] } }),
  });
  const spend = await attempt(
    (async () => {
      const res = await fetch(url, { method: 'POST', headers: await signOracle(o, url, body, now), body, signal: AbortSignal.timeout(TIMEOUT) });
      const { items } = await json<{ items: { computedAmount: number | null; currency: string | null }[] }>(res, 'Oracle usage');
      // Days without a charge have no currency, only spaces.
      const rows = items.map((i) => ({ amount: i.computedAmount ?? 0, currency: i.currency?.trim() || 'USD' }));
      return addUp(rows).filter((m, _, all) => m.amount !== 0 || all.length === 1);
    })()
  );
  return spend && { checkedAt: new Date(now).toISOString(), spend, usage: {} };
}

/** Cloud Run reads its own bill with its own identity; see services/telemetry-api/costs.go. */
export async function askGoogle(base: string, agent: string, now: number): Promise<ProviderCosts | null> {
  const body = await attempt(
    fetch(`${base}/api/costs`, { headers: { 'User-Agent': agent }, signal: AbortSignal.timeout(28_000) })
      .then((res) => json<{ spend: Money[] | null; pending?: boolean; requests: number | null; cpuSeconds: number | null }>(res, 'Cloud Run costs'))
  );
  if (!body) return null;
  const usage: Partial<Record<MeterId, number>> = {};
  if (typeof body.requests === 'number') usage['run-requests'] = body.requests;
  if (typeof body.cpuSeconds === 'number') usage['run-cpu'] = body.cpuSeconds;
  if (!body.spend && Object.keys(usage).length === 0) return null;
  const checkedAt = new Date(now).toISOString();
  // Google can take days to write the first rows of a month. If the bill is
  // merely late, usage says what it will be. If it cannot be read, nothing does.
  if (!body.spend && body.pending && usage['run-requests'] !== undefined && usage['run-cpu'] !== undefined) {
    return { checkedAt, spend: [{ amount: cloudRunPrice(usage['run-requests'], usage['run-cpu']), currency: 'USD' }], estimated: true, usage };
  }
  return { checkedAt, spend: body.spend && addUp(body.spend), usage };
}
