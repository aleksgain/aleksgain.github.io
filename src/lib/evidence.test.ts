import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { PREDICTED_GAP, outcome, runs, type Drill } from './evidence.ts';

test('runs collapse and cover the whole timeline', () => {
  assert.deepEqual(runs('aabx'), [
    { mark: 'a', start: 0, length: 2 },
    { mark: 'b', start: 2, length: 1 },
    { mark: 'x', start: 3, length: 1 },
  ]);
  assert.deepEqual(runs(''), []);
});

test('a night is only told as a success when it was measured as one', () => {
  const base: Drill = { id: '2026-12-24', kind: 'api-crash', victim: 'a', verdict: 'passed', observation: null, victimBackSeconds: null };
  const seen = { intervalMs: 500, probes: 600, failed: 3, longestGapSeconds: 1.5, p50Ms: 1, p95Ms: 2, faultAtProbe: 120, timeline: '' };
  assert.match(outcome({ ...base, observation: seen }), /Node B covered\. 3 of 600/);
  assert.match(outcome(base), /No verdict/);
  assert.match(outcome({ ...base, verdict: 'failed', reason: 'unreachable for 37 s', observation: seen }), /did not go to plan/);
  assert.match(outcome({ ...base, verdict: 'skipped', reason: 'drills are switched off' }), /Called off/);
});

test('limits shown on the site are the ones the API judges by', () => {
  const go = fs.readFileSync('services/telemetry-api/drill.go', 'utf-8');
  for (const [kind, limit] of Object.entries(PREDICTED_GAP)) assert.ok(go.includes(`"${kind}": ${limit}`), kind);
});
