import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import yaml from 'js-yaml';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const sourcePath = path.join(
  repoRoot,
  'deploy/k8s/base/live-video/secret-provider-class-placeholders.yaml',
);

test('live-video mounts its owner-specific internal service token at the shared runtime path', () => {
  const documents = [];
  yaml.loadAll(fs.readFileSync(sourcePath, 'utf8'), (document) => documents.push(document));

  const secretProviderClass = documents.find(
    (document) =>
      document?.kind === 'SecretProviderClass' &&
      document?.metadata?.name === 'live-video-secret-manager-placeholder',
  );
  assert.ok(secretProviderClass, 'live-video SecretProviderClass must exist');

  const secrets = yaml.load(secretProviderClass.spec.parameters.secrets);
  const internalToken = secrets.find((secret) => secret.path === 'INTERNAL_SERVICE_TOKEN');

  assert.deepEqual(internalToken, {
    resourceName:
      'projects/<project-id>/secrets/<secret-prefix>-live-video-internal-service-token/versions/<version>',
    path: 'INTERNAL_SERVICE_TOKEN',
  });
  assert.equal(
    secrets.some(
      (secret) =>
        secret.path === 'INTERNAL_SERVICE_TOKEN' &&
        secret.resourceName.includes('-api-internal-service-token/versions/'),
    ),
    false,
    'live-video must not reuse the API Gateway internal service token',
  );
});
