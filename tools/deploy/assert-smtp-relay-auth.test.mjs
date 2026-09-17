import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import yaml from 'js-yaml';

import {
  parseArgs,
  collectMailConsumers,
  planProbes,
  classifyProbeResult,
  formatRefusal,
  assertConsumersFound,
  assertExpectedSendersProbed,
  probeRelayAuth,
  main,
} from './assert-smtp-relay-auth.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const chartPath = resolve(repoRoot, 'deploy/helm/veyviz-hub');
const baseValues = resolve(chartPath, 'values.yaml');
const stagingValues = resolve(chartPath, 'veyviz-staging-premium-shared-cost.yaml');

// --------------------------------------------------------------------------
// Fixtures shaped like the real render. Kept minimal on purpose -- the pairs the
// gate actually tests are discovered from a real `helm template` further down, and
// these only exercise the branching.
// --------------------------------------------------------------------------

const providerClass = (app, entries) => ({
  kind: 'SecretProviderClass',
  metadata: { name: `${app}-secret-manager`, labels: { 'app.kubernetes.io/name': app } },
  spec: {
    parameters: {
      secrets: entries
        .map(
          (entry) =>
            `- resourceName: "projects/p/secrets/${entry.secret}/versions/latest"\n  path: "${entry.path}"`,
        )
        .join('\n'),
    },
  },
});

const configMap = (app, data) => ({
  kind: 'ConfigMap',
  metadata: { name: `${app}-config`, labels: { 'app.kubernetes.io/name': app } },
  data: { SMTP_HOST: 'relay.example.com', SMTP_PORT: '587', SMTP_SECURE: 'false', ...data },
});

/**
 * The workload that MOUNTS a provider class and opens the files in it.
 *
 * These fixtures used to be a ConfigMap plus a SecretProviderClass and NO WORKLOAD AT ALL
 * -- a render in which nothing consumes anything, which the gate now refuses. Adding the
 * pod is not a relaxation of anything: it is the half of a render the fixtures were
 * missing, and it is the half that decides whether a declared secret is ever read.
 */
const deployment = (app, paths, options = {}) => {
  const mountPath = options.mountPath ?? '/run/secrets/veyviz';
  const volume = options.volume ?? 'secret-manager-csi';
  return {
    kind: 'Deployment',
    metadata: { name: app, labels: { 'app.kubernetes.io/name': app } },
    spec: {
      template: {
        metadata: { labels: { 'app.kubernetes.io/name': app } },
        spec: {
          containers: [
            {
              name: app,
              env: paths.map((path) => ({ name: `${path}_FILE`, value: `${mountPath}/${path}` })),
              volumeMounts: [{ name: volume, mountPath }],
            },
          ],
          volumes: [
            {
              name: volume,
              csi: {
                volumeAttributes: {
                  secretProviderClass: options.providerClass ?? `${app}-secret-manager`,
                },
              },
            },
          ],
        },
      },
    },
  };
};

const RENDER = [
  configMap('iam-service', { SMTP_USER: 'relay-login', SMTP_FROM: 'noreply@example.com' }),
  providerClass('iam-service', [{ secret: 'cell-keycloak-smtp-password', path: 'SMTP_PASS' }]),
  deployment('iam-service', ['SMTP_PASS']),
  configMap('alerts-service', { SMTP_USER: 'relay-login', SMTP_FROM: 'noreply@example.com' }),
  providerClass('alerts-service', [{ secret: 'cell-alerts-smtp-password', path: 'SMTP_PASSWORD' }]),
  deployment('alerts-service', ['SMTP_PASSWORD']),
  configMap('reports-service', { SMTP_FROM: 'noreply@example.com' }),
  providerClass('reports-service', [
    { secret: 'cell-reports-smtp-user', path: 'SMTP_USER' },
    { secret: 'cell-reports-smtp-pass', path: 'SMTP_PASS' },
  ]),
  deployment('reports-service', ['SMTP_USER', 'SMTP_PASS']),
  {
    kind: 'SecretProviderClass',
    metadata: {
      name: 'keycloak-runtime-secret-provider',
      labels: { 'app.kubernetes.io/name': 'keycloak' },
    },
    spec: {
      parameters: {
        secrets:
          '- resourceName: "projects/p/secrets/cell-keycloak-smtp-password/versions/latest"\n' +
          '  path: "KC_SPI_EVENTS_LISTENER_EMAIL_SMTP_PASSWORD"',
      },
    },
  },
];

const okProbe = async () => ({ step: 'AUTH', code: 235 });
const refusedProbe = async () => ({ unexpected: true, step: 'AUTH', code: 535 });
const deadProbe = async () => ({ transportError: 'connect ETIMEDOUT', code: 0 });
const secrets = async (_project, name) => `value-of-${name}`;

/**
 * Drives the SHIPPED main() over a fixture render.
 *
 * The suite used to keep its own copy of main's loop, which meant main() itself was
 * executed by nothing: neither the empty-login refusal nor the unresolved-sender refusal
 * was covered, and deleting either from the gate left every test green. `template` is a
 * seam on main for that reason, so the thing under test is the thing that ships.
 */
