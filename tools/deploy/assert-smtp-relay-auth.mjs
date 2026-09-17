#!/usr/bin/env node
/**
 * Pre-rollout SMTP relay AUTH gate.
 *
 * WHY THIS EXISTS
 *
 * `assert-required-secrets-exist.mjs` proves a required Secret Manager secret EXISTS.
 * It cannot prove the value inside it is one the relay will accept, and on 2026-08-14
 * every SMTP secret this cell needs existed while two of its three mail-sending
 * services could not authenticate with any of them:
 *
 *   - iam-service and alerts-service were rendered with SMTP_USER set to the address
 *     mail is sent FROM. Brevo authenticates an ACCOUNT RELAY LOGIN, which is a
 *     different string, so both answered `535 5.7.8 Authentication failed`.
 *   - reports-service worked only because it reads its login from a mounted Secret
 *     Manager value instead of from the rendered profile.
 *
 * That is expensive rather than cosmetic. The operator-realm bootstrap Job is a Helm
 * post-install/post-upgrade hook whose last step sends an email invitation. A relay
 * that refuses the credential fails the hook, the hook fails the release, and
 * `--rollback-on-failure` reverts the whole cell -- forty minutes after the operator
 * started, and the bootstrap refuses to be re-run as a resend.
 *
 * So this gate opens a REAL session to the configured relay and performs a REAL AUTH
 * for every mail-sending service, before the first `helm upgrade` of the run.
 *
 * VERIFY AGAINST THE WIRE, NEVER A FIXTURE
 * (docs/platform/multi-tenant-provisioning/delivery/03-working-rules-from-the-fights.md)
 *
 * The pairs tested are not a list kept in this file. They are DISCOVERED from the same
 * `helm template` render, with the same values files and the same run-scoped overrides,
 * that this run is about to install; the passwords are then read from Secret Manager by
 * the exact resource name the render points the CSI driver at. If the chart moves a
 * service onto a different secret, this gate follows it without being edited.
 *
 * IT NEVER DELIVERS A MESSAGE. AUTH, then MAIL FROM, then RSET, then QUIT.
 * IT NEVER PRINTS A CREDENTIAL, AND IT NEVER REPEATS WHAT THE RELAY WROTE. Only the step
 * and the numeric response code leave the probe. A relay controls its own response text
 * and can echo a submitted login or password back inside a refusal, and that text would
 * otherwise reach the JSON artifact, the console and the thrown error.
 *
 * ON AN UNREACHABLE RELAY IT REFUSES. That is a deliberate choice against the obvious
 * objection, which is real: a Brevo outage should not stop us shipping an unrelated fix.
 * It still refuses, because the alternative is worse in a specific way this repository
 * has been bitten by. A gate that cannot reach the relay has learned NOTHING about the
 * credential, and reporting "nothing learned" as a pass is the failure-shown-as-a-
 * successful-empty-result shape -- the same shape as a trimmed listing read as an
 * absence. The refusal also costs less than it looks: a rollout that carries the mail-
 * sending bootstrap hook would meet the same unreachable relay a few minutes later and
 * roll the release back instead.
 *
 * The escape hatch is loud rather than silent: `--allow-unreachable-relay` downgrades a
 * TRANSPORT failure (and only a transport failure) to a recorded warning, stamps the
 * artifact `reachabilityProven: false`, and prints it. A CREDENTIAL refusal is never
 * downgradeable by any flag. The deploy script does not pass that flag, so the deploy
 * itself always fails closed; an operator who genuinely needs to ship through a relay
 * outage has to ask for it by name.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import net from 'node:net';
import tls from 'node:tls';
import yaml from 'js-yaml';

import { collectMounts, podTemplateOf } from './assert-required-secrets-exist.mjs';

const GLOBAL_VALUE_FLAGS = new Set(['project', 'secret-prefix', 'out']);
const GROUP_VALUE_FLAGS = new Set(['release', 'namespace']);

/** Paths a SecretProviderClass uses for a relay password, in the two spellings shipped. */
const PASSWORD_PATHS = new Set(['SMTP_PASS', 'SMTP_PASSWORD']);
const USER_PATH = 'SMTP_USER';

/**
 * Keycloak's own event-listener SPI is a mail sender too, but its login does not come
 * from a ConfigMap this gate can read, so no pair can be assembled for it. Recorded in
 * the report as an uncovered sender rather than left to look covered.
 */
const UNCOVERED_PASSWORD_PATHS = new Set(['KC_SPI_EVENTS_LISTENER_EMAIL_SMTP_PASSWORD']);

