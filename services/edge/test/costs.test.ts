import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { afterEach, test } from 'node:test';
import { askCloudflare, askGoogle, askOracle } from '../src/costs.ts';

const now = Date.parse('2026-12-26T12:34:56Z');
const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });
const answer = (fn: (url: URL, init: RequestInit) => unknown) => {
  globalThis.fetch = (async (url: string | URL, init: RequestInit) => {
    const body = fn(new URL(String(url)), init);
    return body === undefined ? new Response('no', { status: 403 }) : Response.json(body);
  }) as typeof fetch;
};

test('Oracle accepts the signature', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const o = { region: 'eu-frankfurt-1', tenancy: 't', compartment: 'c', keyId: 't/u/f', key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string };
  answer((url, init) => {
    const h = init.headers as Record<string, string>;
    const names = /headers="([^"]+)"/.exec(h.Authorization)![1].split(' ');
    const value: Record<string, string> = { ...h, '(request-target)': `post ${url.pathname}`, host: url.host, 'content-length': String(Buffer.byteLength(init.body as string)) };
    const signature = /signature="([^"]+)"$/.exec(h.Authorization)![1];
    assert.ok(createVerify('sha256').update(names.map((n) => `${n}: ${value[n]}`).join('\n')).verify(publicKey, signature, 'base64'));
    const q = JSON.parse(init.body as string);
    assert.deepEqual([q.timeUsageStarted, q.timeUsageEnded], ['2026-12-01T00:00:00Z', '2026-12-27T00:00:00Z']);
    return { items: [{ computedAmount: 0, currency: ' ' }, { computedAmount: 1.25, currency: 'EUR' }, { computedAmount: null, currency: null }] };
  });
  assert.deepEqual((await askOracle(o, now))?.spend, [{ amount: 1.25, currency: 'EUR' }]);
  answer(() => ({ items: [{ computedAmount: 0, currency: 'EUR' }] }));
  assert.deepEqual((await askOracle(o, now))?.spend, [{ amount: 0, currency: 'EUR' }]);
  answer(() => undefined);
  assert.equal(await askOracle(o, now), null);
});

test('Cloudflare: one refusal does not hide the rest, and is not zero', async () => {
  answer((url, init) => {
    if (url.pathname.endsWith('/billable-usage')) return undefined;
    const { query, variables } = JSON.parse(init.body as string);
    assert.equal(variables.d, '2026-12-25');
    if (query.includes('Periodic')) return { data: null, errors: [{ message: 'unknown field' }] };
    return { data: { viewer: { accounts: [{ rows: [{ sum: { requests: 1500 } }, { sum: { requests: 2 } }] }] } }, errors: null };
  });
  assert.deepEqual(await askCloudflare({ account: 'a', token: 't' }, now), {
    checkedAt: '2026-12-26T12:34:56.000Z', spend: null, usage: { 'worker-requests': 1502, 'object-requests': 1502 },
  });
  answer(() => undefined);
  assert.equal(await askCloudflare({ account: 'a', token: 't' }, now), null);
});

test('Google', async () => {
  answer(() => ({ spend: null, requests: 43200, cpuSeconds: 80 }));
  const unreadable = await askGoogle('https://x', 'agent', now);
  assert.deepEqual([unreadable?.spend, unreadable?.estimated, unreadable?.usage], [null, undefined, { 'run-requests': 43200, 'run-cpu': 80 }]);
  answer(() => ({ spend: null, pending: true, requests: 43200, cpuSeconds: 80 }));
  const late = await askGoogle('https://x', 'agent', now);
  assert.deepEqual([late?.spend, late?.estimated], [[{ amount: 0, currency: 'USD' }], true]);
  answer(() => ({ spend: null, pending: true, requests: 4_000_000, cpuSeconds: 80 }));
  assert.deepEqual((await askGoogle('https://x', 'agent', now))?.spend, [{ amount: 0.8, currency: 'USD' }]);
  answer(() => ({ spend: null, pending: true, requests: null, cpuSeconds: 80 }));
  assert.equal((await askGoogle('https://x', 'agent', now))?.spend, null);
  answer(() => ({ spend: null, requests: null, cpuSeconds: null }));
  assert.equal(await askGoogle('https://x', 'agent', now), null);
});
