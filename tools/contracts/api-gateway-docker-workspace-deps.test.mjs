import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

async function readRepoFile(filePath) {
  return await readFile(filePath, 'utf8');
}

test('api gateway Dockerfile copies contract and internal-rpc package metadata before install', async () => {
  const dockerfile = await readRepoFile('services/api-gateway/Dockerfile');

  assert.match(
    dockerfile,
    /COPY\s+libs\/contracts\/package\.json\s+libs\/contracts\/package\.json/,
  );
  assert.match(
    dockerfile,
    /COPY\s+libs\/internal-rpc\/package\.json\s+libs\/internal-rpc\/package\.json/,
  );
  assert.match(dockerfile, /COPY\s+libs\/shared\/package\.json\s+libs\/shared\/package\.json/);
});

test('api gateway Dockerfile installs workspace dependency filters', async () => {
  const dockerfile = await readRepoFile('services/api-gateway/Dockerfile');

  assert.match(dockerfile, /--filter\s+@veyviz\/contracts\.\.\./);
  assert.match(dockerfile, /--filter\s+@veyviz\/internal-rpc\.\.\./);
  assert.match(dockerfile, /--filter\s+@veyviz\/shared\.\.\./);
  assert.match(dockerfile, /--filter\s+@veyviz\/api-gateway\.\.\./);
});

test('api gateway Dockerfile copies and builds workspace dependencies before api gateway', async () => {
  const dockerfile = await readRepoFile('services/api-gateway/Dockerfile');

  assert.match(dockerfile, /COPY\s+libs\/contracts\s+\.\/libs\/contracts/);
  assert.match(dockerfile, /COPY\s+libs\/internal-rpc\s+\.\/libs\/internal-rpc/);
  assert.match(dockerfile, /COPY\s+libs\/shared\s+\.\/libs\/shared/);

  const contractsIndex = dockerfile.indexOf('pnpm --filter @veyviz/contracts build');
  const internalRpcIndex = dockerfile.indexOf('pnpm --filter @veyviz/internal-rpc build');
  const sharedIndex = dockerfile.indexOf('pnpm --filter @veyviz/shared build');
  const gatewayIndex = dockerfile.indexOf('pnpm --filter @veyviz/api-gateway build');

  assert.ok(contractsIndex >= 0, 'contracts build command missing');
  assert.ok(internalRpcIndex > contractsIndex, 'internal-rpc must build after contracts');
  assert.ok(
    sharedIndex > internalRpcIndex,
    'shared should build after internal-rpc in this Dockerfile',
  );
  assert.ok(gatewayIndex > sharedIndex, 'api-gateway must build after workspace libraries');
});

test('api gateway runtime excludes package managers that are not needed in production', async () => {
  const dockerfile = await readRepoFile('services/api-gateway/Dockerfile');
  const runnerIndex = dockerfile.lastIndexOf(' AS runner');

  assert.ok(runnerIndex >= 0, 'runner stage missing');
  const runner = dockerfile.slice(runnerIndex);
  // The removal used to be inline rm lines repeated in every service Dockerfile.
  // It now lives in one script so all 22 images strip the same things, and so a
  // base-image bump that moves the paths fails the build instead of silently
  // shipping npm. Assert the runner calls it, then assert what it does.
  assert.match(runner, /sh \/strip-package-managers\.sh/);
  assert.match(runner, /USER node/);
});

test('the package-manager strip script removes npm and fails when one survives', async () => {
  const script = await readRepoFile('docker/strip-package-managers.sh');

  assert.match(script, /node_modules\/npm/);
  assert.match(script, /node_modules\/corepack/);
  // Without this the script could no-op after a base-image change and every
  // image would keep a working package manager while the gate stayed green.
  assert.match(script, /exit 1/);
});
