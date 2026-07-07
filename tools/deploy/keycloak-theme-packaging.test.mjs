import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

function readRepoFile(...segments) {
  return fs.readFileSync(path.join(repoRoot, ...segments), 'utf8');
}

test('GKE Keycloak bootstrap selects the configured login theme', () => {
  const bootstrap = readRepoFile(
    'deploy',
    'helm',
    'veyviz-hub',
    'templates',
    'keycloak-prod-bootstrap.yaml',
  );

  assert.match(bootstrap, /const loginTheme = env\('KEYCLOAK_LOGIN_THEME', 'veyviz'\)/);
  assert.match(bootstrap, /loginTheme,/);
  assert.match(bootstrap, /KEYCLOAK_LOGIN_THEME/);
});

test('Keycloak login theme displays the realm display name', () => {
  const loginTemplate = readRepoFile('keycloak', 'themes', 'veyviz', 'login', 'login.ftl');

  assert.match(loginTemplate, /realm\.displayName/);
  assert.match(loginTemplate, /\$\{tenantName\}/);
});

test('Keycloak login theme supports browser password managers without reset links', () => {
  const loginTemplate = readRepoFile('keycloak', 'themes', 'veyviz', 'login', 'login.ftl');

  assert.match(loginTemplate, /<form[^>]+id="kc-form-login"[^>]+autocomplete="on"/);
  assert.match(loginTemplate, /name="username"[\s\S]*?autocomplete="username"/);
  assert.match(loginTemplate, /name="password"[\s\S]*?autocomplete="current-password"/);
  assert.doesNotMatch(loginTemplate, /loginResetCredentialsUrl/);
  assert.doesNotMatch(loginTemplate, /doForgotPassword/);
});

test('the production Keycloak image packages all approved theme directories', () => {
  const dockerfile = readRepoFile('docker', 'keycloak', 'Dockerfile');

  assert.match(dockerfile, /FROM\s+\$\{KEYCLOAK_BASE_IMAGE\}/);
  assert.match(dockerfile, /keycloak\/themes\/\s+\/opt\/keycloak\/themes\//);
});

test('QA pre-onboarding deploys the themed Keycloak image by digest', () => {
  const values = readRepoFile(
    'deploy',
    'helm',
    'veyviz-hub',
    'values-qa-preonboarding.yaml',
  );

  assert.match(values, /keycloak:\s*\r?\n\s+repository:\s+asia-south1-docker\.pkg\.dev\/veyviz-qa\/veyviz-qa\/keycloak/);
  assert.match(values, /keycloak:\s*[\s\S]*?\r?\n\s+digest:\s+sha256:[a-f0-9]{64}/);
  assert.doesNotMatch(values, /keycloak:\s*[\s\S]*?\r?\n\s+repository:\s+quay\.io\/keycloak\/keycloak/);
});
