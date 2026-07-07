#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DEFAULT_RELEASE = 'veyviz-qa';
const DEFAULT_NAMESPACE = 'veyviz-qa';
const DEFAULT_CHART = 'deploy/helm/veyviz-hub';
const DEFAULT_VALUES = [
  'deploy/helm/veyviz-hub/values.yaml',
  'deploy/helm/veyviz-hub/values-qa-preonboarding.yaml',
];
const HELM_LABEL = 'app.kubernetes.io/managed-by';
const RELEASE_NAME_ANNOTATION = 'meta.helm.sh/release-name';
const RELEASE_NAMESPACE_ANNOTATION = 'meta.helm.sh/release-namespace';
const GSA_ANNOTATION = 'iam.gke.io/gcp-service-account';
const ADOPTABLE_KINDS = [
  { kind: 'ServiceAccount', resource: 'serviceaccount' },
  { kind: 'ConfigMap', resource: 'configmap' },
  { kind: 'Service', resource: 'service' },
  { kind: 'Deployment', resource: 'deployment' },
  { kind: 'Role', resource: 'role' },
  { kind: 'RoleBinding', resource: 'rolebinding' },
  { kind: 'NetworkPolicy', resource: 'networkpolicy' },
  { kind: 'SecretProviderClass', resource: 'secretproviderclass' },
  { kind: 'SecretSync', resource: 'secretsync' },
];
const ADOPTABLE_KIND_BY_NAME = new Map(ADOPTABLE_KINDS.map((entry) => [entry.kind, entry]));

