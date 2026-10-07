const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const forge = require('node-forge');
const { request } = require(path.resolve('apps/web/node_modules/@playwright/test'));
const packetPath = path.join(__dirname, '../isolated-lpr-contracts-20261008/action-ready.json');
const packetBytes = fs.readFileSync(packetPath);
const packet = JSON.parse(packetBytes);
const { clientId, roleId, cameraScopeId } = packet.namespace;
const tenantId = 'gated-community';
const agentId = 'workflow-owner-20261002-fde507d6-floor';
const origin = 'https://staging.veyviz.com';
const permission = 'lpr.recognitions.ingest';
const unwrap = value => value?.data ?? value;
function rows(value) { const data = unwrap(value); assert.ok(Array.isArray(data), 'Unexpected native list shape'); return data; }
function endpoint(raw, machine = false) {
  const url = new URL(raw);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.port, ''); assert.equal(url.username, ''); assert.equal(url.password, '');
  assert.equal(url.search, ''); assert.equal(url.hash, '');
  assert.ok((machine ? ['ingest-staging.veyviz.com'] : ['staging.veyviz.com', 'ingest-staging.veyviz.com']).includes(url.hostname));
  return url;
}
function exactRole(role) {
  assert.equal(role.id, roleId); assert.equal(role.name, roleId); assert.equal(role.builtIn, false);
  assert.deepEqual(role.permissionIds, [permission]); assert.equal(role.tenantId, tenantId);
}
function exactBinding(binding) {
  for (const [key, value] of Object.entries(packet.requests[2].body)) assert.equal(binding[key], value);
  assert.equal(binding.tenantId, tenantId);
  assert.ok(binding.constraints == null || Object.keys(binding.constraints).length === 0);
  assert.match(binding.id, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
}
function exactClient(client, active = true) {
  assert.equal(client.clientId, clientId); assert.equal(client.tenantId, tenantId);
  assert.equal(client.displayName, packet.requests[0].body.displayName);
  assert.equal(client.environment, 'isolated-workflow-fixture');
  assert.deepEqual(client.requestedPurposes, active ? ['lpr_recognitions_ingest'] : []);
  assert.equal(client.adminStatus, active ? 'active' : 'bootstrap_blocked');
}
function ownerCookies(raw) {
  assert.ok(Array.isArray(raw) && raw.length > 0, 'Approved owner session carrier required');
  return raw.map(cookie => {
    if (cookie.url) {
      const url = new URL(cookie.url);
      assert.equal(url.origin, origin); assert.equal(url.pathname, '/'); assert.equal(url.search, ''); assert.equal(url.hash, '');
      assert.equal(url.href, `${origin}/`);
      const { url: ignoredUrl, ...rest } = cookie;
      return { ...rest, domain: url.hostname, path: '/' };
    }
    assert.ok(['staging.veyviz.com', '.staging.veyviz.com'].includes(cookie.domain));
    return cookie;
  });
}
function selfCheck() {
  assert.equal(packet.target, 'veyviz-staging'); assert.equal(packet.tenant, tenantId);
  assert.equal(clientId, 'workflow-playback-20261008-lpr-client');
  assert.equal(roleId, 'workflow-playback-20261008-lpr-role');
  assert.equal(cameraScopeId, 'workflow-owner-20261002-fde507d6-camera');
  assert.deepEqual(packet.requests[1].body.permissionIds, [permission]);
  assert.equal(packet.requests[3].body.ttlMinutes, 5);
  exactRole({ ...packet.requests[1].body, tenantId });
  assert.throws(() => exactRole({ ...packet.requests[1].body, tenantId, permissionIds: [permission, 'topology.sync.read'] }));
  exactBinding({ ...packet.requests[2].body, tenantId, id: '00000000-0000-4000-8000-000000000001' });
  assert.throws(() => exactBinding({ ...packet.requests[2].body, tenantId, id: '00000000-0000-4000-8000-000000000001', scope: 'tenant' }));
  assert.throws(() => endpoint('https://staging.veyviz.com/api/iam/me', true));
  assert.throws(() => endpoint('https://ingest-staging.veyviz.com/api/iam/me?token=x', true));
  assert.equal(typeof request.newContext, 'function');
  assert.deepEqual(ownerCookies([{ name: '__Host-parser-check', value: 'offline-placeholder', url: origin, secure: true }]), [{ name: '__Host-parser-check', value: 'offline-placeholder', secure: true, domain: 'staging.veyviz.com', path: '/' }]);
  const domainCookie = { name: '__Secure-parser-check', value: 'offline-placeholder', domain: 'staging.veyviz.com', path: '/', secure: true };
  assert.equal(ownerCookies([domainCookie])[0], domainCookie);
  assert.throws(() => ownerCookies([{ ...domainCookie, domain: 'example.invalid' }]));
  assert.throws(() => ownerCookies([{ name: '__Host-parser-check', value: 'offline-placeholder', url: 'https://example.invalid' }]));
}

async function execute() {
  assert.fail('Held: client permission decisions, IAM role/binding writes and inverses use the reported defective PolicyAudit append-order writer; ROOT runtime-qualified release required');
  assert.equal(process.env.LPR_ROOT_REVIEWED, '1', 'ROOT must review this exact command and owned inverses');
  assert.equal(process.env.LPR_NAMESPACE_EXCLUSIVE, '1', 'ROOT must qualify exclusive ownership of these exact new IDs');
  assert.equal(process.env.LPR_PREP_CUSTODY_QUALIFIED, '1', 'Qualified private Windows custody ACLs required');
  const secure = process.env.LPR_PREP_SECURE_DIR;
  assert.ok(secure && /^[cC]:[\\/]secure[\\/][^\\/]+$/.test(secure) && fs.statSync(secure).isDirectory());
  const cookies = ownerCookies(JSON.parse(process.env.STAGING_QA_COOKIES ?? 'null'));
  assert.equal(cookies.find(c => c.name === 'vv_tenant')?.value, tenantId, 'Native sign-in selected the wrong tenant');
  const carrier = JSON.parse(fs.readFileSync(path.join(__dirname, 'owner-carrier-readonly.actual.json'), 'utf8'));
  assert.equal(carrier.processStatus, 0); assert.equal(carrier.native?.carrierQualified, true);
  assert.equal(carrier.native.tlsConfiguredAndVerified, true); assert.equal(carrier.mutations, 0);
  assert.ok(Date.now() - new Date(carrier.at).getTime() < 15 * 60 * 1000, 'Native owner carrier qualification is stale');
  const startedAt = Date.now();
  const journalFile = path.join(secure, `lpr-action-${crypto.randomUUID()}.json`);
  const journal = { startedAt: new Date(startedAt).toISOString(), target: packet.target, tenantId, clientId, roleId, cameraScopeId,
    packetSha256: crypto.createHash('sha256').update(packetBytes).digest('hex'), writes: [], owned: {}, status: 'started', events: 0 };
  const save = () => fs.writeFileSync(journalFile, JSON.stringify(journal, null, 2), { mode: 0o600 });
  fs.writeFileSync(journalFile, '{}', { flag: 'wx', mode: 0o600 }); save();
  const api = await request.newContext({ baseURL: origin, storageState: { cookies, origins: [] }, ignoreHTTPSErrors: false, timeout: 20000 });
  let privatePem;
  let issued;
  async function human(method, route, body) {
    assert.ok(route.startsWith('/web-api/') && !route.includes('?') && !route.includes('#'));
    journal.lastOperation = { method, route }; save();
    const allowed = new Set(packet.requests.slice(0, 4).map(r => `${r.method} ${r.path}`));
    allowed.add(`POST /web-api/service-clients/${clientId}/revoke-active-certificate`);
    allowed.add(`DELETE /web-api/iam/roles/${roleId}`); allowed.add(`PUT /web-api/service-clients/${clientId}`);
    if (journal.owned.bindingId) allowed.add(`DELETE /web-api/iam/bindings/${journal.owned.bindingId}`);
    const entry = { method, route, state: 'pending' };
    if (method !== 'GET') { assert.ok(allowed.has(`${method} ${route}`), 'Unscoped write refused'); journal.writes.push(entry); save(); }
    const response = await api.fetch(route, { method, data: body, maxRedirects: 0 });
    const bytes = await response.body();
    if (method !== 'GET') { entry.status = response.status(); entry.state = response.ok() ? 'accepted' : 'rejected'; save(); }
    assert.ok(response.ok(), `Owner ${method} failed: ${response.status()}`);
    return unwrap(JSON.parse(bytes.toString()));
  }
  const getRoles = async () => rows(await human('GET', '/web-api/iam/roles'));
  const getBindings = async () => rows(await human('GET', '/web-api/iam/bindings'));
  const getClient = () => human('GET', `/web-api/service-clients/${clientId}`);
  const sameBinding = b => b.principalType === 'client' && b.principalId === clientId && b.roleId === roleId && b.scope === 'camera' && b.scopeId === cameraScopeId;
  async function cleanup() {
    journal.status = 'owned-cleanup'; save();
    if (journal.owned.client) {
      const current = await getClient(); exactClient(current);
      if (current.certificateSummary?.status === 'active') {
        assert.equal(current.certificateSummary.fingerprint, journal.owned.certificateFingerprint, 'Active certificate changed; no foreign revocation');
        await human('POST', `/web-api/service-clients/${clientId}/revoke-active-certificate`, {});
        assert.notEqual((await getClient()).certificateSummary?.status, 'active', 'Revocation not converged');
      }
    }
    if (journal.owned.bindingId) {
      const bindings = await getBindings();
      const equivalent = bindings.filter(sameBinding);
      assert.equal(equivalent.length, 1); exactBinding(equivalent[0]); assert.equal(equivalent[0].id, journal.owned.bindingId);
      const deleted = await human('DELETE', `/web-api/iam/bindings/${journal.owned.bindingId}`);
      assert.equal(deleted.deletedEquivalentBindings, 1);
      assert.equal((await getBindings()).filter(b => b.id === journal.owned.bindingId || sameBinding(b)).length, 0);
    }
    if (journal.owned.role) {
      const role = (await getRoles()).find(r => r.id === roleId); exactRole(role);
      assert.equal((await getBindings()).filter(b => b.roleId === roleId).length, 0, 'Foreign or ambiguous binding; do not cascade');
      await human('DELETE', `/web-api/iam/roles/${roleId}`);
      assert.equal((await getRoles()).filter(r => r.id === roleId || r.name === roleId).length, 0);
    }
    if (journal.owned.client) {
      assert.equal((await getBindings()).filter(b => b.principalType === 'client' && b.principalId === clientId).length, 0);
      const current = await getClient(); exactClient(current);
      assert.notEqual(current.certificateSummary?.status, 'active');
      assert.ok(current.aiWorkerAssignment == null, 'Unexpected assignment; stop');
      await human('PUT', `/web-api/service-clients/${clientId}`, packet.cleanupInOrder[3].body);
      exactClient(await getClient(), false);
    }
    journal.status = 'stopped; owned cleanup readbacks passed; HOLD events';
    journal.cleanup = 'owner readbacks passed; runtime projection convergence requires ROOT proof'; save();
  }
  try {
    const access = await human('GET', '/web-api/iam/me');
    assert.equal(access.principalType, 'user'); assert.ok(access.roles.includes('admin'));
    for (const p of ['topology.service_identity.configure', 'iam.roles.read', 'iam.roles.write', 'iam.roles.delete', 'iam.bindings.read', 'iam.bindings.grant', 'iam.bindings.revoke']) assert.ok(access.permissions.includes(p), `Administrative permission missing: ${p}`);
    const clients = rows(await human('GET', '/web-api/service-clients'));
    assert.ok(clients.length > 0 && clients.every(c => c.tenantId === tenantId), 'Current human tenant not qualified');
    assert.equal(clients.filter(c => c.clientId === clientId).length, 0);
    assert.equal((await getRoles()).filter(r => r.id === roleId || r.name === roleId).length, 0);
    assert.equal((await getBindings()).filter(b => b.principalId === clientId || b.roleId === roleId).length, 0);
    const cameras = rows(await human('GET', '/web-api/cameras'));
    const camera = cameras.filter(c => c.id === cameraScopeId);
    assert.equal(camera.length, 1); assert.equal(camera[0].agentId, agentId);
    const client = await human('POST', packet.requests[0].path, packet.requests[0].body);
    journal.owned.client = true; save(); exactClient(client);
    assert.notEqual(client.certificateSummary?.status, 'active');
    assert.equal((await getRoles()).filter(r => r.id === roleId || r.name === roleId).length, 0, 'Role upsert collision');
    await human('POST', packet.requests[1].path, packet.requests[1].body); journal.owned.role = true; save();
    exactRole((await getRoles()).find(r => r.id === roleId));
    const binding = await human('POST', packet.requests[2].path, packet.requests[2].body);
    exactBinding(binding); journal.owned.bindingId = binding.id; save();
    const naturalSet = (await getBindings()).filter(sameBinding); assert.equal(naturalSet.length, 1); exactBinding(naturalSet[0]); assert.equal(naturalSet[0].id, binding.id);
    const beforeBootstrap = await getClient(); exactClient(beforeBootstrap); assert.notEqual(beforeBootstrap.certificateSummary?.status, 'active');
    const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    privatePem = pair.privateKey.export({ type: 'pkcs1', format: 'pem' });
    const csr = forge.pki.createCertificationRequest();
    csr.publicKey = forge.pki.publicKeyFromPem(pair.publicKey.export({ type: 'pkcs1', format: 'pem' }));
    csr.setSubject([{ name: 'commonName', value: clientId }]);
    csr.sign(forge.pki.privateKeyFromPem(privatePem), forge.md.sha256.create()); assert.ok(csr.verify());
    fs.writeFileSync(path.join(secure, `${clientId}.key.pem`), privatePem, { flag: 'wx', mode: 0o600 });
    fs.writeFileSync(path.join(secure, `${clientId}.csr.pem`), forge.pki.certificationRequestToPem(csr), { flag: 'wx', mode: 0o600 });
    const bootstrap = await human('POST', packet.requests[3].path, packet.requests[3].body);
    assert.equal(typeof bootstrap.bootstrapToken, 'string');
    const bootstrapUrl = endpoint(bootstrap.bootstrapEndpoint);
    assert.ok(['/api/service-clients/bootstrap-cert', '/ingest-bootstrap/api/service-clients/bootstrap-cert'].includes(bootstrapUrl.pathname));
    journal.writes.push({ method: 'POST', route: bootstrapUrl.pathname, actor: 'one-time-bootstrap', state: 'pending' }); save();
    const response = await fetch(bootstrapUrl, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId, tenantId, bootstrapToken: bootstrap.bootstrapToken, csr: forge.pki.certificationRequestToPem(csr) }) });
    journal.writes.at(-1).status = response.status; journal.writes.at(-1).state = response.ok ? 'accepted' : 'rejected'; save();
    assert.ok(response.ok(), 'Native certificate issuance failed');
    issued = unwrap(await response.json());
    const cert = forge.pki.certificateFromPem(issued.certificatePem);
    const x509 = new crypto.X509Certificate(issued.certificatePem);
    journal.owned.certificateFingerprint = crypto.createHash('sha256').update(x509.raw).digest('hex'); save();
    fs.writeFileSync(path.join(secure, `${clientId}.cert.pem`), [issued.certificatePem, ...(issued.certificateChainPem ?? [])].join('\n'), { flag: 'wx', mode: 0o600 });
    assert.equal(issued.fingerprint, journal.owned.certificateFingerprint);
    assert.ok(x509.checkPrivateKey(pair.privateKey), 'Certificate public key mismatch');
    assert.equal(cert.subject.getField('CN').value, clientId);
    assert.equal(issued.clientId, clientId);
    assert.deepEqual(cert.getExtension('subjectAltName')?.altNames.filter(n => n.type === 6).map(n => n.value), [`urn:veyviz:service-client:${tenantId}:${clientId}`]);
    // The native one-time HTTPS owner returns its issuing CA; later native status read pins this exact fingerprint.
    assert.equal(issued.certificateChainPem?.length, 1);
    const issuer = forge.pki.certificateFromPem(issued.certificateChainPem[0]);
    assert.equal(issuer.subject.getField('CN').value, issued.issuer);
    assert.equal(cert.issuer.getField('CN').value, issued.issuer);
    assert.equal(issuer.getExtension('basicConstraints')?.cA, true);
    assert.ok(forge.pki.verifyCertificateChain(forge.pki.createCaStore([issuer]), [cert]));
    assert.ok(cert.validity.notBefore.getTime() <= Date.now() && cert.validity.notAfter.getTime() > Date.now());
    const active = await getClient(); exactClient(active);
    assert.equal(active.permissionModel, 'scoped_runtime_bundle_v2'); assert.deepEqual(active.effectiveRuntimePermissions, [permission]);
    assert.equal(active.certificateSummary?.status, 'active'); assert.equal(active.certificateSummary.fingerprint, journal.owned.certificateFingerprint);
    // Actual existing native TLS owner path, with genuine mounted owner tokens confined to the gateway process.
    const proof = cp.spawnSync(process.execPath, [path.join(__dirname, 'qualify-owner-carrier.cjs'), journal.owned.certificateFingerprint], { encoding: 'utf8', timeout: 45000, stdio: ['ignore', 'pipe', 'pipe'] });
    assert.equal(proof.status, 0, 'Native post-certificate owner proof failed');
    const actual = JSON.parse(fs.readFileSync(path.join(__dirname, 'owner-carrier-readonly.actual.json'), 'utf8'));
    assert.equal(actual.native?.scopeQualifiedForNewPrincipal, true);
    journal.status = 'certificate-and-native-camera-authority-qualified; HOLD events';
    journal.runtimeCameraIds = [cameraScopeId]; journal.externalMtlsAdmissionExecuted = false; save();
  } catch (error) {
    journal.status = 'stopped'; journal.failureType = error.name; journal.privateFailureMessage = error.message; save();
    // No write is repeated. Only acknowledged packet-owned objects may be unwound.
    try { await cleanup(); } catch (cleanupError) { journal.cleanup = `stopped: ${cleanupError.name}; ROOT must inspect private journal and reconcile pending receipts`; save(); }
    process.exitCode = 1;
  } finally {
    privatePem = null; await api.dispose();
    const result = { at: new Date().toISOString(), target: packet.target, status: journal.status, events: 0,
      creationEffects: journal.writes.filter(w => w.state === 'accepted').map(w => ({ method: w.method, route: w.route, status: w.status })),
      ownedClient: journal.owned.client === true, ownedRole: journal.owned.role === true, bindingId: journal.owned.bindingId ?? null,
      certificate: issued ? { serial: issued.serial, fingerprint: journal.owned.certificateFingerprint, issuer: issued.issuer, validTo: issued.validTo } : null,
      nativeScopeQualified: journal.status.startsWith('certificate-and-native-camera-authority-qualified'), externalMtlsAdmissionExecuted: false,
      lastOperation: journal.lastOperation, cleanup: journal.cleanup ?? 'not requested', secureJournalWritten: true };
    fs.writeFileSync(path.join(__dirname, 'isolated-lpr-setup.actual.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result));
  }
}
async function main() {
  assert.ok(process.argv.length === 3 && ['--check', '--check-carrier', '--execute'].includes(process.argv[2]), 'Use --check, --check-carrier or ROOT-reviewed --execute');
  selfCheck();
  if (process.argv[2] === '--check') {
    await assert.rejects(execute(), /defective PolicyAudit/);
    console.log(JSON.stringify({ offlineCheck: 'passed', urlAndDomainCookieSchemasChecked: true, wrongOriginRejected: true, auditHoldCheck: 'passed before admin requests', networkRequests: 0, writes: 0 }));
  } else if (process.argv[2] === '--check-carrier') {
    const raw = JSON.parse(process.env.STAGING_QA_COOKIES ?? 'null');
    const cookies = ownerCookies(raw);
    assert.equal(cookies.find(c => c.name === 'vv_tenant')?.value, tenantId);
    console.log(JSON.stringify({ actualCarrierShapeCheckPassed: true, urlCookieCount: raw.filter(c => c.url).length, domainCookieCount: raw.filter(c => c.domain).length, networkRequests: 0, writes: 0, acceptanceClosed: false }));
  } else await execute();
}
main().catch(() => { console.error('Command stopped at qualified prerequisites. No session, key, token, CSR or private responses printed.'); process.exitCode = 1; });