function runMain(docs, { probe = okProbe, allowUnreachable = false, project = 'p' } = {}) {
  const argv = ['--project', project, '--chart', 'fixture://chart'];
  if (allowUnreachable) argv.push('--allow-unreachable-relay');
  return main(argv, { probe, fetchSecret: secrets, template: async () => docs });
}

// --------------------------------------------------------------------------

test('parseArgs groups values and set-strings under their chart', () => {
  const args = parseArgs([
    '--project',
    'p',
    '--secret-prefix',
    'cell',
    '--out',
    'o.json',
    '--chart',
    'c',
    '--release',
    'r',
    '--namespace',
    'n',
    '--values',
    'a.yaml',
    '--values',
    'b.yaml',
    '--set-string',
    'runtimePlaceholders.alerts-smtp-user=login',
  ]);
  assert.equal(args.project, 'p');
  assert.equal(args.charts.length, 1);
  assert.deepEqual(args.charts[0].values, ['a.yaml', 'b.yaml']);
  assert.deepEqual(args.charts[0].sets, [
    '--set-string',
    'runtimePlaceholders.alerts-smtp-user=login',
  ]);
  assert.equal(args.allowUnreachableRelay, false);
});

test('a value flag before any --chart is refused rather than silently dropped', () => {
  assert.throws(() => parseArgs(['--values', 'a.yaml']), /must follow a --chart/u);
});

test('mail senders are discovered from the render, and Keycloak SPI is recorded as uncovered', () => {
  const { consumers, uncovered } = collectMailConsumers(RENDER);
  assert.deepEqual(
    consumers.map((c) => c.service),
    ['alerts-service', 'iam-service', 'reports-service'],
  );
  const reports = consumers.find((c) => c.service === 'reports-service');
  assert.equal(
    reports.userLiteral,
    null,
    'reports takes its login from a secret, not the ConfigMap',
  );
  assert.equal(reports.userSecret, 'cell-reports-smtp-user');
  assert.equal(uncovered.length, 1);
  assert.equal(uncovered[0].path, 'KC_SPI_EVENTS_LISTENER_EMAIL_SMTP_PASSWORD');
});

test('a provider class labelled only with component is still discovered', () => {
  // REGRESSION PIN. The alerts and reports SecretProviderClasses carry
  // `app.kubernetes.io/component` and no `app.kubernetes.io/name`. Reading the name label
  // alone dropped BOTH of them, and the gate then probed ONE of three senders and printed
  // a clean run. Measured against the real chart, not imagined.
  //
  // The fixture's metadata.name is deliberately OPAQUE. With the real name
  // (`alerts-service-secret-manager-placeholder`) the name fallback below rescues the
  // lookup, so the component branch would not be load-bearing and this test would pass
  // for a reason other than the one it claims -- proved by mutation, not assumed.
  const componentOnly = providerClass('alerts-service', [
    { secret: 'cell-alerts-smtp-password', path: 'SMTP_PASSWORD' },
  ]);
  componentOnly.metadata.name = 'csi-8f2a1c';
  componentOnly.metadata.labels = { 'app.kubernetes.io/component': 'alerts-service' };
  const { consumers } = collectMailConsumers([
    configMap('alerts-service', { SMTP_USER: 'relay-login', SMTP_FROM: 'n@example.com' }),
    componentOnly,
    deployment('alerts-service', ['SMTP_PASSWORD'], { providerClass: 'csi-8f2a1c' }),
  ]);
  assert.deepEqual(
    consumers.map((c) => c.service),
    ['alerts-service'],
  );
  assert.equal(consumers[0].passwordSecret, 'cell-alerts-smtp-password');
});

test('a provider class with no service labels at all is still discovered by name', () => {
  const unlabelled = providerClass('alerts-service', [
    { secret: 'cell-alerts-smtp-password', path: 'SMTP_PASSWORD' },
  ]);
  unlabelled.metadata.name = 'alerts-service-secret-manager-placeholder';
  unlabelled.metadata.labels = {};
  const { consumers } = collectMailConsumers([
    configMap('alerts-service', { SMTP_USER: 'relay-login', SMTP_FROM: 'n@example.com' }),
    unlabelled,
    deployment('alerts-service', ['SMTP_PASSWORD'], {
      providerClass: 'alerts-service-secret-manager-placeholder',
    }),
  ]);
  assert.deepEqual(
    consumers.map((c) => c.service),
    ['alerts-service'],
  );
});

test('a sender whose SMTP settings cannot be resolved is surfaced, never dropped', () => {
  const orphan = providerClass('ghost-service', [
    { secret: 'cell-ghost-smtp-pass', path: 'SMTP_PASS' },
  ]);
  const { consumers, unresolved } = collectMailConsumers([
    orphan,
    deployment('ghost-service', ['SMTP_PASS']),
  ]);
  assert.deepEqual(consumers, [], 'it must not be probed with no host');
  assert.deepEqual(unresolved, [
    { service: 'ghost-service', passwordSecret: 'cell-ghost-smtp-pass' },
  ]);
});

