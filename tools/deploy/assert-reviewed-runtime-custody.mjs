import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const requireEqual = (actual, expected, message) => {
  // Assertions otherwise print both operands, which may contain Helm secrets.
  assert(JSON.stringify(actual) === JSON.stringify(expected), message);
};
const canonical = (value) =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, canonical(value[key])]),
        )
      : value;
const readPin = (pin) => {
  assert(pin?.path && /^[a-f0-9]{64}$/.test(pin.sha256), 'Runtime custody input pin missing');
  const bytes = fs.readFileSync(pin.path);
  assert(hash(bytes) === pin.sha256, 'Runtime custody input pin changed');
  return bytes.toString('utf8');
};

export function chartFiles(root) {
  const files = [];
  const visit = (relative) => {
    const full = path.join(root, relative);
    const stat = fs.lstatSync(full);
    assert(!stat.isSymbolicLink(), 'Reviewed chart contains a link');
    if (stat.isDirectory())
      for (const name of fs.readdirSync(full).sort()) visit(path.join(relative, name));
    else {
      assert(stat.isFile(), 'Reviewed chart contains a non-file');
      files.push({
        relativePath: relative.split(path.sep).join('/'),
        sha256: hash(fs.readFileSync(full)),
      });
    }
  };
  assert(fs.lstatSync(root).isDirectory(), 'Reviewed chart must be a directory');
  visit('');
  return files.sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'en'));
}

export function checkCustody({
  custodyPath,
  custodySha256,
  runId,
  runtimeValuesPath,
  preserveAdminRuntime,
}) {
  const packet = JSON.parse(readPin({ path: custodyPath, sha256: custodySha256 }));
  assert(
    packet.schema === 1 &&
      packet.runId === runId &&
      packet.project === 'veyviz-staging' &&
      packet.region === 'asia-south1' &&
      packet.cluster === 'veyviz-staging-gke-asia-south1' &&
      packet.namespace === 'veyviz-staging' &&
      packet.release === 'veyviz-staging',
    'Runtime custody target mismatch',
  );
  assert(
    packet.preserveAdminRuntime === preserveAdminRuntime,
    'Runtime custody preservation selection changed',
  );
  assert(
    path.resolve(runtimeValuesPath) === path.resolve(packet.runtimeValues.path),
    'Runtime custody values selection changed',
  );
  readPin(packet.runtimeValues);
  assert(
    path.isAbsolute(packet.chart.path) && fs.existsSync(path.join(packet.chart.path, 'Chart.yaml')),
    'Reviewed chart is missing',
  );
  for (const file of packet.chart.files)
    assert(
      file.relativePath &&
        !file.relativePath.includes('\\') &&
        !path.posix.isAbsolute(file.relativePath) &&
        !file.relativePath.split('/').some((part) => !part || part === '.' || part === '..') &&
        /^[a-f0-9]{64}$/.test(file.sha256),
      'Reviewed chart inventory path/hash invalid',
    );
  requireEqual(
    chartFiles(packet.chart.path),
    [...packet.chart.files].sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'en')),
    'Reviewed chart inventory changed',
  );
  const original = JSON.parse(readPin(packet.originalRun));
  assert(
    original.runId === runId &&
      original.source.commit === packet.originalSourceCommit &&
      original.config.digest === packet.originalConfigDigest,
    'Runtime custody original run changed',
  );
  for (const release of [packet.hub, packet.tailscale]) {
    assert(
      Number.isSafeInteger(release.revision) && release.revision > 0,
      'Runtime custody revision invalid',
    );
    for (const pin of [release.values, release.manifest, release.hooks]) readPin(pin);
  }
  assert(
    /^[a-f0-9]{64}$/.test(packet.hub.candidateResourcesSha256),
    'Reviewed effective hub render hash missing',
  );
  if (preserveAdminRuntime) {
    assert(
      typeof packet.turnReconcileNonce === 'string' &&
        /^[A-Za-z0-9._-]+$/.test(packet.turnReconcileNonce),
      'Runtime custody TURN nonce invalid',
    );
    const mongo = JSON.parse(readPin(packet.hub.values)).mongodb;
    assert(
      typeof packet.mongoRolloutNonce === 'string' &&
        /^[A-Za-z0-9._-]+$/.test(packet.mongoRolloutNonce) &&
        mongo?.auth?.rolloutNonce === packet.mongoRolloutNonce &&
        mongo.auth.phase === 'enforced' &&
        mongo.networkPolicy?.mode === 'clients',
      'Runtime custody requires retained enforced/clients Mongo nonce',
    );
  }
  return packet;
}