export function parseArgs(argv) {
  const args = { charts: [], allowUnreachableRelay: false };
  let group = null;
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (typeof key !== 'string' || !key.startsWith('--')) {
      throw new Error(`invalid argument ${key}`);
    }
    const name = key.slice(2);
    if (name === 'json') {
      args.json = true;
      continue;
    }
    if (name === 'allow-unreachable-relay') {
      args.allowUnreachableRelay = true;
      continue;
    }
    if (index + 1 >= argv.length) throw new Error(`--${name} needs a value`);
    const value = argv[(index += 1)];
    if (name === 'chart') {
      group = { chart: value, values: [], sets: [], release: null, namespace: null };
      args.charts.push(group);
      continue;
    }
    if (GLOBAL_VALUE_FLAGS.has(name)) {
      args[name] = value;
      continue;
    }
    if (
      name === 'values' ||
      name === 'set' ||
      name === 'set-string' ||
      GROUP_VALUE_FLAGS.has(name)
    ) {
      if (!group) throw new Error(`--${name} must follow a --chart`);
      if (name === 'values') group.values.push(value);
      else if (name === 'set') group.sets.push('--set', value);
      else if (name === 'set-string') group.sets.push('--set-string', value);
      else group[name] = value;
      continue;
    }
    throw new Error(`invalid argument ${key}`);
  }
  return args;
}

function secretNameFromResource(resourceName) {
  const match = /\/secrets\/([^/]+)\/versions\//u.exec(String(resourceName ?? ''));
  return match ? match[1] : null;
}

/**
 * The service a rendered object belongs to.
 *
 * Three spellings ship in this chart and the difference is not cosmetic: the iam
 * SecretProviderClass carries `app.kubernetes.io/name`, while the alerts and reports
 * ones carry only `app.kubernetes.io/component`. Reading the name label alone silently
 * dropped BOTH of them -- the gate probed one service, reported no error about the
 * other two, and looked like it had checked the cell. Measured, not reasoned: that is
 * exactly what the first run of this gate did.
 */
function appName(doc) {
  const labels = doc?.metadata?.labels ?? {};
  const labelled = labels['app.kubernetes.io/name'] ?? labels['app.kubernetes.io/component'];
  if (labelled) return String(labelled);
  const name = String(doc?.metadata?.name ?? '');
  const stripped = name.replace(/-(?:secret-manager|config)(?:-.*)?$/u, '');
  return stripped === '' ? null : stripped;
}

/**
 * What each SecretProviderClass PROVABLY delivers to a running process.
 *
 * A SecretProviderClass is a DECLARATION. It is not evidence that anything reads what it
 * declares, and round 2 of this gate treated the two as the same thing -- so it could
 * prove that A credential authenticates while the pod opens a DIFFERENT one.
 *
 * MEASURED, not reasoned. Feeding the shipped discovery three variants of the real
 * `helm template` output -- the full render, the same render with every
 * Deployment/StatefulSet/DaemonSet/Job/CronJob/Pod deleted, and the same render with
 * iam's CSI volume unmounted and its SecretProviderClass left in place -- produced
 * BYTE-IDENTICAL probe plans and exit 0 every time. The floor could not catch it because
 * both of its readings are workload-blind: `expected` comes from ConfigMaps carrying
 * SMTP_HOST and `probed` from SecretProviderClasses carrying a relay password entry, and
 * a stale provider object keeps the service in both sets.
 *
 * Three things have to hold before a declared path counts as delivered, and each is a
 * separate step because each fails differently and an operator needs to know which:
 *
 *   1. some workload's pod spec carries a CSI volume naming the class;
 *   2. some container (or initContainer) in that pod mounts that volume; and
 *   3. some `*_FILE` variable on that container points at `<mountPath>/<path>`.
 *
 * Step 3 is the only thing tying the secret this gate TESTS to the file the process
 * OPENS. Three different spellings already ship across the three senders (`SMTP_PASS`,
 * `SMTP_PASSWORD`, and reports' `SMTP_USER` + `SMTP_PASS`), so the spelling is not a
 * governed contract and cannot be assumed.
 *
 * The kind->pod-template mapping is imported rather than rewritten. A second walk that
 * disagrees with the first is this repository's dominant defect class, and the kind it
 * would most likely lose is Job -- which is the operator-realm bootstrap Job, the one
 * workload this whole deploy exists to run.
 */
