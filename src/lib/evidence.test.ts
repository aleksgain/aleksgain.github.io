import assert from 'node:assert/strict';
import { test } from 'node:test';
import { outcome, runs, type Drill } from './evidence.ts';

test('runs collapse and cover the whole timeline', () => {
  assert.deepEqual(runs('aabx'), [
    { mark: 'a', start: 0, length: 2 },
    { mark: 'b', start: 2, length: 1 },
    { mark: 'x', start: 3, length: 1 },
  ]);
  assert.deepEqual(runs(''), []);
});

test('a night is only told as a success when it was measured as one', () => {
  const base: Drill = { id: '2026-12-24', kind: 'connector-kill', verdict: 'passed', observation: null };
  const seen = { intervalMs: 1000, probes: 360, failed: 62, longestGapSeconds: 62, p50Ms: 1, p95Ms: 2, faultAtProbe: 60, timeline: '' };
  assert.match(outcome({ ...base, observation: seen }), /gone for 62 s and came back/);
  assert.match(outcome(base), /No verdict/);
  assert.match(outcome({ ...base, verdict: 'failed', reason: 'the server did not roll back', observation: seen }), /did not go to plan/);
  const late = { ...base, kind: 'rebuild', verdict: 'failed', reason: 'the server had not come back when the Worker stopped watching' } as const;
  assert.match(outcome({ ...late, observation: { ...seen, restoredAfterSeconds: 11_520 } }), /It took 3 h 12 min to get it back/);
  assert.match(outcome({ ...base, verdict: 'skipped', reason: 'drills are switched off' }), /Called off/);
});
