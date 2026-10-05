'use strict';
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash, X509Certificate } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = process.cwd(), sha = bytes => createHash('sha256').update(bytes).digest('hex');
const expectedHead = 'f9a4c75787188da33fb32c012a7eed80cc393eea';
const retainedPath = 'artifacts/workflow-recovery-20261001/execution/ai-sync/applying-mock/native-consumer-2026-10-03T16-58-46.535Z-a69ed1d9-e765-4d4c-a9ed-09187636f9ed.json';
const old = JSON.parse(fs.readFileSync(retainedPath));
const mode = process.argv[2] || 'main';
assert(['main', 'cold'].includes(mode));
const output = path.join(__dirname, `MR01-retained-authority-${mode}-20261005.json`);
const load = file => require(path.join(root, 'services/device-identity/dist', file + '.js'));
const pins = [
  'services/device-identity/src/persistence/device-identity-postgres.service.ts',
  'services/device-identity/dist/persistence/device-identity-postgres.service.js',
  'services/device-identity/src/persistence/device-identity.store.ts',
  'services/device-identity/dist/persistence/device-identity.store.js',
  'services/device-identity/src/domain/device-identity-authority.service.ts',
  'services/device-identity/dist/domain/device-identity-authority.service.js',
  'services/api-gateway/src/auth/internal-or-service-client-media-ingest.guard.ts',
  'services/api-gateway/dist/auth/internal-or-service-client-media-ingest.guard.js',
  retainedPath, path.relative(root, __filename),
];
const fingerprint = () => Object.fromEntries(pins.map(file => [file.replaceAll('\\', '/'), sha(fs.readFileSync(file))]));
const receipt = { family: 'MR01', mode, capturedAt: new Date().toISOString(), proofLayer: 'native registered authority read only', completed: false, checks: [], runtimeFlows: 0, mutations: 0, listeners: 0, identityDatabase: old.identityDatabase, tenantId: old.tenantId, retainedReceiptSHA256: sha(fs.readFileSync(retainedPath)), limits: ['No machine intake execution, certificate issuance, IAM mutation, clone, owner listener, human session, provider send or deployment.', 'Admission is scoped to the retained native registered identity database and tenant; no claim that every other database or external identity is absent.'] };
const check = name => receipt.checks.push({ name, passed: true });
(async () => {
  let db;
  try {
    receipt.head = execFileSync('rtk', ['git', 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
    assert.equal(receipt.head, expectedHead);
    receipt.pinsBefore = fingerprint();
    assert.equal(old.identityDatabase, 'workflow_ai_sync_dd52a379afdc49b6a8bc74f46cbbf6ab');
    assert.equal(old.tenantId, 'applying-01e1801c');
    for (const key of Object.keys(process.env)) if (/^DEVICE_IDENTITY_DB_/.test(key)) delete process.env[key];
    Object.assign(process.env, { DEVICE_IDENTITY_DB_HOST: '127.0.0.1', DEVICE_IDENTITY_DB_PORT: '51470', DEVICE_IDENTITY_DB_USER: 'workflow_forensics', DEVICE_IDENTITY_DB_NAME: old.identityDatabase, DEVICE_IDENTITY_DB_SSLMODE: 'disable', DEVICE_IDENTITY_DB_POOL_MAX: '1' });
    const { DeviceIdentityPostgresService } = load('persistence/device-identity-postgres.service');
    const { DeviceIdentityStore } = load('persistence/device-identity.store');
    const { IntegrationSubscriptionStore } = load('persistence/integration-subscription.store');
    const { IntegrationSubscriptionsService } = load('domain/integration-subscriptions.service');
    const { DeviceIdentityAuthorityService } = load('domain/device-identity-authority.service');
    db = new DeviceIdentityPostgresService();
    // Every SQL operation is read only, including the public native response derivation.
    await db.query('set default_transaction_read_only = on');
    assert.equal((await db.query('show default_transaction_read_only')).rows[0].default_transaction_read_only, 'on');
    const store = new DeviceIdentityStore(db);
    const authority = new DeviceIdentityAuthorityService(store, undefined, undefined, new IntegrationSubscriptionsService(new IntegrationSubscriptionStore(db)), undefined);
    const originalRows = await store.listServiceClients(old.tenantId);
    receipt.originalRegistrySHA256 = sha(JSON.stringify(originalRows));
    const registered = (await authority.serviceClientList(old.tenantId)).data;
    assert(registered.some(row => row.clientId === old.issued.clientId));
    receipt.registeredClients = registered.map(row => ({ clientId: row.clientId, requestedPurposes: row.requestedPurposes, effectiveRuntimePermissions: row.effectiveRuntimePermissions, adminStatus: row.adminStatus, onboardingState: row.onboardingState, certificateStatus: row.certificateSummary?.status }));
    const existing = registered.find(row => row.clientId === old.issued.clientId);
    const certs = await store.listCertificates(old.tenantId, 'service_client', old.issued.clientId, true);
    const cert = certs.find(row => row.fingerprint === old.issued.fingerprint);
    assert(cert && !cert.revokedAt);
    const state = path.join(root, old.stateDirectory), credentialFile = path.join(state, 'issued-identity.dpapi');
    assert(fs.existsSync(credentialFile));
    const credentialHash = sha(fs.readFileSync(credentialFile));
    const { credentials } = require('../ai-sync/applying-mock/issued-credentials.cjs');
    const stored = credentials(state);
    const x509 = new X509Certificate(stored.workerCertificate);
    assert.equal(x509.fingerprint256.replaceAll(':', '').toLowerCase(), old.issued.fingerprint);
    assert(new Date(x509.validTo).getTime() > Date.now());
    assert(x509.checkPrivateKey(require('node:crypto').createPrivateKey(stored.workerKey)));
    receipt.retainedCredential = { file: path.relative(root, credentialFile).replaceAll('\\', '/'), sha256: credentialHash, nativeFingerprint: cert.fingerprint, validTo: x509.validTo, keyMatchesCertificate: true };
    check('same retained DPAPI certificate/key matches native registered unrevoked certificate');
    receipt.required = { purpose: 'ai_rule_measurements_ingest', permission: 'topology.ai_rule_measurements.ingest', route: 'POST /api/topology/measurement-frames/v2', cameraGrant: 'existing native IAM camera scope required after capability admission' };
    receipt.admittedPublisherCount = registered.filter(row => row.adminStatus === 'active' && row.onboardingState === 'certificate_active' && row.requestedPurposes.includes(receipt.required.purpose) && row.effectiveRuntimePermissions.includes(receipt.required.permission)).length;
    receipt.existingClient = receipt.registeredClients.find(row => row.clientId === old.issued.clientId);
    assert.equal(receipt.admittedPublisherCount, 0);
    assert(!existing.requestedPurposes.includes(receipt.required.purpose));
    assert(!existing.effectiveRuntimePermissions.includes(receipt.required.permission));
    check('native retained registry has zero active measurement publishers; no security writes to make one');
    receipt.firstUnmetPrerequisite = 'Retained machine client has an active certificate but lacks the measurement purpose/capability. O1 cannot start through this identity. A separately authorized existing measurement client/certificate and native camera grant are required.';
    assert.equal(sha(JSON.stringify(await store.listServiceClients(old.tenantId))), receipt.originalRegistrySHA256);
    assert.equal(sha(fs.readFileSync(credentialFile)), credentialHash);
    receipt.pinsAfter = fingerprint();
    assert.deepEqual(receipt.pinsAfter, receipt.pinsBefore);
    check('registry rows, credential bytes, source/dist and frozen candidate unchanged');
    receipt.maxRssMiB = Math.round(process.resourceUsage().maxRSS / 1024);
    receipt.completed = true;
    receipt.familyAccepted = false;
  } catch (error) {
    receipt.error = { name: error.name, code: error.code, message: error.message };
    process.exitCode = 1;
  } finally {
    await db?.onModuleDestroy();
    receipt.resourcesClosed = true;
    fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify({ output: path.relative(root, output), completed: receipt.completed, checks: receipt.checks.length, admittedPublisherCount: receipt.admittedPublisherCount, resourcesClosed: true, error: receipt.error }));
  }
})();
