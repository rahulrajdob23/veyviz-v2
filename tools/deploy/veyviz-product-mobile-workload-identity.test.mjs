import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

import yaml from 'js-yaml';

const chart = 'deploy/helm/veyviz-hub';

test('greenfield production renders a non-empty GSA annotation for the mobile experience KSA', () => {
  const output = execFileSync(
    'helm',
    [
      'template',
      'veyviz-product',
      chart,
      '-f',
      `${chart}/veyviz-product-premium-shared-cost.yaml`,
      '--namespace',
      'veyviz-product',
      '--set',
      'imagePolicy.requireDigestImages=false',
    ],
    { encoding: 'utf8' },
  );
  const serviceAccount = yaml
    .loadAll(output)
    .find(
      (document) =>
        document?.kind === 'ServiceAccount' &&
        document?.metadata?.name === 'mobile-experience-service',
    );

  assert.ok(serviceAccount, 'expected the mobile-experience-service KSA to render');
  assert.match(
    serviceAccount.metadata.annotations?.['iam.gke.io/gcp-service-account'] ?? '',
    /^[^@\s]+@veyviz-product\.iam\.gserviceaccount\.com$/,
  );
});

test('production mobile experience renders its dedicated Mongo authority end to end', () => {
  const output = execFileSync(
    'helm',
    [
      'template',
      'veyviz-product',
      chart,
      '-f',
      `${chart}/veyviz-product-premium-shared-cost.yaml`,
      '--namespace',
      'veyviz-product',
      '--set',
      'imagePolicy.requireDigestImages=false',
    ],
    { encoding: 'utf8' },
  );
  const documents = yaml.loadAll(output);
  const deployment = documents.find(
    (document) =>
      document?.kind === 'Deployment' && document?.metadata?.name === 'mobile-experience-service',
  );
  const config = documents.find(
    (document) =>
      document?.kind === 'ConfigMap' &&
      document?.metadata?.name === 'mobile-experience-service-config',
  );
  const secretProviderClass = documents.find(
    (document) =>
      document?.kind === 'SecretProviderClass' &&
      document?.metadata?.name === 'mobile-experience-secret-manager-placeholder',
  );
  const mongodbIngress = documents.find(
    (document) =>
      document?.kind === 'NetworkPolicy' && document?.metadata?.name === 'mongodb-ingress',
  );

  assert.ok(deployment, 'expected the mobile experience deployment to render');
  assert.equal(config?.data?.MOBILE_EXPERIENCE_MONGO_DB, 'veyviz_mobile_experience');
  assert.match(
    secretProviderClass?.spec?.parameters?.secrets ?? '',
    /mobile-experience-mongo-uri[\s\S]*path: "MOBILE_EXPERIENCE_MONGO_URI"/,
  );
  const env = deployment.spec.template.spec.containers[0].env;
  assert.deepEqual(
    env.find((entry) => entry.name === 'MOBILE_EXPERIENCE_MONGO_URI_FILE'),
    {
      name: 'MOBILE_EXPERIENCE_MONGO_URI_FILE',
      value: '/run/secrets/veyviz/MOBILE_EXPERIENCE_MONGO_URI',
    },
  );
  assert.equal(
    deployment.spec.template.metadata.annotations[
      'secrets.veyviz.com/mobile-mongo-authority-contract'
    ],
    'v1',
  );
  assert.ok(
    mongodbIngress?.spec?.ingress?.[0]?.from?.some(
      (entry) =>
        entry.podSelector?.matchLabels?.['app.kubernetes.io/name'] === 'mobile-experience-service',
    ),
    'Mongo ingress must admit only the labeled mobile-experience workload contract',
  );
});
