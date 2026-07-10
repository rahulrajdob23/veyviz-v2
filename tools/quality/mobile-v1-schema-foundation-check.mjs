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

export function runMobileV1SchemaFoundationCheck() {
  const preferences = read('services/topology/src/models/mobile-user-preference.model.ts');
  const pins = read('services/topology/src/models/mobile-user-pin.model.ts');
  const idempotency = read('services/topology/src/models/mobile-idempotency-key.model.ts');
  const sharedImports = read('services/topology/src/modules/shared-domain-imports.ts');
  const mobileCoreController = read('services/api-gateway/src/api/mobile/mobile-core.controller.ts');
  const mobileCoreService = read('services/api-gateway/src/api/mobile/mobile-core.service.ts');
  const topologyController = read('services/topology/src/domains/topology/topology.controller.ts');
  const topologyService = read('services/topology/src/domains/topology/topology.service.ts');
  const securityMatrix = read('services/api-gateway/src/api/mobile/mobile-security-matrix.spec.ts');
  const nativePorts = read('apps/mobile/src/services/veyvizPorts.ts');
  const nativeScreenState = read('apps/mobile/src/services/mobileScreenState.ts');
  const tracker = read('docs/mobile-v1/execution-tracker.md');
  const riskRegister = read('docs/mobile-v1/risk-register.md');
  const packageJson = JSON.parse(read('package.json'));

  for (const [name, source, collection] of [
    ['preferences', preferences, 'mobile_user_preferences'],
    ['pins', pins, 'mobile_user_pins'],
    ['idempotency', idempotency, 'mobile_idempotency_keys'],
  ]) {
    assertIncludes(source, `collection: '${collection}'`, `${name} model must use ${collection}.`);
    assertIncludes(source, 'timestamps: true', `${name} model must keep timestamps enabled.`);
    assertIncludes(source, 'tenantId', `${name} model must be tenant-scoped.`);
    assertIncludes(source, 'principalSub', `${name} model must be principal-scoped.`);
    assertIncludes(sharedImports, collectionToEntity(collection), `${name} entity must be registered.`);
  }

  assertMatches(
    preferences,
    /index\(\{ tenantId: 1, principalSub: 1 \}, \{ unique: true \}\)/,
    'Preferences must be unique per tenant and principal.',
  );
  assertIncludes(preferences, 'selectedSiteId', 'Preferences must support selected site.');
  assertIncludes(preferences, 'selectedFloorId', 'Preferences must support selected floor.');
  assertIncludes(preferences, 'notificationPrefs', 'Preferences must support notification prefs.');

  assertIncludes(pins, "'camera'", 'Pins must support camera targets.');
  assertIncludes(pins, "'site'", 'Pins must support site targets.');
  assertIncludes(pins, "'floor'", 'Pins must support floor targets.');
  assertIncludes(pins, "'zone'", 'Pins must support zone targets.');
  assertMatches(
    pins,
    /index\([\s\S]*tenantId: 1,[\s\S]*principalSub: 1,[\s\S]*targetType: 1,[\s\S]*targetId: 1[\s\S]*\{ unique: true \}/,
    'Pins must be unique per tenant/principal/target.',
  );

  assertIncludes(idempotency, 'endpoint', 'Idempotency keys must be endpoint-scoped.');
  assertIncludes(idempotency, 'idempotencyKey', 'Idempotency keys must store the client key.');
  assertIncludes(idempotency, 'requestHash', 'Idempotency keys must support request hash storage.');
  assertIncludes(idempotency, 'responseHash', 'Idempotency keys must support response hash storage.');
  assertIncludes(idempotency, 'expiresAt', 'Idempotency keys must expire.');
  assertIncludes(
    idempotency,
    'expireAfterSeconds: 0',
    'Idempotency keys must have TTL index semantics.',
  );
  assertMatches(
    idempotency,
    /index\([\s\S]*tenantId: 1,[\s\S]*principalSub: 1,[\s\S]*endpoint: 1,[\s\S]*idempotencyKey: 1[\s\S]*\{ unique: true \}/,
    'Idempotency keys must be unique per tenant/principal/endpoint/key.',
  );

  for (const schemaName of [
    'MobileUserPreferenceSchema',
    'MobileUserPinSchema',
    'MobileIdempotencyKeySchema',
  ]) {
    assertIncludes(sharedImports, schemaName, `Shared topology imports must register ${schemaName}.`);
  }
  for (const command of [
    'mobile.preference.get',
    'mobile.preference.upsert',
    'mobile.pins.list',
    'mobile.pin.upsert',
    'mobile.pin.delete',
  ]) {
    assertIncludes(topologyController, command, `Topology controller must expose ${command}.`);
  }
  for (const method of [
    'mobilePreferenceGet(',
    'mobilePreferenceUpsert(',
    'mobilePinsList(',
    'mobilePinUpsert(',
    'mobilePinDelete(',
  ]) {
    assertIncludes(topologyService, method, `Topology service must implement ${method}.`);
  }
  for (const route of [
    "Get('preferences')",
    "Post('preferences')",
    "Get('pins')",
    "Post('pins')",
    "Post('pins/delete')",
  ]) {
    assertIncludes(mobileCoreController, route, `Mobile core controller must expose ${route}.`);
  }
  for (const method of [
    'preferences(',
    'updatePreferences(',
    'listPins(',
    'upsertPin(',
    'deletePin(',
  ]) {
    assertIncludes(mobileCoreService, method, `Mobile core service must implement ${method}.`);
  }
  for (const matrixMethod of [
    "methodName: 'preferences'",
    "methodName: 'updatePreferences'",
    "methodName: 'pins'",
    "methodName: 'upsertPin'",
    "methodName: 'deletePin'",
  ]) {
    assertIncludes(securityMatrix, matrixMethod, `Security matrix must pin ${matrixMethod}.`);
  }
  for (const nativeMethod of [
    'getPreferences',
    'updatePreferences',
    'listPins',
    'upsertPin',
    'deletePin',
  ]) {
    assertIncludes(nativePorts, nativeMethod, `Native ports must expose ${nativeMethod}.`);
  }
  for (const nativePath of [
    "'/preferences'",
    "'/pins'",
    "'/pins/delete'",
  ]) {
    assertIncludes(nativePorts, nativePath, `Native ports must call Mobile BFF path ${nativePath}.`);
  }
  assertIncludes(
    nativeScreenState,
    'fetchSitesWithPreferences',
    'Native screen state must compose site selection with persisted preferences.',
  );
  assertIncludes(
    nativeScreenState,
    'fetchLiveGroupsWithPins',
    'Native screen state must compose live groups with persisted pins.',
  );
  assertIncludes(
    tracker,
    'check:mobile-v1:schema-foundation',
    'Execution tracker must reference the schema foundation gate.',
  );
  assertIncludes(
    riskRegister,
    'mobile_user_preferences',
    'Risk register must document additive mobile schema foundation.',
  );
  assertIncludes(
    packageJson.scripts?.['check:mobile-v1:schema-foundation'] ?? '',
    'mobile-v1-schema-foundation-check.mjs',
    'Package scripts must expose check:mobile-v1:schema-foundation.',
  );

  return { status: 'passed', checks: 66 };
}

function collectionToEntity(collection) {
  if (collection === 'mobile_user_preferences') return 'MobileUserPreferenceEntity';
  if (collection === 'mobile_user_pins') return 'MobileUserPinEntity';
  return 'MobileIdempotencyKeyEntity';
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1SchemaFoundationCheck();
    console.log(`mobile-v1-schema-foundation PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-schema-foundation FAILED: ${error.message}`);
    process.exit(1);
  }
}
