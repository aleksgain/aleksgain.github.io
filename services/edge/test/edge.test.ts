import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DrillKind, NodeEvent } from '../../../src/lib/evidence.ts';
import { joinDrills, nextPlan, planFor, summarise, type Mark } from '../src/drills.ts';
import { classify, latencyRows, slotFor } from '../src/stats.ts';

const at = (s: string) => Date.parse(s);

test('the plan matches the one the node computes', () => {
  // The same dates are checked in services/telemetry-api/drill_test.go.
  assert.deepEqual(planFor(at('2026-12-25T00:00:00Z')), { id: '2026-12-25', kind: 'api-crash', at: '2026-12-25T02:20:00Z' });
  assert.equal(planFor(at('2026-12-26T23:59:59Z')).kind, 'bad-release');
  assert.equal(planFor(at('2026-12-27T12:00:00Z')).kind, 'connector-kill');
  assert.equal(nextPlan(at('2026-12-25T02:20:00Z')).id, '2026-12-26');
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