export function resources(text) {
  const entries = [];
  for (const document of yaml
    .loadAll(text, undefined, { schema: yaml.JSON_SCHEMA })
    .filter(Boolean)) {
    assert(
      document.apiVersion && document.kind && document.metadata?.name,
      'Admin render resource identity missing',
    );
    const key = `${document.apiVersion}/${document.kind}/${document.metadata.namespace ?? ''}/${document.metadata.name}`;
    entries.push([key, canonical(document)]); // Preserve every deployed copy, including differing copies of one identity.
  }
  return entries.sort((a, b) => {
    const left = JSON.stringify(a),
      right = JSON.stringify(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

export const resourceHash = (text) => hash(JSON.stringify(resources(text)));

export function assertAdminManifests({
  tailscaleCandidate,
  tailscaleDeployed,
  hubCandidate,
  hubDeployed,
}) {
  const before = resources(tailscaleDeployed),
    after = resources(tailscaleCandidate);
  assert(
    before.length > 0 && before.some(([, value]) => value.kind === 'Deployment'),
    'Tailscale deployed resources missing',
  );
  requireEqual(after, before, 'PreserveAdminRuntime refuses changed Tailscale resources or hooks');
  const turn = (text) =>
    resources(text).filter(
      ([, value]) =>
        value.kind === 'Service' &&
        ['machine-ingress-public', 'turn-tcp'].includes(value.metadata.name),
    );
  const deployedTurn = turn(hubDeployed);
  assert(deployedTurn.length > 0, 'Deployed TURN service missing');
  requireEqual(
    turn(hubCandidate),
    deployedTurn,
    'PreserveAdminRuntime refuses changed TURN service',
  );
  const mongo = (text) =>
    resources(text).filter(
      ([, value]) =>
        ['Deployment', 'StatefulSet'].includes(value.kind) && value.metadata.name === 'mongodb',
    );
  const deployedMongo = mongo(hubDeployed);
  assert(deployedMongo.length === 1, 'Deployed Mongo workload missing or ambiguous');
  requireEqual(
    mongo(hubCandidate),
    deployedMongo,
    'PreserveAdminRuntime refuses changed Mongo workload',
  );
}

function liveRelease(packet, name, namespace, expected) {
  const helm = (args) =>
    execFileSync('helm', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const status = () => {
    const current = JSON.parse(
      helm(['status', name, '--namespace', namespace, '--output', 'json']),
    );
    assert(
      current.name === name &&
        current.namespace === namespace &&
        current.version === expected.revision &&
        current.info.status === 'deployed',
      'Preserved Helm release revision/status changed',
    );
  };
  status();
  const revisionArgs = [name, '--namespace', namespace, '--revision', String(expected.revision)];
  const values = JSON.parse(helm(['get', 'values', ...revisionArgs, '--output', 'json']));
  requireEqual(
    canonical(values),
    canonical(JSON.parse(readPin(expected.values))),
    'Preserved Helm values changed',
  );
  const manifest = helm(['get', 'manifest', ...revisionArgs]);
  const hooks = helm(['get', 'hooks', ...revisionArgs]);
  requireEqual(
    resources(manifest),
    resources(readPin(expected.manifest)),
    'Preserved Helm manifest changed',
  );
  requireEqual(
    resources(hooks),
    resources(readPin(expected.hooks)),
    'Preserved Helm hooks changed',
  );
  status();
  return { values, text: manifest + '\n---\n' + hooks };
}

function checkRenderArguments(argv, release, chart, namespace) {
  assert(
    Array.isArray(argv) && argv[0] === 'template' && argv[1] === release && argv[2] === chart,
    'Reviewed native render command changed',
  );
  for (let i = 3; i < argv.length; i++) {
    if (['--dry-run=server', '--is-upgrade'].includes(argv[i])) continue;
    assert(
      ['--namespace', '--values', '--set-string', '--set'].includes(argv[i]) &&
        typeof argv[i + 1] === 'string',
      'Reviewed native render option changed',
    );
    if (argv[i] === '--namespace')
      assert(argv[i + 1] === namespace, 'Reviewed native render namespace changed');
    i++;
  }
  assert(
    argv.includes('--dry-run=server') && argv.includes('--is-upgrade'),
    'Reviewed render must use native server lookup and upgrade semantics',
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const value = (key) => {
      assert(args.includes(key) && args[args.indexOf(key) + 1], 'Runtime custody argument missing');
      return args[args.indexOf(key) + 1];
    };
    const packet = checkCustody({
      custodyPath: value('--custody'),
      custodySha256: value('--sha256'),
      runId: value('--run-id'),
      runtimeValuesPath: value('--runtime-values'),
      preserveAdminRuntime: args.includes('--preserve-admin'),
    });
    if (args.includes('--check-render')) {
      const hub = liveRelease(packet, packet.release, packet.namespace, packet.hub);
      const tailscale = args.includes('--hub-only')
        ? null
        : liveRelease(packet, 'tailscale-operator', 'tailscale', packet.tailscale);
      const templateArgs = JSON.parse(fs.readFileSync(value('--render-arguments'), 'utf8'));
      checkRenderArguments(templateArgs.hub, packet.release, packet.chart.path, packet.namespace);
      checkRenderArguments(
        templateArgs.tailscale,
        'tailscale-operator',
        value('--tailscale-chart'),
        'tailscale',
      );
      const render = (argv) =>
        execFileSync('helm', argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      const hubCandidate = render(templateArgs.hub);
      assert(
        resourceHash(hubCandidate) === packet.hub.candidateResourcesSha256,
        'Reviewed effective hub render changed',
      );
      if (packet.preserveAdminRuntime) {
        assert(tailscale, 'Admin preservation must check Tailscale');
        assert(
          hub.values?.machineIngress?.turnTcpProxy?.reconcileNonce === packet.turnReconcileNonce,
          'Deployed TURN nonce changed',
        );
        assert(
          hub.values?.mongodb?.auth?.rolloutNonce === packet.mongoRolloutNonce &&
            hub.values.mongodb.auth.phase === 'enforced' &&
            hub.values.mongodb.networkPolicy?.mode === 'clients',
          'Deployed Mongo state or nonce changed',
        );
        assertAdminManifests({
          tailscaleCandidate: render(templateArgs.tailscale),
          tailscaleDeployed: tailscale.text,
          hubCandidate,
          hubDeployed: hub.text,
        });
      }
      // Refuse a concurrent rollout between the native reads and candidate rendering.
      liveRelease(packet, packet.release, packet.namespace, packet.hub);
      if (tailscale) liveRelease(packet, 'tailscale-operator', 'tailscale', packet.tailscale);
    }
    console.log(
      JSON.stringify({
        chartPath: packet.chart.path,
        turnReconcileNonce: packet.turnReconcileNonce,
        mongoRolloutNonce: packet.mongoRolloutNonce,
      }),
    );
  } catch {
    console.error('Reviewed runtime custody or native admin preservation check refused.');
    process.exitCode = 1;
  }
}