export function collectSecretDelivery(docs) {
  const byClass = new Map();
  const ensure = (name) => {
    if (!byClass.has(name)) byClass.set(name, { volumes: [], mounts: [], paths: new Set() });
    return byClass.get(name);
  };

  for (const doc of docs) {
    if (!doc || typeof doc !== 'object') continue;
    const spec = podTemplateOf(doc)?.spec;
    if (!spec) continue;
    const containers = [...(spec.containers ?? []), ...(spec.initContainers ?? [])];
    for (const edge of collectMounts(doc)) {
      const record = ensure(edge.secretProviderClass);
      record.volumes.push({ workload: edge.workload, volume: edge.volume });
      for (const container of containers) {
        for (const mount of container?.volumeMounts ?? []) {
          if (mount?.name !== edge.volume) continue;
          const mountPath = String(mount.mountPath ?? '').replace(/\/+$/u, '');
          if (!mountPath) continue;
          record.mounts.push({ workload: edge.workload, mountPath });
          for (const entry of container?.env ?? []) {
            if (!/_FILE$/u.test(String(entry?.name ?? ''))) continue;
            const value = typeof entry?.value === 'string' ? entry.value : '';
            if (!value.startsWith(`${mountPath}/`)) continue;
            const path = value.slice(mountPath.length + 1);
            // A path with a separator left in it is a file in a SUBDIRECTORY of the
            // mount, which the CSI driver's flat `path:` never produces.
            if (path && !path.includes('/')) record.paths.add(path);
          }
        }
      }
    }
  }
  return byClass;
}

/** Which of the three steps above failed, so the refusal says what to fix. */
function describeUndelivered(record, path) {
  if (!record || record.volumes.length === 0) {
    return 'no workload mounts this SecretProviderClass at all';
  }
  if (record.mounts.length === 0) {
    const { workload, volume } = record.volumes[0];
    return `${workload} declares volume ${volume} for it, but no container mounts volume ${volume}`;
  }
  const wanted = [...new Set(record.mounts.map((mount) => `${mount.mountPath}/${path}`))];
  const where = [...new Set(record.mounts.map((mount) => mount.workload))].join(', ');
  return `mounted by ${where}, but no *_FILE environment variable points at ${wanted.join(' or ')}`;
}

/** Env names that carry a relay credential directly rather than through a mounted file. */
const DIRECT_CREDENTIAL_ENV = new Set([...PASSWORD_PATHS, USER_PATH]);

/**
 * Relay credentials arriving by a route this gate CANNOT read out of Secret Manager.
 *
 * Enumerated explicitly rather than ignored, because an unknown delivery route is exactly
 * how a sender goes quiet: keycloak ALREADY ships the `valueFrom.secretKeyRef` form, so a
 * move of iam or alerts onto it is one values edit away, and this gate has no way to read
 * a Kubernetes Secret. Saying nothing would mean testing the stale CSI value -- or nothing
 * at all -- and reporting a clean run.
 *
 * The four routes are the four the chart could plausibly use: an env `secretKeyRef`, an
 * `envFrom` `secretRef` (whose keys are not visible here at all), a plain Secret VOLUME
 * that a `*_FILE` variable points into, and a literal value in the pod spec.
 */
export function collectUnsupportedCredentialSources(docs) {
  const found = [];
  for (const doc of docs) {
    if (!doc || typeof doc !== 'object') continue;
    const template = podTemplateOf(doc);
    const spec = template?.spec;
    if (!spec) continue;
    // The POD's labels, not the workload's: the operator-realm bootstrap Job is labelled
    // `veyviz-hub` at the top and `iam-service` on its pod, and the pod is what runs.
    const service = appName(template) ?? appName(doc);
    if (!service) continue;
    const secretVolumes = new Map(
      (spec.volumes ?? [])
        .filter((volume) => volume?.secret?.secretName)
        .map((volume) => [volume.name, volume.secret.secretName]),
    );
    for (const container of [...(spec.containers ?? []), ...(spec.initContainers ?? [])]) {
      for (const entry of container?.env ?? []) {
        const name = String(entry?.name ?? '');
        if (DIRECT_CREDENTIAL_ENV.has(name)) {
          const ref = entry?.valueFrom?.secretKeyRef;
          if (ref) {
            found.push({
              service,
              detail: `${name} from env valueFrom.secretKeyRef ${ref.name ?? '<unnamed>'}/${ref.key ?? '<no key>'}`,
            });
          } else if (typeof entry?.value === 'string') {
            found.push({ service, detail: `${name} from a literal value in the pod spec` });
          }
          continue;
        }
        if (!/_FILE$/u.test(name)) continue;
        const value = typeof entry?.value === 'string' ? entry.value : '';
        for (const mount of container?.volumeMounts ?? []) {
          const secretName = secretVolumes.get(mount?.name);
          if (!secretName) continue;
          const mountPath = String(mount.mountPath ?? '').replace(/\/+$/u, '');
          if (!mountPath || !value.startsWith(`${mountPath}/`)) continue;
          const path = value.slice(mountPath.length + 1);
          if (DIRECT_CREDENTIAL_ENV.has(path)) {
            found.push({
              service,
              detail: `${path} from Kubernetes Secret ${secretName} mounted at ${mountPath}`,
            });
          }
        }
      }
      for (const source of container?.envFrom ?? []) {
        const ref = source?.secretRef?.name;
        if (ref) {
          found.push({
            service,
            detail: `envFrom secretRef ${ref}, whose keys this gate cannot see at all`,
          });
        }
      }
    }
  }
  return found;
}

