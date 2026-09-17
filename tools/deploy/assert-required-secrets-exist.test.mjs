import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  assertChartFloor,
  buildSecretsListArguments,
  buildVersionProbeArguments,
  chartExpectsSecretProviderClasses,
  classifyGcloudFailure,
  evaluateSecrets,
  extractRequired,
  formatReport,
  parseArgs,
  parseExistingSecrets,
} from './assert-required-secrets-exist.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const toolPath = path.join(__dirname, 'assert-required-secrets-exist.mjs');
const deployScriptPath = path.join(__dirname, 'invoke-veyviz-product-greenfield-deploy.ps1');
const stagingTfvars = path.join(
  repoRoot,
  'deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json',
);

// The house pattern (helm-runtime-chart.test.mjs): render the real chart rather than
// committing a 1 MB fixture that goes stale the first time a template changes.
let cachedRender = null;
function stagingRender() {
  if (cachedRender) return cachedRender;
  const args = [
    'template',
    'veyviz-staging',
    'deploy/helm/veyviz-hub',
    '--namespace',
    'veyviz-staging',
    '-f',
    'deploy/helm/veyviz-hub/values.yaml',
    '-f',
    'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
    '--set-string',
    'mongodb.auth.phase=enforced',
    '--set-string',
    'mongodb.networkPolicy.mode=clients',
  ];
  let result;
  for (const executable of process.platform === 'win32' ? ['helm.exe', 'helm'] : ['helm']) {
    result = childProcess.spawnSync(executable, args, {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (result.error?.code !== 'ENOENT') break;
  }
  assert.equal(
    result?.status,
    0,
    result?.stderr || result?.error?.message || 'helm template failed',
  );
  cachedRender = result.stdout;
  return cachedRender;
}

function spc(name, secretsBlock, { provider = 'gke' } = {}) {
  return [
    '---',
    'apiVersion: secrets-store.csi.x-k8s.io/v1',
    'kind: SecretProviderClass',
    'metadata:',
    `  name: ${name}`,
    'spec:',
    `  provider: ${provider}`,
    '  parameters:',
    secretsBlock,
  ].join('\n');
}

const ONE_SECRET_BLOCK = [
  '    secrets: |',
  '      - resourceName: "projects/veyviz-staging/secrets/vv-alpha/versions/latest"',
  '        path: "alpha"',
].join('\n');

function mountDoc(workload, className, volume = 'secret-manager-csi') {
  return [
    '---',
    'apiVersion: apps/v1',
    'kind: Deployment',
    'metadata:',
    `  name: ${workload}`,
    'spec:',
    '  template:',
    '    spec:',
    '      volumes:',
    `        - name: ${volume}`,
    '          csi:',
    '            driver: secrets-store-gke.csi.k8s.io',
    '            volumeAttributes:',
    `              secretProviderClass: "${className}"`,
  ].join('\n');
}

const CHART = { chart: 'deploy/helm/veyviz-hub', release: 'veyviz-staging' };

// --------------------------------------------------------------------------------------
// 1. The extractor understands the shape the chart actually emits.
// --------------------------------------------------------------------------------------

test('the real staging render yields SecretProviderClasses whose secrets are a block string', () => {
  const extracted = extractRequired(stagingRender(), CHART);
  assert.ok(extracted.spcCount > 0, 'no SecretProviderClass found in the staging render');
  assert.ok(extracted.required.length > 0, 'no required secret found in the staging render');
  // Every required name must be a bare secret id, never a resource path or a placeholder.
  for (const entry of extracted.required) {
    assert.equal(entry.project, 'veyviz-staging');
    assert.ok(/^[A-Za-z0-9_-]+$/u.test(entry.secret), `bad secret id ${entry.secret}`);
    assert.equal(entry.version, 'latest');
  }
});

test('the extractor sees the secret whose absence rolled the 2026-08-14 deploy back', () => {
  const extracted = extractRequired(stagingRender(), CHART);
  const names = new Set(extracted.required.map((entry) => entry.secret));
  assert.ok(
    names.has('veyviz-staging-premium-cell-iam-operator-bootstrap-secret'),
    'the operator bootstrap secret is no longer seen as required - this gate would not have caught the incident it exists for',
  );
});

test('the structured walk and a raw sweep of the same bytes agree', () => {
  // The control. If the chart emits a resourceName through a shape the structured walk
  // cannot see, this refuses rather than under-reporting what is required.
  const render = stagingRender();
  const extracted = extractRequired(render, CHART);
  const swept = new Set(
    render.match(/projects\/[^/\s"]+\/secrets\/[^/\s"]+\/versions\/[^\s"]+/gu) ?? [],
  );
  const structured = new Set(extracted.required.map((entry) => entry.resourceName));
  assert.deepEqual([...structured].sort(), [...swept].sort());
});

test('a render whose resourceNames are only reachable by regex is REFUSED, not under-reported', () => {
  const render = [
    spc('alpha', ONE_SECRET_BLOCK),
    '---',
    'apiVersion: v1',
    'kind: ConfigMap',
    'metadata:',
    '  name: smuggled',
    'data:',
    '  ref: "projects/veyviz-staging/secrets/vv-smuggled/versions/latest"',
  ].join('\n');
  assert.throws(
    () => extractRequired(render, CHART),
    /structured .* and a raw sweep .* disagree/su,
  );
});

test('a CRLF render parses exactly like an LF one', () => {
  // TWO documents on purpose. `^---$` does not match `---\r`, so without normalisation a
  // CRLF render never splits - and a single-document fixture still parses, which is how the
  // first version of this test passed under a mutation that deleted the normalisation.
  const render = [
    spc('alpha', ONE_SECRET_BLOCK),
    spc(
      'beta',
      [
        '    secrets: |',
        '      - resourceName: "projects/veyviz-staging/secrets/vv-beta/versions/latest"',
        '        path: "beta"',
      ].join('\n'),
    ),
  ].join('\n');
  const lf = extractRequired(render, CHART);
  const crlf = extractRequired(render.replace(/\n/gu, '\r\n'), CHART);
  assert.deepEqual(lf.required.map((entry) => entry.secret).sort(), ['vv-alpha', 'vv-beta']);
  assert.deepEqual(
    crlf.required.map((entry) => entry.secret).sort(),
    lf.required.map((entry) => entry.secret).sort(),
  );
});

// --------------------------------------------------------------------------------------
// 2. Everything the extractor refuses. Each of these is a shape that would otherwise
//    produce "zero required secrets", which reads as success.
// --------------------------------------------------------------------------------------

test('spec.parameters.secrets given as a native list is refused, not silently read as empty', () => {
  const render = spc(
    'alpha',
    [
      '    secrets:',
      '      - resourceName: "projects/veyviz-staging/secrets/vv-alpha/versions/latest"',
      '        path: "alpha"',
    ].join('\n'),
  );
  assert.throws(() => extractRequired(render, CHART), /block string is required/u);
});

test('spec.parameters.secrets missing entirely is refused', () => {
  const render = spc('alpha', '    objects: |\n      - x: y');
  assert.throws(() => extractRequired(render, CHART), /type undefined/u);
});

test('an empty secrets list is refused', () => {
  const render = spc('alpha', '    secrets: |\n      []');
  assert.throws(() => extractRequired(render, CHART), /not a non-empty/u);
});

test('an unparsable secrets block is refused', () => {
  const render = spc('alpha', '    secrets: |\n      - resourceName: "a\n       bad: [');
  assert.throws(() => extractRequired(render, CHART), /SecretProviderClass alpha/u);
});

test('provider gcp is refused - the chart uses gke, and a gate keyed on gcp reds everything', () => {
  const render = spc('alpha', ONE_SECRET_BLOCK, { provider: 'gcp' });
  assert.throws(() => extractRequired(render, CHART), /only understands "gke"/u);
});

test('an ExternalSecret document is refused - a second delivery path this gate cannot read', () => {
  const render = [
    spc('alpha', ONE_SECRET_BLOCK),
    '---',
    'apiVersion: external-secrets.io/v1beta1',
    'kind: ExternalSecret',
    'metadata:',
    '  name: web-runtime',
  ].join('\n');
  assert.throws(() => extractRequired(render, CHART), /ExternalSecret/u);
});

test('an unresolved <placeholder> resourceName is refused, not looked up verbatim', () => {
  const render = spc(
    'alpha',
    [
      '    secrets: |',
      '      - resourceName: "projects/<project-id>/secrets/vv-alpha/versions/latest"',
      '        path: "alpha"',
    ].join('\n'),
  );
  assert.throws(() => extractRequired(render, CHART), /unresolved <placeholder>/u);
});

test('a resourceName of the wrong shape is refused', () => {
  const render = spc(
    'alpha',
    ['    secrets: |', '      - resourceName: "vv-alpha"', '        path: "alpha"'].join('\n'),
  );
  assert.throws(() => extractRequired(render, CHART), /is not\s+projects\//u);
});

test('an unparsable document is refused rather than skipped', () => {
  const render = [spc('alpha', ONE_SECRET_BLOCK), '---', 'a: b', ' c: [', '  d'].join('\n');
  assert.throws(() => extractRequired(render, CHART), /does not parse as YAML/u);
});

test('a resourceName pinned to a numeric version is REFUSED, not passed on latest being ENABLED', () => {
  // codex's counterexample verbatim: the probe asks about `latest` unconditionally, so a
  // mount of /versions/1 used to report {"mountedVersion":"1","gateOk":true} whenever an
  // unrelated `latest` happened to be ENABLED. The pod mounts version 1 and never becomes
  // ready; the gate says the deploy is safe.
  const render = spc(
    'alpha',
    [
      '    secrets: |',
      '      - resourceName: "projects/veyviz-staging/secrets/vv-alpha/versions/1"',
      '        path: "alpha"',
    ].join('\n'),
  );
  assert.throws(() => extractRequired(render, CHART), /pins version "1"/u);
});

test('the version the probe asks about is the version the extractor accepted', () => {
  // The two ends of HIGH 1 tied together, so neither can move alone. If extractRequired is
  // ever taught to accept a pinned version without buildVersionProbeArguments being taught to
  // probe it, this fails - which is the whole reason the refusal is safe to rely on.
  const args = buildVersionProbeArguments('veyviz-staging', 'vv-alpha');
  for (const entry of extractRequired(spc('alpha', ONE_SECRET_BLOCK), CHART).required) {
    assert.ok(
      args.includes(entry.version),
      `the extractor accepted version "${entry.version}" but the probe asks ${args.join(' ')}`,
    );
  }
  for (const entry of extractRequired(stagingRender(), CHART).required) {
    assert.ok(args.includes(entry.version), `real render names version "${entry.version}"`);
  }
});

// --------------------------------------------------------------------------------------
// 2b. The floor. The raw sweep is the control for ONE parser going blind; this is the
//     control for BOTH going blind, which they do by agreeing on nothing at all.
// --------------------------------------------------------------------------------------

test('a chart whose templates emit SecretProviderClass is known to expect them', () => {
  assert.equal(chartExpectsSecretProviderClasses('deploy/helm/veyviz-hub'), true);
  assert.equal(chartExpectsSecretProviderClasses('deploy/helm/tailscale-operator'), true);
});

test('a chart that ships no SecretProviderClass expects none, so the floor stays off it', () => {
  // keda-operator is a real chart in this repo with no CSI secret delivery. Without this the
  // floor would be a blanket "every chart must have one" and would false-red a legitimate
  // chart on day one.
  assert.equal(chartExpectsSecretProviderClasses('deploy/helm/keda-operator'), false);
  assert.doesNotThrow(() =>
    assertChartFloor({
      chart: 'deploy/helm/keda-operator',
      spcCount: 0,
      requiredCount: 0,
      expectsSecretProviderClass: false,
    }),
  );
});

test('an unreadable chart directory is refused, not read as "expects nothing"', () => {
  assert.throws(
    () => chartExpectsSecretProviderClasses('deploy/helm/no-such-chart-here'),
    /Refusing rather than assuming none/u,
  );
});

test('zero SPCs from a chart that declares them is an error, not a pass', () => {
  assert.throws(
    () =>
      assertChartFloor({
        chart: 'deploy/helm/veyviz-hub',
        spcCount: 0,
        requiredCount: 0,
        expectsSecretProviderClass: true,
      }),
    /yielded 0 of them and 0 required secret/u,
  );
});

test('the floor also refuses SPCs that name no secret at all', () => {
  assert.throws(
    () =>
      assertChartFloor({
        chart: 'deploy/helm/veyviz-hub',
        spcCount: 3,
        requiredCount: 0,
        expectsSecretProviderClass: true,
      }),
    /yielded 3 of them and 0 required secret/u,
  );
});

test('the real staging render clears the floor for the chart it came from', () => {
  const extracted = extractRequired(stagingRender(), CHART);
  assert.doesNotThrow(() =>
    assertChartFloor({
      chart: 'deploy/helm/veyviz-hub',
      spcCount: extracted.spcCount,
      requiredCount: new Set(extracted.required.map((entry) => entry.secret)).size,
      expectsSecretProviderClass: chartExpectsSecretProviderClasses('deploy/helm/veyviz-hub'),
    }),
  );
});

// --------------------------------------------------------------------------------------
// 3. The live-listing shape. This is the assertion that keeps the gate switched on.
// --------------------------------------------------------------------------------------

test('gcloud full resource paths are reduced to the secret id', () => {
  // Measured: `gcloud secrets list --format="get(name)"` returns
  // projects/<PROJECT NUMBER>/secrets/<name>, not the short id. Comparing short names
  // against that verbatim reports every required secret as MISSING.
  const existing = parseExistingSecrets(
    ['projects/687844045024/secrets/vv-alpha', 'projects/687844045024/secrets/vv-beta', ''].join(
      '\n',
    ),
  );
  assert.deepEqual([...existing].sort(), ['vv-alpha', 'vv-beta']);
});

test('bare secret ids are accepted too', () => {
  assert.deepEqual([...parseExistingSecrets('vv-alpha\r\nvv-beta\r\n')].sort(), [
    'vv-alpha',
    'vv-beta',
  ]);
});

test('secrets that exist but nothing requires produce no finding', () => {
  const extracted = extractRequired(spc('alpha', ONE_SECRET_BLOCK), CHART);
  const report = evaluateSecrets({
    ...extracted,
    existing: new Set(['vv-alpha', 'vv-unused-1', 'vv-unused-2']),
    versionStates: { 'vv-alpha': 'ENABLED' },
    project: 'veyviz-staging',
  });
  assert.equal(report.ok, true, formatReport(report));
  assert.equal(report.findings.length, 0);
});

// --------------------------------------------------------------------------------------
// 4. The arithmetic.
// --------------------------------------------------------------------------------------

function oneSecretReport(overrides) {
  const extracted = extractRequired(spc('alpha', ONE_SECRET_BLOCK), CHART);
  return evaluateSecrets({
    ...extracted,
    project: 'veyviz-staging',
    account: 'staging-admin-55@veyviz-staging.iam.gserviceaccount.com',
    targetTfvars: 'deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json',
    ...overrides,
  });
}

test('a required name absent from the live listing is MISSING', () => {
  const report = oneSecretReport({
    existing: new Set(),
    versionStates: {},
    declaredSecretNames: new Set(['vv-alpha']),
  });
  assert.equal(report.ok, false);
  assert.equal(report.counts.missing, 1);
  assert.equal(report.findings[0].kind, 'MISSING');
  const text = formatReport(report);
  assert.match(text, /DOES NOT EXIST/u);
  assert.match(text, /-TerraformAction ApplyApprovedPlan/u);
});

test('a missing name that nothing declares says so, and names a different remedy', () => {
  const report = oneSecretReport({
    existing: new Set(),
    versionStates: {},
    declaredSecretNames: new Set(),
  });
  assert.equal(report.findings[0].kind, 'MISSING_UNDECLARED');
  const text = formatReport(report);
  assert.match(text, /DOES NOT EXIST, AND NOTHING DECLARES IT/u);
  assert.match(text, /secret_access_bindings/u);
});

test('a secret that exists with a DISABLED latest version is NO_VERSION', () => {
  const report = oneSecretReport({
    existing: new Set(['vv-alpha']),
    versionStates: { 'vv-alpha': 'DISABLED' },
  });
  assert.equal(report.counts.noVersion, 1);
  assert.match(formatReport(report), /EXISTS BUT HAS NO USABLE VERSION \(state: DISABLED\)/u);
});

test('a secret that exists with no version at all is NO_VERSION', () => {
  // veyviz-staging-premium-cell-redis-publisher-acl-fragment is live with zero versions:
  // `gcloud secrets describe` passes it, the CSI mount would not. readVersionStates writes
  // the NONE sentinel for exactly this - a NOT_FOUND probe on a secret Stage A already
  // proved exists. Asserted through the sentinel rather than through an ABSENT key, because
  // an absent key means the probe never ran, which is a different fact (see below).
  const report = oneSecretReport({
    existing: new Set(['vv-alpha']),
    versionStates: { 'vv-alpha': 'NONE' },
  });
  assert.equal(report.counts.noVersion, 1);
  assert.equal(report.counts.cannotVerify, 0);
  assert.match(formatReport(report), /state: NONE/u);
});

test('a DESTROYED version is NO_VERSION', () => {
  const report = oneSecretReport({
    existing: new Set(['vv-alpha']),
    versionStates: { 'vv-alpha': 'DESTROYED' },
  });
  assert.equal(report.counts.noVersion, 1);
});

for (const [label, states] of [
  ['an empty probe output', { 'vv-alpha': '' }],
  ['an enum spelling this gate has never seen', { 'vv-alpha': 'UNRECOGNIZED' }],
  ['a state the probe never wrote at all', {}],
]) {
  test(`${label} is CANNOT_VERIFY, never a definite NO_VERSION`, () => {
    // codex demonstrated "" and "UNRECOGNIZED" both landing on NO_VERSION - a
    // deploy-blocking claim about a version state nobody ever established. Unverified is
    // exit 2 ("this gate is broken"), not exit 1 ("your config is wrong").
    const report = oneSecretReport({ existing: new Set(['vv-alpha']), versionStates: states });
    assert.equal(report.counts.noVersion, 0, formatReport(report));
    assert.equal(report.counts.cannotVerify, 1, formatReport(report));
    assert.equal(report.findings[0].failure, 'UNRECOGNISED_VERSION_STATE');
    assert.match(formatReport(report), /gate fault, not a missing secret/u);
  });
}

test('lowercase enabled is ACCEPTED - the enum spelling must not be able to red the gate', () => {
  // Deliberate deviation from the design, which asked for a case-sensitive compare on the
  // strength of `value(state)` returning lowercase. Measured on Google Cloud SDK 579.0.0:
  // both get(state) and value(state) return ENABLED. With the premise gone, a
  // case-sensitive compare is a pure false-red risk - and ENABLED/DISABLED/DESTROYED
  // cannot collide under case folding, so nothing is lost.
  const report = oneSecretReport({
    existing: new Set(['vv-alpha']),
    versionStates: { 'vv-alpha': 'enabled' },
  });
  assert.equal(report.ok, true, formatReport(report));
});

test('an unreadable secret is CANNOT_VERIFY, never MISSING', () => {
  const report = oneSecretReport({
    existing: new Set(['vv-alpha']),
    versionStates: { 'vv-alpha': { failure: 'IAM_PERMISSION_DENIED', detail: 'ERROR: denied' } },
  });
  assert.equal(report.counts.cannotVerify, 1);
  assert.equal(report.counts.missing, 0);
  const text = formatReport(report);
  assert.match(text, /CANNOT VERIFY - IAM_PERMISSION_DENIED/u);
  assert.match(text, /gate fault, not a missing secret/u);
});

test('a resourceName naming another project is refused rather than looked up here', () => {
  const render = spc(
    'alpha',
    [
      '    secrets: |',
      '      - resourceName: "projects/somebody-else/secrets/vv-alpha/versions/latest"',
      '        path: "alpha"',
    ].join('\n'),
  );
  const extracted = extractRequired(render, CHART);
  const report = evaluateSecrets({
    ...extracted,
    existing: new Set(['vv-alpha']),
    versionStates: { 'vv-alpha': 'ENABLED' },
    project: 'veyviz-staging',
  });
  assert.equal(report.counts.foreignProject, 1);
});

test('the report names the SecretProviderClass and the workload that mounts it', () => {
  const render = [spc('alpha', ONE_SECRET_BLOCK), mountDoc('iam-service', 'alpha')].join('\n');
  const extracted = extractRequired(render, CHART);
  const report = evaluateSecrets({
    ...extracted,
    existing: new Set(),
    versionStates: {},
    project: 'veyviz-staging',
    declaredSecretNames: new Set(['vv-alpha']),
  });
  const text = formatReport(report);
  assert.match(text, /SecretProviderClass alpha/u);
  assert.match(text, /Deployment\/iam-service {2}volume secret-manager-csi/u);
});

// --------------------------------------------------------------------------------------
// 5. The mount graph, with its own control.
// --------------------------------------------------------------------------------------

test('the mount walk finds every secretProviderClass reference in the real render', () => {
  // Without this control a broken walk reports "0 dangling", which reads as success.
  const render = stagingRender();
  const extracted = extractRequired(render, CHART);
  const occurrences = (render.match(/secretProviderClass:/gu) ?? []).length;
  assert.ok(occurrences > 0);
  assert.equal(extracted.mounts.length, occurrences);
});

test('every mount in the deployed staging profile resolves to a rendered class', () => {
  assert.deepEqual(extractRequired(stagingRender(), CHART).dangling, []);
});

test('a mount whose SecretProviderClass is not rendered is a finding', () => {
  const render = mountDoc('keycloak', 'keycloak-runtime-secret-provider');
  const extracted = extractRequired(render, CHART);
  assert.equal(extracted.dangling.length, 1);
  const report = evaluateSecrets({
    ...extracted,
    existing: new Set(),
    versionStates: {},
    project: 'veyviz-staging',
  });
  assert.equal(report.ok, false);
  assert.equal(report.counts.danglingMount, 1);
  assert.match(
    formatReport(report),
    /WORKLOAD MOUNTS A SECRETPROVIDERCLASS THIS RENDER DOES NOT CREATE/u,
  );
});

// --------------------------------------------------------------------------------------
// 6. gcloud invocation shape and failure classification.
// --------------------------------------------------------------------------------------

test('every gcloud argument vector carries --quiet', () => {
  // Asserted on the BUILT ARGV, not on the source text: the deploy script already contains
  // two `git --quiet` calls, so a source-text or occurrence-count assertion stays green
  // after the gcloud one is deleted.
  assert.ok(buildSecretsListArguments('veyviz-staging').includes('--quiet'));
  assert.ok(buildVersionProbeArguments('veyviz-staging', 'vv-alpha').includes('--quiet'));
});

test('the version probe reads get(state), not value(state)', () => {
  const args = buildVersionProbeArguments('veyviz-staging', 'vv-alpha');
  assert.ok(args.includes('--format=get(state)'));
  assert.ok(args.includes('--secret=vv-alpha'));
  assert.ok(args.includes('--project=veyviz-staging'));
  assert.ok(args.includes('latest'));
});

test('a disabled Secret Manager API is classified SERVICE_DISABLED, not a permission problem', () => {
  // Measured verbatim against project veyviz-staging-2b36b. Note it OPENS with
  // "does not have permission", so a PERMISSION_DENIED test placed first swallows it and
  // the operator is told to fix IAM for an API that is simply off.
  const body =
    'ERROR: (gcloud.secrets.list) [staging-admin-55@veyviz-staging.iam.gserviceaccount.com] ' +
    'does not have permission to access projects instance [veyviz-staging-2b36b] (or it may ' +
    'not exist): Secret Manager API has not been used in project veyviz-staging-2b36b before ' +
    'or it is disabled.';
  assert.equal(classifyGcloudFailure(body), 'SERVICE_DISABLED');
});

test('a genuine IAM refusal is classified IAM_PERMISSION_DENIED', () => {
  assert.equal(
    classifyGcloudFailure(
      'ERROR: (gcloud.secrets.list) PERMISSION_DENIED: Permission denied on resource project x.',
    ),
    'IAM_PERMISSION_DENIED',
  );
});

test('a permission refusal naming a secret called NOT_FOUND is NOT classified NOT_FOUND', () => {
  // codex's counterexample. A body-wide token sweep reads the secret ID out of the MESSAGE
  // and calls a permission refusal a missing version - the operator is told their config is
  // wrong (exit 1) when the truth is that this gate could not ask (exit 2). The status is
  // read out of its position in `ERROR: (gcloud.<command>) <STATUS>:` instead.
  assert.equal(
    classifyGcloudFailure(
      'ERROR: (gcloud.secrets.versions.describe) PERMISSION_DENIED: Permission denied on ' +
        'resource projects/687844045024/secrets/veyviz-staging-premium-cell-NOT_FOUND.',
    ),
    'IAM_PERMISSION_DENIED',
  );
});

test('a body with no gcloud error grammar at all is UNKNOWN, not a guess off its text', () => {
  // A spawn failure, a proxy error page, a truncated stream. UNKNOWN routes to CANNOT_VERIFY
  // and exit 2, which is the honest answer to a body this gate cannot read.
  assert.equal(classifyGcloudFailure('NOT_FOUND'), 'UNKNOWN');
  assert.equal(classifyGcloudFailure(''), 'UNKNOWN');
  assert.equal(classifyGcloudFailure('spawn gcloud.cmd ENOENT'), 'UNKNOWN');
});

test('a missing version is classified NOT_FOUND', () => {
  // Measured verbatim against veyviz-staging.
  assert.equal(
    classifyGcloudFailure(
      'ERROR: (gcloud.secrets.versions.describe) NOT_FOUND: Secret [projects/687844045024/' +
        'secrets/veyviz-staging-premium-cell-preflight-mutation-canary] not found or has no versions.',
    ),
    'NOT_FOUND',
  );
});

// --------------------------------------------------------------------------------------
// 7. Argument parsing. A gate that cannot fail because of a typo is not a gate.
// --------------------------------------------------------------------------------------

test('an unknown flag is refused rather than swallowing the next token', () => {
  assert.throws(() => parseArgs(['--projcet', 'veyviz-staging']), /invalid argument --projcet/u);
});

test('a flag with no value is refused', () => {
  assert.throws(() => parseArgs(['--project']), /--project needs a value/u);
});

test('a bare positional argument is refused', () => {
  assert.throws(() => parseArgs(['veyviz-staging']), /invalid argument veyviz-staging/u);
});

test('chart-scoped flags before any --chart are refused', () => {
  assert.throws(() => parseArgs(['--values', 'a.yaml']), /--values must follow a --chart/u);
});

test('values and set arguments attach to the chart group they follow', () => {
  const args = parseArgs([
    '--project',
    'veyviz-staging',
    '--chart',
    'hub',
    '--values',
    'a.yaml',
    '--set-string',
    'k=v',
    '--chart',
    'tailscale',
    '--values',
    'b.yaml',
    '--out',
    'r.json',
  ]);
  assert.equal(args.project, 'veyviz-staging');
  assert.equal(args.out, 'r.json');
  assert.deepEqual(args.charts[0].values, ['a.yaml']);
  assert.deepEqual(args.charts[0].sets, ['--set-string', 'k=v']);
  assert.deepEqual(args.charts[1].values, ['b.yaml']);
  assert.deepEqual(args.charts[1].sets, []);
});

// --------------------------------------------------------------------------------------
// 8. End to end, through the real entry point.
// --------------------------------------------------------------------------------------

function runCli(args) {
  return childProcess.spawnSync(process.execPath, [toolPath, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

function withFixtures(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'required-secrets-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the CLI exits 0 on a render whose secrets all exist and are ENABLED', () => {
  withFixtures((dir) => {
    const render = path.join(dir, 'render.yaml');
    fs.writeFileSync(render, spc('alpha', ONE_SECRET_BLOCK));
    const existing = path.join(dir, 'existing.txt');
    fs.writeFileSync(existing, 'projects/687844045024/secrets/vv-alpha\n');
    const states = path.join(dir, 'states.json');
    fs.writeFileSync(states, JSON.stringify({ 'vv-alpha': 'ENABLED' }));
    const result = runCli([
      '--project',
      'veyviz-staging',
      '--chart',
      'deploy/helm/veyviz-hub',
      '--release',
      'veyviz-staging',
      '--render',
      render,
      '--existing',
      existing,
      '--version-states',
      states,
    ]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /^OK: 0 of 1 required secrets unavailable\./u);
  });
});

test('the CLI exits 1 naming the secret and the Foundation remedy when one is missing', () => {
  withFixtures((dir) => {
    const render = path.join(dir, 'render.yaml');
    fs.writeFileSync(
      render,
      [spc('alpha', ONE_SECRET_BLOCK), mountDoc('iam-service', 'alpha')].join('\n'),
    );
    const existing = path.join(dir, 'existing.txt');
    fs.writeFileSync(existing, 'projects/687844045024/secrets/vv-somethingelse\n');
    const states = path.join(dir, 'states.json');
    fs.writeFileSync(states, '{}');
    const out = path.join(dir, 'report.json');
    const result = runCli([
      '--project',
      'veyviz-staging',
      '--chart',
      'deploy/helm/veyviz-hub',
      '--release',
      'veyviz-staging',
      '--render',
      render,
      '--existing',
      existing,
      '--version-states',
      states,
      '--out',
      out,
    ]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /vv-alpha/u);
    assert.match(result.stdout, /DOES NOT EXIST/u);
    assert.match(result.stdout, /-Phase Foundation/u);
    assert.match(result.stdout, /Deployment\/iam-service/u);
    const report = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(report.ok, false);
    assert.equal(report.counts.missing, 1);
  });
});

test('the CLI exits 2, not 1, when a secret cannot be read', () => {
  withFixtures((dir) => {
    const render = path.join(dir, 'render.yaml');
    fs.writeFileSync(render, spc('alpha', ONE_SECRET_BLOCK));
    const existing = path.join(dir, 'existing.txt');
    fs.writeFileSync(existing, 'vv-alpha\n');
    const states = path.join(dir, 'states.json');
    fs.writeFileSync(
      states,
      JSON.stringify({
        'vv-alpha': { failure: 'IAM_PERMISSION_DENIED', detail: 'ERROR: denied on resource' },
      }),
    );
    const result = runCli([
      '--project',
      'veyviz-staging',
      '--chart',
      'deploy/helm/veyviz-hub',
      '--release',
      'veyviz-staging',
      '--render',
      render,
      '--existing',
      existing,
      '--version-states',
      states,
    ]);
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(result.stdout, /CANNOT VERIFY/u);
  });
});

for (const [label, body] of [
  ['an empty render', ''],
  ['a render truncated above the first SecretProviderClass', 'apiVersion: v1\nkind: ConfigMap\n'],
]) {
  test(`the CLI refuses ${label} instead of reporting 0 of 0 required secrets`, () => {
    // THE gate-always-passes case. The raw sweep cross-check cannot catch it, because a
    // structured walk that sees nothing and a regex sweep that matches nothing agree
    // perfectly - and the report then reads "OK: 0 of 0 required secrets unavailable", which
    // is the sentence an operator takes as proof the deploy is safe.
    withFixtures((dir) => {
      const render = path.join(dir, 'render.yaml');
      fs.writeFileSync(render, body);
      const existing = path.join(dir, 'existing.txt');
      fs.writeFileSync(existing, 'vv-alpha\n');
      const result = runCli([
        '--project',
        'veyviz-staging',
        '--chart',
        'deploy/helm/veyviz-hub',
        '--release',
        'veyviz-staging',
        '--render',
        render,
        '--existing',
        existing,
      ]);
      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.doesNotMatch(result.stdout, /^OK:/u);
      assert.match(result.stderr, /0 of them and 0 required secret/u);
    });
  });
}

test('the CLI refuses an unknown flag with exit 2 rather than ignoring it', () => {
  const result = runCli(['--project', 'veyviz-staging', '--chartt', 'x']);
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.match(result.stderr, /invalid argument --chartt/u);
});

test('the CLI renders the real chart and clears the deployed staging profile', () => {
  withFixtures((dir) => {
    const extracted = extractRequired(stagingRender(), CHART);
    const names = [...new Set(extracted.required.map((entry) => entry.secret))];
    const existing = path.join(dir, 'existing.txt');
    fs.writeFileSync(
      existing,
      `${names.map((n) => `projects/687844045024/secrets/${n}`).join('\n')}\n`,
    );
    const states = path.join(dir, 'states.json');
    fs.writeFileSync(states, JSON.stringify(Object.fromEntries(names.map((n) => [n, 'ENABLED']))));
    const result = runCli([
      '--project',
      'veyviz-staging',
      '--chart',
      'deploy/helm/veyviz-hub',
      '--release',
      'veyviz-staging',
      '--namespace',
      'veyviz-staging',
      '--values',
      'deploy/helm/veyviz-hub/values.yaml',
      '--values',
      'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
      '--set-string',
      'mongodb.auth.phase=enforced',
      '--set-string',
      'mongodb.networkPolicy.mode=clients',
      '--target-tfvars',
      stagingTfvars,
      '--existing',
      existing,
      '--version-states',
      states,
    ]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
});

test('every secret the staging chart requires is declared in the staging tfvars', () => {
  // Offline. If this ever fails, a Foundation apply will not create the secret either -
  // the Runtime failure is only the second symptom.
  const required = new Set(extractRequired(stagingRender(), CHART).required.map((e) => e.secret));
  const declared = new Set(JSON.parse(fs.readFileSync(stagingTfvars, 'utf8')).secret_names ?? []);
  assert.deepEqual(
    [...required].filter((name) => !declared.has(name)),
    [],
  );
});

// --------------------------------------------------------------------------------------
// 9. The deploy script wiring. Placement is what keeps this gate from false-redding.
// --------------------------------------------------------------------------------------

/**
 * Every way this script can reach helm, not one spelling of it.
 *
 * `-FilePath 'helm'` is the Invoke-NativeCommand / Invoke-NativeCapture / Get-NativeValue /
 * Write-PlannedCommand form; `& helm` is the direct call operator, which the script really
 * does use (`& helm status`, `& helm get values`, `& helm version`). Matching only the first
 * spelling let a direct `& helm upgrade` be inserted ahead of the gate with the test still
 * green.
 */
const HELM_INVOCATION = /-FilePath\s+'helm'|&\s*helm(?:\.exe)?\b/u;

// A ROLLOUT, not merely a helm call. This is the correction codex forced: the previous test
// claimed the gate ran "before the first helm call" while the script already runs
// `& helm version` earlier - a version probe that mounts nothing and cannot roll anything
// back. `helm lint`, `helm template`, `helm status` and `helm get values` are the same. What
// the gate must precede is the first call that can put a workload on the cluster.
const HELM_ROLLOUT_VERB = /'(?:upgrade|install|rollback|uninstall)'|helm\s+(?:upgrade|install)\b/u;

/**
 * Index of the first helm ROLLOUT at or after `from`, or -1.
 *
 * Full-line comments are blanked rather than removed so every index stays comparable to the
 * raw script. The gate's own comment block quotes "helm upgrade --install tailscale-operator"
 * four lines above the gate itself; scanning raw text would find that quotation and report a
 * rollout BEFORE the gate that no run ever performs.
 */
function firstHelmRollout(script, from) {
  const lines = script
    .split('\n')
    .map((line) => (/^\s*#/u.test(line) ? ' '.repeat(line.length) : line));
  const offsets = [];
  let offset = 0;
  for (const line of lines) {
    offsets.push(offset);
    offset += line.length + 1;
  }
  const invocations = lines.flatMap((line, index) => (HELM_INVOCATION.test(line) ? [index] : []));
  for (let slot = 0; slot < invocations.length; slot += 1) {
    const index = invocations[slot];
    if (offsets[index] < from) continue;
    // The verb sits on the invocation line (`& helm upgrade`) or on the wrapped argument line
    // beneath it (`-Arguments (@(` then `'upgrade', '--install', ...`). The window STOPS at
    // the next helm invocation: a fixed three-line window let a later rollout bleed onto an
    // earlier `& helm version`, which the control test below caught before this shipped.
    const end = Math.min(index + 3, invocations[slot + 1] ?? lines.length);
    if (HELM_ROLLOUT_VERB.test(lines.slice(index, end).join('\n'))) return offsets[index];
  }
  return -1;
}

test('the deploy script runs the gate in the Runtime phase before the first helm ROLLOUT', () => {
  const script = fs.readFileSync(deployScriptPath, 'utf8');
  const gate = script.indexOf('assert-required-secrets-exist.mjs');
  assert.ok(gate > 0, 'the deploy script does not invoke the secret preflight at all');
  const runtimePhase = script.indexOf("    'Runtime' {");
  assert.ok(runtimePhase > 0 && gate > runtimePhase, 'the gate is not inside the Runtime phase');
  const rollout = firstHelmRollout(script, runtimePhase);
  assert.ok(rollout > 0, 'no helm rollout found in the Runtime phase - this test cannot fail');
  assert.ok(gate < rollout, 'the gate runs after a helm rollout has already started');
});

test('the rollout scan sees the direct call operator, not only -FilePath', () => {
  // The control for the control. If HELM_INVOCATION silently stopped matching `& helm`, the
  // test above would still pass on the -FilePath rollouts and the hole codex found would be
  // back with a green suite over it. Both spellings are proved to be recognised, and a
  // non-rollout helm call is proved to be ignored.
  const script = [
    "      Invoke-NativeCommand -Stage $currentPhase -FilePath 'helm' -Arguments @('lint', $c)",
    '      & helm version --template ' + "'{{.Version}}'",
    '      # & helm upgrade --install decoy $chart',
    '      & helm upgrade --install $release $chart',
  ].join('\n');
  const rollout = firstHelmRollout(script, 0);
  assert.ok(rollout > 0);
  assert.equal(
    script.slice(rollout).split('\n')[0].trim(),
    '& helm upgrade --install $release $chart',
  );
});

test('the gate is not fenced behind a dry-run check, and passes no DisplayArguments override', () => {
  const script = fs.readFileSync(deployScriptPath, 'utf8');
  const gate = script.indexOf('assert-required-secrets-exist.mjs');
  const block = script.slice(gate - 400, gate + 2200);
  assert.doesNotMatch(block, /if \(-not \$preview\)/u);
  // A DisplayArguments override would let the rehearsal transcript print a command that is
  // not the one the run would issue.
  assert.doesNotMatch(block, /-DisplayArguments/u);
});

test('the gate is handed both charts, the target tfvars, and the rotation overrides', () => {
  const script = fs.readFileSync(deployScriptPath, 'utf8');
  const gate = script.indexOf('assert-required-secrets-exist.mjs');
  const block = script.slice(gate, gate + 2200);
  assert.match(block, /'--target-tfvars', \$tfvarsPath/u);
  assert.match(block, /'--chart', \$chartPath/u);
  assert.match(block, /'--chart', \$tailscaleChartPath/u);
  // The rotation overrides carry `--set operatorRealmBootstrap.enabled=true`, which turns
  // on the very workload whose missing secret rolled the 2026-08-14 deploy back. They must
  // land in the hub group - appended after the tailscale --chart they would apply to the
  // wrong chart and the gate would not see what the hub is about to install.
  const hubChart = block.indexOf("'--chart', $chartPath");
  const rotation = block.indexOf('$rotationHelmOverrides');
  const tailscaleChart = block.indexOf("'--chart', $tailscaleChartPath");
  assert.ok(
    hubChart >= 0 && rotation > hubChart && tailscaleChart > rotation,
    'the rotation overrides must sit between the hub --chart and the tailscale --chart',
  );
});
