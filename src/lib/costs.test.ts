import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOMAIN, fixedUse, format, headroom, monthly, onlyCloudRun, whatIf, type ProviderCosts } from './costs.ts';

const now = Date.parse('2026-12-26T12:00:00Z');
const p = (spend: ProviderCosts['spend'], checkedAt = '2026-12-26T11:00:00Z'): ProviderCosts => ({ checkedAt, spend, usage: {} });

test('the total is only claimed when everybody answered', () => {
  const free = p([{ amount: 0, currency: 'CZK' }]);
  assert.equal(format(monthly({ cloudflare: p([]), oracle: free, google: free }, now)!), `$${(DOMAIN.amount / 12).toFixed(2)}`);
  assert.equal(monthly({ cloudflare: p([]), oracle: null, google: free }, now), null);
  assert.equal(monthly({ cloudflare: p([]), oracle: p(null), google: free }, now), null);
  assert.equal(monthly({ cloudflare: p([]), oracle: p([], '2026-12-20T00:00:00Z'), google: free }, now), null);
  assert.equal(monthly(undefined, now), null);
});

test('money', () => {
  assert.equal(format([]), '$0.00');
  assert.equal(format([{ amount: 1, currency: 'USD' }, { amount: 0.5, currency: 'EUR' }, { amount: 1, currency: 'USD' }]), '$2.00 + €0.50');
  assert.equal(format([{ amount: 0.001, currency: 'USD' }]), '$0.001');
  assert.equal(format([{ amount: 0.00002 / 20.8, currency: 'USD' }]), '$0.000001'); // a real bill
  assert.equal(format([{ amount: 0.1 + 0.2 - 0.3, currency: 'USD' }]), '$0.00');
});

test('what if', () => {
  const fixed = { worker: 1500, object: 2900, rows: 0 };
  assert.deepEqual(fixedUse(100, { 'worker-requests': 1600, 'object-requests': 3000, 'rows-written': 300 }), fixed);
  assert.equal(fixedUse(100, { 'worker-requests': 1600 }), null);
  assert.equal(headroom(100, fixed), 250); // rows run out first
  assert.equal(whatIf(1, 100, fixed).extra, 0);
  const n = headroom(100, fixed);
  assert.equal(whatIf(n, 100, fixed).extra, 0);
  assert.ok(whatIf(n + 1, 100, fixed).extra >= 5);
  // 1M a day: 30M Worker requests and 30M object requests a month.
  assert.ok(Math.abs(whatIf(10_000, 100, fixed).extra - (5 + 20.045 * 0.3 + 30 * 0.15 + 70)) < 1e-9);
  assert.equal(onlyCloudRun(1, 100).extra, 0);
  // 100M a day: compute stops at one busy instance, requests do not stop.
  const flood = onlyCloudRun(1e6, 100).extra;
  assert.ok(flood > 1199 && flood < 1201, String(flood));
});
