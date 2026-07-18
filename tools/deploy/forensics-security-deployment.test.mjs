import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const templates = [
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
];

function forensicsConfig(text) {
  const start = text.indexOf('name: forensics-service-config');
  assert.notEqual(start, -1);
  const dataStart = text.lastIndexOf('apiVersion: v1', start);
  return text.slice(dataStart, text.indexOf('\n---', start));
}

function forensicsSecretProvider(text) {
  const marker = 'name: forensics-service-secret-manager-placeholder';
  const start = text.lastIndexOf('apiVersion:', text.lastIndexOf(marker));
  return text.slice(start, text.indexOf('\n---', text.lastIndexOf(marker)));
}

test('forensics workload receives tenant config and no broad token or root Redis secret', () => {
  for (const file of templates) {
    const text = readFileSync(file, 'utf8');
    const config = forensicsConfig(text);
    const secrets = forensicsSecretProvider(text);
    assert.match(config, /VV_TENANT_MENU_CONFIG_JSON:/, file);
    assert.match(config, /FORENSICS_DEPENDENCY_JWT_SECRET_FILE:/, file);
    assert.doesNotMatch(config, /INTERNAL_SERVICE_TOKEN/, file);
    assert.doesNotMatch(config, /REDIS_URL/, file);
    assert.match(secrets, /forensics-dependency-jwt-secret/, file);
    assert.doesNotMatch(secrets, /api-internal-service-token|api-redis-url/, file);
  }
});

test('dependency facade is command-scoped and isolated from the owner workload', () => {
  const source = readFileSync(
    'services/forensics/src/dependencies/dependency-facade.service.ts',
    'utf8',
  );
  const helm = readFileSync(
    'deploy/helm/veyviz-hub/templates/forensics-dependency-facade.yaml',
    'utf8',
  );
  assert.match(source, /forensics dependency JWT claims are invalid|verifyForensicsDependencyJwt/);
  assert.match(source, /dependency command denied/);
  assert.doesNotMatch(source, /watchlist\.delete|recordings\.delete/);
  assert.match(helm, /app\.kubernetes\.io\/name: forensics-service/);
  assert.match(helm, /port: 7011/);
  assert.match(helm, /path: "REDIS_URL"/);
  assert.match(helm, /name: REDIS_URL_FILE/);
  assert.match(helm, /port: 6379/);
});
