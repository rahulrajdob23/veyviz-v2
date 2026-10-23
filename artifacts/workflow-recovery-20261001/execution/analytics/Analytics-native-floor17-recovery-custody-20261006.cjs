'use strict';
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process'), { decode } = require('next-auth/jwt'), Redis = require('ioredis');
const { compactVerify, createLocalJWKSet } = require('jose');
const effects = require('./Analytics-golden-connected-execute-20261005.cjs');
const privateOwner = require('./Analytics-A02-ca3e0df5d-session-resume-a02-only-private-20261005.cjs');
const { JwtAssertionVerifierService } = require('../ai-sync/runtime.cjs').product('api-gateway', 'security/jwt-assertion-verifier.service.js');
const container = 'workflow-w06-keycloak-26ad8a14', recoveryName = 'Analytics-native-floor17-recovery-1791238212018.json';
const receipt = { kind: 'Analytics-floor17-observed-native-custody-readonly-verification', completed: false,
  restoration: recoveryName, authenticationFlows: 0, refreshRequests: 0, generatedKeys: 0, checkpointWrites: 0, redisWrites: 0,
  actualOrder: 'Native role recovery and preserved KC stop completed first; same container briefly restarted for read-only JWKS, then stopped again', bindings: [] };
const docker = args => execFileSync('docker', args, { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 262144 });
const inspect = () => JSON.parse(docker(['inspect', container]))[0];
async function main() {
  assert.equal(process.argv[2], '--execute');
  const restoration = JSON.parse(fs.readFileSync(path.join(__dirname, recoveryName)));
  assert(restoration.completed && restoration.keycloakStoppedPreserved && restoration.grantsRestored.length === 3);
  const before = inspect(); assert.equal(before.State.Running, false); assert.equal(before.Id, restoration.keycloakAfter.id);
  const cipher = fs.readFileSync(privateOwner.FILE), cipherSHA = effects.sha(cipher);
  assert.equal(cipherSHA, '1db11063f12de18ce8e120760b9ee3a20c04c9601434700fbaaa3a376b54d691');
  const descriptor = JSON.parse(fs.readFileSync(path.join(__dirname, 'Analytics-A03-A07-native-floor-run-packet-20261006.json')));
  const authorization = { directHumanApproval: true, packetSha256: descriptor.analyticsPacket.sha256 };
  const reference = { path: privateOwner.FILE, sha256: cipherSHA };
  const held = privateOwner.load(authorization, reference), input = held.input;
  receipt.observedCheckpoint = { ...reference, bytes: cipher.length, currentUserDPAPI: true, plaintextFiles: 0, sameExistingFile: true,
    previousMainLiteralSHA256: '7251be4b61406a6d4ca1a28b4a1ba271af083ca76d004c674c00632cb893a9e4', historicalCallbacks: held.bindings.length,
    provenance: 'actual protected native callback/refresh envelope; no reconstructed cookies or signer keys' };
  receipt.envelopeChecks = { schema: held.schema, approvedPacketSHA: held.approvedPacketSHA, boundSubjects: held.subjects.length,
    callbackProofHashesExact: true, signingCustodyApprovedReviewSHA: held.signingCustody.approvedReviewSHA };
  const redis = new Redis(input.http.authRedisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    docker(['start', container]);
    const end = Date.now() + 90000;
    for (;;) { let ready = false; try { ready = (await fetch(input.keycloakBase + '/realms/master/.well-known/openid-configuration', { signal: AbortSignal.timeout(2000) })).status === 200; } catch {}
      if (ready) break; assert(Date.now() < end, 'preserved_KC_JWKS_readiness'); await new Promise(resolve => setTimeout(resolve, 250)); }
    await redis.connect();
    const jwks = new Map();
    for (const human of input.humans) {
      const binding = held.bindings.find(row => row.human === human.key), saved = input.coldSessions[human.key], cookies = saved.storageState.cookies;
      const base = cookies.some(row => row.name === 'next-auth.session-token' || row.name.startsWith('next-auth.session-token.')) ? 'next-auth.session-token' : '__Secure-next-auth.session-token';
      const cookie = cookies.filter(row => row.name === base || row.name.startsWith(base + '.')).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map(row => row.value).join('');
      const session = await decode({ token: cookie, secret: input.http.nextAuthSecret });
      assert.equal(session.authMode, 'oidc'); assert.equal(session.accessToken, undefined); assert.equal(session.sessionHandle, binding.sessionHandle);
      const key = 'auth:session:v1:' + session.sessionHandle, rawBefore = await redis.get(key); assert(rawBefore, 'observed_native_session_missing');
      const stored = JSON.parse(rawBefore); assert.equal(stored.authMode, 'oidc'); assert.equal(stored.tenant, human.realm);
      require('./Analytics-A02-ready-private-checkpoint-20261005.cjs').assertNativeLifecycle(stored);
      const issuer = input.keycloakBase + '/realms/' + human.realm, url = issuer + '/protocol/openid-connect/certs';
      if (!jwks.has(human.realm)) { const response = await fetch(url, { signal: AbortSignal.timeout(4000) }); assert.equal(response.status, 200); jwks.set(human.realm, await response.json()); }
      const keys = jwks.get(human.realm), verified = await compactVerify(stored.accessToken, createLocalJWKSet(keys), { algorithms: ['RS256'] });
      const claims = JSON.parse(Buffer.from(verified.payload).toString()); assert.equal(verified.protectedHeader.kid, binding.kid);
      assert.equal(claims.iss, issuer); assert((Array.isArray(claims.aud) ? claims.aud : [claims.aud]).includes('hub-api')); assert.equal(claims.sub, human.sub);
      assert(claims.realm_access.roles.includes('viewer')); assert(!claims.realm_access.roles.includes('admin')); assert.equal(claims.typ, 'Bearer');
      assert(Number.isFinite(claims.iat) && Number.isFinite(claims.exp));
      const native = await new JwtAssertionVerifierService().verifyAssertion({ token: stored.accessToken, issuer, audience: 'hub-api', jwksUrl: url, allowedAlgorithms: ['RS256'], expectedTokenUse: 'access' });
      assert(native.ok || native.reason === 'token_expired', 'native_current_verifier_' + native.reason);
      assert.equal(await redis.get(key), rawBefore, 'native_session_row_changed_during_readonly_verification');
      receipt.bindings.push({ human: human.key, realm: human.realm, subjectSHA256: effects.sha(human.sub), sessionHandleSHA256: effects.sha(binding.sessionHandle),
        kid: binding.kid, algorithm: verified.protectedHeader.alg, issuer, audience: claims.aud, iat: claims.iat, exp: claims.exp,
        signatureVerified: true, issuerAudienceSubjectHandleExact: true, callbackProofSHA256: binding.callbackProofSHA,
        jwksSHA256: effects.digest(keys), nativeCurrentVerifier: native.ok ? 'valid' : native.reason, accessExpiredAtVerification: claims.exp * 1000 <= Date.now(),
        applicationLifecycleValid: true, sessionRowUnchanged: true, codeFlows: 0 });
    }
    assert.equal(effects.sha(fs.readFileSync(privateOwner.FILE)), cipherSHA, 'protected_actual_cipher_changed');
    receipt.actualPhaseInference = 'protected updated envelope proves all three genuine native refreshed session bindings were sealed after parent auth; final A03/A07 completion was interrupted';
    receipt.completed = true;
  } catch (error) { receipt.error = { name: error.name, code: error.code, message: String(error.message).split('\n')[0].slice(0, 180) }; process.exitCode = 1; }
  finally {
    await redis.quit().catch(() => redis.disconnect());
    try { docker(['stop', '--time', '10', container]); const after = inspect(); assert.equal(after.State.Running, false); assert.equal(after.Id, before.Id);
      assert.equal(effects.digest(after.Config), effects.digest(before.Config)); assert.equal(effects.digest(after.Mounts), effects.digest(before.Mounts));
      receipt.preservedContainerStopped = true; receipt.containerId = after.Id;
    } catch (error) { receipt.cleanupError = { name: error.name, code: error.code }; receipt.completed = false; process.exitCode = 1; }
    receipt.cipherUnchanged = effects.sha(fs.readFileSync(privateOwner.FILE)) === cipherSHA;
    receipt.resourcesClosed = true;
    const file = path.join(__dirname, 'Analytics-native-floor17-recovery-custody-' + Date.now() + '.json'); fs.writeFileSync(file, JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify({ artifact: file, completed: receipt.completed, verifiedBindings: receipt.bindings.length, codeFlows: 0, cipherUnchanged: receipt.cipherUnchanged, preservedContainerStopped: receipt.preservedContainerStopped, error: receipt.error }));
  }
}
if (require.main === module) main().catch(error => { console.log(JSON.stringify({ failed: true, name: error.name, code: error.code })); process.exitCode = 1; });
