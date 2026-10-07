const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const forge = require('node-forge');
const { request } = require(path.resolve('apps/web/node_modules/@playwright/test'));
const packetPath = path.join(__dirname, '../isolated-lpr-contracts-20261008/action-ready.json');
const packet = JSON.parse(fs.readFileSync(packetPath, 'utf8'));
const { clientId, roleId, cameraScopeId } = packet.namespace;
const origin = 'https://staging.veyviz.com';

function check() {
  assert.equal(packet.target, 'veyviz-staging');
  assert.equal(packet.tenant, 'gated-community');
  assert.equal(clientId, 'workflow-playback-20261008-lpr-client');
  assert.equal(roleId, 'workflow-playback-20261008-lpr-role');
  assert.equal(cameraScopeId, 'workflow-owner-20261002-fde507d6-camera');
  assert.deepEqual(packet.requests[0].body.requestedPurposes, ['lpr_recognitions_ingest']);
  assert.deepEqual(packet.requests[1].body.permissionIds, ['lpr.recognitions.ingest']);
  assert.equal(packet.requests[1].body.builtIn, false);
  assert.deepEqual(packet.requests[2].body, {
    principalType: 'client', principalId: clientId, roleId, scope: 'camera', scopeId: cameraScopeId,
  });
  assert.equal(packet.requests[3].body.ttlMinutes, 5);
  assert.equal(packet.requests[4].endpointTemplate, '{{owner-bootstrap-token-response.data.bootstrapEndpoint}}');
  assert.equal(typeof request.newContext, 'function');
  // Exercise the existing owner CSR pattern offline; no key or CSR leaves memory.
  const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = forge.pki.publicKeyFromPem(pair.publicKey.export({ type: 'pkcs1', format: 'pem' }));
  csr.setSubject([{ name: 'commonName', value: clientId }]);
  csr.sign(forge.pki.privateKeyFromPem(pair.privateKey.export({ type: 'pkcs1', format: 'pem' })), forge.md.sha256.create());
  assert.ok(csr.verify());
  assert.equal(csr.subject.getField('CN').value, clientId);
}

async function freshRead() {
  assert.ok(process.env.STAGING_QA_COOKIES, 'ROOT must supply the existing approved native owner session carrier; do not extract browser cookies or run a sign-in helper');
  const cookies = JSON.parse(process.env.STAGING_QA_COOKIES);
  assert.ok(Array.isArray(cookies) && cookies.length > 0, 'Owner session carrier must contain cookies');
  assert.ok(cookies.every(c => typeof c.name === 'string' && typeof c.value === 'string' &&
    ['staging.veyviz.com', '.staging.veyviz.com'].includes(c.domain)), 'Refuse unexpected cookie origin');
  const custody = process.env.LPR_PREP_SECURE_DIR;
  assert.ok(custody && /^[cC]:[\\/]secure[\\/][^\\/]+$/.test(custody), 'ROOT must supply an existing private immediate child of C:/secure with qualified ACLs');
  assert.ok(fs.statSync(custody).isDirectory());
  assert.equal(process.env.LPR_PREP_CUSTODY_QUALIFIED, '1', 'ROOT must qualify private custody ACLs before response storage');
  const stamp = crypto.randomUUID();
  const api = await request.newContext({ baseURL: origin, storageState: { cookies, origins: [] }, ignoreHTTPSErrors: false, timeout: 20000 });
  const receipt = { time: new Date().toISOString(), target: packet.target, packetSha256: crypto.createHash('sha256').update(fs.readFileSync(packetPath)).digest('hex'), reads: [], writes: 0, semanticQualification: false };
  try {
    // Exact client detail is the known owner route. IAM response shapes require ROOT review.
    for (const route of [`/web-api/service-clients/${clientId}`, '/web-api/iam/roles', '/web-api/iam/bindings']) {
      const response = await api.get(route, { maxRedirects: 0 });
      const body = await response.body();
      const filename = `lpr-prep-${stamp}-${receipt.reads.length}.response`;
      fs.writeFileSync(path.join(custody, filename), body, { flag: 'wx', mode: 0o600 });
      receipt.reads.push({ route, status: response.status(), bytes: body.length, privateResponseFile: filename });
      assert.ok(response.status() < 300 || (route.includes('/service-clients/') && response.status() === 404), 'Owner read failed; review private receipt without logging response material');
    }
  } finally {
    await api.dispose();
    fs.writeFileSync(path.join(custody, `lpr-prep-${stamp}-receipt.json`), JSON.stringify(receipt, null, 2), { flag: 'wx', mode: 0o600 });
  }
  console.log(JSON.stringify({ freshReadsCompleted: true, writes: 0, semanticQualification: false, next: 'ROOT review private owner responses and supply genuine current-Topology IAM owner read; mutations remain held' }));
}

async function main() {
  assert.ok(process.argv.length <= 3 && ['--check', '--fresh-read'].includes(process.argv[2] ?? '--check'), 'Only --check or --fresh-read allowed; there is no mutation mode');
  check();
  if (process.argv[2] === '--fresh-read') await freshRead();
  else console.log(JSON.stringify({ offlineCheck: 'passed', networkRequests: 0, writes: 0, secretsPersisted: false, mutationCommandReady: false }));
}
main().catch(() => { console.error('Preparation stopped. No mutation mode exists; inspect prerequisites/private read receipt without printing credentials.'); process.exitCode = 1; });
