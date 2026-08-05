import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const reportsDockerfilePath = 'services/reports/Dockerfile';

function readRequiredSource(filePath) {
  assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  return readFileSync(filePath, 'utf8');
}

test('reports Dockerfile copies data-authority package metadata before install', () => {
  const source = readRequiredSource(reportsDockerfilePath);

  assert.match(
    source,
    /COPY libs\/data-authority\/package\.json libs\/data-authority\/package\.json/,
  );
});

test('reports Dockerfile installs data-authority workspace dependency', () => {
  const source = readRequiredSource(reportsDockerfilePath);

  assert.match(source, /--filter @veyviz\/data-authority\.\.\./);
});

test('reports Dockerfile copies data-authority source before build', () => {
  const source = readRequiredSource(reportsDockerfilePath);

  assert.match(source, /COPY libs\/data-authority \.\/libs\/data-authority/);
});

test('reports runner gives Chromium a writable HOME', () => {
  const source = readRequiredSource(reportsDockerfilePath);
  const runnerIndex = source.indexOf('AS runner');
  assert.notEqual(runnerIndex, -1, 'runner stage must exist');

  // The chart runs this container as uid 10001, which has no /etc/passwd entry,
  // so HOME resolves to `/`. Chromium builds its crash-dumps directory from HOME,
  // cannot create /.config, and passes an empty --database= to
  // chrome_crashpad_handler; the handler refuses, the browser dies on SIGTRAP,
  // and the boot render probe kills the pod with a message that never says HOME.
  // Measured against the built image: uid 10001 fails, the image's own node uid
  // succeeds, read-only root filesystem makes no difference either way.
  assert.match(source.slice(runnerIndex), /^ENV HOME=\/tmp$/m);
});

test('reports Dockerfile builds data-authority before reports', () => {
  const source = readRequiredSource(reportsDockerfilePath);
  const dataAuthorityBuildIndex = source.indexOf('pnpm --filter @veyviz/data-authority build');
  const reportsBuildIndex = source.indexOf('pnpm --filter @veyviz/reports build');

  assert.notEqual(dataAuthorityBuildIndex, -1, 'data-authority build command must exist');
  assert.notEqual(reportsBuildIndex, -1, 'reports build command must exist');
  assert.ok(
    dataAuthorityBuildIndex < reportsBuildIndex,
    'data-authority must build before reports',
  );
});