test('a service that carries SMTP_HOST but mounts no relay password is not treated as a sender', () => {
  const { consumers } = collectMailConsumers([configMap('web', { SMTP_USER: 'x' })]);
  assert.deepEqual(consumers, []);
});

test('probes are deduped by identity but split when the password secret differs', () => {
  const { consumers } = collectMailConsumers(RENDER);
  const plans = planProbes(consumers);
  // iam and alerts share a login and differ in password secret, so they must not collapse.
  assert.equal(plans.length, 3);
  const iam = plans.find((p) => p.services.includes('iam-service'));
  const alerts = plans.find((p) => p.services.includes('alerts-service'));
  assert.notEqual(iam.passwordSecret, alerts.passwordSecret);

  const shared = planProbes([
    { service: 'a', host: 'h', port: 587, secure: false, userLiteral: 'u', passwordSecret: 's' },
    { service: 'b', host: 'h', port: 587, secure: false, userLiteral: 'u', passwordSecret: 's' },
  ]);
  assert.equal(shared.length, 1);
  assert.deepEqual(shared[0].services, ['a', 'b']);
});

test('classifyProbeResult separates a server refusal from never getting an answer', () => {
  assert.equal(classifyProbeResult({ step: 'AUTH', code: 235 }), 'PASS');
  assert.equal(classifyProbeResult({ step: 'AUTH', code: 535 }), 'CREDENTIAL');
  assert.equal(classifyProbeResult({ code: 0, transportError: 'ETIMEDOUT' }), 'TRANSPORT');
});

test('a 235 at the AUTH step is only a pass when the session actually got there', () => {
  // The one case the fake relay below cannot reach, because it lives behind STARTTLS and
  // a plaintext test server cannot complete a TLS upgrade without a certificate.
  //
  // `AUTH LOGIN` expects 334. A relay that answers it `235 authentication is not enabled
  // here` produces step AUTH with code 235 -- byte for byte the shape of a real success,
  // with the password never offered. `unexpected` is the only thing that separates them.
  //
  // This asserts on a literal shape, which is normally how a test passes for the wrong
  // reason. It is load-bearing here because the test below measures that a REAL probe
  // emits exactly {step, code, unexpected}: one proves the tag is produced on the wire,
  // this one proves it is honoured.
  assert.equal(
    classifyProbeResult({ unexpected: true, step: 'AUTH', code: 235 }),
    'CREDENTIAL',
    'a 235 to AUTH LOGIN is not a 235 to the password',
  );
  assert.equal(
    classifyProbeResult({ unexpected: true, step: 'AUTH-USER', code: 235 }),
    'CREDENTIAL',
  );
});

// --------------------------------------------------------------------------
// A REAL RELAY THAT NEVER TAKES THE PASSWORD.
//
// The verdict used to be "any 2xx, at any step, is a pass". probeRelayAuth returns
// the SERVER's code whenever a step answers something other than the one code that
// step expects, so a relay that answers 2xx at the WRONG step scored PASS -- and in
// two of the three cases below not one byte of credential ever left this machine.
//
// These drive the SHIPPED probeRelayAuth against a socket rather than asserting on a
// hand-written result object, because the defect was precisely in the shape
// probeRelayAuth produces. The wire is recorded so "the password was never sent" is
// measured rather than argued.
//
// The route is not hypothetical: it needs only SMTP_HOST pointing at something that
// is not Brevo -- an internal relay, a transparent proxy, a copied ConfigMap -- which
// is the misconfiguration this gate is the last line against.
// --------------------------------------------------------------------------

/**
 * A relay that reads one line and answers the next scripted reply. `script[0]` is the
 * greeting. Everything it receives is kept, so a test can assert on what was NOT sent.
 */
async function fakeRelay(script) {
  const wire = [];
  const server = net.createServer((socket) => {
    let step = 0;
    socket.write(`${script[step++]}\r\n`);
    socket.on('data', (chunk) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/u).filter(Boolean)) {
        wire.push(line);
        socket.write(`${script[step++] ?? '421 4.7.0 off the end of the script'}\r\n`);
      }
    });
    socket.on('error', () => {});
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return {
    port: server.address().port,
    wire,
    close: () => new Promise((done) => server.close(done)),
  };
}

const SECRET_LOGIN = 'relay-login-sentinel';
const SECRET_PASSWORD = 'relay-password-sentinel';

/** Every encoding of the credential that could appear on the wire. */
function credentialOnWire(wire) {
  const joined = wire.join('\n');
  return [SECRET_LOGIN, SECRET_PASSWORD]
    .flatMap((value) => [value, Buffer.from(value, 'utf8').toString('base64')])
    .filter((needle) => joined.includes(needle));
}

async function probeFake(script) {
  const relay = await fakeRelay(script);
  try {
    const result = await probeRelayAuth({
      host: '127.0.0.1',
      port: relay.port,
      secure: false,
      user: SECRET_LOGIN,
      password: SECRET_PASSWORD,
      from: 'noreply@example.com',
      timeoutMs: 4000,
    });
    return { result, wire: [...relay.wire] };
  } finally {
    await relay.close();
  }
}

