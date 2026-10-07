'use strict';
const fs = require('node:fs'), path = require('node:path'), yaml = require('yaml');
const assert = require('node:assert/strict'), { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../../../..'), sha = b => createHash('sha256').update(b).digest('hex');
const pin = p => ({ path: p, sha256: sha(fs.readFileSync(p)) });
const retainedPath = path.join(__dirname, 'retained-preflight.json');
const retained = JSON.parse(fs.readFileSync(retainedPath));
assert.equal(retained.remoteRequests, 0); assert.equal(retained.status, 'HELD');
assert.equal(retained.checks.length, 2); assert.equal(retained.resourcesClosed, true);
const candidatePath = 'C:/secure/acceptance-runtime-70d5675f-20261007-iam06/runtime-current-values-candidate-IAM-DRAFT01.yaml';
const candidate = yaml.parse(fs.readFileSync(candidatePath, 'utf8'));
const globalKey = 'forensics-callback-client-id', tenantKey = 'forensics-callback-client-ids-by-tenant-json';
assert(Object.hasOwn(candidate.runtimePlaceholders, globalKey));
assert(Object.hasOwn(candidate.runtimePlaceholders, tenantKey));
assert.equal(candidate.runtimePlaceholders[globalKey].trim(), '');
assert.deepEqual(JSON.parse(candidate.runtimePlaceholders[tenantKey]), {});
const helpers = path.join(root, 'deploy/helm/veyviz-hub/templates/_helpers.tpl');
assert.match(fs.readFileSync(helpers, 'utf8'), /\$values := \$root\.Values\.runtimePlaceholders/);
const templates = ['runtime-bundle.yaml', 'runtime-bundle-cost-cell.yaml'].map(x => path.join(root, 'deploy/helm/veyviz-hub/templates', x));
for (const p of templates) {
  const text = fs.readFileSync(p, 'utf8');
  assert(text.includes('FORENSICS_CALLBACK_CLIENT_ID: {{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "' + globalKey + '")'));
  assert(text.includes('FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON: {{ include "veyviz-hub.runtimeValue" (dict "root" . "name" "' + tenantKey + '")'));
}
const output = path.join(__dirname, 'candidate-config-preflight.json');
const receipt = { kind: 'exact-candidate-forensics-callback-configuration-preflight', capturedAt: new Date().toISOString(),
  tenantId: retained.tenantId, status: 'HELD', acceptedWorkflow: false, remoteRequests: 0, remoteWrites: 0, authSubmissions: 0,
  pins: [retainedPath, candidatePath, helpers, ...templates, __filename].map(pin),
  callbackOwner: { candidateGlobalClientConfigured: false, candidateTenantClientConfigured: false,
    missingValuesField: 'runtimePlaceholders.forensics-callback-client-ids-by-tenant-json[gated-community]',
    missingNativeOwnerField: 'FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON[gated-community]',
    matchingRegisteredCallbackClient: null, existingPrivateCertificateCustodyReference: null },
  lpr: retained.recordingClient,
  result: 'Retained Helm139 and parent-supplied exact candidate values both lack a callback owner for the target tenant. Stop before search/processor dispatch/callback. Retained fde client lacks LPR permission and reusable credential custody; an existing authorized LPR principal and exact native camera scope remain unproven.',
  resourcesClosed: true, limitations: ['Candidate values and source mapping are configuration preparation, not fresh deployed runtime evidence.', 'No new identities, grants, certificates, policies, fixtures, authentication, processor claims, builds, services or network calls.'] };
fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ output: path.relative(root, output).replaceAll('\\', '/'), sha256: sha(fs.readFileSync(output)), status: receipt.status, candidateCallbackOwnerConfigured: false, remoteRequests: 0, resourcesClosed: true }));
