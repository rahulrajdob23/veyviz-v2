import assert from 'node:assert/strict';
import test from 'node:test';

import { validateProductionRollbackManifest } from './validate-production-rollback-target.mjs';

const authorityDeployments = [
  'device-identity-service',
  'operations-ledger-service',
  'runtime-config-controller',
  'lpr-service',
]
  .map(
    (name) => `---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${name}
spec: {}
`,
  )
  .join('');

test('accepts only an authenticated authority-cutover rollback target', () => {
  const manifest = `
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: mongodb
spec:
  template:
    spec:
      containers:
        - name: mongodb
          args: [--bind_ip_all, --auth, --keyFile=/run/mongodb-auth/keyfile]
${authorityDeployments}`;

  assert.deepEqual(validateProductionRollbackManifest(manifest), {
    ok: true,
    mongoAuthEnforced: true,
    requiredAuthorities: 4,
  });
});

test('rejects a rollback target that would disable Mongo authentication', () => {
  const manifest = `
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: mongodb
spec:
  template:
    spec:
      containers:
        - name: mongodb
          args: [--bind_ip_all]
${authorityDeployments}`;

  assert.throws(
    () => validateProductionRollbackManifest(manifest),
    /would disable Mongo authentication/,
  );
});

test('rejects a rollback target missing an extracted authority', () => {
  const manifest = `
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: mongodb
spec:
  template:
    spec:
      containers:
        - name: mongodb
          args: [--auth, --keyFile=/run/mongodb-auth/keyfile]
`;

  assert.throws(() => validateProductionRollbackManifest(manifest), /device-identity-service/);
});
