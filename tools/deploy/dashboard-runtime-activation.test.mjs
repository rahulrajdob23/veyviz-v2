import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import yaml from 'js-yaml';
import {DASHBOARD_ACTIVATION_KIND, DASHBOARD_WORKLOADS, assertDashboardActivationDescriptor, assertDashboardOperationBudget,
  dashboardRuntimeValues, dashboardIndexHookScript, assertDashboardResourceCopies} from './dashboard-runtime-activation.mjs';
import {NARROW_RUNTIME_OPERATION_BUDGET} from './narrow-runtime-operation-budget.mjs';
import {resources, resourceHash, assertSelectedResourceCopies, selectedWorkloadsFor} from './assert-reviewed-runtime-custody.mjs';
import {assertComponentTemplate, assertComponentPrepared, verifyComponentIssued} from './cloud-runtime/component-selection.mjs';

const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const sha = value => createHash('sha256').update(value).digest('hex');
const bodyHash = body => sha(JSON.stringify(canonical(body)));
const dump = rows => rows.map(row => yaml.dump(row, {lineWidth: -1, noRefs: true})).join('---\n');
function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-custody-'));
  let serial = 0;
  const write = (name, value, raw = false) => {
    const file = path.join(directory, `${serial++}-${name}`), text = raw ? value : JSON.stringify(value);
    fs.writeFileSync(file, text); return {path: file, sha256: sha(text)};
  };
  const readPin = pin => {const bytes = fs.readFileSync(pin.path); assert.equal(sha(bytes), pin.sha256, 'pinned bytes changed'); return bytes.toString();};
  const now = Date.now(), executorCommit = 'a'.repeat(40);
  const lease = {...NARROW_RUNTIME_OPERATION_BUDGET, attempt: 'stg133-20261010-00000000-0000-4000-8000-000000000001', executorCommit,
    issuedAtUtc: new Date(now - 1000).toISOString(), hardDeadlineUtc: new Date(now + 5000000).toISOString()};
  const image = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/held@sha256:' + 'b'.repeat(64);
  const meta = name => ({name, namespace: 'veyviz-staging'});
  const config = {contractVersion: 2, assignments: [{tenantId: 'gated-community', sourceStream: 'tenant:gated-community:publisher:real:analytics:footfall'}]};
  const live = {images: {held: {repository: image.split('@')[0], digest: image.split('@')[1]}},
    runtimePlaceholders: {'dashboard-stats-stream-enabled': '0', 'dashboard-stats-trial-scope': '', 'analytics-exact-crossing-enabled': 'false'},
    analyticsExactCrossing: {config: {}}, measurementV2: {ingestEnabled: true, ruleEngineMode: 'active', tenantAllowlist: ['gated-community']}};
  const before = [];
  for (const owner of DASHBOARD_WORKLOADS) {
    before.push({apiVersion: 'v1', kind: 'ConfigMap', metadata: meta(owner + '-config'), data: {DASHBOARD_STATS_STREAM_ENABLED: '0',
      ...(owner === 'analytics-service' ? {} : {DASHBOARD_STATS_TRIAL_SCOPE: ''}), KEEP: 'unchanged'}});
    before.push({apiVersion: 'apps/v1', kind: 'Deployment', metadata: meta(owner), spec: {template: {metadata: {annotations: {
      'checksum.veyviz.com/runtime-placeholders': 'held-global'}}, spec: {containers: [{name: owner, image, env: owner === 'analytics-service'
        ? [{name: 'ANALYTICS_EXACT_CROSSING_ENABLED', value: 'false'}] : []}]}}}});
  }
  before.push({apiVersion: 'v1', kind: 'ConfigMap', metadata: meta('analytics-exact-crossing-config'), data: {'config.json': '{}\n'}});
  before.push({apiVersion: 'v1', kind: 'Secret', metadata: meta('held-secret'), data: {sentinel: 'unchanged'}});
  before.push({apiVersion: 'apps/v1', kind: 'StatefulSet', metadata: meta('mongodb'), spec: {template: {metadata: {}, spec: {containers: [{name: 'mongodb', image}]}}}});
  const job = {apiVersion: 'batch/v1', kind: 'Job', metadata: {...meta('mongodb-index-migrations'), annotations: {'helm.sh/hook': 'pre-upgrade'}},
    spec: {template: {spec: {containers: [{name: 'migrate-indexes', image, args: ['existing-index-runner\necho "mongo-index-migrations complete authorities=2"\n']}]}}}};
  const after = structuredClone(before), afterJob = structuredClone(job);
  const settings = {streamEnabled: '1', trialScope: 'gated-community:aluva-ekm', exactCrossingEnabled: 'true'};
  for (const row of after) {
    const name = row.metadata.name;
    if (row.kind === 'ConfigMap' && DASHBOARD_WORKLOADS.map(owner => owner + '-config').includes(name)) {
      row.data.DASHBOARD_STATS_STREAM_ENABLED = '1';
      if (name !== 'analytics-service-config') row.data.DASHBOARD_STATS_TRIAL_SCOPE = settings.trialScope;
    }
    if (row.kind === 'ConfigMap' && name === 'analytics-exact-crossing-config') row.data['config.json'] = JSON.stringify(canonical(config), null, 2) + '\n';
    if (row.kind === 'Deployment') {
      const payload = name === 'analytics-service' ? {streamEnabled: '1', exactCrossingEnabled: 'true', exactCrossingConfig: config}
        : {streamEnabled: '1', trialScope: settings.trialScope};
      row.spec.template.metadata.annotations['checksum.veyviz.com/dashboard-runtime'] = sha(JSON.stringify(canonical(payload)));
      if (name === 'analytics-service') row.spec.template.spec.containers[0].env[0].value = 'true';
    }
  }
  afterJob.spec.template.spec.containers[0].args[0] = dashboardIndexHookScript(job.spec.template.spec.containers[0].args[0]);
  const sourceControl = {executorCommit}, reviewedSourceIntegration = {rootReviewed: true};
  const descriptor = {kind: 'dashboard-runtime-activation-v1', rootReviewed: true, mode: 'retained-images', target: {tenantId: 'gated-community', siteId: 'aluva-ekm'},
    executorCommit, baseline: {revision: 225, values: write('values', live), manifest: write('manifest', dump(before), true), hooks: write('hooks', dump([job]), true)},
    settings, exactConfig: write('exact-config', config), operationBudget: lease, sourceControl, reviewedSourceIntegration,
    hookEffect: {kind: 'analytics-crossing-progress-index-v1', resource: resources(dump([job]))[0][0], beforeSHA256: bodyHash(job), afterSHA256: bodyHash(afterJob)}};
  const selection = {schema: 1, kind: DASHBOARD_ACTIVATION_KIND, rootReviewed: true, selectedKeys: [], expiresAt: lease.hardDeadlineUtc,
    sourceControl, reviewedSourceIntegration, dashboardRuntimeActivation: descriptor, firstPartyBuild: write('retained-build', {})};
  const candidateValues = dashboardRuntimeValues(live, descriptor, readPin);
  const beforeText = dump([...before, job]), afterText = dump([...after, afterJob]);
  const packet = {hub: {...descriptor.baseline}, selectedImages: selection, runtimeValues: write('runtime', candidateValues)};
  const rows = resources(beforeText);
  selection.baselineCopies = {manifest: before.length, hooks: 1, total: rows.length, identities: new Set(rows.map(([key]) => key)).size, resourcesSHA256: resourceHash(beforeText)};
  const options = {packet, beforeText, afterText, values: candidateValues, qualifiedImages: [image], resources, readPin, resourceHash};
  const cleanup = () => fs.rmSync(directory, {recursive: true, force: true});
  return {directory, write, readPin, now, lease, live, descriptor, selection, packet, before, after, job, afterJob, options, cleanup};
}
const withFixture = async callback => {const f = fixture(); try {return await callback(f);} finally {f.cleanup();}};

