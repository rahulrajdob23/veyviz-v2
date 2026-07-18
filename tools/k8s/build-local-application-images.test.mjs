#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const scriptPath = path.join(repoRoot, 'tools', 'k8s', 'build-local-application-images.ps1');

const expectedImages = [
  'alerts-service',
  'api-gateway',
  'analytics-service',
  'forensics-service',
  'cloud-processor',
  'live-transcoder',
  'mqtt-bridge',
  'signaling',
  'topology-service',
  'web',
  'mobile-experience-service',
  'recordings-service',
  'reports-service',
  'runtime-config-controller',
  'watchlist-service',
];

test('list mode enumerates the approved local image catalog without push behavior', () => {
  const result = runBuilder('-List');

  assert.equal(result.status, 0, result.stderr || result.stdout);
  for (const image of expectedImages) {
    assert.match(result.stdout, new RegExp(`^IMAGE ${image}\\b`, 'm'));
  }
  assert.match(result.stdout, /^STATUS: LIST checked=16$/m);
  assert.doesNotMatch(result.stdout, /\bdocker\s+push\b|--push\b/i);
});

test('unknown image names are rejected before docker is consulted', () => {
  const result = runBuilder('-Image', 'definitely-not-real');
  const output = `${result.stdout}\n${result.stderr}`.replace(/\s+/g, ' ');

  assert.notEqual(result.status, 0);
  assert.match(output, /Unknown image "definitely-not-real"/);
});

function runBuilder(...args) {
  return spawnSync('powershell', ['-NoProfile', '-File', scriptPath, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    windowsHide: true,
  });
}