/**
 * Pull the mail-sending services out of a rendered manifest set.
 *
 * Discovery, not a hardcoded list: any SecretProviderClass that mounts a relay password
 * marks its service as a mail sender. The login is then taken from that service's
 * ConfigMap if the ConfigMap carries one, and otherwise from a SecretProviderClass entry
 * -- which is how reports-service already gets it, and the only reason reports-service
 * was not broken.
 */
export function collectMailConsumers(docs) {
  const byApp = new Map();
  const uncovered = [];
  const expected = new Set();
  const undelivered = [];
  const delivery = collectSecretDelivery(docs);

  const ensure = (name) => {
    if (!byApp.has(name)) {
      byApp.set(name, { service: name, userLiteral: null, userSecret: null, passwordSecret: null });
    }
    return byApp.get(name);
  };

  for (const doc of docs) {
    if (!doc || typeof doc !== 'object') continue;

    if (doc.kind === 'SecretProviderClass') {
      let entries = [];
      try {
        entries = yaml.load(doc?.spec?.parameters?.secrets ?? '') ?? [];
      } catch {
        entries = [];
      }
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object') continue;
        const secret = secretNameFromResource(entry.resourceName);
        if (!secret) continue;
        if (UNCOVERED_PASSWORD_PATHS.has(entry.path)) {
          uncovered.push({ providerClass: doc?.metadata?.name ?? null, path: entry.path, secret });
          continue;
        }
        const name = appName(doc);
        if (!name) continue;
        if (!PASSWORD_PATHS.has(entry.path) && entry.path !== USER_PATH) continue;
        // THE MOUNT GRAPH DECIDES, NOT THE DECLARATION. A path nothing provably reads is
        // a credential this gate would test while the pod uses another one.
        const providerClass = doc?.metadata?.name ?? null;
        const record = delivery.get(providerClass);
        if (!record?.paths.has(entry.path)) {
          undelivered.push({
            service: name,
            providerClass,
            path: entry.path,
            secret,
            reason: describeUndelivered(record, entry.path),
          });
          continue;
        }
        if (PASSWORD_PATHS.has(entry.path)) ensure(name).passwordSecret = secret;
        else ensure(name).userSecret = secret;
      }
      continue;
    }

    if (doc.kind === 'ConfigMap') {
      const data = doc.data ?? {};
      if (!('SMTP_HOST' in data)) continue;
      const name = appName(doc) ?? String(doc?.metadata?.name ?? '').replace(/-config$/u, '');
      if (!name) continue;
      const consumer = ensure(name);
      consumer.host = String(data.SMTP_HOST ?? '').trim();
      // THE FLOOR, derived from the render and independent of the CSI path spelling.
      // A rendered relay host is a promise that this service sends mail; whether the
      // gate can assemble a pair for it is a separate question, and the two are
      // cross-checked by assertExpectedSendersProbed below so one cannot silently
      // answer for the other.
      if (consumer.host) expected.add(name);
      consumer.port = Number(String(data.SMTP_PORT ?? '587').trim() || '587');
      consumer.secure = /^true$/iu.test(String(data.SMTP_SECURE ?? 'false').trim());
      consumer.from = String(data.SMTP_FROM ?? '').trim();
      const user = String(data.SMTP_USER ?? '').trim();
      consumer.userLiteral = user === '' ? null : user;
    }
  }

  // Only services that actually mount a relay password are mail senders. A ConfigMap
  // alone is not enough -- several services carry SMTP_HOST and never send.
  const consumers = [...byApp.values()].filter((consumer) => consumer.passwordSecret);

  // A service that mounts a relay password but whose SMTP settings could not be found is
  // NOT a service to skip. Skipping is how the first version of this gate checked one of
  // three senders and still printed a clean run. Surface it so the caller must refuse.
  const unresolved = consumers
    .filter((consumer) => !consumer.host)
    .map((consumer) => ({ service: consumer.service, passwordSecret: consumer.passwordSecret }));

  consumers.sort((a, b) => a.service.localeCompare(b.service));
  undelivered.sort((a, b) => a.service.localeCompare(b.service));
  return {
    consumers: consumers.filter((c) => c.host),
    unresolved,
    uncovered,
    undelivered,
    expected: [...expected].sort(),
  };
}

