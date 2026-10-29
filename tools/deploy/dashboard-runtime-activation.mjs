import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {assertHeldReportsOperationBudget} from './topology-analytics-component-reuse.mjs';

export const DASHBOARD_ACTIVATION_KIND = 'dashboard-retained-images-configuration-runtime-follow-up';
export const DASHBOARD_WORKLOADS = ['analytics-service', 'api-gateway-alerts', 'api-gateway-core'];
const descriptors = ['homeComponentReuse', 'identityComponentReuse', 'ordinaryComponentReuse', 'reportsSeccompProvisioning',
  'topologyAnalyticsComponentReuse', 'gatewayComponentReuse', 'reportsContainmentHold', 'reportsComponentReuse',
  'operationsBootstrapAddition', 'bootstrapRetirement'];
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const equal = (actual, expected, message) => assert.deepEqual(canonical(actual), canonical(expected), message);
const goJSON = value => JSON.stringify(canonical(value)).replace(/[<>&\u2028\u2029]/g,
  character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
const hash = value => createHash('sha256').update(value).digest('hex');
const bodyHash = body => hash(JSON.stringify(canonical(body)));
const assertPin = pin => assert(pin && typeof pin.path === 'string' && /^[a-f0-9]{64}$/.test(pin.sha256 ?? ''), 'Exact Dashboard input pin required');
const exactKeys = (value, keys, message) => equal(Object.keys(value ?? {}).sort(), [...keys].sort(), message);

export function assertDashboardActivationDescriptor(selection, {now = Date.now()} = {}) {
  const descriptor = selection.dashboardRuntimeActivation;
  assert(selection.kind === DASHBOARD_ACTIVATION_KIND && descriptor?.kind === 'dashboard-runtime-activation-v1' &&
    descriptor.rootReviewed === true && descriptor.mode === 'retained-images', 'Explicit retained-image Dashboard configuration authority required');
  assert(descriptors.every(key => !Object.hasOwn(selection, key)), 'Dashboard configuration cannot mix image or infrastructure authority');
  equal(selection.selectedKeys, [], 'Dashboard activation replaces no images');
  exactKeys(descriptor, ['kind', 'rootReviewed', 'mode', 'target', 'executorCommit', 'baseline', 'settings', 'exactConfig',
    'operationBudget', 'sourceControl', 'reviewedSourceIntegration', 'hookEffect'], 'Unknown or missing Dashboard authority field');
  exactKeys(descriptor.target, ['tenantId', 'siteId'], 'Dashboard target must name one tenant/site');
  const {tenantId, siteId} = descriptor.target;
  assert(/^[a-z0-9][a-z0-9-]{0,179}$/.test(tenantId ?? '') && /^[a-z0-9][a-z0-9-]{0,127}$/.test(siteId ?? ''), 'Canonical Dashboard tenant/site required');
  equal(descriptor.settings, {streamEnabled: '1', trialScope: `${tenantId}:${siteId}`, exactCrossingEnabled: 'true'}, 'Dashboard activation settings or tenant/site changed');
  exactKeys(descriptor.baseline, ['revision', 'values', 'manifest', 'hooks'], 'Exact Dashboard baseline inventory required');
  assert(Number.isSafeInteger(descriptor.baseline.revision) && descriptor.baseline.revision > 0, 'Dashboard baseline revision required');
  for (const pin of [descriptor.exactConfig, descriptor.baseline.values, descriptor.baseline.manifest, descriptor.baseline.hooks]) assertPin(pin);
  assert(/^[a-f0-9]{40}$/.test(descriptor.executorCommit ?? '') && descriptor.executorCommit === selection.sourceControl?.executorCommit,
    'Dashboard executor changed');
  equal(descriptor.sourceControl, selection.sourceControl, 'Dashboard source custody changed');
  equal(descriptor.reviewedSourceIntegration, selection.reviewedSourceIntegration, 'Dashboard maintenance source review changed');
  assert(selection.expiresAt === descriptor.operationBudget?.hardDeadlineUtc && Date.parse(selection.expiresAt) > now,
    'Dashboard expiry must equal original operation deadline');
  return descriptor;
}

export function assertDashboardOperationBudget(selection, options = {}) {
  const descriptor = selection.dashboardRuntimeActivation;
  if (!descriptor) return null;
  const iteration = options.iteration;
  return assertHeldReportsOperationBudget({...selection, reportsContainmentHold: descriptor}, {...options,
    iteration: iteration && {...iteration, reportsContainmentHold: iteration.dashboardRuntimeActivation}});
}

export function dashboardRuntimeValues(live, descriptor, readPin) {
  const config = JSON.parse(readPin(descriptor.exactConfig));
  assert(config?.contractVersion === 2 && Array.isArray(config.assignments) && config.assignments.length > 0,
    'Dashboard requires pinned real contract-v2 source configuration');
  assert(config.assignments.every(row => row.tenantId === descriptor.target.tenantId &&
    typeof row.sourceStream === 'string' && row.sourceStream.startsWith(`tenant:${descriptor.target.tenantId}:publisher:`)),
    'Dashboard source configuration crosses target tenant');
  const candidate = structuredClone(live);
  candidate.dashboardRuntime = structuredClone(descriptor.settings);
  candidate.analyticsExactCrossing = {...candidate.analyticsExactCrossing, config};
  return candidate;
}

export function assertDashboardActivationPacket(packet, readPin, resourceHash) {
  const descriptor = assertDashboardActivationDescriptor(packet.selectedImages);
  assert(packet.hub.revision === descriptor.baseline.revision, 'Dashboard captured baseline revision changed');
  const live = JSON.parse(readPin(packet.hub.values));
  equal(live, JSON.parse(readPin(descriptor.baseline.values)), 'Dashboard baseline values changed');
  for (const name of ['manifest', 'hooks']) assert(resourceHash(readPin(packet.hub[name])) === resourceHash(readPin(descriptor.baseline[name])),
    'Dashboard baseline ' + name + ' changed');
  equal(JSON.parse(readPin(packet.runtimeValues)), dashboardRuntimeValues(live, descriptor, readPin),
    'Dashboard runtime values changed outside closed settings/config');
  return {descriptor, live, config: JSON.parse(readPin(descriptor.exactConfig))};
}

export function dashboardIndexHookScript(script) {
  const marker = /^echo "mongo-index-migrations complete authorities=(\d+)"$/m;
  const matches = [...script.matchAll(new RegExp(marker.source, 'gm'))];
  assert(matches.length === 1 && !script.includes('migrations-analytics-exact-crossing.json'), 'Dashboard index-hook preimage changed');
  const migration = {authority: 'analytics-exact-crossing', migrations: [{id: '20260925-crossing-progress-collection',
    collections: [{name: 'operator_first_crossing_progress', indexes: [{name: 'crossing_progress_site_v1', key: [['siteId', 1]]}]}]}]};
  const append = ["cat >/tmp/migrations-analytics-exact-crossing.json <<'JSON'", goJSON(migration), 'JSON',
    'AUTHORITY_URI="$(cat /run/secrets/veyviz/ANALYTICS_URI)"',
    'until mongosh "$AUTHORITY_URI" --quiet --eval "quit(db.hello().isWritablePrimary ? 0 : 1)" >/dev/null 2>&1; do',
    '  echo "waiting for a writable MongoDB primary for authority analytics-exact-crossing"', '  sleep 5', 'done',
    'MIGRATIONS_FILE=/tmp/migrations-analytics-exact-crossing.json mongosh "$AUTHORITY_URI" --quiet /tmp/apply-index-migrations.js',
    'unset AUTHORITY_URI', `echo "mongo-index-migrations complete authorities=${Number(matches[0][1]) + 1}"`].join('\n');
  return script.replace(marker, append);
}

export function assertDashboardResourceCopies({packet, beforeText, afterText, values, qualifiedImages, resources, readPin, resourceHash}) {
  const {descriptor, live, config} = assertDashboardActivationPacket(packet, readPin, resourceHash);
  equal(values.images, live.images, 'Dashboard activation cannot replace image values');
  equal(values.dashboardRuntime, descriptor.settings, 'Dashboard effective settings changed');
  equal(values.analyticsExactCrossing?.config, config, 'Dashboard effective source configuration changed');
  const before = resources(beforeText), remaining = [...resources(afterText)], changed = [], seen = new Set();
  assert(before.length === remaining.length, 'Dashboard cannot add or delete resources');
  const exactWasEnabled = (live.dashboardRuntime?.exactCrossingEnabled ?? live.runtimePlaceholders?.['analytics-exact-crossing-enabled']) === 'true';
  assert(exactWasEnabled ? descriptor.hookEffect === null : descriptor.hookEffect?.kind === 'analytics-crossing-progress-index-v1',
    'Dashboard exact-enable migration requires explicit hook effect');
  for (const [key, old] of before) {
    const expected = structuredClone(old), name = old.metadata.name;
    if (old.kind === 'ConfigMap' && [...DASHBOARD_WORKLOADS.map(owner => owner + '-config'), 'analytics-exact-crossing-config'].includes(name)) {
      assert(!seen.has('ConfigMap/' + name), 'Dashboard ConfigMap identity is duplicated'); seen.add('ConfigMap/' + name);
      if (name === 'analytics-exact-crossing-config') expected.data['config.json'] = JSON.stringify(canonical(config), null, 2).replace(/[<>&\u2028\u2029]/g,
        character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0')) + '\n';
      else {
        assert(Object.hasOwn(expected.data, 'DASHBOARD_STATS_STREAM_ENABLED'), 'Dashboard stream binding absent from baseline');
        expected.data.DASHBOARD_STATS_STREAM_ENABLED = descriptor.settings.streamEnabled;
        if (name !== 'analytics-service-config') {
          assert(Object.hasOwn(expected.data, 'DASHBOARD_STATS_TRIAL_SCOPE'), 'Dashboard scope binding absent from baseline');
          expected.data.DASHBOARD_STATS_TRIAL_SCOPE = descriptor.settings.trialScope;
        }
      }
    }
    if (old.kind === 'Deployment' && DASHBOARD_WORKLOADS.includes(name)) {
      assert(!seen.has('Deployment/' + name), 'Dashboard Deployment identity is duplicated'); seen.add('Deployment/' + name);
      const checksum = name === 'analytics-service'
        ? {streamEnabled: '1', exactCrossingEnabled: 'true', exactCrossingConfig: config}
        : {streamEnabled: '1', trialScope: descriptor.settings.trialScope};
      expected.spec.template.metadata.annotations['checksum.veyviz.com/dashboard-runtime'] = hash(goJSON(checksum));
      if (name === 'analytics-service') {
        const containers = expected.spec.template.spec.containers.filter(row => row.name === name);
        assert(containers.length === 1, 'Dashboard Analytics container missing or duplicated');
        const bindings = containers[0].env.filter(row => row.name === 'ANALYTICS_EXACT_CROSSING_ENABLED');
        assert(bindings.length === 1 && typeof bindings[0].value === 'string' && !bindings[0].valueFrom, 'Dashboard exact-enable binding changed');
        bindings[0].value = 'true';
      }
    }
    if (old.kind === 'Job' && name === 'mongodb-index-migrations' && !exactWasEnabled) {
      const effect = descriptor.hookEffect;
      exactKeys(effect, ['kind', 'resource', 'beforeSHA256', 'afterSHA256'], 'Unknown Dashboard hook authority');
      assert(effect.resource === key && effect.beforeSHA256 === bodyHash(old), 'Dashboard index-hook baseline changed');
      const containers = expected.spec.template.spec.containers.filter(row => row.name === 'migrate-indexes');
      assert(containers.length === 1 && containers[0].args.length === 1, 'Dashboard index-hook container/arguments changed');
      containers[0].args[0] = dashboardIndexHookScript(containers[0].args[0]);
      assert(effect.afterSHA256 === bodyHash(expected), 'Dashboard derived index-hook hash changed');
      assert(!seen.has('hook'), 'Dashboard index hook duplicated'); seen.add('hook');
    }
    if (bodyHash(old) !== bodyHash(expected)) changed.push(old.kind + '/' + name);
    const match = remaining.findIndex(([nextKey, body]) => nextKey === key && bodyHash(body) === bodyHash(expected));
    assert(match >= 0, 'Dashboard resource changed beyond exact admitted configuration: ' + key);
    remaining.splice(match, 1);
  }
  equal([...seen].filter(name => name !== 'hook').sort(), [...DASHBOARD_WORKLOADS.map(name => 'Deployment/' + name),
    ...DASHBOARD_WORKLOADS.map(name => 'ConfigMap/' + name + '-config'), 'ConfigMap/analytics-exact-crossing-config'].sort(),
    'Dashboard complete consumer inventory missing');
  assert(exactWasEnabled || seen.has('hook'), 'Dashboard exact-enable index-hook effect missing');
  for (const [, body] of resources(afterText)) {
    const pod = body.kind === 'Pod' ? body.spec : body.spec?.template?.spec ?? body.spec?.jobTemplate?.spec?.template?.spec;
    for (const container of [...(pod?.containers ?? []), ...(pod?.initContainers ?? []), ...(pod?.ephemeralContainers ?? [])])
      assert(qualifiedImages.includes(container.image), 'Dashboard retained image lacks native provenance');
  }
  return {copiesBefore: before.length, copiesAfter: before.length, changed: changed.sort(), retiredKeys: [], changedHookImages: [],
    effectKind: 'configuration-only', selectedImageKeys: []};
}
