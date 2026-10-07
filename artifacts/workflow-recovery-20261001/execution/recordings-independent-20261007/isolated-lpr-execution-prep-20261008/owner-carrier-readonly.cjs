// Run only through the existing ready staging gateway container; no files or runtime configuration are changed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { firstValueFrom, timeout } = require('rxjs');
const clients = [];
const expectedFingerprint = null; // Host replaces only with a validated public SHA256 fingerprint after issuance.
const report = { target: 'veyviz-staging', tenantId: 'gated-community', clientId: 'workflow-playback-20261008-lpr-client', existingCompiledOwnerHelper: false, reads: [], mutations: 0 };
function errorClass(error) {
  const message = typeof error?.message === 'string' ? error.message : '';
  if (/register the client first/i.test(message)) return 'subject-not-found';
  if (/not found/i.test(message)) return 'other-not-found';
  if (/internal.*token|unauthorized|forbidden/i.test(message)) return 'authority-refused';
  if (/certificate|tls|self.signed|verify/i.test(message)) return 'tls-refused';
  if (error?.name === 'TimeoutError') return 'timeout';
  return 'unclassified-failure';
}
async function main() {
  const helper = require('./dist/common/internal-tcp-client');
  const { requireOwnerInternalToken } = require('./dist/common/owner-internal-token');
  report.existingCompiledOwnerHelper = true;
  report.helperSha256 = crypto.createHash('sha256').update(fs.readFileSync(require.resolve('./dist/common/internal-tcp-client'))).digest('hex');
  const configs = [
    { owner: 'DeviceIdentity', hostEnvKeys: ['DEVICE_IDENTITY_SERVICE_HOST'], portEnvKeys: ['DEVICE_IDENTITY_SERVICE_PORT'], defaultHost: 'device-identity-service', defaultPort: 7012, valueKey: 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN', fileKey: 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE' },
    { owner: 'IAM', hostEnvKeys: ['IAM_SERVICE_HOST', 'IAM_HOST'], portEnvKeys: ['IAM_SERVICE_PORT', 'IAM_PORT'], defaultHost: 'iam-service', defaultPort: 7013, valueKey: 'IAM_INTERNAL_SERVICE_TOKEN', fileKey: 'IAM_INTERNAL_SERVICE_TOKEN_FILE' },
  ];
  const owners = configs.map(config => {
    const client = helper.createInternalTcpClient(config); clients.push(client);
    // Inspect actual constructed options, never emit CA or token bytes.
    const tls = client.tlsOptions ?? client.options?.tlsOptions;
    assert.ok(tls && tls.rejectUnauthorized === true && tls.minVersion === 'TLSv1.2' && tls.ca?.length > 0, 'Native TLS owner transport is not qualified');
    const token = requireOwnerInternalToken(config.owner, config.valueKey, config.fileKey);
    return { owner: config.owner, client, token };
  });
  report.tlsConfiguredAndVerified = true;
  const tenantId = report.tenantId, clientId = report.clientId;
  const reads = [
    { owner: owners[0], command: 'service-client.certificates.list', payload: { tenantId, clientId } },
    { owner: owners[0], command: 'service-client.registry.get', payload: { tenantId, clientId } },
    { owner: owners[1], command: 'iam.permissions.resolve', payload: { tenantId, body: { principalType: 'client', principalId: clientId, context: { cameraId: 'workflow-owner-20261002-fde507d6-camera' } } } },
    { owner: owners[1], command: 'iam.allowed_cameras.resolve', payload: { tenantId, body: { principalType: 'client', principalIds: [clientId], permissionId: 'lpr.recognitions.ingest' } } },
  ];
  for (const read of reads) {
    try {
      const value = await firstValueFrom(read.owner.client.send({ cmd: read.command }, { ...read.payload, internalToken: read.owner.token }).pipe(timeout(6000)));
      if (read.command === 'service-client.registry.get') {
        assert.ok(expectedFingerprint && value?.data && !Array.isArray(value.data), 'Unexpected native registry response');
        const client = value.data;
        assert.equal(client.tenantId, tenantId); assert.equal(client.clientId, clientId); assert.equal(client.adminStatus, 'active');
        assert.deepEqual(client.requestedPurposes, ['lpr_recognitions_ingest']);
        assert.deepEqual(client.effectiveRuntimePermissions, ['lpr.recognitions.ingest']);
        assert.equal(client.permissionModel, 'scoped_runtime_bundle_v2');
        assert.equal(client.certificateSummary?.status, 'active'); assert.equal(client.certificateSummary.fingerprint, expectedFingerprint);
        report.reads.push({ command: read.command, result: 'authenticated-native-registry', active: true, effectiveRuntimePermissions: client.effectiveRuntimePermissions, certificateFingerprintMatched: true });
      } else {
        assert.ok(Array.isArray(value?.data), 'Unexpected native list response');
        if (expectedFingerprint) {
          if (read.command === 'service-client.certificates.list') {
            const active = value.data.filter(c => !c.revokedAt && new Date(c.validTo).getTime() > Date.now());
            assert.equal(active.length, 1); assert.equal(active[0].fingerprint, expectedFingerprint);
            assert.equal(active[0].tenantId, tenantId); assert.equal(active[0].clientId, clientId);
          } else if (read.command === 'iam.permissions.resolve') assert.deepEqual(value.data, ['lpr.recognitions.ingest']);
          else assert.deepEqual([...new Set(value.data)].sort(), ['workflow-owner-20261002-fde507d6-camera']);
        } else assert.equal(value.data.length, 0, 'Preflight found existing authority; stop before writes');
        report.reads.push({ command: read.command, result: 'authenticated-native-list', count: value.data.length, ...(expectedFingerprint ? { exactPostCertificatePredicatePassed: true } : { requestedNewPrincipalAbsent: value.data.length === 0 }) });
      }
    } catch (error) {
      const classification = errorClass(error);
      report.reads.push({ command: read.command, result: classification, numericStatus: typeof error?.status === 'number' ? error.status : typeof error?.statusCode === 'number' ? error.statusCode : null });
      if (!(!expectedFingerprint && read.owner.owner === 'DeviceIdentity' && classification === 'subject-not-found' && (error.status === 404 || error.statusCode === 404))) throw error;
    }
  }
  report.carrierQualified = report.reads.length === 4;
  report.scopeQualifiedForNewPrincipal = Boolean(expectedFingerprint) && report.carrierQualified;
} 
main().catch(error => { report.carrierQualified = false; report.failureClass = errorClass(error); process.exitCode = 1; }).finally(() => { clients.forEach(client => client.close()); console.log(JSON.stringify(report)); });
