import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

function read(relativePath) {
  return fs.readFileSync(new URL(`../../${relativePath}`, import.meta.url), 'utf8');
}

test('generated transcoder outputs have one MediaMTX publisher and non-overlapping rollout fencing', () => {
  const source = read('deploy/k8s/base/live-video/mediamtx/workload.yaml');
  assert.match(
    source,
    /"\~\^tenants\/\[A-Za-z0-9\._-\]\+\/agents\/\[A-Za-z0-9\._-\]\+\/\[A-Za-z0-9\._-\]\+\/\(sd_h264\|hd_hevc\)\$":/,
  );
  assert.match(source, /overridePublisher: no/);
  assert.match(
    source,
    /name: mediamtx[\s\S]*?replicas: 1[\s\S]*?strategy:\s*\n(?=[\s\S]{0,160}\s*type: RollingUpdate)(?=[\s\S]{0,160}\s*maxSurge: 0)(?=[\s\S]{0,160}\s*maxUnavailable: 1)/,
  );

  for (const relativePath of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
  ]) {
    const bundle = read(relativePath);
    assert.match(bundle, /overridePublisher: no/);
    assert.match(
      bundle,
      /name: mediamtx[\s\S]*?replicas: 1[\s\S]*?strategy:\s*\n(?=[\s\S]{0,160}\s*type: RollingUpdate)(?=[\s\S]{0,160}\s*maxSurge: 0)(?=[\s\S]{0,160}\s*maxUnavailable: 1)/,
    );
  }
});

test('ownership enforcement is configurable and enabled for veyviz-product', () => {
  const gateway = read('deploy/k8s/base/platform-core/api-gateway-core/configmap.yaml');
  const defaults = read('deploy/helm/veyviz-hub/values.yaml');
  const production = read('deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml');
  const worker = read('deploy/k8s/base/live-video/live-transcoder/workload.yaml');

  assert.match(gateway, /LIVE_TRANSCODER_OWNERSHIP_REQUIRED: <live-transcoder-ownership-required>/);
  assert.match(defaults, /liveTranscoderOwnershipRequired: 'false'/);
  assert.match(production, /liveTranscoderOwnershipRequired: 'true'/);
  assert.match(worker, /LIVE_TRANSCODER_OWNERSHIP_TTL_MS: '15000'/);
  assert.match(
    worker,
    /name: live-transcoder[\s\S]*?strategy:\s*\n(?=[\s\S]{0,160}\s*type: RollingUpdate)(?=[\s\S]{0,160}\s*maxSurge: 0)(?=[\s\S]{0,160}\s*maxUnavailable: 1)/,
  );
});
