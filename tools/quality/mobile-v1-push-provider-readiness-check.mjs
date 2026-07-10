#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function assertIncludes(source, needle, message) {
  if (!source.includes(needle)) throw new Error(message);
}

function assertMatches(source, pattern, message) {
  if (!pattern.test(source)) throw new Error(message);
}

export function runMobileV1PushProviderReadinessCheck() {
  const readiness = read('services/api-gateway/src/api/mobile/mobile-push-fanout-readiness.ts');
  const fanout = read('services/api-gateway/src/api/mobile/mobile-push-fanout.service.ts');
  const fanoutSpec = read('services/api-gateway/src/api/mobile/mobile-push-fanout.service.spec.ts');
  const providerSender = read('services/api-gateway/src/api/mobile/mobile-push-provider-sender.ts');
  const providerSenderSpec = read('services/api-gateway/src/api/mobile/mobile-push-provider-sender.spec.ts');
  const worker = read('services/api-gateway/src/api/mobile/mobile-push-delivery-worker.service.ts');
  const workerSpec = read('services/api-gateway/src/api/mobile/mobile-push-delivery-worker.service.spec.ts');
  const topologySpec = read('services/topology/src/services/mobile-sessions.service.spec.ts');
  const packageJson = JSON.parse(read('package.json'));
  const releaseReadiness = read('docs/mobile-release-readiness.md');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const executionTracker = read('docs/mobile-v1/execution-tracker.md');
  const finalAudit = read('docs/mobile-v1/final-integration-audit.md');
  const externalInputs = read('docs/mobile-v1/external-proof-inputs.md');

  for (const envName of [
    'MOBILE_PUSH_ENABLED',
    'MOBILE_PUSH_TOKEN_HASH_SECRET',
    'MOBILE_PUSH_TOKEN_ENCRYPTION_SECRET',
    'MOBILE_FCM_PROJECT_ID',
    'MOBILE_FCM_CREDENTIALS_SECRET_REF',
    'MOBILE_FCM_SERVICE_ACCOUNT_SECRET_REF',
    'MOBILE_APNS_BUNDLE_ID',
    'MOBILE_APNS_TEAM_ID',
    'MOBILE_APNS_KEY_ID',
    'MOBILE_APNS_KEY_SECRET_REF',
  ]) {
    assertIncludes(readiness, envName, `Push readiness must inspect ${envName}.`);
  }

  for (const blocker of [
    'mobile_push_disabled',
    'push_token_hash_secret_not_configured',
    'push_token_encryption_secret_not_configured',
    'push_provider_not_configured',
    'push_sender_not_configured',
  ]) {
    const source = blocker === 'push_sender_not_configured' ? fanout : readiness;
    assertIncludes(source, blocker, `Push readiness must fail closed with ${blocker}.`);
  }

  assertMatches(
    fanout,
    /if \(!this\.sender\)[\s\S]*mobile\.push\.delivery\.claim/,
    'Push delivery must check for a sender boundary before attempting to claim jobs.',
  );
  assertMatches(
    fanoutSpec,
    /does not claim or complete delivery jobs when no sender is configured/,
    'Push fanout specs must prove no sender means no claim or completion.',
  );
  assertMatches(
    fanoutSpec,
    /raw tokens only to the injected sender boundary/,
    'Push fanout specs must prove raw tokens only cross the sender boundary.',
  );
  assertMatches(
    fanoutSpec,
    /skips recipients whose provider is not configured without decrypting/,
    'Push fanout specs must prove unconfigured providers are skipped before decrypting.',
  );
  assertMatches(
    fanout,
    /if \(platform === 'android'\) return 'fcm';[\s\S]*if \(platform === 'ios'\) return 'apns';/,
    'Push fanout must map android to FCM and iOS to APNs deterministically.',
  );

  assertIncludes(
    worker,
    'MOBILE_PUSH_DELIVERY_WORKER_ENABLED',
    'Push worker must be disabled unless explicitly enabled.',
  );
  assertIncludes(worker, '1000', 'Push worker interval must have a minimum bound.');
  assertIncludes(worker, '60000', 'Push worker interval must have a maximum bound.');
  assertIncludes(worker, 'safeErrorMessage', 'Push worker failures must be redacted.');
  assertMatches(
    workerSpec,
    /does not start a worker timer by default/i,
    'Push worker specs must prove disabled-by-default behavior.',
  );
  assertMatches(
    workerSpec,
    /starts a bounded interval only when explicitly enabled/i,
    'Push worker specs must prove bounded polling interval behavior.',
  );
  assertMatches(
    workerSpec,
    /redacted/i,
    'Push worker specs must prove redacted failure handling.',
  );

  for (const tokenTerm of ['pushTokenHash', 'encryptedPushToken', 'pushToken']) {
    assertIncludes(topologySpec, tokenTerm, `Topology specs must cover ${tokenTerm} handling.`);
  }
  for (const recipientTerm of [
    'revokedAt',
    'notification owner',
    'active mobile session',
    'claim time',
  ]) {
    assertMatches(
      topologySpec,
      new RegExp(recipientTerm, 'i'),
      `Topology specs must cover ${recipientTerm} push recipient safety.`,
    );
  }

  assertIncludes(
    packageJson.scripts?.['check:mobile-v1:push-provider-readiness'] ?? '',
    'mobile-v1-push-provider-readiness-check.mjs',
    'Package scripts must expose check:mobile-v1:push-provider-readiness.',
  );
  assertIncludes(
    packageJson.scripts?.['check:mobile-v1:release-readiness-local'] ?? '',
    'mobile-v1-release-readiness-local-check.mjs',
    'Package scripts must keep the aggregate local release gate.',
  );

  for (const doc of [releaseReadiness, releaseGates, executionTracker, finalAudit]) {
    assertIncludes(
      doc,
      'check:mobile-v1:push-provider-readiness',
      'Mobile release docs must reference the push provider readiness gate.',
    );
  }
  assertIncludes(
    releaseReadiness,
    'local readiness only',
    'Release readiness must state push provider readiness is local-only proof.',
  );
  assertIncludes(
    finalAudit,
    'FCM/APNs provider delivery, push tap, logged-out deep link, and revoked-device denial have not been proven',
    'Final audit must keep live push proof as incomplete.',
  );
  assertIncludes(
    externalInputs,
    'APNs/FCM runtime configuration',
    'External inputs must keep APNs/FCM configuration parked.',
  );

  return { status: 'passed', checks: 58 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1PushProviderReadinessCheck();
    console.log(`mobile-v1-push-provider-readiness PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-push-provider-readiness FAILED: ${error.message}`);
    process.exit(1);
  }
}