test('a relay that greets 2xx-but-not-220 is never a pass, and nothing is sent at all', async () => {
  const { result, wire } = await probeFake(['200 hello there']);
  assert.equal(result.code, 200, 'the server code is carried through, which is the trap');
  assert.equal(
    classifyProbeResult(result),
    'CREDENTIAL',
    'a 200 greeting means the session never began; it is not evidence the credential works',
  );
  assert.deepEqual(wire, [], 'not one byte was written, so nothing whatsoever was proven');
});

test('a relay that answers EHLO 2xx-but-not-250 is never a pass, and the password is never sent', async () => {
  const { result, wire } = await probeFake(['220 relay ready', '200 sure, whatever']);
  assert.equal(result.code, 200);
  assert.equal(classifyProbeResult(result), 'CREDENTIAL');
  assert.deepEqual(wire, ['EHLO veyviz-deploy-gate']);
  assert.deepEqual(credentialOnWire(wire), [], 'no credential may reach a relay that answered 2xx');
});

test('a relay that answers STARTTLS with 250 is never a pass, and the password is never sent', async () => {
  // The reviewer's counterexample in its most reachable form: a relay that says a 2xx
  // to a step it does not implement. `250 2.0.0 authentication is not enabled here` is a
  // real answer from relays that terminate TLS elsewhere.
  const { result, wire } = await probeFake([
    '220 relay ready',
    '250 OK',
    '250 2.0.0 authentication is not enabled here',
  ]);
  assert.equal(result.code, 250);
  assert.equal(result.step, 'STARTTLS');
  assert.equal(
    classifyProbeResult(result),
    'CREDENTIAL',
    'the session never reached AUTH, so the only honest verdict is that the credential is unproven',
  );
  assert.deepEqual(wire, ['EHLO veyviz-deploy-gate', 'STARTTLS']);
  assert.deepEqual(credentialOnWire(wire), []);
});

test('a relay nothing is listening on is TRANSPORT, not a credential verdict', async () => {
  const relay = await fakeRelay(['220 ready']);
  const port = relay.port;
  await relay.close();
  const result = await probeRelayAuth({
    host: '127.0.0.1',
    port,
    secure: false,
    user: SECRET_LOGIN,
    password: SECRET_PASSWORD,
    timeoutMs: 4000,
  });
  assert.ok(result.transportError, 'a refused connection is a transport failure');
  assert.equal(classifyProbeResult(result), 'TRANSPORT');
});

test('no SMTP response text is ever carried out of the probe', async () => {
  // A relay controls its own response text and can echo the submitted login, password or
  // its base64 back inside a refusal. That text used to be kept verbatim and reached the
  // JSON artifact, the console and the thrown error. Only the step and the numeric code
  // leave the probe now.
  const { result } = await probeFake([`220 ${SECRET_LOGIN} ${SECRET_PASSWORD} hello`]);
  assert.deepEqual(
    Object.keys(result).sort(),
    ['code', 'step', 'unexpected'],
    'the probe result carries a step and a code and nothing a relay wrote',
  );
});

test('a render with no mail sender is refused, never reported as an empty pass', () => {
  assert.throws(
    () => assertConsumersFound([]),
    /Nothing was verified/u,
    'an empty consumer list must refuse, not pass with zero checks',
  );
  assert.deepEqual(assertConsumersFound([{ service: 'x' }]), [{ service: 'x' }]);
});

test('an empty rendered login yields no usable credential, so no session is opened', () => {
  const docs = [
    configMap('iam-service', { SMTP_USER: '', SMTP_FROM: 'noreply@example.com' }),
    providerClass('iam-service', [{ secret: 'cell-keycloak-smtp-password', path: 'SMTP_PASS' }]),
    deployment('iam-service', ['SMTP_PASS']),
  ];
  const plans = planProbes(collectMailConsumers(docs).consumers);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].userLiteral, null, 'an empty SMTP_USER must not be treated as a login');
  assert.equal(plans[0].userSecret, null, 'and nothing else supplies one for iam-service');
  const refusal = formatRefusal({
    probes: [
      {
        services: ['iam-service'],
        host: 'relay.example.com',
        port: 587,
        verdict: 'CREDENTIAL',
        step: 'resolve login',
        userSource: 'rendered SMTP_USER',
        passwordSecret: 'cell-keycloak-smtp-password',
        detail: 'no SMTP login was resolved',
      },
    ],
  });
  assert.match(refusal, /no SMTP login was resolved/u);
});

test('a credential refusal fails the gate and names both credential sources', async () => {
  const thrown = await runMain(RENDER, { probe: refusedProbe }).catch((e) => e);
  assert.ok(thrown instanceof Error, 'main must throw so the deploy stops');
  assert.equal(thrown.report.ok, false);
  const text = formatRefusal(thrown.report);
  assert.match(text, /refusing before any helm upgrade/u);
  assert.match(text, /code 535 at AUTH/u);
  assert.match(text, /password source: Secret Manager/u);
  assert.doesNotMatch(text, /value-of-/u, 'a credential value must never reach the message');
});

