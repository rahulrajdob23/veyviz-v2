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
