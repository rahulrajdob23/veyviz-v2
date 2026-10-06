'use strict';
// Preserve the released native Keycloak container; no A02 credential/session checkpoint access.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process'), c = require('./Applying-human-common.cjs'), r = require('../ai-sync/runtime.cjs');
async function start({ webUrl, cleanup, receipt, privateState }) {
  assert.equal(process.env.APPLYING_HUMAN_KEYCLOAK_LEASE, 'exclusive', 'root applying-human exclusive native KC lease');
  const closed = JSON.parse(fs.readFileSync(path.join(__dirname, '../dashboard-alerts/DA06-native-main-2026-10-05T22-38-54.834Z.json'))), container = 'workflow-w06-keycloak-26ad8a14';
  assert.equal(closed.completed, true); assert.equal(closed.keycloak.container, container); assert.equal(closed.keycloak.restoredStopped, true);
  const docker = args => execFileSync('docker', args, { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000, maxBuffer: 128 * 1024 }), inspected = JSON.parse(docker(['inspect', container]))[0];
  assert.equal(inspected.Id, closed.keycloak.existingContainerId); assert.equal(inspected.State.Running, false, 'root released stopped preserved KC'); assert.equal(inspected.Mounts.length, 0);
  const privateEnv = Object.fromEntries(inspected.Config.Env.map(value => { const at = value.indexOf('='); return [value.slice(0, at), value.slice(at + 1)]; })), password = privateEnv.KC_BOOTSTRAP_ADMIN_PASSWORD || privateEnv.KEYCLOAK_ADMIN_PASSWORD; assert(password?.length >= 32);
  const baseUrl = 'http://127.0.0.1:55415/keycloak'; for (const key of Object.keys(process.env)) if (/^(?:KEYCLOAK_|KC_)/i.test(key)) delete process.env[key];
  Object.assign(process.env, { KEYCLOAK_BASE_URL: baseUrl, KEYCLOAK_PUBLIC_BASE_URL: baseUrl, KEYCLOAK_ADMIN: 'admin', KEYCLOAK_ADMIN_USERNAME: 'admin', KEYCLOAK_ADMIN_REALM: 'master', KEYCLOAK_ADMIN_PASSWORD: password, KEYCLOAK_LOGIN_THEME: 'keycloak' });
  receipt.keycloak = { container, existingContainerId: inspected.Id, preserved: true, A02CipherRead: false, A02TokensRedeemed: 0, passwordResets: 0, stopped: false };
  cleanup.push(() => { docker(['stop', '--time', '10', container]); assert.equal(JSON.parse(docker(['inspect', container]))[0].State.Running, false); receipt.keycloak.stopped = true; });
  docker(['start', container]); await r.deadline((async () => { for (;;) { try { if ((await fetch(baseUrl + '/realms/master/.well-known/openid-configuration', { signal: AbortSignal.timeout(1500) })).status === 200) return; } catch {} await new Promise(resolve => setTimeout(resolve, 250)); } })(), 'applying_native_KC_startup', 90000);
  const { humans, webSecret } = await require('./Applying-human-identity.cjs').provision({ keycloakBase: baseUrl, webUrl, cleanup, receipt, privateState });
  return { baseUrl, humans, webSecret, webEnv: { KEYCLOAK_BASE_URL: baseUrl, KEYCLOAK_PUBLIC_BASE_URL: baseUrl, KEYCLOAK_ISSUER: baseUrl + '/realms/' + c.selected.tenantId, KEYCLOAK_JWKS_URL: baseUrl + '/realms/' + c.selected.tenantId + '/protocol/openid-connect/certs', KEYCLOAK_CLIENT_ID_API: 'hub-api', KEYCLOAK_CLIENT_ID_WEB: 'hub-web', KEYCLOAK_CLIENT_SECRET_WEB: webSecret, KEYCLOAK_ALLOWED_TENANTS: c.selected.tenantId, NEXT_PUBLIC_DEFAULT_TENANT: c.selected.tenantId, NEXTAUTH_URL: webUrl } };
}
module.exports = { start };
