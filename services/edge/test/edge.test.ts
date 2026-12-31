import assert from 'node:assert/strict';
import { startRebuild } from '../src/rebuild.ts';
import { test } from 'node:test';
import type { DrillKind, NodeEvent } from '../../../src/lib/evidence.ts';
import { joinDrills, nextPlan, planFor, summarise, type Mark } from '../src/drills.ts';
import { classify, latencyRows, slotFor } from '../src/stats.ts';

const at = (s: string) => Date.parse(s);

test('the plan matches the one the node computes', () => {
  // The same dates are checked in services/telemetry-api/drill_test.go.
  assert.deepEqual(planFor(at('2026-12-25T00:00:00Z')), { id: '2026-12-25', kind: 'registry-gone', at: '2026-12-25T02:20:00Z' });
  const kinds = Array.from({ length: 9 }, (_, i) => planFor(at('2027-01-08T23:59:59Z') + i * 86_400_000).kind);
  assert.equal(kinds.join(' '), 'disk-full rebuild api-crash slow registry-gone bad-release connector-kill worker-gone reboot');
  assert.equal(nextPlan(at('2026-12-25T02:20:00Z')).id, '2026-12-26');
});

test('each round has every drill once, in another order', () => {
  const round = (n: number) => Array.from({ length: 9 }, (_, i) => planFor((n * 9 + i) * 86_400_000).kind);
  const orders = Array.from({ length: 50 }, (_, i) => round(2300 + i));
  assert.ok(orders.every((o) => new Set(o).size === 9));
  assert.ok(new Set(orders.map(String)).size > 45);
});

function verdict(kind: DrillKind, timeline: string, events: Partial<NodeEvent>[] = [{}], fault = 4) {
  const marks = [...timeline].map((mark) => ({ mark, ms: mark === 'o' ? 20 : undefined }) as Mark);
  const list = events.map((e) => ({ type: 'drill', at: '2026-12-25T02:20:00Z', id: '2026-12-25', kind, outcome: 'ran', ...e }) as NodeEvent);
  const [d] = joinDrills(list, new Map([['2026-12-25', { kind, observation: summarise(marks, fault) }]]));
  return `${d.verdict}: ${d.reason ?? ''}`;
}

test('verdicts', () => {
  const rolledBack = { type: 'release', drill: true, outcome: 'rolled_back', id: undefined } as const;
  assert.equal(verdict('connector-kill', 'oooo' + 'x'.repeat(95) + 'oooo'), 'passed: ');
  assert.match(verdict('connector-kill', 'oooo' + 'x'.repeat(121) + 'oooo'), /^failed: the server was gone for 121 s/);
  assert.match(verdict('connector-kill', 'oooooooo'), /^inconclusive: the fault never showed/);
  assert.match(verdict('api-crash', 'ooxoxxoo'), /^inconclusive: the server was already failing/);
  assert.match(verdict('api-crash', 'ooooxxxx'), /^failed: the server had not come back/);
  assert.equal(verdict('api-crash', 'oooooooo'), 'passed: ');
  assert.equal(verdict('bad-release', 'ooooxxxo', [{}, rolledBack]), 'passed: ');
  assert.match(verdict('bad-release', 'ooooxxxo'), /^failed: the server did not roll back/);
  assert.match(verdict('bad-release', 'ooooxx!o', [{}, rolledBack]), /^failed: the broken release/);
  assert.match(verdict('api-crash', 'oooo????oo'), /^inconclusive: the Worker missed/);
  assert.match(verdict('api-crash', 'ooooxxoo', []), /^inconclusive: the server did not report/);
  assert.match(verdict('api-crash', 'oooooooo', [{ outcome: 'skipped', reason: 'off' }]), /^skipped: off/);
});

test('a quiet fault must stay quiet, and a loud one must show', () => {
  assert.equal(verdict('disk-full', 'oooooooooo'), 'passed: ');
  assert.match(verdict('disk-full', 'ooooxxxxxxoo'), /^failed: the server was gone for 6 s/);
  assert.match(verdict('reboot', 'oooooooooo'), /^inconclusive: the fault never showed/);
});

test('when the Worker is switched off, the server judges it, and has to hold out', () => {
  const timeline = 'oooo' + 'x'.repeat(120) + 'oo';
  assert.equal(verdict('worker-gone', 'o'.repeat(12), [{ timeline, faultAtProbe: 4 }]), 'passed: ');
  assert.match(verdict('worker-gone', 'ooooxxxxxxoo', [{ timeline, faultAtProbe: 4 }]), /^failed: the server did not hold out/);
  assert.match(verdict('worker-gone', 'o'.repeat(12), [{ timeline: 'ooooxxxx', faultAtProbe: 4 }]), /^failed: the Worker had not come back/);
  assert.match(verdict('worker-gone', 'o'.repeat(12), [{ timeline: '<b>', faultAtProbe: 4 }]), /^inconclusive: the server did not say/);
});

test('nobody reports a rebuild, so what was seen decides', () => {
  assert.equal(verdict('rebuild', 'ooooxxxxoo', []), 'passed: ');
  assert.match(verdict('rebuild', 'ooooxxxxxx', []), /^failed: the server had not come back/);
  assert.match(verdict('rebuild', 'oooooooooo', [{ outcome: 'skipped', reason: 'Oracle had no free machine' }]), /^skipped: Oracle had no/);
  assert.equal(summarise([...'oxxxo'].map((mark) => ({ mark }) as Mark), 1, 10_000).longestGapSeconds, 30);
});

test('a hole does not hide a gap', () => {
  assert.equal(summarise([...'oxx?xo'].map((mark) => ({ mark }) as Mark), 1).longestGapSeconds, 4);
});

test('bots cannot write on the site', () => {
  assert.equal(classify('/robots.txt'), null);
  assert.deepEqual(classify('/.ENV/'), { category: 'secrets', path: '/.env' });
  assert.deepEqual(classify('/<script>alert(1)</script>.php'), { category: 'php', path: '' });
  assert.deepEqual(classify('/hello'), { category: 'other', path: '' });
});

test('latency rows', () => {
  const rows = latencyRows([{ colo: 'PRG', slot: slotFor(12), n: 10 }, { colo: 'PRG', slot: slotFor(9999), n: 1 }, { colo: 'VIE', slot: 0, n: 1 }]);
  assert.deepEqual(rows[0], { colo: 'PRG', samples: 11, p50Ms: 12.8, p95Ms: 2500 });
  assert.equal(rows[1].colo, 'VIE');
});

test('the rebuild is started with the token, and a refusal is not fatal', async () => {
  const seen: [string, RequestInit][] = [];
  const github = (status: number) => (async (url: string, init: RequestInit) => (seen.push([url, init]), new Response(null, { status }))) as typeof fetch;
  assert.equal(await startRebuild(undefined, github(204)), false);
  assert.equal(seen.length, 0);
  assert.equal(await startRebuild('t', github(204)), true);
  assert.match(seen[0][0], /terraform\.yml\/dispatches$/);
  assert.deepEqual(JSON.parse(String(seen[0][1].body)), { ref: 'main', inputs: { task: 'rebuild' } });
  assert.equal(await startRebuild('t', github(401)), false);
});