/**
 * Cross-check the two independent readings of the same render, and refuse BY NAME.
 *
 * Discovery recognises a mail sender by a SecretProviderClass entry whose path is
 * literally `SMTP_PASS` or `SMTP_PASSWORD`. A sender that stops matching that literal
 * did not appear in `unresolved`, did not appear in `uncovered`, and did not trip
 * assertConsumersFound -- the gate simply printed a clean run over a smaller set.
 *
 * Measured against a real `helm template` of the staging profile, not reasoned:
 * renaming the alerts CSI path `SMTP_PASSWORD` -> `ALERTS_SMTP_PASSWORD` took the run
 * from three probes to two, with `unresolved` empty, no refusal, and every test still
 * green. Moving alerts off CSI onto a plain Secret env ref did the same. In both cases
 * the sender that vanishes is the one whose email has never been proven to send at all.
 *
 * The spelling is demonstrably not a governed contract -- the chart already ships three
 * different ones across the three senders -- so the floor is read from something the
 * chart cannot drift out of without saying so: a ConfigMap that carries a relay host.
 * A service that renders SMTP_HOST and mounts no relay password is a defect either way,
 * and the refusal names it rather than dropping it.
 */
export function assertExpectedSendersProbed(expected, consumers) {
  const probed = new Set(consumers.map((consumer) => consumer.service));
  const missing = (expected ?? []).filter((service) => !probed.has(service));
  if (missing.length === 0) return;
  throw new Error(
    'these services are configured with an SMTP relay host in the rendered chart but no ' +
      'relay password could be found for them, so their credential was NOT tested: ' +
      `${missing.join(', ')}. A mail sender is recognised by a SecretProviderClass entry ` +
      `whose path is one of ${[...PASSWORD_PATHS].join(' or ')}; if the chart moved one of ` +
      'these onto a different path or off CSI entirely, this gate would otherwise have ' +
      'checked a subset and reported a clean run.',
  );
}

/**
 * Collapse the consumers onto the distinct credential pairs actually worth a session.
 * Three services sharing one relay identity should cost one AUTH, not three -- but the
 * grouping key includes every field that can differ, so a service quietly moved onto a
 * different secret gets its own probe rather than inheriting a neighbour's pass.
 */
export function planProbes(consumers) {
  const byKey = new Map();
  for (const consumer of consumers) {
    const key = [
      consumer.host,
      consumer.port,
      consumer.secure,
      consumer.userLiteral ?? `secret:${consumer.userSecret ?? ''}`,
      consumer.passwordSecret,
    ].join('|');
    if (!byKey.has(key)) {
      byKey.set(key, {
        host: consumer.host,
        port: consumer.port,
        secure: consumer.secure,
        from: consumer.from,
        userLiteral: consumer.userLiteral,
        userSecret: consumer.userSecret,
        passwordSecret: consumer.passwordSecret,
        services: [],
      });
    }
    byKey.get(key).services.push(consumer.service);
  }
  return [...byKey.values()];
}

/**
 * The whole verdict, in one exported place.
 *
 * Extracted because the first version of the test suite recomputed this rule itself, so
 * "--allow-unreachable-relay can never downgrade a credential refusal" was asserted
 * against the TEST's copy of the rule and would have stayed green while the shipped rule
 * said the opposite. Both the gate and its tests now read the same function.
 */
export function summarizeProbes(probes, { allowUnreachableRelay = false } = {}) {
  const credentialFailures = probes.filter((probe) => probe.verdict === 'CREDENTIAL');
  const transportFailures = probes.filter((probe) => probe.verdict === 'TRANSPORT');
  return {
    reachabilityProven: transportFailures.length === 0,
    // A credential refusal is terminal under every flag. Only an unanswered relay is
    // downgradeable, and only when asked for by name.
    ok:
      credentialFailures.length === 0 && (transportFailures.length === 0 || allowUnreachableRelay),
    credentialFailures,
    transportFailures,
  };
}

/**
 * The capital-offense guard, exported so it can be reddened on its own. A render that
 * yields no mail sender is a render this gate did not understand, not a cell that sends
 * no mail -- and "0 checked, all fine" is exactly the empty success this gate exists to
 * make impossible.
 */
export function assertConsumersFound(consumers) {
  if (consumers.length > 0) return consumers;
  throw new Error(
    'no mail-sending service was found in the rendered chart. This gate refuses to report ' +
      'a pass it did not earn: either the chart stopped mounting a relay password, or the ' +
      'render did not include the services. Nothing was verified.',
  );
}

/**
 * THE PASS CONDITION IS POSITIVE, NEVER "not obviously bad".
 *
 * This used to read `code >= 200 && code < 300`, and probeRelayAuth returns the SERVER's
 * own code at whichever step went wrong. So a relay that answered 2xx at the WRONG step
 * scored PASS -- measured against a fake relay, three ways, and in two of them not one
 * byte of credential ever left the machine:
 *
 *   greeting `200`   -> {step:'greeting'} -> PASS with an EMPTY WIRE
 *   EHLO `200`       -> {step:'EHLO'}     -> PASS, password never sent
 *   STARTTLS `250`   -> {step:'STARTTLS'} -> PASS, password never sent
 *
 * That is reachable with nothing more exotic than SMTP_HOST pointing somewhere that is
 * not Brevo -- an internal relay, a transparent proxy, a copied ConfigMap -- which is
 * exactly the misconfiguration this gate is the last line against.
 *
 * A pass now requires the ONE outcome that means the relay accepted the credential: the
 * final AUTH step answering 235, on a session that took every earlier step as expected.
 * Everything else the server said is a credential refusal; only never getting an answer
 * at all is TRANSPORT.
 */
