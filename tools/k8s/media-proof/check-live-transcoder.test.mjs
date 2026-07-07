import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  validateLiveTranscoderProof,
  validateLiveTranscoderProofDocuments,
} from './check-live-transcoder.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

test('live-transcoder media proof passes base manifests', async () => {
  const result = await validateLiveTranscoderProof({ repoRoot });

  assert.equal(result.valid, true, result.issues.map((issue) => issue.message).join('\n'));
  assert.deepEqual(result.summary.generatedConfigMaps, ['runtime-config-live-transcoder-cameras']);
  assert.equal(result.summary.liveTranscoderConsumesGeneratedConfigMap, true);
  assert.deepEqual(result.summary.pathTemplates, {
    source: 'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_source',
    target: 'tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_hevc',
  });
  assert.equal(result.summary.liveTranscoderDeployment, 'present');
  assert.equal(result.summary.liveTranscoderServicePlaceholder, 'service-pack');
  assert.deepEqual(result.summary.publicExposureFindings, []);
});

test('live-transcoder media proof rejects public raw media exposure', () => {
  const result = validateLiveTranscoderProofDocuments([
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: {
        name: 'mediamtx',
        annotations: {
          'connectivity.veyviz.com/raw-rtsp-public': 'true',
        },
      },
      spec: {
        type: 'LoadBalancer',
        ports: [{ name: 'rtsp', port: 8554 }],
      },
    },
    {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: {
        name: 'vernemq',
        annotations: {
          'connectivity.veyviz.com/raw-mqtt-public': 'true',
        },
      },
      spec: {
        type: 'NodePort',
        ports: [{ name: 'mqtts', port: 8883 }],
      },
    },
  ]);

  const messages = result.issues.map((issue) => issue.message).join('\n');
  assert.equal(result.valid, false);
  assert.match(messages, /LoadBalancer/);
  assert.match(messages, /NodePort/);
  assert.match(messages, /raw-rtsp-public/);
  assert.match(messages, /raw-mqtt-public/);
});

test('live-video runbook documents live-transcoder media proof command', async () => {
  const readme = await readFile(
    path.join(repoRoot, 'deploy/k8s/base/live-video/README.md'),
    'utf8',
  );

  assert.match(readme, /tools\/k8s\/media-proof\/check-live-transcoder\.mjs/);
  assert.match(readme, /runtime-config-live-transcoder-cameras/);
  assert.match(readme, /LIVE_TRANSCODER_SOURCE_PATH_TEMPLATE/);
  assert.match(readme, /no public raw RTSP or MQTT/i);
});