test('an unreachable relay is refused by default', async () => {
  const thrown = await runMain(RENDER, { probe: deadProbe }).catch((e) => e);
  assert.ok(thrown instanceof Error, 'main must throw, which is what the deploy reads');
  assert.equal(thrown.report.reachabilityProven, false);
  assert.equal(thrown.report.ok, false);
});

test('--allow-unreachable-relay downgrades a transport failure and records it as unproven', async () => {
  const report = await runMain(RENDER, { probe: deadProbe, allowUnreachable: true });
  assert.equal(report.ok, true);
  assert.equal(report.reachabilityProven, false, 'a pass under the flag must not claim proof');
});

test('--allow-unreachable-relay can NEVER downgrade a credential refusal', async () => {
  const thrown = await runMain(RENDER, {
    probe: refusedProbe,
    allowUnreachable: true,
  }).catch((e) => e);
  assert.ok(thrown instanceof Error);
  assert.equal(thrown.report.ok, false);
});

test('a working pair passes and the report claims reachability', async () => {
  const report = await runMain(RENDER, { probe: okProbe });
  assert.equal(report.ok, true);
  assert.equal(report.reachabilityProven, true);
  assert.equal(report.probes.length, 3, 'all three senders were probed');
});

// --------------------------------------------------------------------------
// THROUGH main(), NOT THROUGH A COPY OF IT.
//
// These three refusals are the gate's whole reason to exist and none of them was
// executed by the suite before: `main` was absent from the import list and the suite
// carried its own loop instead. Deleting the empty-login branch left all 20 tests green,
// and with it gone an empty SMTP_USER degrades into a TRANSPORT warning that
// --allow-unreachable-relay waves through. Measured, then fixed.
// --------------------------------------------------------------------------

test('main refuses an empty rendered login rather than probing with nothing', async () => {
  const docs = [
    configMap('iam-service', { SMTP_USER: '', SMTP_FROM: 'noreply@example.com' }),
    providerClass('iam-service', [{ secret: 'cell-keycloak-smtp-password', path: 'SMTP_PASS' }]),
    deployment('iam-service', ['SMTP_PASS']),
  ];
  const neverCalled = async () => {
    throw new Error('probe must not be opened without a login');
  };
  await assert.rejects(runMain(docs, { probe: neverCalled }), /no SMTP login was resolved/u);
});

test('an empty rendered login is refused EVEN under --allow-unreachable-relay', async () => {
  // The specific degradation that was measured: with the empty-login branch gone, the
  // probe throws on a null login, the catch turns it into a transportError, and the flag
  // an operator can pass on the command line then downgrades the exact defect this lane
  // exists to fix into a warning.
  const docs = [
    configMap('iam-service', { SMTP_USER: '', SMTP_FROM: 'noreply@example.com' }),
    providerClass('iam-service', [{ secret: 'cell-keycloak-smtp-password', path: 'SMTP_PASS' }]),
    deployment('iam-service', ['SMTP_PASS']),
  ];
  await assert.rejects(
    runMain(docs, { probe: okProbe, allowUnreachable: true }),
    /no SMTP login was resolved/u,
  );
});

test('main refuses a sender whose SMTP settings could not be resolved', async () => {
  const docs = [
    ...RENDER,
    providerClass('ghost-service', [{ secret: 'cell-ghost-smtp-pass', path: 'SMTP_PASS' }]),
    deployment('ghost-service', ['SMTP_PASS']),
  ];
  await assert.rejects(
    runMain(docs, { probe: okProbe }),
    /ghost-service \(cell-ghost-smtp-pass\)/u,
  );
});

test('main refuses a render with no mail sender at all', async () => {
  await assert.rejects(
    runMain([configMap('web', {})], { probe: okProbe }),
    /Nothing was verified/u,
  );
});

test('the CLI exits non-zero on a refusal, which is all the deploy reads', () => {
  // process.exitCode = 1 at the bottom of the file is what Invoke-NativeCommand turns
  // into a thrown deploy failure, and nothing executed it. A change to process.exit(0),
  // or a swallowed rejection, would keep every test above green and let a 535 through.
  const script = resolve(repoRoot, 'tools/deploy/assert-smtp-relay-auth.mjs');
  let status = 0;
  try {
    execFileSync(process.execPath, [script], { encoding: 'utf8', stdio: 'pipe' });
  } catch (error) {
    status = error.status;
  }
  assert.equal(status, 1, 'a refusal must leave a non-zero exit status');
});

// --------------------------------------------------------------------------
// THE PIN. Rendered against the real chart, with two DISTINCT sentinels, so that
// re-pointing SMTP_USER back at the From address reddens instead of passing.
// --------------------------------------------------------------------------

function renderStaging(extra = []) {
  const stdout = execFileSync(
    'helm',
    [
      'template',
      'veyviz-staging',
      chartPath,
      '--values',
      baseValues,
      '--values',
      stagingValues,
      ...extra,
    ],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  );
  return [...yaml.loadAll(stdout)].filter(Boolean);
}

