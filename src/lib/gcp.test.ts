import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import project from '../../infra/gcp/project.json' with { type: 'json' };
import { GCP_URL } from './gcp.ts';

test('the Google project is filled in and browsers may reach it', () => {
  assert.match(project.projectNumber, /^[1-9]\d+$/, 'run infra/gcp/setup.sh, then fill in infra/gcp/project.json');
  assert.notEqual(project.projectId, 'TODO');
  assert.ok(fs.readFileSync('public/_headers', 'utf-8').includes(` ${GCP_URL} `), `connect-src in public/_headers needs ${GCP_URL}`);
});