export function classifyProbeResult(result) {
  if (result.transportError) return 'TRANSPORT';
  return !result.unexpected && result.step === 'AUTH' && result.code === 235
    ? 'PASS'
    : 'CREDENTIAL';
}

// ---------------------------------------------------------------------------
// Minimal SMTP client. Deliberately not a dependency: this has to run before the
// rollout on an operator machine, and nodemailer would happily SEND.
// ---------------------------------------------------------------------------

/**
 * Resolves the numeric reply code and NOTHING ELSE.
 *
 * The response TEXT is dropped here, at the only place it exists, rather than redacted
 * later at each output path. A relay writes that text, and a hostile or merely chatty
 * one can echo the submitted login, the password, or its base64 back inside a refusal --
 * which would then land in the JSON artifact the deploy keeps, the console line, and the
 * thrown error. Three output paths. Dropping it at the reader means no later change to
 * this file can reintroduce the leak by forgetting one of them.
 */
function readResponse(socket, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onData = (chunk) => {
      buffer += chunk.toString('utf8');
      // Final line of an SMTP reply is `NNN <SP>`; continuation lines use `NNN-`.
      const lines = buffer.split(/\r?\n/u).filter((line) => line !== '');
      const last = lines[lines.length - 1];
      if (last && /^\d{3} /u.test(last)) {
        cleanup();
        resolve({ code: Number(last.slice(0, 3)) });
      }
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const timer = setTimeout(
      () => onError(new Error('timed out waiting for an SMTP reply')),
      timeoutMs,
    );
    function cleanup() {
      clearTimeout(timer);
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
    }
    socket.on('data', onData);
    socket.on('error', onError);
  });
}

async function command(socket, line, timeoutMs) {
  socket.write(`${line}\r\n`);
  return readResponse(socket, timeoutMs);
}

/**
 * One real session: AUTH, MAIL FROM, RSET, QUIT. Never DATA, so nothing is ever sent.
 * The credential is written to the socket and to nowhere else.
 *
 * Returns the step that decided the outcome and its numeric code -- never the server's
 * text. Every step that ended the session on something OTHER than the reply that step
 * expects is tagged `unexpected: true`, so the verdict can require the one good outcome
 * instead of merely ruling out obviously bad ones. Without that tag a 2xx at the wrong
 * step is indistinguishable from a 235 at AUTH, and it scored PASS for exactly that
 * reason.
 */
export async function probeRelayAuth({
  host,
  port,
  secure,
  user,
  password,
  from,
  timeoutMs = 20000,
}) {
  let socket;
  try {
    socket = await new Promise((resolve, reject) => {
      const connect = secure ? tls.connect : net.connect;
      const s = connect({ host, port, servername: host, timeout: timeoutMs }, () => resolve(s));
      s.once('error', reject);
      s.once('timeout', () => reject(new Error(`timed out connecting to ${host}:${port}`)));
    });
  } catch (error) {
    return { transportError: String(error?.message ?? error), code: 0 };
  }

  // Every exit from here to the QUIT is an outcome this gate did NOT ask for.
  const unexpected = (step, reply) => ({ unexpected: true, step, code: reply.code });

  try {
    const greeting = await readResponse(socket, timeoutMs);
    if (greeting.code !== 220) return unexpected('greeting', greeting);

    let active = socket;
    let reply = await command(active, 'EHLO veyviz-deploy-gate', timeoutMs);
    if (reply.code !== 250) return unexpected('EHLO', reply);

    if (!secure) {
      reply = await command(active, 'STARTTLS', timeoutMs);
      if (reply.code !== 220) return unexpected('STARTTLS', reply);
      active = await new Promise((resolve, reject) => {
        const upgraded = tls.connect({ socket, servername: host }, () => resolve(upgraded));
        upgraded.once('error', reject);
      });
      reply = await command(active, 'EHLO veyviz-deploy-gate', timeoutMs);
      if (reply.code !== 250) return unexpected('EHLO-TLS', reply);
    }

    // AUTH LOGIN rather than PLAIN: both are base64, neither is logged here, and LOGIN
    // is the mechanism Brevo advertises first.
    reply = await command(active, 'AUTH LOGIN', timeoutMs);
    if (reply.code !== 334) return unexpected('AUTH', reply);
    reply = await command(active, Buffer.from(user, 'utf8').toString('base64'), timeoutMs);
    if (reply.code !== 334) return unexpected('AUTH-USER', reply);
    reply = await command(active, Buffer.from(password, 'utf8').toString('base64'), timeoutMs);
    if (reply.code !== 235) return unexpected('AUTH', reply);

    if (from) {
      const mail = await command(active, `MAIL FROM:<${from}>`, timeoutMs);
      // RSET before anything else, so the transaction cannot become a delivery even if
      // a later change to this file adds a step.
      await command(active, 'RSET', timeoutMs).catch(() => {});
      if (mail.code !== 250) return unexpected('MAIL FROM', mail);
    }
    await command(active, 'QUIT', timeoutMs).catch(() => {});
    // The ONE shape classifyProbeResult calls a pass.
    return { step: 'AUTH', code: 235 };
  } catch (error) {
    return { transportError: String(error?.message ?? error), code: 0 };
  } finally {
    socket.destroy();
  }
}

