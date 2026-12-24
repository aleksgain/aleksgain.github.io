import assert from 'node:assert/strict';
import { test } from 'node:test';
import { topologyHealth } from './health.ts';

test('each backend is judged by its own answers', () => {
  assert.deepEqual(topologyHealth({ phase: 'offline', edge: { phase: 'live' } }), { 'edge-worker': 'up', 'cf-tunnel': 'down', 'node-oci': 'down' });
  assert.deepEqual(topologyHealth({ phase: 'live', edge: { phase: 'offline' } }), { 'edge-worker': 'down', 'cf-tunnel': 'up', 'node-oci': 'up' });
  assert.deepEqual(topologyHealth({ phase: 'connecting', edge: { phase: 'connecting' } }), { 'edge-worker': 'unknown', 'cf-tunnel': 'unknown', 'node-oci': 'unknown' });
});
