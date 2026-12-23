import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NodeSummary } from './evidence.ts';
import { topologyHealth } from './health.ts';
import type { Snapshot } from './telemetry.ts';

const snapshot = { node: 'a' } as Snapshot;
const report = (node: 'a' | 'b', stale = false) => ({ node, stale }) as NodeSummary;
const both = { nodes: [report('a'), report('b')] };

test('nothing is green until something answered', () => {
  // A saved snapshot and old evidence must not keep anything green.
  assert.deepEqual(topologyHealth({ phase: 'offline', snapshot }, both), { 'cf-tunnel': 'down', 'node-a': 'down', 'node-b': 'down' });
  assert.deepEqual(topologyHealth({ phase: 'connecting', snapshot }, null), { 'cf-tunnel': 'unknown', 'node-a': 'unknown', 'node-b': 'unknown' });
});

test('the node that did not answer needs a fresh report', () => {
  const b = (e: Parameters<typeof topologyHealth>[1]) => topologyHealth({ phase: 'live', snapshot }, e)['node-b'];
  assert.equal(b(both), 'up');
  assert.equal(b({ nodes: [report('a'), report('b', true)] }), 'down');
  assert.equal(b({ nodes: [report('a')] }), 'down'); // never deployed
  assert.equal(b(null), 'unknown');
  assert.equal(topologyHealth({ phase: 'live', snapshot }, null)['node-a'], 'up');
});
