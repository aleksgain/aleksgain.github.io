import assert from 'node:assert/strict';
import { test } from 'node:test';
import { topologyHealth } from './health.ts';

const standby = { phase: 'standby' } as const;
const saw = (up: boolean) => ({ backends: { gcp: { up, since: null, version: null, hourlyRequests: null } } });

test('each backend is judged by its own answers', () => {
  const a = topologyHealth({ phase: 'offline', edge: { phase: 'live' }, gcp: standby }, null);
  assert.deepEqual(a, { 'edge-worker': 'up', 'cf-tunnel': 'down', 'node-oci': 'down', 'node-gcp': 'unknown' });
  const b = topologyHealth({ phase: 'live', edge: { phase: 'offline' }, gcp: standby }, null);
  assert.deepEqual(b, { 'edge-worker': 'down', 'cf-tunnel': 'up', 'node-oci': 'up', 'node-gcp': 'unknown' });
});

test('the check from the Worker only counts while Cloud Run is on standby', () => {
  const live = { phase: 'live', edge: { phase: 'live' } } as const;
  assert.equal(topologyHealth({ ...live, gcp: standby }, saw(true))['node-gcp'], 'up');
  assert.equal(topologyHealth({ ...live, gcp: standby }, saw(false))['node-gcp'], 'down');
  assert.equal(topologyHealth({ phase: 'offline', edge: { phase: 'offline' }, gcp: { phase: 'offline' } }, saw(true))['node-gcp'], 'down');
});