// ---------------------------------------------------------------------------

function runAsync(cliCommand, args) {
  return new Promise((resolve) => {
    const windowsShell = process.platform === 'win32' && !/\.exe$/iu.test(cliCommand);
    execFile(
      cliCommand,
      args,
      {
        shell: windowsShell,
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, CLOUDSDK_CORE_DISABLE_PROMPTS: '1' },
      },
      (error, stdout, stderr) =>
        resolve({
          status: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout: stdout ?? '',
          stderr: stderr ?? (error ? String(error.message) : ''),
        }),
    );
  });
}

async function readSecret(project, secret) {
  const result = await runAsync('gcloud', [
    'secrets',
    'versions',
    'access',
    'latest',
    `--secret=${secret}`,
    `--project=${project}`,
    '--quiet',
  ]);
  if (result.status !== 0) {
    // stderr can quote the resource but never the value: `versions access` prints the
    // payload on stdout only, and stdout is dropped on a non-zero exit.
    throw new Error(`could not read ${secret} from Secret Manager (exit ${result.status})`);
  }
  return result.stdout.replace(/\r?\n$/u, '');
}

export function formatRefusal(report) {
  const lines = ['SMTP RELAY AUTH FAILED - refusing before any helm upgrade.'];
  for (const probe of report.probes) {
    if (probe.verdict === 'PASS') continue;
    const who = probe.services.join(', ');
    if (probe.verdict === 'TRANSPORT') {
      lines.push(
        `  ${who}: could NOT REACH ${probe.host}:${probe.port} - ${probe.detail}.`,
        '    This is not evidence about the credential. It is refused because a gate that',
        '    learned nothing must not report a pass. Re-run when the relay answers, or pass',
        '    --allow-unreachable-relay to record it as unproven and continue.',
      );
      continue;
    }
    lines.push(
      `  ${who}: relay answered ${probe.detail} at ${probe.step}.`,
      `    login source: ${probe.userSource}`,
      `    password source: Secret Manager ${probe.passwordSecret}`,
      '    The relay authenticates an ACCOUNT RELAY LOGIN, which is usually NOT the address',
      '    mail is sent from. Check that runtimePlaceholders.alerts-smtp-user is filled from',
      "    the operator's private config, and that the password secret above holds a relay key.",
    );
  }
  return lines.join('\n');
}

/** Renders one `--chart` group with helm. The seam main() takes so a test can drive it. */
async function renderChartGroup(group) {
  const helmArgs = ['template', group.release ?? 'release', group.chart];
  if (group.namespace) helmArgs.push('--namespace', group.namespace);
  for (const file of group.values) helmArgs.push('--values', file);
  helmArgs.push(...group.sets);
  const result = await runAsync('helm', helmArgs);
  if (result.status !== 0) {
    throw new Error(
      `helm template failed for ${group.chart} (exit ${result.status}): ${result.stderr}`,
    );
  }
  return [...yaml.loadAll(result.stdout)].filter(Boolean);
}

/**
 * `template` is a seam for the same reason `probe` and `fetchSecret` are.
 *
 * Without it the only way to reach this function was to shell out to helm, so the test
 * suite wrote its OWN copy of the loop below instead -- and that copy carried neither
 * the empty-login refusal nor the unresolved-sender refusal, which are the two hardest
 * things this gate promises. Measured: deleting either one from here left all 20 tests
 * green, and with the empty-login branch gone an empty rendered SMTP_USER degrades from
 * a terminal refusal into a TRANSPORT warning that `--allow-unreachable-relay` waves
 * through. That is the exact defect this gate was written for.
 *
 * Everything below this signature is now reachable from a test, and the suite drives
 * this function rather than a re-implementation of it.
 */