function parseArgs(argv) {
  const options = {
    release: DEFAULT_RELEASE,
    namespace: DEFAULT_NAMESPACE,
    chart: DEFAULT_CHART,
    values: [...DEFAULT_VALUES],
    execute: false,
    continueOnMismatch: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--execute') {
      options.execute = true;
    } else if (arg === '--continue-on-mismatch') {
      options.continueOnMismatch = true;
    } else if (arg === '--release') {
      options.release = argv[++index];
    } else if (arg === '--namespace') {
      options.namespace = argv[++index];
    } else if (arg === '--chart') {
      options.chart = argv[++index];
    } else if (arg === '--values') {
      options.values = argv[++index].split(',').filter(Boolean);
    } else if (arg === '--help') {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function usage() {
  return [
    'Usage: node tools/deploy/qa-helm-ownership-adoption.mjs [--execute]',
    '',
    'Dry-runs Helm ownership adoption for existing veyviz-qa resources.',
    'With --execute, only metadata is patched, and only when live and rendered',
    'service-account GSA annotations are compatible.',
  ].join('\n');
}

function run(command, args) {
  return execFileSync(command, args, { encoding: 'utf8' });
}

function renderHelm(options) {
  const args = ['template', options.release, options.chart, '-n', options.namespace];
  for (const valueFile of options.values) args.push('-f', valueFile);
  return run('helm', args);
}

function readLiveServiceAccounts(namespace) {
  const json = run('kubectl', ['-n', namespace, 'get', 'serviceaccount', '-o', 'json']);
  return JSON.parse(json).items ?? [];
}

function getYamlScalar(block, key) {
  const match = block.match(new RegExp(`^\\s*${key}:\\s*'?([^'\\n]+)'?\\s*$`, 'm'));
  return match?.[1]?.trim() ?? '';
}

export function parseRenderedServiceAccounts(renderedYaml) {
  const accounts = new Map();

  for (const resource of parseRenderedResources(renderedYaml).values()) {
    if (resource.kind !== 'ServiceAccount') continue;
    accounts.set(resource.name, { name: resource.name, gsa: resource.gsa });
  }

  return accounts;
}

export function parseRenderedResources(renderedYaml) {
  const docs = renderedYaml.split(/\n---\n/g);
  const resources = new Map();

  for (const doc of docs) {
    const kind = getYamlScalar(doc, 'kind');
    if (!ADOPTABLE_KIND_BY_NAME.has(kind)) continue;
    const name = getYamlScalar(doc, 'name');
    if (!name) continue;
    const gsa =
      kind === 'ServiceAccount' ? getYamlScalar(doc, 'iam\\.gke\\.io/gcp-service-account') : '';
    resources.set(`${kind}/${name}`, { kind, name, gsa });
  }

  return resources;
}

function resourceId(item) {
  return `${item.kind}/${item.name}`;
}

function liveResourceId(item) {
  const name = item.metadata?.name;
  return name ? `${item.kind}/${name}` : '';
}

export function summarizeAdoptionPlan({
  liveItems,
  renderedAccounts,
  renderedResources,
  release,
  namespace,
}) {
  const adoptable = [];
  const mismatches = [];
  const alreadyOwned = [];
  const absentInRender = [];
  const renderedAbsentLive = [];
  const liveIds = new Set(liveItems.map((item) => liveResourceId(item)).filter(Boolean));

  for (const item of liveItems) {
    const kind = item.kind;
    const name = item.metadata?.name;
    if (!name) continue;
    const rendered =
      kind === 'ServiceAccount'
        ? renderedAccounts.get(name)
        : renderedResources?.get(`${kind}/${name}`);
    if (!rendered) {
      absentInRender.push(`${kind}/${name}`);
      continue;
    }

    const labels = item.metadata?.labels ?? {};
    const annotations = item.metadata?.annotations ?? {};
    const liveGsa = annotations[GSA_ANNOTATION] ?? '';
    const renderedGsa = rendered.gsa ?? '';
    const isOwned =
      labels[HELM_LABEL] === 'Helm' &&
      annotations[RELEASE_NAME_ANNOTATION] === release &&
      annotations[RELEASE_NAMESPACE_ANNOTATION] === namespace;

    if (liveGsa !== renderedGsa) {
      mismatches.push({ kind, name, liveGsa, renderedGsa });
      continue;
    }

    if (isOwned) {
      alreadyOwned.push(`${kind}/${name}`);
    } else {
      adoptable.push({ kind, name });
    }
  }

  for (const id of renderedResources.keys()) {
    if (!liveIds.has(id)) renderedAbsentLive.push(id);
  }

  return { adoptable, alreadyOwned, mismatches, absentInRender, renderedAbsentLive };
}

function readLiveResources(namespace) {
  const items = [];
  for (const entry of ADOPTABLE_KINDS) {
    try {
      const json = run('kubectl', ['-n', namespace, 'get', entry.resource, '-o', 'json']);
      for (const item of JSON.parse(json).items ?? []) {
        items.push({ ...item, kind: entry.kind });
      }
    } catch {
      // Some clusters will not have every optional CRD kind. Absence is not an adoption blocker.
    }
  }
  return items;
}

function adoptResource(resource, options) {
  const entry = ADOPTABLE_KIND_BY_NAME.get(resource.kind);
  if (!entry) throw new Error(`Unsupported adoptable kind: ${resource.kind}`);
  run('kubectl', [
    '-n',
    options.namespace,
    'label',
    entry.resource,
    resource.name,
    `${HELM_LABEL}=Helm`,
    '--overwrite',
  ]);
  run('kubectl', [
    '-n',
    options.namespace,
    'annotate',
    entry.resource,
    resource.name,
    `${RELEASE_NAME_ANNOTATION}=${options.release}`,
    `${RELEASE_NAMESPACE_ANNOTATION}=${options.namespace}`,
    '--overwrite',
  ]);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }

  const renderedYaml = renderHelm(options);
  const renderedAccounts = parseRenderedServiceAccounts(renderedYaml);
  const renderedResources = parseRenderedResources(renderedYaml);
  const liveItems = readLiveResources(options.namespace);
  const plan = summarizeAdoptionPlan({
    liveItems,
    renderedAccounts,
    renderedResources,
    release: options.release,
    namespace: options.namespace,
  });

  if (options.execute && plan.mismatches.length > 0 && !options.continueOnMismatch) {
    console.error(JSON.stringify({ status: 'blocked', reason: 'gsa-mismatch', ...plan }, null, 2));
    process.exitCode = 2;
    return;
  }

  if (options.execute) {
    for (const resource of plan.adoptable) adoptResource(resource, options);
  }

  console.log(
    JSON.stringify({ status: options.execute ? 'executed' : 'dry-run', ...plan }, null, 2),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
