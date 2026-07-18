import assert from 'node:assert/strict';
import test from 'node:test';

import { buildTailscaleImageValues } from './generate-tailscale-image-values.mjs';

const registry = 'asia-south1-docker.pkg.dev/veyviz-product/veyviz';
const digest = `sha256:${'a'.repeat(64)}`;

test('generates digest-pinned Tailscale operator and proxy values', () => {
  const result = buildTailscaleImageValues(
    {
      images: {
        'tailscale-operator': { repository: `${registry}/tailscale-operator`, digest },
        'tailscale-proxy': { repository: `${registry}/tailscale-proxy`, digest },
      },
    },
    registry,
  );

  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.deepEqual(result.values['tailscale-operator'].operatorConfig.image, {
    repository: `${registry}/tailscale-operator`,
    digest,
  });
  assert.deepEqual(result.values['tailscale-operator'].proxyConfig.image, {
    repository: `${registry}/tailscale-proxy`,
    digest,
  });
});

test('rejects missing, upstream, and non-digest Tailscale evidence', () => {
  const result = buildTailscaleImageValues(
    {
      images: {
        'tailscale-operator': {
          repository: 'docker.io/tailscale/k8s-operator',
          digest: 'latest',
        },
      },
    },
    registry,
  );

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /tailscale-operator must use asia-south1/);
  assert.match(result.issues.join('\n'), /immutable sha256 digest/);
  assert.match(result.issues.join('\n'), /missing external mirror digest for tailscale-proxy/);
});
