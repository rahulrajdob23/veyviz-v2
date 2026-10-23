import { releaseIntegrationControlFiles, RELEASE_APPLICATION_SOURCE } from './release-source-inventory.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import yaml from 'js-yaml';
import { IDENTITY_KEYS, IDENTITY_SOURCE, IDENTITY_EXECUTOR_BASE, IDENTITY_BUILD, IDENTITY_CONFIG,
  IDENTITY_DIGESTS, identityControlFiles, identityNativeOrigins, assertIdentityControl,
  assertIdentityOperationBudget } from './identity-component-reuse.mjs';
import { selectedWorkloadsFor, assertSelectedResourceCopies, resourceHash } from './assert-reviewed-runtime-custody.mjs';
const component = () => ({ kind: 'iam-tenancy-durable-native-component-reuse-v1', rootReviewed: true,
  expiresAt: new Date(Date.now() + 600000).toISOString(), identitySourceCommit: IDENTITY_SOURCE,
  buildId: IDENTITY_BUILD, releaseConfigDigest: IDENTITY_CONFIG });
const native = () => ({ id: IDENTITY_BUILD, projectId: 'veyviz-staging', status: 'SUCCESS',
  source: { connectedRepository: { revision: IDENTITY_SOURCE } },
  substitutions: { _SOURCE_REVISION: IDENTITY_SOURCE, _RELEASE_CONFIG_DIGEST: IDENTITY_CONFIG },
  results: { images: IDENTITY_KEYS.map(key => ({ name: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/' + key + ':qualified', digest: IDENTITY_DIGESTS[key] })) } });

test('identity native origin requires exactly both qualified source/config/digests', () => {
  assert.deepEqual(identityNativeOrigins(component(), native()).map(row => row.key), IDENTITY_KEYS);
  for (const mutate of [n => n.status = 'FAILURE', n => n.projectId = 'other',
    n => n.source.connectedRepository.revision = 'f'.repeat(40),
    n => n.substitutions._RELEASE_CONFIG_DIGEST = 'sha256:' + '0'.repeat(64),
    n => n.results.images.pop(), n => n.results.images.push(n.results.images[0]),
    n => n.results.images[0].digest = 'sha256:' + '0'.repeat(64), n => n.imageOrigins = {}]) {
    const n = native(); mutate(n); assert.throws(() => identityNativeOrigins(component(), n));
  }
});

test('identity control forbids combined effects and non-control source changes', () => {
  const control = { executorCommit: 'a'.repeat(40), allowedFiles: identityControlFiles };
  const c = { ...component(), sourceControl: control, executorBase: IDENTITY_EXECUTOR_BASE, executorCommit: control.executorCommit };
  const s = { identityComponentReuse: c, sourceControl: control, unsignedIteration: {}, selectedKeys: IDENTITY_KEYS };
  const git = args => Buffer.from(args[0] === 'diff' ? identityControlFiles.join('\n') : '');
  assert.doesNotThrow(() => assertIdentityControl(s, git));
  for (const key of ['ordinaryComponentReuse', 'gatewayComponentReuse', 'operationsBootstrapAddition', 'bootstrapRetirement', 'reportsContainmentHold', 'reportsComponentReuse', 'topologyAnalyticsComponentReuse'])
    assert.throws(() => assertIdentityControl({ ...s, [key]: {} }, git));
  assert.throws(() => assertIdentityControl(s, args => Buffer.from(args[0] === 'diff' ? 'services/iam/src/main.ts' : '')));
  assert.throws(() => assertIdentityControl({ ...s, identityComponentReuse: { ...c, executorBase: 'f'.repeat(40) } }, git));
  assert.throws(() => assertIdentityControl({ ...s, selectedKeys: [...IDENTITY_KEYS, 'reports-service'] }, git));
  assert.throws(() => assertIdentityControl({ ...s, sourceControl: { ...control, allowedFiles: [...identityControlFiles, 'services/iam/src/main.ts'] } }, git));
});

test('identity actual shared source branch binds closed inventory hashes and rejects mixed effects', () => {
  const bytes = Buffer.from('reviewed maintenance fixture');
  const control = { executorCommit: 'a'.repeat(40), allowedFiles: releaseIntegrationControlFiles,
    fileHashes: Object.fromEntries(releaseIntegrationControlFiles.map(file => [file, createHash('sha256').update(bytes).digest('hex')])) };
  const reviewedSourceIntegration = { kind: 'audited-release-maintenance-source-v1', rootReviewed: true,
    expiresAt: new Date(Date.now() + 60000).toISOString(), sourceAnchor: RELEASE_APPLICATION_SOURCE,
    executorCommit: control.executorCommit, sourceControl: control };
  const c = { ...component(), sourceControl: control, executorCommit: control.executorCommit, reviewedSourceIntegration };
  const s = { identityComponentReuse: c, sourceControl: control, unsignedIteration: {}, selectedKeys: IDENTITY_KEYS, reviewedSourceIntegration };
  const git = args => args[0] === 'rev-parse' ? Buffer.from(control.executorCommit) : args[0] === 'show' ? bytes :
    Buffer.from(args[0] === 'diff' ? releaseIntegrationControlFiles.join('\n') : '');
  assert.doesNotThrow(() => assertIdentityControl(s, git));
  assert.throws(() => assertIdentityControl(s, args => args[0] === 'diff' ? Buffer.from('services/iam/src/main.ts') : git(args)));
  assert.throws(() => assertIdentityControl(s, args => args[0] === 'show' ? Buffer.from('changed') : git(args)));
  assert.throws(() => assertIdentityControl(s, args => args[0] === 'status' ? Buffer.from(' M dirty') : git(args)));
  for (const key of ['reportsComponentReuse', 'reportsContainmentHold', 'ordinaryComponentReuse', 'gatewayComponentReuse', 'topologyAnalyticsComponentReuse'])
    assert.throws(() => assertIdentityControl({ ...s, [key]: {} }, git));
  assert.throws(() => assertIdentityControl({ ...s, reviewedSourceIntegration: { ...reviewedSourceIntegration, sourceAnchor: 'f'.repeat(40) } }, git));
  assert.throws(() => assertIdentityControl({ ...s, selectedKeys: [...IDENTITY_KEYS, 'reports-service'] }, git));
});

test('actual resource comparator permits only two identity Deployment image changes', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'identity-custody-'));
  try {
    const writePin = (name, text) => { const file = path.join(directory, name); fs.writeFileSync(file, text); return { path: file, sha256: createHash('sha256').update(text).digest('hex') }; };
    const row = key => ({ apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: key },
      spec: { template: { metadata: { annotations: { held: 'unchanged' } }, spec: { containers: [{ name: key, image: key + '@sha256:' + '0'.repeat(64) }] } } } });
    const before = [...IDENTITY_KEYS.map(row), row('api-gateway-core')];
    const text = rows => rows.map(item => yaml.dump(item)).join('\n---\n');
    const beforeText = text(before), hooks = '';
    fs.writeFileSync(path.join(directory, 'values.yaml'), yaml.dump({ mongodbIndexMigrations: { authorities: [{ name: 'alerts-incidents', secretPath: 'ALERTS_URI' }] } }));
    const packet = { chart: { path: directory }, hub: { manifest: writePin('manifest.yaml', beforeText), hooks: writePin('hooks.yaml', hooks) },
      selectedImages: { identityComponentReuse: {}, baselineCopies: { manifest: 3, hooks: 0, total: 3, identities: 3, resourcesSHA256: resourceHash(beforeText + '\n---\n' + hooks) } } };
    const values = { images: Object.fromEntries(IDENTITY_KEYS.map(key => [key, { repository: key, digest: IDENTITY_DIGESTS[key] }])) };
    const after = structuredClone(before); after.slice(0, 2).forEach(item => item.spec.template.spec.containers[0].image = item.metadata.name + '@' + IDENTITY_DIGESTS[item.metadata.name]);
    const compare = rows => assertSelectedResourceCopies({ packet, beforeText, afterText: text(rows), values });
    assert.deepEqual(selectedWorkloadsFor(packet), IDENTITY_KEYS);
    assert.deepEqual(selectedWorkloadsFor({ selectedImages: { reportsContainmentHold: {} } }),
      ["alerts-service", "watchlist-service", "api-gateway-alerts", "api-gateway-core"]);
    assert.deepEqual(selectedWorkloadsFor({ selectedImages: { gatewayComponentReuse: {} } }),
      ["api-gateway-alerts", "api-gateway-core"]);
    assert.deepEqual(selectedWorkloadsFor({ selectedImages: {} }), ["alerts-service", "watchlist-service"]);
    assert.deepEqual(compare(after).changed, ['Deployment/iam-service', 'Deployment/tenancy-service']);
    const missing = structuredClone(after); missing[1] = before[1]; assert.throws(() => compare(missing));
    const unrelated = structuredClone(after); unrelated[2].spec.template.metadata.annotations.held = 'drift'; assert.throws(() => compare(unrelated));
    const scope = structuredClone(after); scope[0].spec.template.spec.containers[0].env = [{ name: 'UNREVIEWED', value: '1' }]; assert.throws(() => compare(scope));
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('identity effects require full finite upgrade rollback readback reserve', () => {
  const now = Date.now(), executorCommit = 'a'.repeat(40), attempt = 'stg133-20261010-00000000-0000-0000-0000-000000000000';
  const budget = { kind: 'identity-runtime-operation-budget-v1', rootReviewed: true, helmTimeoutSeconds: 600,
    rollbackTimeoutSeconds: 600, readbackBudgetSeconds: 600, closureReserveSeconds: 90, maximumLeaseSeconds: 3600,
    executorCommit, attempt, issuedAtUtc: new Date(now).toISOString(), hardDeadlineUtc: new Date(now + 3600000).toISOString() };
  const selection = { sourceControl: { executorCommit }, identityComponentReuse: { operationBudget: budget } };
  const iteration = { executorCommit, attempt, identityComponentReuse: { operationBudget: budget } };
  assert.doesNotThrow(() => assertIdentityOperationBudget(selection, { iteration, atFirstEffect: true, now }));
  assert.throws(() => assertIdentityOperationBudget(selection, { iteration, atFirstEffect: true, now: now + 1710001 }));
  assert.throws(() => assertIdentityOperationBudget(selection, { iteration: { ...iteration, attempt: 'other' }, now }));
});

test('actual PowerShell identity resume body refuses combined and wrong-source authority', () => {
  const script = `
$ErrorActionPreference='Stop'
$tokens=$null; $errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path (Get-Location) 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'),[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Source parse failed'}
$fn=$ast.Find({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Assert-SelectedRuntimeControlResume'},$true)
Invoke-Expression $fn.Extent.Text
$selectedPhases=@('Runtime');$RuntimeRetainedClosurePath='';$PreserveAdminRuntime=$true;$SkipImageSigning=$true;$RuntimeIterationPath='fixture';$AllowOrchestratorOnlyResume=$false;$AllowInfrastructureOnlyResume=$false
foreach($case in @('combined','wrong-source')) {
  $control=[pscustomobject]@{executorCommit=('a'*40)}
  $identity=[pscustomobject]@{executorBase='626b7acd4a4056edbf288f67870a4b363d21243b';identitySourceCommit='5b3002b89d8c836b53f202cb1530139e6f794cd7';rootReviewed=$true;executorCommit=('a'*40)}
  $continuation=[pscustomobject]@{identityComponentReuse=$identity}
  if($case -eq 'combined'){$continuation|Add-Member -NotePropertyName gatewayComponentReuse -NotePropertyValue ([pscustomobject]@{})}
  if($case -eq 'wrong-source'){$identity.identitySourceCommit=('f'*40)}
  $custody=[pscustomobject]@{selectedImages=[pscustomobject]@{kind='iam-tenancy-durable-native-runtime-follow-up';sourceControl=$control}}
  $refused=$false
  try {Assert-SelectedRuntimeControlResume $continuation $null ([pscustomobject]@{commit=('a'*40)}) $null $custody} catch {if($_.Exception.Message -notlike '*Identity exact unsigned two-image authority changed*'){throw};$refused=$true}
  if(!$refused){throw 'Unsafe identity authority admitted'}
}
`;
  const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
});
