'use strict';
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const assert = require('node:assert/strict'), { createHash } = require('node:crypto'), yaml = require('yaml');
const root = path.resolve(__dirname, '../../../..'), tenantId = 'gated-community';
const owner = path.join(root, 'artifacts/workflow-recovery-20261001/execution/owners');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pin = file => ({ path: file, sha256: sha(fs.readFileSync(file)) });
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const recordingPath = path.join(owner, 'staging-machine-recording.json');
const facePath = path.join(owner, 'staging-forensics.json');
const helmPath = 'C:/secure/acceptance-helm-release-139-20261006.json';
const recording = json(recordingPath), face = json(facePath);
assert.equal(recording.tenantId, tenantId); assert.equal(face.tenantId, tenantId);
const client = recording.steps.find(x => x.actor === 'human-admin' && x.method === 'GET' && x.result?.data?.clientId)?.result.data;
assert.equal(client.clientId, recording.fixture.clientId);
assert.deepEqual(client.effectiveRuntimePermissions, ['recordings.ingest.write']);
assert.equal(recording.certificate.secretMaterialStored, false);
assert.equal(face.search.accepted, false);
const secret = json(helmPath), outer = Buffer.from(secret.data.release, 'base64');
const packed = Buffer.from(outer.toString(), 'base64'), clear = zlib.gunzipSync(packed);
const helm = JSON.parse(clear);
assert.equal(helm.name, 'veyviz-staging'); assert.equal(helm.namespace, 'veyviz-staging');
assert.equal(helm.version, 139); assert.equal(helm.info.status, 'deployed');
const docs = yaml.parseAllDocuments(helm.manifest).map(x => x.toJSON()).filter(Boolean);
const config = docs.find(x => x.kind === 'ConfigMap' && x.metadata.name === 'forensics-service-config');
assert(config);
const globalId = config.data.FORENSICS_CALLBACK_CLIENT_ID?.trim();
const tenantMap = JSON.parse(config.data.FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON);
assert.equal(globalId, ''); assert.deepEqual(tenantMap, {});
const consuming = docs.filter(x => x.kind === 'Deployment' && ['forensics-service', 'forensics-dependency-facade'].includes(x.metadata.name));
assert.equal(consuming.length, 2);
for (const d of consuming) for (const c of d.spec.template.spec.containers) {
  assert((c.envFrom ?? []).some(e => e.configMapRef?.name === config.metadata.name));
  assert(!(c.env ?? []).some(e => /^FORENSICS_CALLBACK_CLIENT_ID/.test(e.name)));
}
const facadeSource = path.join(root, 'services/forensics/src/domains/forensics/forensics-owner.facade.ts');
const facadeDist = path.join(root, 'services/forensics/dist/domains/forensics/forensics-owner.facade.js');
const guardSource = path.join(root, 'services/api-gateway/src/auth/internal-or-service-client-media-ingest.guard.ts');
const guardDist = path.join(root, 'services/api-gateway/dist/auth/internal-or-service-client-media-ingest.guard.js');
const { ForensicsOwnerFacade } = require(facadeDist);
const { InternalOrServiceClientMediaIngestGuard } = require(guardDist);
const before = Object.fromEntries(['FORENSICS_CALLBACK_CLIENT_ID', 'FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON'].map(k => [k, process.env[k]]));
let dependencyCalls = 0;
const noDependency = new Proxy({}, { get() { dependencyCalls++; throw new Error('Dependency calls forbidden in bounded identity control'); } });
const facade = new ForensicsOwnerFacade(noDependency), checks = [];
try {
  process.env.FORENSICS_CALLBACK_CLIENT_ID = globalId;
  process.env.FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON = JSON.stringify(tenantMap);
  assert.throws(() => facade.assertCallbackIdentity(tenantId, { sub: client.clientId, principalType: 'user' }), /client principal/);
  assert.throws(() => facade.assertCallbackIdentity(tenantId, { sub: client.clientId, principalType: 'client' }), /not configured for tenant/);
  checks.push('Native owner rejects user principal and rejects machine principal with retained unconfigured callback identity');
} finally {
  for (const [k, v] of Object.entries(before)) v === undefined ? delete process.env[k] : process.env[k] = v;
}
assert.equal(dependencyCalls, 0);
(async () => {
  const guard = new InternalOrServiceClientMediaIngestGuard({
    resolvePermissions: async () => client.effectiveRuntimePermissions,
    resolveAllowedCameraIds: async () => { throw new Error('Unexpected camera lookup before missing-permission refusal'); },
  });
  const req = { path: '/api/lpr/recognitions', headers: { 'x-machine-ingress-kind': 'service-client' },
    body: { camera: { id: recording.fixture.cameraId }, agent: { id: recording.fixture.floorId } },
    user: { tenantId, sub: client.clientId, principalType: 'client', authnMethod: 'service-client-mtls', permissions: client.effectiveRuntimePermissions } };
  // Avoid testing the independent internal-token branch: this control supplies trusted machine ingress.
  const internalBefore = process.env.INTERNAL_SERVICE_TOKEN;
  process.env.INTERNAL_SERVICE_TOKEN = 'fixture-admission-nonsecret-control';
  try { await assert.rejects(guard.canActivate({ switchToHttp: () => ({ getRequest: () => req }) }), /permission denied/); }
  finally { internalBefore === undefined ? delete process.env.INTERNAL_SERVICE_TOKEN : process.env.INTERNAL_SERVICE_TOKEN = internalBefore; }
  checks.push('Native gateway refuses retained recording-only permissions on exact proposed LPR route before camera admission');
  const report = {
    kind: 'retained-native-recordings-linked-fixture-admission', capturedAt: new Date().toISOString(), tenantId,
    status: 'HELD', acceptedWorkflow: false, remoteRequests: 0, remoteWrites: 0, authSubmissions: 0,
    sourcePins: [recordingPath, facePath, helmPath, facadeSource, facadeDist, guardSource, guardDist, __filename].map(pin),
    recordingClient: { clientId: client.clientId, effectiveRuntimePermissions: client.effectiveRuntimePermissions,
      hasRequiredLprPermission: false, reusablePrivateCredentialRetained: false,
      cameraScopeForLpr: 'UNPROVEN: retained recording binding does not grant lpr.recognitions.ingest' },
    callbackOwner: { retainedHelmRevision: helm.version, configMap: config.metadata.name,
      globalClientConfigured: Boolean(globalId), tenantClientConfigured: Boolean(tenantMap[tenantId]),
      consumingDeployments: consuming.map(x => x.metadata.name), matchingCallbackOwnerClient: null,
      missingField: 'FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON[gated-community]',
      acceptedSearchTaskRetained: false },
    checks, resourcesClosed: true,
    missingEvidence: [
      'Current native registered service-client list: tenant, active status, purpose/capability, certificate-active status; no client-name inference.',
      'Current native IAM allowed-camera resolution for existing authorized lpr.recognitions.ingest principal IDs and exact canonical camera.',
      'Private reference to existing registered, unrevoked, valid matching mTLS certificate/key; fde credential was ephemeral and not retained.',
      'Current deployed owner callback configuration and exact registered callback principal IDs; retained Helm139 has no configured tenant callback owner.',
      'Parent-admitted candidate release preserving recording.id, canonical topology/media metadata, no-match policy/downstream effect qualification, typed snapshot reference, and exact search/task/processor association.',
    ],
    limitations: ['Read-only retained evidence plus bounded native controls; no current live registry completeness, current certificate status, current Helm freshness, or native camera grant claim.', 'No new identities, grants, certificates, policy changes, fixtures, search/callback requests, external messages, listeners, builds or services.'],
  };
  clear.fill(0); packed.fill(0); outer.fill(0);
  const output = path.join(__dirname, 'retained-preflight.json');
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ output: path.relative(root, output).replaceAll('\\', '/'), sha256: sha(fs.readFileSync(output)), status: report.status, checks: checks.length, remoteRequests: 0, dependencyCalls, resourcesClosed: true }));
})().catch(error => { console.error(JSON.stringify({ error: error.name, code: error.code ?? null })); process.exitCode = 1; });