export async function main(
  argv,
  { probe = probeRelayAuth, fetchSecret = readSecret, template = renderChartGroup } = {},
) {
  const args = parseArgs(argv);
  if (!args.project) throw new Error('--project is required');
  if (args.charts.length === 0) throw new Error('at least one --chart is required');

  const docs = [];
  for (const group of args.charts) docs.push(...(await template(group)));

  const { consumers, unresolved, uncovered, undelivered, expected } = collectMailConsumers(docs);
  if (undelivered.length > 0) {
    throw new Error(
      'these SecretProviderClass entries declare a relay credential that nothing in the ' +
        'rendered chart proves a running container ever reads, so the credential this gate ' +
        'would have tested is NOT demonstrably the one the pod opens: ' +
        `${undelivered
          .map(
            (entry) =>
              `${entry.service} (${entry.providerClass} path ${entry.path}: ${entry.reason})`,
          )
          .join('; ')}. ` +
        'A declared provider class is not delivery. Refusing rather than testing a stale ' +
        'credential and reporting a clean run.',
    );
  }
  const unsupported = collectUnsupportedCredentialSources(docs).filter((entry) =>
    expected.includes(entry.service),
  );
  if (unsupported.length > 0) {
    throw new Error(
      'these mail senders receive a relay credential by a route this gate cannot read from ' +
        `Secret Manager: ${unsupported
          .map((entry) => `${entry.service} (${entry.detail})`)
          .join('; ')}. ` +
        'Only a Secret Manager CSI mount can be probed. Refusing by name rather than ' +
        'silently testing whatever else the render still happens to declare.',
    );
  }
  assertConsumersFound(consumers);
  if (unresolved.length > 0) {
    throw new Error(
      'these services mount an SMTP relay password but no SMTP settings could be resolved ' +
        `for them, so their credential was NOT tested: ${unresolved
          .map((entry) => `${entry.service} (${entry.passwordSecret})`)
          .join(', ')}. Refusing rather than reporting a partial run as a pass.`,
    );
  }
  assertExpectedSendersProbed(expected, consumers);

  const probes = [];
  for (const plan of planProbes(consumers)) {
    const userSource = plan.userLiteral
      ? 'rendered SMTP_USER'
      : `Secret Manager ${plan.userSecret ?? '<none>'}`;
    const record = {
      services: plan.services,
      host: plan.host,
      port: plan.port,
      secure: plan.secure,
      userSource,
      passwordSecret: plan.passwordSecret,
    };

    let user = plan.userLiteral;
    if (!user && plan.userSecret) user = await fetchSecret(args.project, plan.userSecret);
    if (!user) {
      // An empty login is not a probe worth running: it is already the defect. It makes
      // iam-service write a realm SMTP block with auth switched off and alerts-service
      // disable email silently, both of which look like a green deploy.
      probes.push({
        ...record,
        verdict: 'CREDENTIAL',
        step: 'resolve login',
        detail:
          'no SMTP login was resolved (rendered SMTP_USER is empty and no secret supplies one)',
      });
      continue;
    }

    const password = await fetchSecret(args.project, plan.passwordSecret);
    const result = await probe({
      host: plan.host,
      port: plan.port,
      secure: plan.secure,
      user,
      password,
      from: plan.from,
    });
    const verdict = classifyProbeResult(result);
    probes.push({
      ...record,
      verdict,
      step: result.step ?? 'connect',
      // The relay's own words are NOT recorded. See readResponse: a code and a step are
      // everything an operator needs and everything that cannot carry a credential back.
      detail: result.transportError ?? `code ${result.code}`,
    });
  }

  const verdict = summarizeProbes(probes, { allowUnreachableRelay: args.allowUnreachableRelay });
  const { credentialFailures, transportFailures } = verdict;
  const report = {
    project: args.project,
    secretPrefix: args['secret-prefix'] ?? null,
    checkedAt: new Date().toISOString(),
    probes,
    uncoveredSenders: uncovered,
    reachabilityProven: verdict.reachabilityProven,
    ok: verdict.ok,
  };
  if (args.out) writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`);

  for (const probeRecord of probes) {
    console.log(
      `[smtp-relay-auth] ${probeRecord.services.join(',')} ${probeRecord.host}:${probeRecord.port} ` +
        `-> ${probeRecord.verdict} (${probeRecord.detail} at ${probeRecord.step})`,
    );
  }
  for (const sender of uncovered) {
    console.log(
      `[smtp-relay-auth] NOT COVERED: ${sender.providerClass} mounts ${sender.secret} as ` +
        `${sender.path}; no login is readable for it, so its credential is UNPROVEN.`,
    );
  }
  if (
    transportFailures.length > 0 &&
    args.allowUnreachableRelay &&
    credentialFailures.length === 0
  ) {
    console.log(
      '[smtp-relay-auth] WARNING: the relay was unreachable and --allow-unreachable-relay was ' +
        'given. The credential is UNPROVEN for this run. reachabilityProven=false.',
    );
    return report;
  }
  if (!report.ok) {
    const error = new Error(formatRefusal(report));
    error.report = report;
    throw error;
  }
  return report;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