// --------------------------------------------------------------------------
// THE FLOOR. Discovery is cross-checked against a SECOND, independent reading of the
// same render, so a sender that stops matching the literal CSI path is refused BY NAME
// instead of quietly leaving the run. Driven off a real `helm template`, because the
// fixture above cannot tell us the chart's real spellings -- and the chart already
// ships three different ones across the three senders, so the spelling is demonstrably
// not a governed contract.
// --------------------------------------------------------------------------

test('the real staging render yields exactly three senders and the floor agrees with them', () => {
  const { consumers, expected, unresolved } = collectMailConsumers(renderStaging());
  assert.deepEqual(
    consumers.map((c) => c.service),
    ['alerts-service', 'iam-service', 'reports-service'],
  );
  assert.deepEqual(expected, ['alerts-service', 'iam-service', 'reports-service']);
  assert.deepEqual(unresolved, []);
  assert.doesNotThrow(() => assertExpectedSendersProbed(expected, consumers));
});

test('a sender whose CSI password path is renamed is refused BY NAME, not silently dropped', () => {
  // MEASURED, then pinned. Renaming the alerts entry `SMTP_PASSWORD` ->
  // `ALERTS_SMTP_PASSWORD` in the chart took a real run from three probes to two, with
  // `unresolved` empty, no refusal, and all 20 tests green. The service that vanishes is
  // alerts-service, whose email has never once been proven to send.
  const docs = renderStaging().map((doc) => {
    if (doc.kind !== 'SecretProviderClass') return doc;
    const raw = String(doc?.spec?.parameters?.secrets ?? '');
    if (!raw.includes('alerts-smtp-password')) return doc;
    return {
      ...doc,
      spec: {
        ...doc.spec,
        parameters: {
          ...doc.spec.parameters,
          secrets: raw.replace('path: "SMTP_PASSWORD"', 'path: "ALERTS_SMTP_PASSWORD"'),
        },
      },
    };
  });
  const { consumers, expected, unresolved } = collectMailConsumers(docs);
  assert.deepEqual(
    consumers.map((c) => c.service),
    ['iam-service', 'reports-service'],
    'this is the silent subset the old gate ran and called clean',
  );
  assert.deepEqual(unresolved, [], 'and it does not show up as unresolved either');
  assert.throws(() => assertExpectedSendersProbed(expected, consumers), /alerts-service/u);
});

test('a sender that moves off CSI entirely is refused BY NAME', () => {
  // The second measured counterexample: alerts takes its relay password from a plain
  // Secret env ref instead of the CSI driver. Same silent subset, same clean run.
  const docs = renderStaging().filter(
    (doc) =>
      !(
        doc.kind === 'SecretProviderClass' &&
        String(doc?.spec?.parameters?.secrets ?? '').includes('alerts-smtp-password')
      ),
  );
  const { consumers, expected } = collectMailConsumers(docs);
  assert.ok(!consumers.some((c) => c.service === 'alerts-service'));
  assert.throws(() => assertExpectedSendersProbed(expected, consumers), /alerts-service/u);
});

test('main itself refuses the vanished sender, not only the helper', async () => {
  const docs = renderStaging().filter(
    (doc) =>
      !(
        doc.kind === 'SecretProviderClass' &&
        String(doc?.spec?.parameters?.secrets ?? '').includes('alerts-smtp-password')
      ),
  );
  await assert.rejects(runMain(docs, { probe: okProbe }), /alerts-service/u);
});

test('SMTP_USER for iam and alerts resolves from the relay login, not from the From address', () => {
  const docs = renderStaging([
    '--set-string',
    'runtimePlaceholders.alerts-smtp-user=RELAY-LOGIN-SENTINEL',
    '--set-string',
    'runtimePlaceholders.smtp-from-address=FROM-ADDRESS-SENTINEL',
  ]);
  const byName = new Map(
    docs.filter((d) => d.kind === 'ConfigMap').map((d) => [d.metadata.name, d.data ?? {}]),
  );
  for (const name of ['iam-service-config', 'alerts-service-config']) {
    const data = byName.get(name);
    assert.ok(data, `${name} must be rendered`);
    assert.equal(
      data.SMTP_USER,
      'RELAY-LOGIN-SENTINEL',
      `${name} SMTP_USER must come from the relay-login placeholder. If this now equals the ` +
        'From address, SMTP_USER has been pointed back at smtp-from-address and the relay ' +
        'will answer 535.',
    );
    assert.equal(data.SMTP_FROM, 'FROM-ADDRESS-SENTINEL');
    assert.notEqual(
      data.SMTP_USER,
      data.SMTP_FROM,
      'the login and the From address are different strings',
    );
  }
});

test('both runtime bundles source SMTP_USER from the relay login, not the From address', () => {
  // The render-based pin above can only cover the bundle the active profile selects
  // (staging selects cost-cell), so the other bundle would be free to drift. This reads
  // both files directly.
  for (const relative of [
    'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
    'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
    'deploy/helm/veyviz-hub/templates/extracted-owner-services.yaml',
  ]) {
    const text = readFileSync(resolve(repoRoot, relative), 'utf8');
    const smtpUserLines = text.split(/\r?\n/u).filter((line) => /^\s*SMTP_USER:/u.test(line));
    assert.ok(smtpUserLines.length > 0, `${relative} must still render an SMTP_USER`);
    for (const line of smtpUserLines) {
      assert.match(
        line,
        /"alerts-smtp-user"/u,
        `${relative} renders SMTP_USER from something other than the relay-login placeholder: ${line.trim()}`,
      );
    }
  }
});