test('preserves the case of an existing site in the trial scope', () => withFixture(f => {
  f.descriptor.target.siteId = 'Supermarket-UK';
  f.descriptor.settings.trialScope = 'gated-community:Supermarket-UK';
  assert.equal(assertDashboardActivationDescriptor(f.selection).target.siteId, 'Supermarket-UK');
  f.descriptor.settings.trialScope = 'gated-community:supermarket-uk';
  assert.throws(() => assertDashboardActivationDescriptor(f.selection), /settings or tenant\/site changed/);
}));

test('retained-images config authority admits only closed owner changes plus derived index hook', () => withFixture(f => {
  const result = assertDashboardResourceCopies(f.options);
  assert.equal(result.effectKind, 'configuration-only'); assert.deepEqual(result.selectedImageKeys, []);
  assert.deepEqual(result.changed, ['ConfigMap/analytics-exact-crossing-config', 'ConfigMap/analytics-service-config',
    'ConfigMap/api-gateway-alerts-config', 'ConfigMap/api-gateway-core-config', 'Deployment/analytics-service',
    'Deployment/api-gateway-alerts', 'Deployment/api-gateway-core', 'Job/mongodb-index-migrations']);
  assert.deepEqual(selectedWorkloadsFor(f.packet), DASHBOARD_WORKLOADS);
  assert.deepEqual(assertSelectedResourceCopies(f.options), result, 'canonical comparator must dispatch configuration authority');
}));

test('unknown fields, mixed authorities, replacement images, wrong target and expired lease are refused', async () => {
  for (const mutate of [f => f.descriptor.extra = true, f => f.selection.ordinaryComponentReuse = {},
    f => f.selection.selectedKeys = ['analytics-service'], f => f.descriptor.target.tenantId = 'foreign',
    f => f.selection.expiresAt = new Date(f.now - 1).toISOString()]) await withFixture(f => {
    mutate(f); assert.throws(() => assertDashboardActivationDescriptor(f.selection));
  });
  await withFixture(f => {
    const iteration = {attempt: f.lease.attempt, executorCommit: f.lease.executorCommit, dashboardRuntimeActivation: f.descriptor};
    assertDashboardOperationBudget(f.selection, {iteration, atFirstEffect: true, now: f.now});
    assert.throws(() => assertDashboardOperationBudget(f.selection, {iteration, now: f.now + 5400000}));
    assert.throws(() => assertDashboardOperationBudget(f.selection, {iteration: {...iteration, dashboardRuntimeActivation: undefined}, now: f.now}));
  });
});

