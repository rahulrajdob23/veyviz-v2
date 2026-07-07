#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const READ_ONLY_KUBECTL_VERBS = new Set(['get']);
const DEFAULT_NAMESPACE = 'veyviz-qa';
const TARGET_DEPLOYMENTS = ['alerts-service', 'lpr-service'];
const TARGET_SERVICES = ['lpr-service'];

function parseArgs(argv) {
  const parsed = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) continue;
    const next = argv[index + 1];
    if (!next || next.startsWith('--')) {
      parsed.set(arg, 'true');
    } else {
      parsed.set(arg, next);
      index += 1;
    }
  }
  return parsed;
}

function runKubectl(args) {
  const result = spawnSync('kubectl', args, { encoding: 'utf8' });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error instanceof Error ? result.error.message : '',
  };
}

function kubectlArgs({ context, namespace, resourceType, name }) {
  return [
    ...(context ? ['--context', context] : []),
    '-n',
    namespace,
    'get',
    resourceType,
    name,
    '-o',
    'json',
  ];
}

function readJsonFile(filePath) {
  if (!existsSync(filePath)) {
    throw new Error(`Input fixture not found: ${filePath}`);
  }
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function loadLiveSnapshot(options) {
  if (options.input) return readJsonFile(options.input);

  const deployments = {};
  const services = {};
  const errors = [];

  for (const name of TARGET_DEPLOYMENTS) {
    const args = kubectlArgs({
      context: options.context,
      namespace: options.namespace,
      resourceType: 'deployment',
      name,
    });
    const result = runKubectl(args);
    if (result.status === 0) {
      deployments[name] = JSON.parse(result.stdout);
    } else {
      errors.push({
        command: 'kubectl get deployment',
        name,
        reason: firstLine(
          result.stderr || result.stdout || result.error || 'kubectl get deployment failed',
        ),
      });
    }
  }

  for (const name of TARGET_SERVICES) {
    const args = kubectlArgs({
      context: options.context,
      namespace: options.namespace,
      resourceType: 'service',
      name,
    });
    const result = runKubectl(args);
    if (result.status === 0) {
      services[name] = JSON.parse(result.stdout);
    } else {
      errors.push({
        command: 'kubectl get service',
        name,
        reason: firstLine(
          result.stderr || result.stdout || result.error || 'kubectl get service failed',
        ),
      });
    }
  }

  return { deployments, services, errors };
}

function firstLine(value) {
  return String(value).split(/\r?\n/).find(Boolean)?.slice(0, 200) ?? '';
}

function summarizeDeployment(resource) {
  if (!resource) {
    return {
      observable: false,
      ready: false,
      replicas: 0,
      readyReplicas: 0,
      availableReplicas: 0,
      images: [],
      envVarNames: [],
    };
  }

  const replicas = Number(resource.spec?.replicas ?? 1);
  const readyReplicas = Number(resource.status?.readyReplicas ?? 0);
  const availableReplicas = Number(resource.status?.availableReplicas ?? 0);
  const containers = Array.isArray(resource.spec?.template?.spec?.containers)
    ? resource.spec.template.spec.containers
    : [];

  return {
    observable: true,
    ready: replicas === 0 ? true : readyReplicas >= replicas && availableReplicas >= replicas,
    replicas,
    readyReplicas,
    availableReplicas,
    images: containers.map((container) => sanitizeImage(container.image)).filter(Boolean),
    envVarNames: [
      ...new Set(
        containers.flatMap((container) =>
          Array.isArray(container.env)
            ? container.env.map((entry) => String(entry.name ?? ''))
            : [],
        ),
      ),
    ]
      .filter((name) => name && !isSensitiveName(name))
      .sort(),
  };
}

function summarizeService(resource) {
  if (!resource) return { observable: false, serviceType: 'missing', ports: [] };
  return {
    observable: true,
    serviceType: String(resource.spec?.type ?? 'ClusterIP'),
    ports: (Array.isArray(resource.spec?.ports) ? resource.spec.ports : [])
      .map((port) => Number(port.port))
      .filter((port) => Number.isFinite(port))
      .sort((left, right) => left - right),
  };
}

function sanitizeImage(image) {
  const value = typeof image === 'string' ? image : '';
  if (!value) return undefined;
  const digest = value.match(/@sha256:[a-f0-9]{64}$/i)?.[0];
  if (digest) return digest.slice(1);
  return value.split('/').pop()?.replace(/:.+$/, ':tagged') ?? 'image-present';
}

function isSensitiveName(name) {
  return /(TOKEN|SECRET|PASSWORD|PASS|PRIVATE|KEY|COOKIE|MONGO|REDIS|POSTGRES|DATABASE|URI|URL)/i.test(
    name,
  );
}

function buildProof(snapshot, options) {
  const alerts = summarizeDeployment(snapshot.deployments?.['alerts-service']);
  const lpr = summarizeDeployment(snapshot.deployments?.['lpr-service']);
  const lprService = summarizeService(snapshot.services?.['lpr-service']);
  const blockers = [];

  if (!alerts.observable) blockers.push('alerts-service deployment was not observable');
  if (!lpr.observable) blockers.push('lpr-service deployment was not observable');
  if (alerts.observable && !alerts.ready) blockers.push('alerts-service deployment was not ready');
  if (lpr.observable && !lpr.ready) blockers.push('lpr-service deployment was not ready');
  if (lprService.observable && lprService.serviceType !== 'ClusterIP') {
    blockers.push('lpr-service is not private ClusterIP');
  }

  blockers.push(
    'non-mutating Kubernetes metadata can show deployed services, but cannot prove alerts/LPR dispatcher claim-publish behavior without a live DB write or a deployed queried read-only dispatcher health endpoint',
    'non-mutating Kubernetes metadata can show LPR service readiness, but cannot prove lpr_read_model_projections rebuild without a live DB write or a deployed queried read-only projection health endpoint',
  );

  for (const error of snapshot.errors ?? []) {
    blockers.push(`${error.command} ${error.name} failed: ${error.reason}`);
  }

  return {
    phase: '12K',
    objective: 'non-mutating-live-runtime-capability-probe',
    capturedAt: new Date().toISOString(),
    namespace: options.namespace,
    kubectlContext: options.context ?? options.currentContext ?? 'current-context',
    probeMode: options.input ? 'fixture' : 'kubectl-live-read-only',
    kubectlVerbsUsed: ['get'],
    kubectlMutationVerbsUsed: false,
    liveMutationPerformed: false,
    dbMutationPerformed: false,
    secretValuesPrinted: false,
    tokensPrinted: false,
    storageStatesCommitted: false,
    authDisabled: false,
    productionReady: false,
    liveRuntimeProofPassed: false,
    deployedDispatcherCapability: 'blocked-no-non-mutating-proof-surface',
    deployedReadModelCapability: 'blocked-no-non-mutating-proof-surface',
    deployedServices: {
      alerts,
      lpr: {
        ...lpr,
        serviceType: lprService.serviceType,
        servicePorts: lprService.ports,
      },
    },
    remainingBlockers: [...new Set(blockers)],
  };
}

function validateReadOnlyVerbs(proof) {
  return proof.kubectlVerbsUsed.every((verb) => READ_ONLY_KUBECTL_VERBS.has(verb));
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const requestedContext = args.get('--context') ?? process.env.PHASE_12K_KUBECTL_CONTEXT;
  const options = {
    namespace: args.get('--namespace') ?? process.env.PHASE_12K_NAMESPACE ?? DEFAULT_NAMESPACE,
    context: requestedContext,
    currentContext: requestedContext ? undefined : readCurrentContext(),
    input: args.get('--input'),
    output: args.get('--output'),
  };

  const proof = buildProof(loadLiveSnapshot(options), options);
  if (!validateReadOnlyVerbs(proof)) {
    throw new Error('Phase 12K live probe attempted a non-read-only kubectl verb.');
  }

  const serialized = `${JSON.stringify(proof, null, 2)}\n`;
  if (options.output) writeFileSync(options.output, serialized);
  process.stdout.write(serialized);
}

main();

function readCurrentContext() {
  const result = runKubectl(['config', 'current-context']);
  return result.status === 0 ? firstLine(result.stdout) : undefined;
}