// --------------------------------------------------------------------------
// THE MOUNT GRAPH. A SecretProviderClass is a DECLARATION; it is not evidence that a
// process reads what it declares. Round 2's gate trusted the declaration, so it could
// prove *a* credential authenticates while the pod opens a different one.
//
// THE DECIDING MEASUREMENT, reproduced below as `every workload deleted`: feeding the
// shipped discovery a render with every Deployment/StatefulSet/DaemonSet/Job/CronJob/Pod
// removed produced BYTE-IDENTICAL probe plans and exit 0. The floor could not catch it
// because both of its readings are workload-blind -- `expected` comes from ConfigMaps
// carrying SMTP_HOST and `probed` from SecretProviderClasses carrying an SMTP_PASS entry,
// and a stale provider object keeps the service in both sets.
// --------------------------------------------------------------------------

/**
 * The staging render WITH the per-run relay login the deploy supplies.
 *
 * The committed profile deliberately carries no login, so a bare render refuses at
 * `resolve login` before the mount graph is ever consulted -- which would make every test
 * below pass for a reason other than the one it claims. Filling it is what the deploy
 * script does at run time, and it leaves the mount graph as the only thing left to fail.
 */
const renderStagingReady = (extra = []) =>
  renderStaging([
    '--set-string',
    'runtimePlaceholders.alerts-smtp-user=RELAY-LOGIN-SENTINEL',
    ...extra,
  ]);

const WORKLOAD_KINDS = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob', 'Pod']);

/** Edits the pod spec of one rendered workload, and refuses if it is not there to edit. */
function editPodSpec(docs, kind, name, mutate) {
  let touched = 0;
  const edited = docs.map((doc) => {
    if (doc.kind !== kind || doc.metadata?.name !== name) return doc;
    touched += 1;
    const clone = structuredClone(doc);
    mutate(
      kind === 'CronJob' ? clone.spec.jobTemplate.spec.template.spec : clone.spec.template.spec,
    );
    return clone;
  });
  assert.equal(
    touched,
    1,
    `${kind}/${name} must exist in the render for this test to mean anything`,
  );
  return edited;
}

const iamCsiVolume = (volume) =>
  volume?.csi?.volumeAttributes?.secretProviderClass === 'iam-service-secret-manager';

test('a render with every workload deleted is REFUSED, not reported as a clean run', async () => {
  // The deciding proof. Every SecretProviderClass and every ConfigMap survives, so both
  // of the floor's readings still agree with each other -- and nothing at all is mounted.
  const docs = renderStagingReady().filter((doc) => !WORKLOAD_KINDS.has(doc.kind));
  const thrown = await runMain(docs, { probe: okProbe }).catch((error) => error);
  assert.ok(
    thrown instanceof Error,
    'a render with no workload proves nothing about any credential',
  );
  assert.match(thrown.message, /no workload mounts/u);
  for (const service of ['alerts-service', 'iam-service', 'reports-service']) {
    assert.match(thrown.message, new RegExp(service, 'u'), `${service} must be named`);
  }
});

test('a SecretProviderClass left behind when its service moved to a plain Secret is refused BY NAME', async () => {
  // The reviewer's counterexample, verbatim: iam-service takes its relay password from a
  // plain Secret while the stale SecretProviderClass stays in the render. Expected and
  // probed still agree; the gate would have tested the OLD credential while the bootstrap
  // hook ran on the replacement.
  const docs = editPodSpec(renderStagingReady(), 'Deployment', 'iam-service', (spec) => {
    for (const volume of spec.volumes ?? []) {
      if (!iamCsiVolume(volume)) continue;
      delete volume.csi;
      volume.secret = { secretName: 'iam-service-smtp' };
    }
  });
  const thrown = await runMain(docs, { probe: okProbe }).catch((error) => error);
  assert.ok(thrown instanceof Error);
  assert.match(thrown.message, /iam-service/u);
  assert.match(thrown.message, /SMTP_PASS/u);
  assert.match(thrown.message, /no workload mounts/u);
});

test('a CSI volume that reaches the pod but no container is refused', async () => {
  // A volume in the pod spec is not delivery. Nothing opens a file in a volume the
  // container never mounts, so the secret this gate would test is not the one in use.
  //
  // EVERY volumeMount goes, not just the CSI one, and that is deliberate: it is what
  // separates this test from the *_FILE test below. A container that still mounts
  // something else keeps a mountPath in play, so a mutation that only loosens the
  // path comparison would redden both and the two would be one control wearing two
  // names. With no mount at all, only dropping the container requirement reddens this.
  const docs = editPodSpec(renderStagingReady(), 'Deployment', 'iam-service', (spec) => {
    assert.ok(
      (spec.volumes ?? []).some(iamCsiVolume),
      'the CSI volume must stay in the pod spec; only the mounts are removed',
    );
    for (const container of spec.containers ?? []) container.volumeMounts = [];
  });
  const thrown = await runMain(docs, { probe: okProbe }).catch((error) => error);
  assert.ok(thrown instanceof Error);
  assert.match(thrown.message, /iam-service/u);
  assert.match(thrown.message, /no container mounts volume/u);
});