test('stale pins, altered hashes and undeclared migration effects fail closed', async () => {
  for (const mutate of [f => f.packet.hub.revision++, f => fs.appendFileSync(f.descriptor.exactConfig.path, ' '),
    f => f.descriptor.hookEffect = null, f => f.descriptor.hookEffect.afterSHA256 = '0'.repeat(64),
    f => f.descriptor.baseline.manifest = f.write('wrong-manifest', '', true)]) await withFixture(f => {
    mutate(f); assert.throws(() => assertDashboardResourceCopies(f.options));
  });
});

test('resource count, duplicate multiplicity, images, shared checksums, Secrets and Mongo stay protected', async () => {
  for (const mutate of [f => f.after.push(structuredClone(f.after[0])), f => f.after.pop(),
    f => f.after.find(row => row.kind === 'Deployment').spec.template.spec.containers[0].image = 'unqualified',
    f => f.after.find(row => row.kind === 'Deployment').spec.template.metadata.annotations['checksum.veyviz.com/runtime-placeholders'] = 'changed',
    f => f.after.find(row => row.kind === 'Secret').data.sentinel = 'changed',
    f => f.after.find(row => row.kind === 'StatefulSet').spec.template.spec.containers[0].resources = {limits: {memory: '4Gi'}},
    f => f.afterJob.spec.template.spec.containers[0].args[0] += 'unreviewed-command\n']) await withFixture(f => {
    mutate(f); assert.throws(() => assertDashboardResourceCopies({...f.options, afterText: dump([...f.after, f.afterJob])}));
  });
});

test('candidate value overlay cannot smuggle unrelated configuration or retained image changes', async () => {
  for (const mutate of [values => values.runtimePlaceholders['dashboard-stats-stream-enabled'] = '1',
    values => values.images.held.digest = 'sha256:' + 'c'.repeat(64), values => values.measurementV2.ingestEnabled = false]) await withFixture(f => {
    const changed = JSON.parse(f.readPin(f.packet.runtimeValues)); mutate(changed);
    f.packet.runtimeValues = f.write('smuggled-runtime', changed);
    assert.throws(() => assertDashboardResourceCopies(f.options));
  });
});

test('typed config descriptor survives template, draft, unsigned iteration and issued custody; omissions are rejected', () => withFixture(async f => {
  const runtimeInputs = {firstPartyBuild: f.selection.firstPartyBuild, externalBuild: f.selection.firstPartyBuild, externalEvidence: f.selection.firstPartyBuild};
  const originSets = [{inputs: runtimeInputs, nativeBuilds: [f.selection.firstPartyBuild]}];
  const input = {executorCommit: f.descriptor.executorCommit, hardDeadlineUtc: f.lease.hardDeadlineUtc, lease: f.lease};
  const template = {kind: 'root-reviewed-cloud-component-selection-v1', rootReviewed: true, lane: 'dashboardConfig',
    executorCommit: input.executorCommit, hardDeadlineUtc: input.hardDeadlineUtc, lease: input.lease, selectedImages: f.selection, runtimeInputs, originSets};
  assert.equal(assertComponentTemplate(template, input).descriptor, 'dashboardRuntimeActivation');
  const templatePin = f.write('template', template);
  input.issuanceInputs = {componentSelection: templatePin};
  const preparation = {componentSelection: templatePin, componentLane: 'dashboardConfig', componentInput: input};
  const iteration = {rootReviewed: true, attempt: f.lease.attempt, executorCommit: input.executorCommit, expiresAt: input.hardDeadlineUtc,
    reviewedSourceIntegration: f.selection.reviewedSourceIntegration, dashboardRuntimeActivation: structuredClone(f.descriptor), runtimeInputs, originSets};
  await assertComponentPrepared(preparation, f.packet, iteration);
  f.packet.rootReviewed = true;
  const issued = {componentLane: 'dashboardConfig', componentSelection: templatePin, selectedImageKeys: [],
    executorCommit: input.executorCommit, attempt: f.lease.attempt};
  await verifyComponentIssued(input, issued, f.packet, iteration);
  await assert.rejects(() => assertComponentPrepared(preparation, f.packet, {...iteration, dashboardRuntimeActivation: undefined}));
  const changed = structuredClone(f.packet); delete changed.selectedImages.dashboardRuntimeActivation;
  await assert.rejects(() => assertComponentPrepared(preparation, changed, iteration));
  await assert.rejects(() => verifyComponentIssued(input, {...issued, selectedImageKeys: ['analytics-service']}, f.packet, iteration));
}));