test('a *_FILE variable pointing outside the mount is refused', async () => {
  // The only thing tying the tested secret to the path the process opens. Three different
  // spellings already ship (SMTP_PASS, SMTP_PASSWORD, and reports' SMTP_USER+SMTP_PASS)
  // and none of them was checked against a mountPath before.
  const docs = editPodSpec(renderStagingReady(), 'Deployment', 'iam-service', (spec) => {
    for (const container of spec.containers ?? []) {
      for (const entry of container.env ?? []) {
        if (entry.name === 'SMTP_PASS_FILE') entry.value = '/etc/elsewhere/SMTP_PASS';
      }
    }
  });
  const thrown = await runMain(docs, { probe: okProbe }).catch((error) => error);
  assert.ok(thrown instanceof Error);
  assert.match(thrown.message, /iam-service/u);
  assert.match(thrown.message, /points at \/run\/secrets\/veyviz\/SMTP_PASS/u);
});

test('a sender whose password arrives by secretKeyRef is refused BY NAME as an unsupported source', async () => {
  // keycloak ALREADY ships this form, so a future move of iam or alerts onto it is one
  // values edit away -- and this gate cannot read a Kubernetes Secret out of Secret
  // Manager, so it must say so by name instead of testing nothing and passing.
  const moved = renderStagingReady().map((doc) => {
    if (
      doc.kind !== 'SecretProviderClass' ||
      !String(doc?.spec?.parameters?.secrets ?? '').includes('alerts-smtp-password')
    ) {
      return doc;
    }
    const clone = structuredClone(doc);
    clone.spec.parameters.secrets = clone.spec.parameters.secrets
      .split('\n')
      .filter((line) => !/alerts-smtp-password|SMTP_PASSWORD/u.test(line))
      .join('\n');
    return clone;
  });
  const docs = editPodSpec(moved, 'Deployment', 'alerts-service', (spec) => {
    for (const container of spec.containers ?? []) {
      container.env = [
        ...(container.env ?? []),
        {
          name: 'SMTP_PASSWORD',
          valueFrom: { secretKeyRef: { name: 'alerts-runtime-secrets', key: 'SMTP_PASSWORD' } },
        },
      ];
    }
  });
  const thrown = await runMain(docs, { probe: okProbe }).catch((error) => error);
  assert.ok(thrown instanceof Error);
  assert.match(thrown.message, /alerts-service/u);
  assert.match(thrown.message, /valueFrom\.secretKeyRef/u);
});

test('the operator-realm bootstrap Job alone proves iam reads the mounted secret', async () => {
  // THE WORKLOAD THIS WHOLE DEPLOY EXISTS TO RUN. It is a Job, it mounts the same
  // SecretProviderClass as the iam Deployment, and its last act is mailing the operator
  // invitation. A mount walk that skips Jobs is blind to exactly the pod whose mail
  // failure rolls the cell back.
  const withJob = renderStagingReady([
    '--set',
    'operatorRealmBootstrap.enabled=true',
    '--set-string',
    'operatorRealmBootstrap.adminEmail=owner@example.com',
  ]);
  assert.ok(
    withJob.some((doc) => doc.kind === 'Job' && doc.metadata?.name === 'operator-realm-bootstrap'),
    'the bootstrap Job must render, or this test proves nothing',
  );
  const jobOnly = withJob.filter(
    (doc) => !(doc.kind === 'Deployment' && doc.metadata?.name === 'iam-service'),
  );
  const report = await runMain(jobOnly, { probe: okProbe });
  assert.equal(report.ok, true, 'the Job is the only mounter left, and it is a real one');
  assert.equal(report.probes.length, 3);
});

test('the real staging render passes the mount graph unchanged', async () => {
  const report = await runMain(renderStagingReady(), { probe: okProbe });
  assert.equal(report.ok, true);
  assert.equal(report.probes.length, 3, 'all three senders resolved from a real helm template');
});

test('the committed staging profile carries no relay login', () => {
  const profile = yaml.load(readFileSync(stagingValues, 'utf8'));
  assert.equal(
    String(profile.runtimePlaceholders['alerts-smtp-user'] ?? ''),
    '',
    'a committed relay login is a credential in Git. It is filled per run from the private config.',
  );
});

test('the environment input no longer offers smtpUser, and says why', async () => {
  const { normalizeEnvironmentInput } = await import('./render-greenfield-target-profile.mjs');
  const input = JSON.parse(
    readFileSync(resolve(repoRoot, 'deploy/config/environments/veyviz-staging.json'), 'utf8'),
  );
  assert.ok(!('smtpUser' in input), 'the shipped environment input must not carry smtpUser');
  assert.throws(
    () => normalizeEnvironmentInput({ ...input, smtpUser: 'someone@veyviz.com' }),
    /relay ACCOUNT LOGIN/u,
  );
});
