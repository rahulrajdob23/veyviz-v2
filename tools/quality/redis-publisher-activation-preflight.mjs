import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import yaml from 'js-yaml';

export const DEFAULTS = {
  namespace: 'vevyiz-tenants',
  release: 'vevyiz-tenants',
  project: 'vevyiz-tenants',
  chart: 'deploy/helm/veyviz-hub',
  values: [
    'deploy/helm/veyviz-hub/values.yaml',
    'deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml',
  ],
  tenantTfvars: 'deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json',
  redisPublisherWorkloadServiceAccounts: ['redis-publisher-bridge', 'redis-publisher-gateway'],
  secrets: [
    'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password',
    'vevyiz-tenants-premium-cell-redis-publisher-gateway-url',
    'vevyiz-tenants-premium-cell-redis-publisher-acl-fragment',
    'vevyiz-tenants-premium-cell-topology-redis-url',
    'vevyiz-tenants-premium-cell-analytics-redis-url',
    'vevyiz-tenants-premium-cell-api-internal-service-token',
  ],
  pkiSecretName: 'internal-http-pki',
  pkiKeys: [
    'internal-http-ca.crt',
    'node-extra-ca-bundle.crt',
    'redis-publisher-gateway.crt',
    'redis-publisher-gateway.key',
  ],
  redisPublisherSecretAccessBindings: {
    'vevyiz-tenants-premium-cell-redis-publisher-acl-fragment': ['redis-publisher-bridge'],
    'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password': [
      'redis-publisher-gateway',
    ],
    'vevyiz-tenants-premium-cell-redis-publisher-gateway-url': ['redis-publisher-bridge'],
    'vevyiz-tenants-premium-cell-analytics-redis-url': [
      'analytics-service',
      'redis-publisher-bridge',
    ],
    'vevyiz-tenants-premium-cell-topology-redis-url': [
      'topology-service',
      'redis-publisher-bridge',
    ],
    'vevyiz-tenants-premium-cell-api-internal-service-token': ['redis-publisher-bridge'],
  },
};

const TERRAFORM_PROD_ENV_DIR = 'deploy/terraform/envs/prod';

function buildTerraformVarFilePath(tenantTfvars) {
  const normalizedTfvars = String(tenantTfvars || DEFAULTS.tenantTfvars).replace(/\\/gu, '/');
  return path.posix.relative(TERRAFORM_PROD_ENV_DIR, normalizedTfvars);
}

export function parseArgs(argv) {
  const canaryEvidenceInput = parseCanaryEvidenceRefs(
    process.env.VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON,
  );
  const options = {
    json: false,
    reportOnly: false,
    evidenceFile: null,
    namespace: process.env.VEYVIZ_REDIS_PUBLISHER_NAMESPACE || DEFAULTS.namespace,
    release: process.env.VEYVIZ_REDIS_PUBLISHER_RELEASE || DEFAULTS.release,
    project: process.env.VEYVIZ_REDIS_PUBLISHER_PROJECT || DEFAULTS.project,
    chart: process.env.VEYVIZ_REDIS_PUBLISHER_CHART || DEFAULTS.chart,
    values: [...DEFAULTS.values],
    tenantTfvars: process.env.VEYVIZ_REDIS_PUBLISHER_TENANT_TFVARS || DEFAULTS.tenantTfvars,
    tenantIsolationCanaryEvidenceRefs: canaryEvidenceInput.refs,
    tenantIsolationCanaryRequirements: null,
    tenantIsolationCanaryEvidenceInputErrors: canaryEvidenceInput.errors,
    externalConnectivityProof: null,
    externalConnectivityProofInputErrors: [],
    externalLoadProofEvidenceRef:
      String(process.env.VEYVIZ_REDIS_PUBLISHER_EXTERNAL_LOAD_PROOF_EVIDENCE_REF || '').trim() ||
      null,
    externalLoadProofInputErrors: [],
  };

  let explicitValues = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    if (arg === '--report-only') options.reportOnly = true;
    if (arg === '--namespace') options.namespace = argv[++index];
    if (arg === '--release') options.release = argv[++index];
    if (arg === '--project') options.project = argv[++index];
    if (arg === '--chart') options.chart = argv[++index];
    if (arg === '--values') {
      if (!explicitValues) {
        options.values = [];
        explicitValues = true;
      }
      options.values.push(argv[++index]);
    }
    if (arg === '--tenant-tfvars') options.tenantTfvars = argv[++index];
    if (arg === '--evidence-file') {
      const evidenceFile = String(argv[++index] || '').trim();
      options.evidenceFile = evidenceFile || null;
      if (!evidenceFile) {
        options.tenantIsolationCanaryEvidenceInputErrors.push(
          '--evidence-file must use a non-empty path',
        );
      } else {
        mergeEvidenceFile(options, evidenceFile);
      }
    }
    if (arg === '--canary-evidence') {
      const { id, evidenceRef, error } = parseCanaryEvidenceAssignment(argv[++index]);
      if (error) {
        options.tenantIsolationCanaryEvidenceInputErrors.push(error);
      } else if (Object.hasOwn(options.tenantIsolationCanaryEvidenceRefs, id)) {
        options.tenantIsolationCanaryEvidenceInputErrors.push(
          `duplicate --canary-evidence id ${id}`,
        );
      } else {
        options.tenantIsolationCanaryEvidenceRefs[id] = evidenceRef;
      }
    }
    if (arg === '--external-load-proof-evidence') {
      const evidenceRef = String(argv[++index] || '').trim();
      if (!evidenceRef) {
        options.externalLoadProofInputErrors.push(
          '--external-load-proof-evidence must use a non-empty evidence reference',
        );
      } else if (options.externalLoadProofEvidenceRef) {
        options.externalLoadProofInputErrors.push('duplicate --external-load-proof-evidence');
      } else {
        options.externalLoadProofEvidenceRef = evidenceRef;
      }
    }
  }

  return options;
}

function mergeEvidenceFile(options, evidenceFile) {
  const parsed = parseRedisPublisherEvidenceFile(readFileSync(evidenceFile, 'utf8'), evidenceFile);
  for (const [id, evidenceRef] of Object.entries(parsed.tenantIsolationCanaryEvidenceRefs)) {
    if (Object.hasOwn(options.tenantIsolationCanaryEvidenceRefs, id)) {
      options.tenantIsolationCanaryEvidenceInputErrors.push(
        `duplicate --evidence-file canary evidence id ${id}`,
      );
      continue;
    }
    options.tenantIsolationCanaryEvidenceRefs[id] = evidenceRef;
  }
  options.tenantIsolationCanaryEvidenceInputErrors.push(
    ...parsed.tenantIsolationCanaryEvidenceInputErrors,
  );
  if (parsed.tenantIsolationCanaryRequirements?.length) {
    if (options.tenantIsolationCanaryRequirements) {
      options.tenantIsolationCanaryEvidenceInputErrors.push(
        'duplicate --evidence-file tenant isolation canary requirements',
      );
    } else {
      options.tenantIsolationCanaryRequirements = parsed.tenantIsolationCanaryRequirements;
    }
  }
  if (parsed.externalLoadProofEvidenceRef) {
    if (options.externalLoadProofEvidenceRef) {
      options.externalLoadProofInputErrors.push('duplicate --evidence-file external load proof');
    } else {
      options.externalLoadProofEvidenceRef = parsed.externalLoadProofEvidenceRef;
    }
  }
  options.externalLoadProofInputErrors.push(...parsed.externalLoadProofInputErrors);
  if (parsed.externalConnectivityProof) {
    if (options.externalConnectivityProof) {
      options.externalConnectivityProofInputErrors.push(
        'duplicate --evidence-file external connectivity proof',
      );
    } else {
      options.externalConnectivityProof = parsed.externalConnectivityProof;
    }
  }
  options.externalConnectivityProofInputErrors.push(
    ...parsed.externalConnectivityProofInputErrors,
  );
}

export function parseRedisPublisherEvidenceFile(rawJson, sourceLabel = '--evidence-file') {
  const tenantIsolationCanaryEvidenceRefs = {};
  const tenantIsolationCanaryEvidenceInputErrors = [];
  const externalLoadProofInputErrors = [];
  const tenantIsolationCanaryRequirements = [];
  const externalConnectivityProofInputErrors = [];
  let externalLoadProofEvidenceRef = null;
  let externalConnectivityProof = null;

  let parsed;
  try {
    parsed = JSON.parse(String(rawJson || ''));
  } catch {
    return {
      tenantIsolationCanaryEvidenceRefs,
      tenantIsolationCanaryRequirements,
      tenantIsolationCanaryEvidenceInputErrors: [`${sourceLabel} is not valid JSON`],
      externalLoadProofEvidenceRef,
      externalConnectivityProof,
      externalConnectivityProofInputErrors,
      externalLoadProofInputErrors,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      tenantIsolationCanaryEvidenceRefs,
      tenantIsolationCanaryRequirements,
      tenantIsolationCanaryEvidenceInputErrors: [`${sourceLabel} must be a JSON object`],
      externalLoadProofEvidenceRef,
      externalConnectivityProof,
      externalConnectivityProofInputErrors,
      externalLoadProofInputErrors,
    };
  }

  const canaryContainer =
    parsed.tenantIsolationCanaries ||
    parsed.canaries ||
    parsed.tenantIsolationCanaryEvidenceRefs ||
    {};
  if (canaryContainer && (typeof canaryContainer !== 'object' || Array.isArray(canaryContainer))) {
    tenantIsolationCanaryEvidenceInputErrors.push(
      `${sourceLabel} tenantIsolationCanaries must be a JSON object`,
    );
  } else {
    for (const [rawId, rawValue] of Object.entries(canaryContainer || {})) {
      const id = String(rawId).trim();
      if (!id) {
        tenantIsolationCanaryEvidenceInputErrors.push(
          `${sourceLabel} tenantIsolationCanaries ids must be non-empty after trimming`,
        );
        continue;
      }
      const evidenceRef =
        typeof rawValue === 'string'
          ? rawValue.trim()
          : rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue)
            ? String(rawValue.evidenceRef || '').trim()
            : '';
      if (!evidenceRef) {
        tenantIsolationCanaryEvidenceInputErrors.push(
          `${sourceLabel} tenantIsolationCanaries.${id}.evidenceRef must be a non-empty string`,
        );
        continue;
      }
      tenantIsolationCanaryEvidenceRefs[id] = evidenceRef;
    }
  }

  const rawRequirements =
    parsed.tenantIsolationCanaryRequirements ||
    parsed.requiredTenantIsolationCanaries ||
    parsed.tenantIsolationCanaryRequirementRefs;
  if (rawRequirements !== undefined) {
    const entries = Array.isArray(rawRequirements)
      ? rawRequirements.map((entry) => [
        typeof entry === 'string' ? entry : entry?.id,
        entry,
      ])
      : rawRequirements && typeof rawRequirements === 'object'
        ? Object.entries(rawRequirements)
        : null;
    if (!entries) {
      tenantIsolationCanaryEvidenceInputErrors.push(
        `${sourceLabel} tenantIsolationCanaryRequirements must be an array or object`,
      );
    } else {
      const seen = new Set();
      for (const [rawId, rawValue] of entries) {
        const id = String(rawId || '').trim();
        if (!id) {
          tenantIsolationCanaryEvidenceInputErrors.push(
            `${sourceLabel} tenantIsolationCanaryRequirements ids must be non-empty after trimming`,
          );
          continue;
        }
        if (seen.has(id)) {
          tenantIsolationCanaryEvidenceInputErrors.push(
            `duplicate ${sourceLabel} tenantIsolationCanaryRequirements id ${id}`,
          );
          continue;
        }
        seen.add(id);
        const value = rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue)
          ? rawValue
          : {};
        tenantIsolationCanaryRequirements.push({
          id,
          name: String(value.name || id).trim(),
          evidence: String(value.evidence || value.purpose || `Evidence reference for ${id}`).trim(),
        });
      }
    }
  }

  const rawLoadProof = parsed.externalLoadProofEvidenceRef ?? parsed.externalLoadProof;
  if (rawLoadProof !== undefined) {
    const loadProofRef =
      typeof rawLoadProof === 'string'
        ? rawLoadProof.trim()
        : rawLoadProof && typeof rawLoadProof === 'object' && !Array.isArray(rawLoadProof)
          ? String(rawLoadProof.evidenceRef || '').trim()
          : '';
    if (!loadProofRef) {
      externalLoadProofInputErrors.push(
        `${sourceLabel} externalLoadProof.evidenceRef must be a non-empty string`,
      );
    } else {
      externalLoadProofEvidenceRef = loadProofRef;
    }
  }

  const rawConnectivityProof = parsed.externalConnectivityProof;
  if (rawConnectivityProof !== undefined) {
    if (
      !rawConnectivityProof ||
      typeof rawConnectivityProof !== 'object' ||
      Array.isArray(rawConnectivityProof)
    ) {
      externalConnectivityProofInputErrors.push(
        `${sourceLabel} externalConnectivityProof must be a JSON object`,
      );
    } else {
      externalConnectivityProof = {
        status: String(rawConnectivityProof.status || '').trim(),
        artifact: String(
          rawConnectivityProof.artifact ||
            rawConnectivityProof.evidenceRef ||
            rawConnectivityProof.resultPath ||
            '',
        ).trim(),
      };
      if (!externalConnectivityProof.artifact) {
        externalConnectivityProofInputErrors.push(
          `${sourceLabel} externalConnectivityProof.artifact must be a non-empty string`,
        );
      }
    }
  }

  return {
    tenantIsolationCanaryEvidenceRefs,
    tenantIsolationCanaryRequirements,
    tenantIsolationCanaryEvidenceInputErrors,
    externalLoadProofEvidenceRef,
    externalConnectivityProof,
    externalConnectivityProofInputErrors,
    externalLoadProofInputErrors,
  };
}

function parseCanaryEvidenceRefs(rawJson) {
  if (!rawJson) return { refs: {}, errors: [] };
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        refs: {},
        errors: ['VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON must be a JSON object'],
      };
    }
    const refs = {};
    const errors = [];
    const invalidValueIds = [];
    for (const [rawId, rawEvidenceRef] of Object.entries(parsed)) {
      const id = String(rawId).trim();
      if (!id) {
        errors.push(
          'VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON ids must be non-empty after trimming',
        );
        continue;
      }
      if (typeof rawEvidenceRef !== 'string' || !rawEvidenceRef.trim()) {
        invalidValueIds.push(id);
        continue;
      }
      if (Object.hasOwn(refs, id)) {
        errors.push(`duplicate VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON id ${id}`);
        continue;
      }
      refs[id] = rawEvidenceRef.trim();
    }
    return {
      refs,
      errors:
        invalidValueIds.length > 0
          ? [
              ...errors,
              `VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON values must be non-empty strings: ${invalidValueIds.join(',')}`,
            ]
          : errors,
    };
  } catch {
    return {
      refs: {},
      errors: ['VEYVIZ_REDIS_PUBLISHER_CANARY_EVIDENCE_JSON is not valid JSON'],
    };
  }
}

function parseCanaryEvidenceAssignment(rawAssignment) {
  const assignment = String(rawAssignment || '');
  const separatorIndex = assignment.indexOf('=');
  if (separatorIndex <= 0) {
    return { id: '', evidenceRef: '', error: '--canary-evidence must use <id>=<reference>' };
  }
  const id = assignment.slice(0, separatorIndex).trim();
  const evidenceRef = assignment.slice(separatorIndex + 1).trim();
  if (!id || !evidenceRef) {
    return { id: '', evidenceRef: '', error: '--canary-evidence must use <id>=<reference>' };
  }
  return { id, evidenceRef, error: null };
}

const UNSAFE_CANARY_EVIDENCE_REF_TOKEN_RE =
  /(auth|authorization|password|passwd|secret|token|bearer|basic|credential|jwt|saml(?:[_-]?(?:response|request))?|assertion|csrf|session(?:[_-]?id)?|cookie|apikey|api[_-]?key|access[_-]?key(?:[_-]?id)?|private[_-]?key|signature|sig)=/iu;
const UNSAFE_CANARY_EVIDENCE_REF_SEGMENT_RE =
  /(^|[/?#&])(auth|authorization|password|passwd|secret|token|bearer|basic|credential|jwt|saml(?:[_-]?(?:response|request))?|assertion|csrf|session(?:[_-]?id)?|cookie|apikey|api[_-]?key|access[_-]?key(?:[_-]?id)?|private[_-]?key|signature|sig)([/=&#?]|$)/iu;
const UNSAFE_CANARY_EVIDENCE_REF_AUTH_CODE_RE = /[?&#]code=/iu;

function percentDecodedEvidenceRefVariants(ref) {
  const variants = [ref];
  let current = ref;
  for (let index = 0; index < 3; index += 1) {
    if (!/%[0-9a-f]{2}/iu.test(current)) break;
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      variants.push(decoded);
      current = decoded;
    } catch {
      break;
    }
  }
  return variants;
}

function hasUnsafeCanaryEvidenceRefShape(ref) {
  return (
    /[\u0000-\u001f\u007f]/u.test(ref) ||
    /\s/u.test(ref) ||
    /^(redis|rediss):\/\//iu.test(ref) ||
    /^[a-z][a-z0-9+.-]*:\/\/[^/?#\s]+@/iu.test(ref) ||
    /^(evidence|https|gs|jira|linear):\/\/(?:[/?#\s]|$)/iu.test(ref) ||
    UNSAFE_CANARY_EVIDENCE_REF_TOKEN_RE.test(ref) ||
    UNSAFE_CANARY_EVIDENCE_REF_AUTH_CODE_RE.test(ref) ||
    UNSAFE_CANARY_EVIDENCE_REF_SEGMENT_RE.test(ref)
  );
}

export function isSafeCanaryEvidenceRef(evidenceRef) {
  const ref = String(evidenceRef || '').trim();
  if (!ref) return false;
  if (/%(?![0-9a-f]{2})/iu.test(ref)) return false;
  if (percentDecodedEvidenceRefVariants(ref).some(hasUnsafeCanaryEvidenceRefShape)) return false;
  if (/^(evidence|https|gs|jira|linear):\/\//iu.test(ref)) return true;
  return /^[A-Z][A-Z0-9]+-\d+$/u.test(ref);
}

function quoteWindowsArg(value) {
  const raw = String(value);
  if (!/[ \t"]/u.test(raw)) return raw;
  return `"${raw.replace(/"/gu, '\\"')}"`;
}

function run(command, args, { allowFailure = false } = {}) {
  const spawnCommand = process.platform === 'win32' ? 'cmd.exe' : command;
  const spawnArgs =
    process.platform === 'win32'
      ? ['/d', '/s', '/c', [command, ...args.map(quoteWindowsArg)].join(' ')]
      : args;
  const result = spawnSync(spawnCommand, spawnArgs, { encoding: 'utf8' });
  const status = result.status ?? 1;
  if (status !== 0 && !allowFailure) {
    const stderr = String(result.stderr || '').trim();
    const stdout = String(result.stdout || '').trim();
    throw new Error(`${command} ${args.join(' ')} failed: ${stderr || stdout || `exit ${status}`}`);
  }
  return {
    status,
    stdout: String(result.stdout || ''),
    stderr: String(result.stderr || ''),
  };
}

function parseJsonOutput(result, fallback) {
  if (result.status !== 0) return fallback;
  const output = result.stdout.trim();
  if (!output) return fallback;
  return JSON.parse(output);
}

function deepMerge(left, right) {
  if (!left || typeof left !== 'object' || Array.isArray(left)) return right;
  if (!right || typeof right !== 'object' || Array.isArray(right)) return right;
  const merged = { ...left };
  for (const [key, value] of Object.entries(right)) {
    merged[key] = key in merged ? deepMerge(merged[key], value) : value;
  }
  return merged;
}

function loadMergedValues(paths) {
  return paths
    .map((filePath) => yaml.load(readFileSync(filePath, 'utf8')) || {})
    .reduce((merged, value) => deepMerge(merged, value), {});
}

function boolValue(value) {
  return value === true || String(value).toLowerCase() === 'true';
}

function helmValuesSummary(paths) {
  const values = loadMergedValues(paths);
  const bridgeImage = values.images?.['redis-publisher-bridge'] || {};
  const bridgeRepository = String(bridgeImage.repository || '').trim();
  const bridgeDigest = String(bridgeImage.digest || '').trim();
  const gatewayImage = values.images?.['redis-publisher-gateway'] || {};
  const gatewayRepository = String(gatewayImage.repository || '').trim();
  const gatewayDigest = String(gatewayImage.digest || '').trim();
  const runtimeRegistry = values.redisPublisherBridge?.runtimeRegistry || {};
  return {
    redisPublisherBridgeEnabled: boolValue(values.redisPublisherBridge?.enabled),
    redisPublisherBridgeRuntimeRegistryEnabled: runtimeRegistry.enabled !== false,
    redisPublisherGatewayEnabled: boolValue(values.redisPublisherGateway?.enabled),
    redisPublisherGatewayTailscaleEnabled: boolValue(
      values.redisPublisherGateway?.tailscale?.enabled,
    ),
    redisPublisherGatewayTailscaleServiceTag: String(
      values.redisPublisherGateway?.tailscale?.serviceTag || '',
    ).trim(),
    bridgeImage:
      bridgeRepository && bridgeDigest ? `${bridgeRepository}@${bridgeDigest}` : bridgeRepository,
    gatewayImage:
      gatewayRepository && gatewayDigest
        ? `${gatewayRepository}@${gatewayDigest}`
        : String(values.redisPublisherGateway?.image || gatewayRepository || '').trim(),
  };
}

function loadTerraformSourceSummary(filePath) {
  try {
    const tfvars = JSON.parse(readFileSync(filePath, 'utf8'));
    return {
      path: filePath,
      workloadServiceAccounts: Array.isArray(tfvars.workload_service_accounts)
        ? tfvars.workload_service_accounts.map(String)
        : [],
      secretNames: Array.isArray(tfvars.secret_names) ? tfvars.secret_names.map(String) : [],
      secretAccessBindings:
        tfvars.secret_access_bindings && typeof tfvars.secret_access_bindings === 'object'
          ? Object.fromEntries(
              Object.entries(tfvars.secret_access_bindings).map(([secretName, accounts]) => [
                secretName,
                Array.isArray(accounts) ? accounts.map(String) : [],
              ]),
            )
          : {},
    };
  } catch (error) {
    return {
      path: filePath,
      error: error.message,
      workloadServiceAccounts: [],
      secretNames: [],
      secretAccessBindings: {},
    };
  }
}

function normalizeEnabledVersionCount(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function normalizeWorkload(item) {
  if (!item) return { desired: 0, ready: 0, available: 0, updated: 0 };
  return {
    desired: item.spec?.replicas ?? 0,
    ready: item.status?.readyReplicas ?? 0,
    available: item.status?.availableReplicas ?? 0,
    updated: item.status?.updatedReplicas ?? 0,
  };
}

function normalizeTailnetService(item) {
  const conditions = Array.isArray(item?.status?.conditions) ? item.status.conditions : [];
  const readyCondition = conditions.find((condition) => condition.type === 'TailscaleProxyReady');
  const ingress = Array.isArray(item?.status?.loadBalancer?.ingress)
    ? item.status.loadBalancer.ingress
    : [];
  return {
    ready: readyCondition?.status === 'True' && ingress.length > 0,
    conditionStatus: readyCondition?.status || '',
    reason: readyCondition?.reason || '',
    message: readyCondition?.message || '',
    ingressCount: ingress.length,
  };
}

function extractRejectedTailscaleTags(message) {
  const match = String(message || '').match(
    /requested tags\s+\[([^\]]+)\]\s+are invalid or not permitted/iu,
  );
  if (!match) return [];
  return match[1]
    .split(/[,\s]+/u)
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function workloadReady(workload) {
  return (
    workload.desired > 0 &&
    workload.ready >= workload.desired &&
    workload.available >= workload.desired &&
    workload.updated >= workload.desired
  );
}

function enabledSecretVersions(secretJson) {
  if (!Array.isArray(secretJson)) return 0;
  return secretJson.filter((version) => version.state === 'ENABLED').length;
}

function serviceAccountExists(email, project) {
  if (!email) return false;
  const result = run(
    'gcloud',
    ['iam', 'service-accounts', 'describe', email, '--project', project, '--format=json'],
    { allowFailure: true },
  );
  return result.status === 0;
}

function collectSecretVersionCounts(secretNames, project) {
  const counts = {};
  for (const name of secretNames) {
    const result = run(
      'gcloud',
      ['secrets', 'versions', 'list', name, '--project', project, '--format=json'],
      { allowFailure: true },
    );
    counts[name] = enabledSecretVersions(parseJsonOutput(result, []));
  }
  return counts;
}

function collectWorkloads(namespace) {
  const deployment = parseJsonOutput(
    run('kubectl', ['-n', namespace, 'get', 'deploy', 'redis-publisher-bridge', '-o', 'json'], {
      allowFailure: true,
    }),
    null,
  );
  const statefulSet = parseJsonOutput(
    run(
      'kubectl',
      ['-n', namespace, 'get', 'statefulset', 'redis-publisher-gateway', '-o', 'json'],
      { allowFailure: true },
    ),
    null,
  );
  const gatewayService = run(
    'kubectl',
    ['-n', namespace, 'get', 'svc', 'redis-publisher-gateway', '-o', 'json'],
    { allowFailure: true },
  );
  const tailnetService = run(
    'kubectl',
    ['-n', namespace, 'get', 'svc', 'redis-publisher-gateway-tailnet', '-o', 'json'],
    { allowFailure: true },
  );
  const tailnetServiceJson = parseJsonOutput(tailnetService, null);

  return {
    deployments: {
      'redis-publisher-bridge': normalizeWorkload(deployment),
    },
    statefulsets: {
      'redis-publisher-gateway': normalizeWorkload(statefulSet),
    },
    services: {
      'redis-publisher-gateway': gatewayService.status === 0,
      'redis-publisher-gateway-tailnet': tailnetService.status === 0,
    },
    tailnetService: normalizeTailnetService(tailnetServiceJson),
  };
}

function collectPkiSecretKeys(namespace, secretName) {
  const secret = parseJsonOutput(
    run('kubectl', ['-n', namespace, 'get', 'secret', secretName, '-o', 'json'], {
      allowFailure: true,
    }),
    null,
  );
  return Object.keys(secret?.data || {}).sort();
}

function collectTailscaleSnapshot() {
  const namespaceResult = run('kubectl', ['get', 'namespace', 'tailscale', '-o', 'json'], {
    allowFailure: true,
  });
  const operator = parseJsonOutput(
    run('kubectl', ['-n', 'tailscale', 'get', 'deployment', 'operator', '-o', 'json'], {
      allowFailure: true,
    }),
    null,
  );
  return {
    namespaceExists: namespaceResult.status === 0,
    operatorReady: workloadReady(normalizeWorkload(operator)),
  };
}

export function parseRedisPublisherGsaEmails(manifestText) {
  const result = {};
  const documents = yaml.loadAll(String(manifestText || ''));
  for (const document of documents) {
    if (document?.kind !== 'ServiceAccount') continue;
    const name = document.metadata?.name;
    const email = document.metadata?.annotations?.['iam.gke.io/gcp-service-account'];
    if (name === 'redis-publisher-bridge' && email) result.bridge = String(email);
    if (name === 'redis-publisher-gateway' && email) result.gateway = String(email);
  }
  return result;
}

function networkPolicyDocument(documents, name) {
  return documents.find(
    (document) => document?.kind === 'NetworkPolicy' && document.metadata?.name === name,
  );
}

function hasPolicyType(policy, policyType) {
  return (policy?.spec?.policyTypes || []).map(String).includes(policyType);
}

function egressPorts(entry) {
  return (entry?.ports || []).map((port) => Number(port.port));
}

function egressTargets(entry) {
  return entry?.to || [];
}

function hasPodLabel(target, key, value) {
  return target?.podSelector?.matchLabels?.[key] === value;
}

function hasNamespaceLabel(target, key, value) {
  return target?.namespaceSelector?.matchLabels?.[key] === value;
}

function cidrIsBroad(cidr) {
  return ['0.0.0.0/0', '::/0'].includes(String(cidr || '').trim());
}

function isDnsEgress(entry) {
  const ports = egressPorts(entry);
  const targets = egressTargets(entry);
  return (
    ports.includes(53) &&
    targets.some(
      (target) =>
        hasNamespaceLabel(target, 'kubernetes.io/metadata.name', 'kube-system') &&
        (hasPodLabel(target, 'k8s-app', 'kube-dns') ||
          hasPodLabel(target, 'k8s-app', 'node-local-dns')),
    )
  );
}

function isServiceEgress(entry, serviceName, portNumber) {
  const ports = egressPorts(entry);
  return (
    ports.includes(portNumber) &&
    egressTargets(entry).some((target) =>
      hasPodLabel(target, 'app.kubernetes.io/name', serviceName),
    )
  );
}

function isTenantRedisIpEgress(entry) {
  const ports = egressPorts(entry);
  return (
    ports.includes(6379) &&
    egressTargets(entry).some((target) => {
      const cidr = String(target?.ipBlock?.cidr || '');
      return cidr.endsWith('/32') && !cidrIsBroad(cidr);
    })
  );
}

function isAllowedBridgeEgress(entry) {
  return (
    isDnsEgress(entry) ||
    isServiceEgress(entry, 'topology-service', 7001) ||
    isServiceEgress(entry, 'redis-publisher-gateway', 6379) ||
    isTenantRedisIpEgress(entry)
  );
}

export function parseRedisPublisherNetworkPolicySummary(manifestText) {
  const documents = yaml.loadAll(String(manifestText || ''));
  const bridgePolicy = networkPolicyDocument(documents, 'redis-publisher-bridge-boundary');
  const gatewayPolicy = networkPolicyDocument(documents, 'redis-publisher-gateway-boundary');
  const bridgeEgress = bridgePolicy?.spec?.egress;
  const gatewayEgress = gatewayPolicy?.spec?.egress;
  const bridgeEgressEntries = Array.isArray(bridgeEgress) ? bridgeEgress : [];

  return {
    bridgePolicyRendered: Boolean(bridgePolicy),
    bridgeEgressConstrained:
      Boolean(bridgePolicy) &&
      hasPolicyType(bridgePolicy, 'Egress') &&
      bridgeEgressEntries.length > 0 &&
      bridgeEgressEntries.every(isAllowedBridgeEgress) &&
      bridgeEgressEntries.some(isDnsEgress) &&
      bridgeEgressEntries.some((entry) => isServiceEgress(entry, 'topology-service', 7001)) &&
      bridgeEgressEntries.some((entry) =>
        isServiceEgress(entry, 'redis-publisher-gateway', 6379),
      ) &&
      bridgeEgressEntries.some(isTenantRedisIpEgress),
    gatewayPolicyRendered: Boolean(gatewayPolicy),
    gatewayEgressDenied:
      Boolean(gatewayPolicy) &&
      hasPolicyType(gatewayPolicy, 'Egress') &&
      Array.isArray(gatewayEgress) &&
      gatewayEgress.length === 0,
  };
}

function secretProviderClassDocument(documents, name) {
  return documents.find(
    (document) => document?.kind === 'SecretProviderClass' && document.metadata?.name === name,
  );
}

function secretProviderEntries(secretProviderClass) {
  const rawSecrets = secretProviderClass?.spec?.parameters?.secrets;
  try {
    const parsed = yaml.load(String(rawSecrets || '')) || [];
    return Array.isArray(parsed)
      ? parsed.map((entry) => ({
          path: String(entry?.path || ''),
          resourceName: String(entry?.resourceName || ''),
        }))
      : [];
  } catch {
    return [];
  }
}

function hasSecretProviderEntry(entries, path, secretName) {
  return entries.some(
    (entry) => entry.path === path && entry.resourceName.includes(`/secrets/${secretName}/`),
  );
}

function lacksSecretProviderEntry(entries, path, secretName) {
  return entries.every(
    (entry) => entry.path !== path && !entry.resourceName.includes(`/secrets/${secretName}/`),
  );
}

export function parseRedisPublisherSecretProviderSummary(manifestText) {
  const documents = yaml.loadAll(String(manifestText || ''));
  const bridgeProvider = secretProviderClassDocument(
    documents,
    'redis-publisher-bridge-secret-manager-placeholder',
  );
  const gatewayProvider = secretProviderClassDocument(
    documents,
    'redis-publisher-gateway-secret-manager-placeholder',
  );
  const bridgeEntries = secretProviderEntries(bridgeProvider);
  const gatewayEntries = secretProviderEntries(gatewayProvider);

  return {
    bridgeProviderRendered: Boolean(bridgeProvider),
    bridgeRuntimeRegistrySecretPathsReady:
      Boolean(bridgeProvider) &&
      hasSecretProviderEntry(
        bridgeEntries,
        'REDIS_PUBLISHER_GATEWAY_URL',
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-url',
      ) &&
      hasSecretProviderEntry(
        bridgeEntries,
        'REDIS_INTERNAL_URL',
        'vevyiz-tenants-premium-cell-topology-redis-url',
      ) &&
      hasSecretProviderEntry(
        bridgeEntries,
        'REDIS_ANALYTICS_URL',
        'vevyiz-tenants-premium-cell-analytics-redis-url',
      ) &&
      hasSecretProviderEntry(
        bridgeEntries,
        'INTERNAL_SERVICE_TOKEN',
        'vevyiz-tenants-premium-cell-api-internal-service-token',
      ),
    bridgeStaticAclFragmentOmitted:
      Boolean(bridgeProvider) &&
      lacksSecretProviderEntry(
        bridgeEntries,
        'REDIS_PUBLISHER_ACL_FRAGMENT',
        'vevyiz-tenants-premium-cell-redis-publisher-acl-fragment',
      ),
    gatewayProviderRendered: Boolean(gatewayProvider),
    gatewaySecretPathsReady:
      Boolean(gatewayProvider) &&
      hasSecretProviderEntry(
        gatewayEntries,
        'REDIS_PUBLISHER_GATEWAY_ADMIN_PASSWORD',
        'vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password',
      ),
  };
}

function serviceDocument(documents, name) {
  return documents.find(
    (document) => document?.kind === 'Service' && document.metadata?.name === name,
  );
}

function serviceHasSelector(service, expectedSelector) {
  const selector = service?.spec?.selector || {};
  return Object.entries(expectedSelector).every(([key, value]) => selector[key] === value);
}

function serviceHasPort(service, portNumber, targetPort) {
  return (service?.spec?.ports || []).some(
    (port) =>
      Number(port.port) === portNumber &&
      String(port.protocol || 'TCP').toUpperCase() === 'TCP' &&
      String(port.targetPort || '') === targetPort,
  );
}

function isPublicServiceFalse(service) {
  return String(service?.metadata?.labels?.['connectivity.veyviz.com/public-service']) === 'false';
}

export function parseRedisPublisherServiceSummary(manifestText) {
  const documents = yaml.loadAll(String(manifestText || ''));
  const gatewayService = serviceDocument(documents, 'redis-publisher-gateway');
  const tailnetService = serviceDocument(documents, 'redis-publisher-gateway-tailnet');
  const gatewaySelector = {
    'app.kubernetes.io/component': 'integration',
    'app.kubernetes.io/name': 'redis-publisher-gateway',
    'app.kubernetes.io/part-of': 'veyviz-hub',
  };
  const tailnetAnnotations = tailnetService?.metadata?.annotations || {};

  return {
    gatewayServiceRendered: Boolean(gatewayService),
    gatewayServiceInternalOnly:
      Boolean(gatewayService) &&
      gatewayService?.spec?.type === 'ClusterIP' &&
      isPublicServiceFalse(gatewayService) &&
      serviceHasSelector(gatewayService, gatewaySelector) &&
      serviceHasPort(gatewayService, 6379, 'redis'),
    tailnetServiceRendered: Boolean(tailnetService),
    tailnetServiceTailscaleLoadBalancer:
      Boolean(tailnetService) &&
      tailnetService?.spec?.type === 'LoadBalancer' &&
      tailnetService?.spec?.loadBalancerClass === 'tailscale' &&
      tailnetService?.spec?.allocateLoadBalancerNodePorts === false &&
      serviceHasSelector(tailnetService, gatewaySelector) &&
      serviceHasPort(tailnetService, 16379, 'redis'),
    tailnetServiceMetadataReady:
      Boolean(tailnetService) &&
      isPublicServiceFalse(tailnetService) &&
      tailnetService?.metadata?.labels?.['connectivity.veyviz.com/redis-publisher-surface'] ===
        'tailscale' &&
      Boolean(String(tailnetAnnotations['tailscale.com/hostname'] || '').trim()) &&
      String(tailnetAnnotations['tailscale.com/tags'] || '').startsWith('tag:'),
  };
}

function workloadDocument(documents, kind, name) {
  return documents.find((document) => document?.kind === kind && document.metadata?.name === name);
}

function containerByName(workload, name) {
  return (workload?.spec?.template?.spec?.containers || []).find(
    (container) => container?.name === name,
  );
}

function dropsAllCapabilities(container) {
  return (container?.securityContext?.capabilities?.drop || []).map(String).includes('ALL');
}

function bridgePodSecurityReady(bridgeDeployment) {
  const podSpec = bridgeDeployment?.spec?.template?.spec || {};
  const securityContext = podSpec.securityContext || {};
  return (
    podSpec.automountServiceAccountToken === false &&
    podSpec.serviceAccountName === 'redis-publisher-bridge' &&
    securityContext.runAsNonRoot === true &&
    Number(securityContext.runAsUser) === 10001 &&
    securityContext.seccompProfile?.type === 'RuntimeDefault'
  );
}

function gatewayPodSecurityReady(gatewayStatefulSet) {
  const podSpec = gatewayStatefulSet?.spec?.template?.spec || {};
  const securityContext = podSpec.securityContext || {};
  return (
    podSpec.automountServiceAccountToken === false &&
    podSpec.serviceAccountName === 'redis-publisher-gateway' &&
    Number(securityContext.fsGroup) === 999 &&
    securityContext.seccompProfile?.type === 'RuntimeDefault'
  );
}

export function parseRedisPublisherWorkloadSecuritySummary(manifestText) {
  const documents = yaml.loadAll(String(manifestText || ''));
  const bridgeDeployment = workloadDocument(documents, 'Deployment', 'redis-publisher-bridge');
  const gatewayStatefulSet = workloadDocument(documents, 'StatefulSet', 'redis-publisher-gateway');
  const bridgeContainer = containerByName(bridgeDeployment, 'redis-publisher-bridge');
  const gatewayContainer = containerByName(gatewayStatefulSet, 'redis');

  return {
    bridgeDeploymentRendered: Boolean(bridgeDeployment),
    bridgePodSecurityReady: Boolean(bridgeDeployment) && bridgePodSecurityReady(bridgeDeployment),
    bridgeContainerSecurityReady:
      Boolean(bridgeContainer) &&
      bridgeContainer.securityContext?.allowPrivilegeEscalation === false &&
      bridgeContainer.securityContext?.readOnlyRootFilesystem === true &&
      dropsAllCapabilities(bridgeContainer),
    gatewayStatefulSetRendered: Boolean(gatewayStatefulSet),
    gatewayPodSecurityReady:
      Boolean(gatewayStatefulSet) && gatewayPodSecurityReady(gatewayStatefulSet),
    gatewayContainerSecurityReady:
      Boolean(gatewayContainer) &&
      gatewayContainer.securityContext?.allowPrivilegeEscalation === false &&
      dropsAllCapabilities(gatewayContainer),
  };
}

function envValue(container, name) {
  return String((container?.env || []).find((entry) => entry?.name === name)?.value || '');
}

function hasEnvValue(container, name, value) {
  return envValue(container, name) === value;
}

function commandText(container) {
  return [...(container?.command || []), ...(container?.args || [])].map(String).join('\n');
}

function hasReadOnlyVolumeMount(container, name, mountPath) {
  return (container?.volumeMounts || []).some(
    (mount) => mount?.name === name && mount?.mountPath === mountPath && mount?.readOnly === true,
  );
}

export function parseRedisPublisherRuntimeConfigSummary(manifestText) {
  const documents = yaml.loadAll(String(manifestText || ''));
  const bridgeDeployment = workloadDocument(documents, 'Deployment', 'redis-publisher-bridge');
  const gatewayStatefulSet = workloadDocument(documents, 'StatefulSet', 'redis-publisher-gateway');
  const bridgeContainer = containerByName(bridgeDeployment, 'redis-publisher-bridge');
  const gatewayContainer = containerByName(gatewayStatefulSet, 'redis');
  const gatewayCommand = commandText(gatewayContainer);

  const bridgeRuntimeFileEnvReady =
    Boolean(bridgeContainer) &&
    hasEnvValue(
      bridgeContainer,
      'REDIS_PUBLISHER_GATEWAY_URL_FILE',
      '/run/secrets/veyviz/REDIS_PUBLISHER_GATEWAY_URL',
    ) &&
    hasEnvValue(
      bridgeContainer,
      'REDIS_INTERNAL_URL_FILE',
      '/run/secrets/veyviz/REDIS_INTERNAL_URL',
    ) &&
    hasEnvValue(
      bridgeContainer,
      'REDIS_ANALYTICS_URL_FILE',
      '/run/secrets/veyviz/REDIS_ANALYTICS_URL',
    ) &&
    hasEnvValue(
      bridgeContainer,
      'REDIS_PUBLISHER_DEAD_LETTER_URL_FILE',
      '/run/secrets/veyviz/REDIS_INTERNAL_URL',
    ) &&
    hasEnvValue(
      bridgeContainer,
      'INTERNAL_SERVICE_TOKEN_FILE',
      '/run/secrets/veyviz/INTERNAL_SERVICE_TOKEN',
    ) &&
    hasEnvValue(
      bridgeContainer,
      'NODE_EXTRA_CA_CERTS',
      '/run/internal-http-pki/node-extra-ca-bundle.crt',
    ) &&
    hasReadOnlyVolumeMount(bridgeContainer, 'secret-manager-csi', '/run/secrets/veyviz') &&
    hasReadOnlyVolumeMount(bridgeContainer, 'internal-http-pki', '/run/internal-http-pki');

  const gatewaySecretFileEnvReady =
    Boolean(gatewayContainer) &&
    hasEnvValue(
      gatewayContainer,
      'REDIS_PUBLISHER_GATEWAY_ADMIN_PASSWORD_FILE',
      '/run/secrets/veyviz/REDIS_PUBLISHER_GATEWAY_ADMIN_PASSWORD',
    ) &&
    gatewayCommand.includes('cat /run/secrets/veyviz/REDIS_PUBLISHER_GATEWAY_ADMIN_PASSWORD') &&
    gatewayCommand.includes('--requirepass "$password"');

  const gatewayTlsOnlyRedisConfigReady =
    Boolean(gatewayContainer) &&
    gatewayCommand.includes('redis-server') &&
    gatewayCommand.includes('--port 0') &&
    gatewayCommand.includes('--tls-port 6379') &&
    gatewayCommand.includes('--tls-auth-clients no') &&
    gatewayCommand.includes('--tls-ca-cert-file /run/internal-http-pki/internal-http-ca.crt') &&
    gatewayCommand.includes('--tls-cert-file /run/internal-http-pki/redis-publisher-gateway.crt') &&
    gatewayCommand.includes('--tls-key-file /run/internal-http-pki/redis-publisher-gateway.key');

  return {
    bridgeRuntimeFileEnvReady,
    gatewaySecretFileEnvReady,
    gatewayTlsOnlyRedisConfigReady,
    gatewayPkiMountsReady:
      Boolean(gatewayContainer) &&
      hasReadOnlyVolumeMount(gatewayContainer, 'internal-http-pki', '/run/internal-http-pki') &&
      hasReadOnlyVolumeMount(gatewayContainer, 'secret-manager-csi', '/run/secrets/veyviz'),
  };
}

function renderRedisPublisherManifest(options) {
  const args = [
    'template',
    options.release,
    options.chart,
    '-n',
    options.namespace,
    ...options.values.flatMap((filePath) => ['-f', filePath]),
    '--set',
    'redisPublisherBridge.enabled=true',
    '--set',
    'redisPublisherGateway.enabled=true',
    '--set',
    'redisPublisherGateway.tailscale.enabled=true',
  ];
  const result = run('helm', args, { allowFailure: true });
  return result.stdout;
}

async function collectLiveSnapshot(options) {
  const helmStatus = run('helm', ['status', options.release, '-n', options.namespace], {
    allowFailure: true,
  });
  const redisPublisherManifest = renderRedisPublisherManifest(options);
  const redisPublisherGsaEmails = parseRedisPublisherGsaEmails(redisPublisherManifest);
  const gsaEmails = Object.values(redisPublisherGsaEmails).filter(Boolean);

  return {
    checkedAtUtc: new Date().toISOString(),
    target: {
      namespace: options.namespace,
      release: options.release,
      project: options.project,
      chart: options.chart,
      values: [...options.values],
      tenantTfvars: options.tenantTfvars,
    },
    terraformSource: loadTerraformSourceSummary(options.tenantTfvars),
    helmStatusText: helmStatus.stdout,
    helmValues: helmValuesSummary(options.values),
    secretVersions: collectSecretVersionCounts(DEFAULTS.secrets, options.project),
    redisPublisherGsaEmails,
    networkPolicies: parseRedisPublisherNetworkPolicySummary(redisPublisherManifest),
    secretProviders: parseRedisPublisherSecretProviderSummary(redisPublisherManifest),
    serviceExposure: parseRedisPublisherServiceSummary(redisPublisherManifest),
    workloadSecurity: parseRedisPublisherWorkloadSecuritySummary(redisPublisherManifest),
    runtimeConfig: parseRedisPublisherRuntimeConfigSummary(redisPublisherManifest),
    gsaExists: Object.fromEntries(
      gsaEmails.map((email) => [email, serviceAccountExists(email, options.project)]),
    ),
    pkiSecretKeys: collectPkiSecretKeys(options.namespace, DEFAULTS.pkiSecretName),
    tailscale: collectTailscaleSnapshot(),
    workloads: collectWorkloads(options.namespace),
    tenantIsolationCanaryEvidenceRefs: { ...options.tenantIsolationCanaryEvidenceRefs },
    tenantIsolationCanaryRequirements: options.tenantIsolationCanaryRequirements
      ? [...options.tenantIsolationCanaryRequirements]
      : null,
    tenantIsolationCanaryEvidenceInputErrors: [...options.tenantIsolationCanaryEvidenceInputErrors],
    externalConnectivityProof: options.externalConnectivityProof,
    externalConnectivityProofInputErrors: [...options.externalConnectivityProofInputErrors],
    externalLoadProofEvidenceRef: options.externalLoadProofEvidenceRef,
    externalLoadProofInputErrors: [...options.externalLoadProofInputErrors],
  };
}

function addCheck(checks, ok, name, detail, severity = 'required') {
  checks.push({ ok, name, detail, severity });
}

function hasDigestPinned(image) {
  return /@sha256:[a-f0-9]{4,}/iu.test(String(image || ''));
}

function buildBlockers(failed, pending) {
  const categories = [
    {
      category: 'source-prerequisites',
      title: 'Terraform source prerequisites',
      matches: [/^Terraform source/u],
      nextAction:
        'Fix tenant tfvars so Terraform declares Redis publisher workload identities, secret shells, and secret access bindings.',
    },
    {
      category: 'release-health',
      title: 'Helm release health',
      matches: [
        /^helm release deployed$/u,
        /^redis-publisher-bridge image digest pinned$/u,
        /^redis-publisher-gateway image digest pinned$/u,
      ],
      nextAction:
        'Restore the deployed Helm release and pinned Redis publisher bridge/gateway image digests.',
    },
    {
      category: 'runtime-registry',
      title: 'Runtime registry mode',
      matches: [/^redis publisher bridge runtime registry enabled$/u],
      nextAction:
        'Keep redisPublisherBridge.runtimeRegistry.enabled=true for production activation.',
    },
    {
      category: 'network-policy',
      title: 'Redis publisher NetworkPolicy boundary',
      matches: [/^redis publisher .* NetworkPolicy/u],
      nextAction:
        'Repair rendered Redis publisher NetworkPolicies before activation so bridge egress is narrow and gateway egress is denied.',
    },
    {
      category: 'secret-provider',
      title: 'Redis publisher SecretProviderClass wiring',
      matches: [/^redis publisher .* SecretProviderClass/u],
      nextAction:
        'Repair rendered Redis publisher SecretProviderClasses before activation so bridge and gateway mount the required Secret Manager paths.',
    },
    {
      category: 'service-exposure',
      title: 'Redis publisher service exposure',
      matches: [/^redis publisher gateway .* service ready$/u],
      nextAction:
        'Repair rendered Redis publisher Services before activation so the gateway stays internal and only the approved Tailscale load balancer is exposed.',
    },
    {
      category: 'workload-security',
      title: 'Redis publisher workload security',
      matches: [/^redis publisher .* workload security ready$/u],
      nextAction:
        'Repair rendered Redis publisher workloads before activation so bridge and gateway pods keep hardened service-account and container security settings.',
    },
    {
      category: 'runtime-config',
      title: 'Redis publisher runtime config',
      matches: [
        /^redis publisher .* runtime file env ready$/u,
        /^redis publisher gateway secret file env ready$/u,
        /^redis publisher gateway TLS redis config ready$/u,
        /^redis publisher gateway PKI mounts ready$/u,
      ],
      nextAction:
        'Repair rendered Redis publisher runtime env, TLS command, and mounted file paths before activation.',
    },
    {
      category: 'secret-manager',
      title: 'Secret Manager material',
      matches: [/ has enabled version$/u],
      nextAction:
        'Create the two matching Redis gateway Secret Manager versions through either Terraform-generated secret material (`manage_secret_material=true`) or the operator-supplied `runtime_secret_value_overrides` helper; do not create the password and URL independently.',
    },
    {
      category: 'workload-identity',
      title: 'Redis publisher Workload Identity',
      matches: [/^redis publisher .* GSA rendered$/u, /@.* exists$/u],
      nextAction:
        'Apply or repair Terraform-managed Redis publisher Google service accounts and Workload Identity bindings.',
    },
    {
      category: 'gateway-pki',
      title: 'Redis publisher gateway PKI',
      matches: [/^internal-http-pki /u],
      nextAction:
        'Rotate or recreate approved internal-http-pki material so the Redis publisher gateway cert and key exist.',
    },
    {
      category: 'tailscale',
      title: 'Tailscale operator',
      matches: [/^tailscale /u, /^redis-publisher-gateway-tailnet Tailscale proxy ready$/u],
      nextAction:
        'Permit the Kubernetes Tailscale operator OAuth client to create devices with tag:veyviz-redis-publisher-prod before vendor Redis exposure.',
    },
    {
      category: 'runtime-enable',
      title: 'Redis publisher Helm activation flags',
      matches: [/^redis publisher .* enabled$/u],
      nextAction:
        'Do not enable Helm runtime flags until Secret Manager, Workload Identity, PKI, and preflight blockers are clear.',
    },
    {
      category: 'runtime-workloads',
      title: 'Redis publisher runtime workloads',
      matches: [
        /^redis-publisher-bridge deployment ready$/u,
        /^redis-publisher-gateway statefulset ready$/u,
        /^redis-publisher-gateway.* service exists$/u,
      ],
      nextAction:
        'After activation, wait for the bridge, gateway, and required Kubernetes Services to converge.',
    },
  ];

  const remaining = [...failed];
  const blockers = [];
  for (const definition of categories) {
    const items = [];
    for (let index = remaining.length - 1; index >= 0; index -= 1) {
      const check = remaining[index];
      if (definition.matches.some((pattern) => pattern.test(check.name))) {
        items.unshift(check.name);
        remaining.splice(index, 1);
      }
    }
    if (items.length > 0) {
      blockers.push({
        category: definition.category,
        title: definition.title,
        items,
        nextAction: definition.nextAction,
      });
    }
  }

  if (pending.length > 0 && !blockers.some((blocker) => blocker.category === 'runtime-enable')) {
    blockers.push({
      category: 'runtime-enable',
      title: 'Redis publisher Helm activation flags',
      items: pending.map((item) => item.name),
      nextAction:
        'Do not enable Helm runtime flags until Secret Manager, Workload Identity, PKI, and preflight blockers are clear.',
    });
  }

  for (const check of remaining) {
    blockers.push({
      category: 'other',
      title: 'Other preflight blocker',
      items: [check.name],
      nextAction:
        'Inspect the failed preflight check and resolve it before Redis publisher activation.',
    });
  }

  return blockers;
}

function commandPlanStatus(blockedBy) {
  return blockedBy.length > 0 ? 'blocked' : 'ready';
}

function nonRuntimeEnableFailures(failed) {
  return failed
    .filter(
      (check) => !/^redis publisher (bridge|gateway|gateway tailnet) enabled$/u.test(check.name),
    )
    .map((check) => check.name);
}

function runtimeEnableFailures(failed) {
  return failed
    .filter((check) =>
      /^redis publisher (bridge|gateway|gateway tailnet) enabled$/u.test(check.name),
    )
    .map((check) => check.name);
}

function preflightTargetArgs(target) {
  return [
    '--namespace',
    target.namespace,
    '--release',
    target.release,
    '--project',
    target.project,
    '--chart',
    target.chart,
    ...target.values.flatMap((filePath) => ['--values', filePath]),
    '--tenant-tfvars',
    target.tenantTfvars,
  ].join(' ');
}

function buildActivationPlan(snapshot, failed) {
  const target = buildTargetSummary(snapshot);
  const nonRuntimeEnableBlockedBy = nonRuntimeEnableFailures(failed);
  const runtimeEnableBlockedBy = runtimeEnableFailures(failed);
  const runtimeWorkloadBlockedBy = failed
    .filter((check) => /^redis-publisher-/u.test(check.name))
    .map((check) => check.name);
  const strictPreflightBlockedBy = [
    ...nonRuntimeEnableBlockedBy,
    ...runtimeEnableBlockedBy,
    ...runtimeWorkloadBlockedBy,
  ];
  const terraformVarFile = buildTerraformVarFilePath(target.tenantTfvars);
  const helmValues = target.values.flatMap((filePath) => ['-f', filePath]).join(' ');
  const preflightArgs = preflightTargetArgs(target);
  const helmActivationBase = [
    `helm upgrade ${target.release} ${target.chart}`,
    `-n ${target.namespace}`,
    helmValues,
    '--set redisPublisherBridge.enabled=true',
    '--set redisPublisherGateway.enabled=true',
    '--set redisPublisherGateway.tailscale.enabled=true',
  ].join(' ');
  const helmDryRunCommand = [helmActivationBase, '--dry-run=server', '--hide-secret'].join(' ');
  const helmActivationCommand = [helmActivationBase, '--atomic --wait --timeout 10m'].join(' ');
  const helmRollbackCommand = [
    `helm upgrade ${target.release} ${target.chart}`,
    `-n ${target.namespace}`,
    helmValues,
    '--set redisPublisherBridge.enabled=false',
    '--set redisPublisherGateway.enabled=false',
    '--set redisPublisherGateway.tailscale.enabled=false',
    '--atomic --wait --timeout 10m',
  ].join(' ');
  const rollbackVerificationCommand = `pnpm run check:redis-publisher-activation-preflight -- --report-only ${preflightArgs}`;

  return {
    mode: 'non-mutating-until-helm-activation',
    guard:
      'Do not run the Helm activation command until every non-runtime-enable blocker is clear and report-only preflight has been rerun.',
    rollbackPlan: {
      mode: 'post-activation-fail-closed',
      guard:
        'Run only if Helm activation succeeds but strict preflight or tenant-isolation canaries fail; do not share vendor credentials until strict preflight and tenant-isolation canaries pass.',
      command: helmRollbackCommand,
      verificationCommand: rollbackVerificationCommand,
    },
    steps: [
      {
        name: 'review WIF and Secret Manager command plan',
        status: 'ready',
        command:
          'node tools/gke/generate-wif-secret-manager-commands.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan',
      },
      {
        name: 'plan Terraform tenant-cell repair',
        status: 'ready',
        command: `powershell -NoProfile -ExecutionPolicy Bypass -File tools/deploy/run-terraform-vevyiz-tenants-redis-publisher-repair.ps1 plan -no-color -var-file=${terraformVarFile} # Redis publisher targets only`,
      },
      {
        name: 'materialize approved runtime secret values',
        status: commandPlanStatus(
          failed
            .filter((check) => / has enabled version$/u.test(check.name))
            .map((check) => check.name),
        ),
        blockedBy: failed
          .filter((check) => / has enabled version$/u.test(check.name))
          .map((check) => check.name),
        command:
          'create matching Redis gateway Secret Manager versions either by Terraform-generated material with manage_secret_material=true or by running powershell -File tools/deploy/run-terraform-vevyiz-tenants-redis-publisher-secrets.ps1 plan/apply with VEYVIZ_REDIS_PUBLISHER_GATEWAY_ADMIN_PASSWORD; helper passes runtime_secret_value_overrides for password and derived URL; do not create password and URL separately',
      },
      {
        name: 'materialize Redis publisher gateway PKI',
        status: commandPlanStatus(
          failed
            .filter((check) => /^internal-http-pki /u.test(check.name))
            .map((check) => check.name),
        ),
        blockedBy: failed
          .filter((check) => /^internal-http-pki /u.test(check.name))
          .map((check) => check.name),
        command:
          'run powershell -NoProfile -ExecutionPolicy Bypass -File tools/deploy/plan-redis-publisher-gateway-pki-repair.ps1 -Json; if repairMode=append-signed-gateway-cert, sign redis-publisher-gateway.crt with existing internal-http-ca.key and add redis-publisher-gateway.crt/key without printing PEM; if repairMode=full-rotation-required, run powershell -NoProfile -ExecutionPolicy Bypass -File tools/deploy/rotate-redis-publisher-internal-http-pki.ps1 so Helm adopts rotated internal-http-pki with Redis runtime disabled; rerun report-only preflight',
      },
      {
        name: 'rerun report-only activation preflight',
        status: 'ready',
        command: `pnpm run check:redis-publisher-activation-preflight -- --report-only ${preflightArgs}`,
      },
      {
        name: 'server-side dry run Redis publisher Helm runtime',
        status: commandPlanStatus(nonRuntimeEnableBlockedBy),
        blockedBy: nonRuntimeEnableBlockedBy,
        command: helmDryRunCommand,
      },
      {
        name: 'enable Redis publisher Helm runtime',
        status: commandPlanStatus(nonRuntimeEnableBlockedBy),
        blockedBy: nonRuntimeEnableBlockedBy,
        command: helmActivationCommand,
      },
      {
        name: 'wait for Redis publisher runtime convergence',
        status: commandPlanStatus([...nonRuntimeEnableBlockedBy, ...runtimeEnableBlockedBy]),
        blockedBy: [...nonRuntimeEnableBlockedBy, ...runtimeEnableBlockedBy],
        command: `kubectl -n ${target.namespace} rollout status deploy/redis-publisher-bridge --timeout=5m && kubectl -n ${target.namespace} rollout status statefulset/redis-publisher-gateway --timeout=5m`,
      },
      {
        name: 'record strict activation preflight',
        status: commandPlanStatus(strictPreflightBlockedBy),
        blockedBy: strictPreflightBlockedBy,
        command: `pnpm run check:redis-publisher-activation-preflight -- ${preflightArgs}`,
      },
      {
        name: 'record Redis publisher tenant isolation canaries',
        status: commandPlanStatus(strictPreflightBlockedBy),
        blockedBy: strictPreflightBlockedBy,
        command:
          'follow docs/redis-external-publisher-access.md step 9; record KGF valid LNPR write, Pukalakkatt valid occupancy write, Redis ACL denial for wrong-tenant attempts, bridge payload rejection for wrong-tenant attempts, and dashboard/API tenant visibility evidence before sharing vendor credentials',
      },
      {
        name: 'record external publisher load proof',
        status: commandPlanStatus(strictPreflightBlockedBy),
        blockedBy: strictPreflightBlockedBy,
        command:
          'record external publisher load proof for high-rate occupancy or per-millisecond telemetry before sharing vendor Redis credentials; trusted internal Redis stream paths must not be routed through this external gateway only to reach Redis',
      },
    ],
  };
}

function buildReadinessSummary(checks, failed, pending, blockers) {
  const totalChecks = checks.length;
  const failedChecks = failed.length;
  const passedChecks = totalChecks - failedChecks;
  return {
    totalChecks,
    passedChecks,
    failedChecks,
    passPercent: totalChecks > 0 ? Math.round((passedChecks / totalChecks) * 100) : 0,
    pendingCount: pending.length,
    blockerCategories: blockers.map((blocker) => blocker.category),
    liveActivationReady: failedChecks === 0 && pending.length === 0,
  };
}

function buildBlockerResolutionSummary(blockers) {
  return {
    totalBlockerCategories: blockers.length,
    firstBlockerCategory: blockers[0]?.category || null,
    nextActions: blockers.map((blocker) => ({
      category: blocker.category,
      title: blocker.title,
      itemCount: blocker.items.length,
      nextAction: blocker.nextAction,
    })),
  };
}

const READINESS_PHASE_CATEGORIES = {
  source: [
    'source-prerequisites',
    'release-health',
    'runtime-registry',
    'network-policy',
    'secret-provider',
    'service-exposure',
    'workload-security',
    'runtime-config',
  ],
  external: ['secret-manager', 'workload-identity', 'gateway-pki', 'tailscale'],
  runtime: ['runtime-enable', 'runtime-workloads'],
};

function blockerCategoriesIn(blockers, categories) {
  const categorySet = new Set(categories);
  return blockers
    .map((blocker) => blocker.category)
    .filter((category) => categorySet.has(category));
}

function buildReadinessPhaseSummary(blockers) {
  const sourceBlockerCategories = blockerCategoriesIn(blockers, READINESS_PHASE_CATEGORIES.source);
  const externalBlockerCategories = blockerCategoriesIn(
    blockers,
    READINESS_PHASE_CATEGORIES.external,
  );
  const runtimeBlockerCategories = blockerCategoriesIn(
    blockers,
    READINESS_PHASE_CATEGORIES.runtime,
  );
  const knownCategories = new Set([
    ...READINESS_PHASE_CATEGORIES.source,
    ...READINESS_PHASE_CATEGORIES.external,
    ...READINESS_PHASE_CATEGORIES.runtime,
  ]);
  const unexpectedBlockerCategories = blockers
    .map((blocker) => blocker.category)
    .filter((category) => !knownCategories.has(category));

  return {
    sourceEvidenceReady: sourceBlockerCategories.length === 0,
    externalDependenciesReady: externalBlockerCategories.length === 0,
    runtimeActivationReady: runtimeBlockerCategories.length === 0,
    unexpectedBlockersReady: unexpectedBlockerCategories.length === 0,
    sourceBlockerCategories,
    externalBlockerCategories,
    runtimeBlockerCategories,
    unexpectedBlockerCategories,
  };
}

function requiredSecretNamesForSnapshot(snapshot) {
  const runtimeRegistryEnabled =
    snapshot.helmValues?.redisPublisherBridgeRuntimeRegistryEnabled !== false;
  return DEFAULTS.secrets.filter(
    (secretName) =>
      !runtimeRegistryEnabled ||
      secretName !== 'vevyiz-tenants-premium-cell-redis-publisher-acl-fragment',
  );
}

function buildActivationDependencySummary(snapshot) {
  const missingSecretVersions = requiredSecretNamesForSnapshot(snapshot).filter(
    (secretName) => normalizeEnabledVersionCount(snapshot.secretVersions?.[secretName]) <= 0,
  );
  const missingGsaEmails = ['bridge', 'gateway']
    .map((role) => snapshot.redisPublisherGsaEmails?.[role])
    .filter((email) => email && !snapshot.gsaExists?.[email]);
  const pkiKeys = new Set(snapshot.pkiSecretKeys || []);
  const missingPkiKeys = DEFAULTS.pkiKeys.filter((key) => !pkiKeys.has(key));
  const disabledRuntimeFlags = [
    ['redisPublisherBridge.enabled', snapshot.helmValues?.redisPublisherBridgeEnabled],
    ['redisPublisherGateway.enabled', snapshot.helmValues?.redisPublisherGatewayEnabled],
    [
      'redisPublisherGateway.tailscale.enabled',
      snapshot.helmValues?.redisPublisherGatewayTailscaleEnabled,
    ],
  ]
    .filter(([, enabled]) => !enabled)
    .map(([flag]) => flag);
  const secretVersionsReady = missingSecretVersions.length === 0;
  const workloadIdentityReady = missingGsaEmails.length === 0;
  const gatewayPkiReady = missingPkiKeys.length === 0;
  const tailnetProxyRequired = Boolean(
    snapshot.helmValues?.redisPublisherGatewayTailscaleEnabled,
  );
  const tailnetProxyReady = !tailnetProxyRequired || Boolean(snapshot.workloads?.tailnetService?.ready);
  const tailscaleReady = Boolean(
    snapshot.tailscale?.namespaceExists &&
      snapshot.tailscale?.operatorReady &&
      tailnetProxyReady,
  );
  const runtimeFlagsReady = disabledRuntimeFlags.length === 0;

  return {
    secretVersionsReady,
    missingSecretVersions,
    workloadIdentityReady,
    missingGsaEmails,
    gatewayPkiReady,
    missingPkiKeys,
    tailscaleReady,
    runtimeFlagsReady,
    disabledRuntimeFlags,
    externalDependenciesReady:
      secretVersionsReady && workloadIdentityReady && gatewayPkiReady && tailscaleReady,
    runtimeEnableReady: runtimeFlagsReady,
  };
}

function buildTailnetTagPermissionSummary(snapshot) {
  const tailnet = snapshot.workloads?.tailnetService || {};
  const message = String(tailnet.message || '');
  const rejectedRequestedTags = extractRejectedTailscaleTags(message);
  const tagPermissionRejected =
    rejectedRequestedTags.length > 0 && /invalid or not permitted/iu.test(message);
  const configuredServiceTag = String(
    snapshot.helmValues?.redisPublisherGatewayTailscaleServiceTag || '',
  ).trim();

  return {
    required: Boolean(snapshot.helmValues?.redisPublisherGatewayTailscaleEnabled),
    ready: Boolean(tailnet.ready),
    configuredServiceTag: configuredServiceTag || null,
    conditionStatus: tailnet.conditionStatus || null,
    reason: tailnet.reason || null,
    ingressCount: tailnet.ingressCount || 0,
    tagPermissionRejected,
    rejectedRequestedTags,
    operatorNamespaceReady: Boolean(snapshot.tailscale?.namespaceExists),
    operatorDeploymentReady: Boolean(snapshot.tailscale?.operatorReady),
    nextAction: tagPermissionRejected
      ? `Permit the Kubernetes Tailscale operator OAuth client to create devices with ${rejectedRequestedTags.join(', ')}.`
      : null,
  };
}

function buildActivationPlanSummary(activationPlan) {
  const steps = activationPlan.steps || [];
  const blocked = steps.filter((step) => step.status === 'blocked');
  return {
    totalSteps: steps.length,
    readySteps: steps.filter((step) => step.status === 'ready').length,
    blockedSteps: blocked.length,
    firstBlockedStep: blocked[0]?.name || null,
    finalStep: steps.at(-1)?.name || null,
    liveActivationPlanReady: blocked.length === 0,
  };
}

function buildActivationSafetySummary(activationPlan) {
  const steps = activationPlan.steps || [];
  const dryRunStep = steps.find(
    (step) => step.name === 'server-side dry run Redis publisher Helm runtime',
  );
  const activationStep = steps.find((step) => step.name === 'enable Redis publisher Helm runtime');
  const canaryStep = steps.find(
    (step) => step.name === 'record Redis publisher tenant isolation canaries',
  );
  const rollbackPlan = activationPlan.rollbackPlan || {};

  return {
    nonMutatingUntilHelmActivation: activationPlan.mode === 'non-mutating-until-helm-activation',
    serverSideDryRunRequired: /--dry-run=server/u.test(dryRunStep?.command || ''),
    dryRunHidesSecrets: /--hide-secret/u.test(dryRunStep?.command || ''),
    atomicActivationRequired: /--atomic --wait --timeout 10m/u.test(activationStep?.command || ''),
    rollbackPlanAvailable:
      rollbackPlan.mode === 'post-activation-fail-closed' &&
      /redisPublisherBridge\.enabled=false/u.test(rollbackPlan.command || '') &&
      /redisPublisherGateway\.enabled=false/u.test(rollbackPlan.command || '') &&
      /redisPublisherGateway\.tailscale\.enabled=false/u.test(rollbackPlan.command || '') &&
      /--atomic --wait --timeout 10m/u.test(rollbackPlan.command || ''),
    rollbackVerificationRequired: /--report-only/u.test(rollbackPlan.verificationCommand || ''),
    tenantIsolationCanariesRequired: /tenant isolation canaries/u.test(canaryStep?.name || ''),
    vendorCredentialReleaseGuarded: /do not share vendor credentials/i.test(
      rollbackPlan.guard || '',
    ),
  };
}

const BASE_VENDOR_CREDENTIAL_RELEASE_EVIDENCE = [
  'strict activation preflight passes without report-only',
  'Redis publisher runtime workloads converged',
  'tenant isolation canaries recorded',
  'vendor credential release guard acknowledged',
];

const REQUIRED_VENDOR_CREDENTIAL_RELEASE_EVIDENCE = [
  'strict activation preflight passes without report-only',
  'Redis publisher runtime workloads converged',
  'external Tailnet Redis connectivity proof recorded',
  'tenant isolation canaries recorded',
  'external publisher load proof recorded for high-rate occupancy path',
  'vendor credential release guard acknowledged',
];

const EXTERNAL_CONNECTIVITY_PROOF_REQUIREMENT =
  'normal Tailnet client must prove Redis PING through the handoff rediss URL, Redis CA bundle, Tailnet hostname, and port before live vendor release';
const EXTERNAL_LOAD_PROOF_REQUIREMENT =
  'high-rate occupancy or per-millisecond telemetry must have external publisher path load proof before vendor credential release';

const REQUIRED_TENANT_ISOLATION_CANARIES = [
  {
    id: 'kgf-valid-lnpr-write',
    name: 'KGF valid LNPR write',
    evidence: 'tenant:kgf-studio:analytics:lnpr accepted and visible only to KGF',
  },
  {
    id: 'pukalakkatt-valid-occupancy-write',
    name: 'Pukalakkatt valid occupancy write',
    evidence: 'tenant:pukalakkatt-builders:img:stream accepted and visible only to Pukalakkatt',
  },
  {
    id: 'wrong-tenant-redis-acl-denial',
    name: 'wrong-tenant Redis ACL denial',
    evidence: 'KGF credentials cannot write tenant:pukalakkatt-builders:*',
  },
  {
    id: 'raw-stream-redis-acl-denial',
    name: 'raw stream Redis ACL denial',
    evidence: 'publisher credentials cannot write raw analytics:* or img:stream keys',
  },
  {
    id: 'bridge-payload-tenant-rejection',
    name: 'bridge payload tenant rejection',
    evidence: 'bridge rejects payload tenant mismatch before internal stream forwarding',
  },
  {
    id: 'dashboard-api-tenant-visibility-proof',
    name: 'dashboard/API tenant visibility proof',
    evidence: 'dashboard/API surfaces each tenant only its own Redis-origin data',
  },
];

const REDACTED_UNSAFE_CANARY_EVIDENCE_REF = '[redacted unsafe evidence reference]';

function buildVendorCredentialReleaseSummary(
  readinessSummary,
  activationPlanSummary,
  activationSafetySummary,
  externalConnectivityProofSummary,
  tenantIsolationCanarySummary,
  externalLoadProofSummary,
) {
  const safetyControlsReady = Object.values(activationSafetySummary).every(Boolean);
  const loadProofGateVisible =
    tenantIsolationCanarySummary.credentialReleaseAllowedAfterCanaries ||
    externalLoadProofSummary.evidenceReady ||
    externalLoadProofSummary.unsafeEvidenceRef ||
    externalLoadProofSummary.inputErrors.length > 0;
  const blockedReasons = [];
  if (!readinessSummary.liveActivationReady) {
    blockedReasons.push('live activation preflight has failed or pending checks');
  }
  if (!activationPlanSummary.liveActivationPlanReady) {
    blockedReasons.push('activation plan still has blocked steps');
  }
  if (!safetyControlsReady) {
    blockedReasons.push('activation safety controls are incomplete');
  }
  if (tenantIsolationCanarySummary.unknownEvidenceRefs.length > 0) {
    blockedReasons.push('tenant isolation canary evidence references contain unknown canary ids');
  } else if (tenantIsolationCanarySummary.canaryEvidenceInputErrors.length > 0) {
    blockedReasons.push('tenant isolation canary evidence input is invalid');
  } else if (!tenantIsolationCanarySummary.credentialReleaseAllowedAfterCanaries) {
    blockedReasons.push('tenant isolation canary evidence references are missing or unsafe');
  }
  if (!externalConnectivityProofSummary.evidenceReady) {
    blockedReasons.push('external Tailnet Redis connectivity proof is missing, failed, or unsafe');
  }
  if (loadProofGateVisible && !externalLoadProofSummary.evidenceReady) {
    blockedReasons.push('external publisher load proof evidence reference is missing or unsafe');
  }
  const releaseReady =
    readinessSummary.liveActivationReady &&
    activationPlanSummary.liveActivationPlanReady &&
    safetyControlsReady &&
    externalConnectivityProofSummary.evidenceReady &&
    tenantIsolationCanarySummary.credentialReleaseAllowedAfterCanaries &&
    externalLoadProofSummary.evidenceReady;

  const summary = {
    preflightReady:
      readinessSummary.liveActivationReady &&
      activationPlanSummary.liveActivationPlanReady &&
      safetyControlsReady,
    canaryEvidenceReady: tenantIsolationCanarySummary.credentialReleaseAllowedAfterCanaries,
    status: releaseReady ? 'release-ready' : 'blocked',
    blockingCategories: [...readinessSummary.blockerCategories],
    blockedReasons,
    requiredEvidenceBeforeRelease: loadProofGateVisible
      ? [...REQUIRED_VENDOR_CREDENTIAL_RELEASE_EVIDENCE]
      : [...BASE_VENDOR_CREDENTIAL_RELEASE_EVIDENCE],
  };
  if (!externalConnectivityProofSummary.evidenceReady) {
    summary.externalConnectivityProofReady = false;
  }
  if (loadProofGateVisible) {
    summary.externalLoadProofReady = externalLoadProofSummary.evidenceReady;
  }
  return summary;
}

function hasUnsafeEvidenceShape(value) {
  const ref = String(value || '').trim();
  if (!ref) return false;
  if (/%(?![0-9a-f]{2})/iu.test(ref)) return true;
  return percentDecodedEvidenceRefVariants(ref).some(hasUnsafeCanaryEvidenceRefShape);
}

export function isSafeConnectivityArtifactRef(artifact) {
  const normalized = String(artifact || '').trim().replace(/\\/gu, '/');
  if (!normalized || hasUnsafeEvidenceShape(normalized)) return false;
  if (/^(evidence|https|gs|jira|linear):\/\//iu.test(normalized)) return true;
  if (/^[A-Z][A-Z0-9]+-\d+$/u.test(normalized)) return true;
  return /^artifacts\/redis-publisher\/[^?#\s]+\.json$/u.test(normalized);
}

function buildExternalConnectivityProofSummary(proof, inputErrors = []) {
  const artifact = String(proof?.artifact || '').trim() || null;
  const status = String(proof?.status || '').trim();
  const unsafeArtifact = Boolean(artifact && !isSafeConnectivityArtifactRef(artifact));
  const evidenceReady =
    status === 'passed' && Boolean(artifact) && !unsafeArtifact && inputErrors.length === 0;
  return {
    status:
      inputErrors.length > 0
        ? 'invalid'
        : evidenceReady
          ? 'recorded'
          : unsafeArtifact
            ? 'unsafe'
            : status === 'failed'
              ? 'failed'
              : 'missing',
    artifact: unsafeArtifact ? REDACTED_UNSAFE_CANARY_EVIDENCE_REF : artifact,
    evidenceReady,
    unsafeArtifact,
    inputErrors: [...inputErrors],
    requirement: EXTERNAL_CONNECTIVITY_PROOF_REQUIREMENT,
  };
}

function buildExternalLoadProofSummary(evidenceRef, inputErrors = []) {
  const normalizedEvidenceRef = String(evidenceRef || '').trim() || null;
  const unsafeEvidenceRef = Boolean(
    normalizedEvidenceRef && !isSafeCanaryEvidenceRef(normalizedEvidenceRef),
  );
  const evidenceReady =
    Boolean(normalizedEvidenceRef) && !unsafeEvidenceRef && inputErrors.length === 0;
  return {
    status:
      inputErrors.length > 0
        ? 'invalid'
        : evidenceReady
          ? 'recorded'
          : unsafeEvidenceRef
            ? 'unsafe'
            : 'missing',
    evidenceRef: unsafeEvidenceRef ? REDACTED_UNSAFE_CANARY_EVIDENCE_REF : normalizedEvidenceRef,
    evidenceReady,
    unsafeEvidenceRef,
    inputErrors: [...inputErrors],
    requirement: EXTERNAL_LOAD_PROOF_REQUIREMENT,
  };
}

function buildTenantIsolationCanarySummary(
  activationPlan,
  evidenceRefs = {},
  canaryEvidenceInputErrors = [],
  tenantIsolationCanaryRequirements = null,
) {
  const canaryStep = (activationPlan.steps || []).find(
    (step) => step.name === 'record Redis publisher tenant isolation canaries',
  );
  const blockedBy = canaryStep?.blockedBy || [];
  const readyToRecord = blockedBy.length === 0 && canaryStep?.status === 'ready';
  const requirementSource =
    Array.isArray(tenantIsolationCanaryRequirements) && tenantIsolationCanaryRequirements.length > 0
      ? tenantIsolationCanaryRequirements
      : REQUIRED_TENANT_ISOLATION_CANARIES;
  const requiredCanaryIds = new Set(requirementSource.map((canary) => canary.id));
  const unknownEvidenceRefs = Object.keys(evidenceRefs)
    .map((id) => String(id).trim())
    .filter((id) => id && !requiredCanaryIds.has(id));
  const requiredCanaries = requirementSource.map((canary) => {
    const evidenceRef = String(evidenceRefs[canary.id] || '').trim() || null;
    const unsafeEvidenceRef = Boolean(evidenceRef && !isSafeCanaryEvidenceRef(evidenceRef));
    return {
      ...canary,
      evidenceRef: unsafeEvidenceRef ? REDACTED_UNSAFE_CANARY_EVIDENCE_REF : evidenceRef,
      recorded: Boolean(evidenceRef && !unsafeEvidenceRef),
      unsafeEvidenceRef,
    };
  });
  const missingEvidence = requiredCanaries
    .filter((canary) => !canary.recorded)
    .map((canary) => canary.id);
  const unsafeEvidenceRefs = requiredCanaries
    .filter((canary) => canary.unsafeEvidenceRef)
    .map((canary) => canary.id);
  const evidenceReady =
    missingEvidence.length === 0 &&
    unknownEvidenceRefs.length === 0 &&
    canaryEvidenceInputErrors.length === 0;

  return {
    status: readyToRecord ? (evidenceReady ? 'recorded' : 'ready-to-record') : 'blocked',
    blockedBy,
    evidenceReady,
    missingEvidence,
    unsafeEvidenceRefs,
    unknownEvidenceRefs,
    canaryEvidenceInputErrors,
    requiredCanaries,
    requirementSource: requirementSource === REQUIRED_TENANT_ISOLATION_CANARIES ? 'default' : 'evidence-file',
    credentialReleaseAllowedAfterCanaries: readyToRecord && evidenceReady,
  };
}

function buildTargetSummary(snapshot) {
  const target = snapshot.target || {};
  return {
    checkedAtUtc: snapshot.checkedAtUtc || null,
    namespace: target.namespace || DEFAULTS.namespace,
    release: target.release || DEFAULTS.release,
    project: target.project || DEFAULTS.project,
    chart: target.chart || DEFAULTS.chart,
    values: Array.isArray(target.values) ? [...target.values] : [...DEFAULTS.values],
    tenantTfvars: target.tenantTfvars || snapshot.terraformSource?.path || DEFAULTS.tenantTfvars,
  };
}

export function evaluateSnapshot(snapshot) {
  const checks = [];
  const pending = [];
  const sourcePath = snapshot.terraformSource?.path || DEFAULTS.tenantTfvars;
  const workloadServiceAccounts = new Set(snapshot.terraformSource?.workloadServiceAccounts || []);
  const sourceSecretNames = new Set(snapshot.terraformSource?.secretNames || []);
  const secretAccessBindings = snapshot.terraformSource?.secretAccessBindings || {};

  const missingWorkloadServiceAccounts = DEFAULTS.redisPublisherWorkloadServiceAccounts.filter(
    (account) => !workloadServiceAccounts.has(account),
  );
  addCheck(
    checks,
    missingWorkloadServiceAccounts.length === 0,
    'Terraform source declares Redis publisher workload identities',
    missingWorkloadServiceAccounts.length === 0
      ? `path=${sourcePath}`
      : `path=${sourcePath} missing=${missingWorkloadServiceAccounts.join(',')}`,
  );

  const missingSecretNames = DEFAULTS.secrets.filter(
    (secretName) => !sourceSecretNames.has(secretName),
  );
  addCheck(
    checks,
    missingSecretNames.length === 0,
    'Terraform source declares Redis publisher secret shells',
    missingSecretNames.length === 0
      ? `path=${sourcePath}`
      : `path=${sourcePath} missing=${missingSecretNames.join(',')}`,
  );

  const missingAccessBindings = [];
  for (const [secretName, requiredAccounts] of Object.entries(
    DEFAULTS.redisPublisherSecretAccessBindings,
  )) {
    const actualAccounts = new Set(secretAccessBindings[secretName] || []);
    for (const account of requiredAccounts) {
      if (!actualAccounts.has(account)) missingAccessBindings.push(`${secretName}->${account}`);
    }
  }
  addCheck(
    checks,
    missingAccessBindings.length === 0,
    'Terraform source grants Redis publisher secret access',
    missingAccessBindings.length === 0
      ? `path=${sourcePath}`
      : `path=${sourcePath} missing=${missingAccessBindings.join(',')}`,
  );

  addCheck(
    checks,
    /STATUS:\s+deployed/iu.test(snapshot.helmStatusText || ''),
    'helm release deployed',
    'Helm release status must be deployed.',
  );
  addCheck(
    checks,
    hasDigestPinned(snapshot.helmValues?.bridgeImage),
    'redis-publisher-bridge image digest pinned',
    `image=${snapshot.helmValues?.bridgeImage || '<missing>'}`,
  );
  addCheck(
    checks,
    hasDigestPinned(snapshot.helmValues?.gatewayImage),
    'redis-publisher-gateway image digest pinned',
    `image=${snapshot.helmValues?.gatewayImage || '<missing>'}`,
  );

  const runtimeRegistryEnabled =
    snapshot.helmValues?.redisPublisherBridgeRuntimeRegistryEnabled !== false;
  addCheck(
    checks,
    runtimeRegistryEnabled,
    'redis publisher bridge runtime registry enabled',
    'redisPublisherBridge.runtimeRegistry.enabled must not be false for production activation.',
  );
  const requiredSecrets = DEFAULTS.secrets.filter(
    (secretName) =>
      !runtimeRegistryEnabled ||
      secretName !== 'vevyiz-tenants-premium-cell-redis-publisher-acl-fragment',
  );
  for (const secretName of requiredSecrets) {
    const enabledCount = normalizeEnabledVersionCount(snapshot.secretVersions?.[secretName]);
    addCheck(
      checks,
      enabledCount > 0,
      `${secretName} has enabled version`,
      `enabledVersions=${enabledCount}`,
    );
  }

  const gsaPairs = [
    ['bridge', snapshot.redisPublisherGsaEmails?.bridge],
    ['gateway', snapshot.redisPublisherGsaEmails?.gateway],
  ];
  for (const [role, email] of gsaPairs) {
    addCheck(
      checks,
      Boolean(email),
      `redis publisher ${role} GSA rendered`,
      email ? `email=${email}` : 'Helm render must include Workload Identity GSA annotation.',
    );
    if (email) {
      addCheck(
        checks,
        Boolean(snapshot.gsaExists?.[email]),
        `${email} exists`,
        'Google service account must exist before Helm activation.',
      );
    }
  }

  const networkPolicies = snapshot.networkPolicies || {};
  addCheck(
    checks,
    Boolean(networkPolicies.bridgePolicyRendered && networkPolicies.bridgeEgressConstrained),
    'redis publisher bridge NetworkPolicy egress constrained',
    'Rendered bridge NetworkPolicy must allow only DNS, topology-service, redis-publisher-gateway, and tenant Redis egress.',
  );
  addCheck(
    checks,
    Boolean(networkPolicies.gatewayPolicyRendered && networkPolicies.gatewayEgressDenied),
    'redis publisher gateway NetworkPolicy egress denied',
    'Rendered gateway NetworkPolicy must select Egress and deny all pod egress.',
  );

  const secretProviders = snapshot.secretProviders || {};
  addCheck(
    checks,
    Boolean(
      secretProviders.bridgeProviderRendered &&
        secretProviders.bridgeRuntimeRegistrySecretPathsReady &&
        secretProviders.bridgeStaticAclFragmentOmitted,
    ),
    'redis publisher bridge SecretProviderClass runtime secrets ready',
    'Rendered bridge SecretProviderClass must mount gateway URL, topology Redis URL, analytics Redis URL, and internal token, without static ACL fragment in runtime-registry mode.',
  );
  addCheck(
    checks,
    Boolean(secretProviders.gatewayProviderRendered && secretProviders.gatewaySecretPathsReady),
    'redis publisher gateway SecretProviderClass admin secret ready',
    'Rendered gateway SecretProviderClass must mount the gateway admin password secret.',
  );

  const serviceExposure = snapshot.serviceExposure || {};
  addCheck(
    checks,
    Boolean(serviceExposure.gatewayServiceRendered && serviceExposure.gatewayServiceInternalOnly),
    'redis publisher gateway internal service ready',
    'Rendered gateway Service must stay ClusterIP-only on TCP 6379 and select only redis-publisher-gateway pods.',
  );
  addCheck(
    checks,
    Boolean(
      serviceExposure.tailnetServiceRendered &&
        serviceExposure.tailnetServiceTailscaleLoadBalancer &&
        serviceExposure.tailnetServiceMetadataReady,
    ),
    'redis publisher gateway tailnet service ready',
    'Rendered tailnet Service must use the Tailscale LoadBalancer class, disable node ports, and carry hostname/tag/proxy-group metadata.',
  );

  const workloadSecurity = snapshot.workloadSecurity || {};
  addCheck(
    checks,
    Boolean(
      workloadSecurity.bridgeDeploymentRendered &&
        workloadSecurity.bridgePodSecurityReady &&
        workloadSecurity.bridgeContainerSecurityReady,
    ),
    'redis publisher bridge workload security ready',
    'Rendered bridge Deployment must disable token automount, run as non-root with RuntimeDefault seccomp, drop all capabilities, disable privilege escalation, and use a read-only root filesystem.',
  );
  addCheck(
    checks,
    Boolean(
      workloadSecurity.gatewayStatefulSetRendered &&
        workloadSecurity.gatewayPodSecurityReady &&
        workloadSecurity.gatewayContainerSecurityReady,
    ),
    'redis publisher gateway workload security ready',
    'Rendered gateway StatefulSet must disable token automount, use RuntimeDefault seccomp, drop all capabilities, and disable privilege escalation.',
  );

  const runtimeConfig = snapshot.runtimeConfig || {};
  addCheck(
    checks,
    Boolean(runtimeConfig.bridgeRuntimeFileEnvReady),
    'redis publisher bridge runtime file env ready',
    'Rendered bridge Deployment must read gateway URL, Redis URLs, internal token, and CA bundle from mounted file paths.',
  );
  addCheck(
    checks,
    Boolean(runtimeConfig.gatewaySecretFileEnvReady),
    'redis publisher gateway secret file env ready',
    'Rendered gateway StatefulSet must read the Redis requirepass value from the mounted admin password file.',
  );
  addCheck(
    checks,
    Boolean(runtimeConfig.gatewayTlsOnlyRedisConfigReady),
    'redis publisher gateway TLS redis config ready',
    'Rendered gateway Redis command must disable plaintext Redis and use internal HTTP PKI TLS files.',
  );
  addCheck(
    checks,
    Boolean(runtimeConfig.gatewayPkiMountsReady),
    'redis publisher gateway PKI mounts ready',
    'Rendered gateway StatefulSet must mount internal-http-pki and Secret Manager CSI volumes read-only.',
  );

  const pkiKeys = new Set(snapshot.pkiSecretKeys || []);
  for (const key of DEFAULTS.pkiKeys) {
    addCheck(
      checks,
      pkiKeys.has(key),
      `${DEFAULTS.pkiSecretName} ${key}`,
      `${DEFAULTS.pkiSecretName} must contain ${key}.`,
    );
  }

  addCheck(
    checks,
    Boolean(snapshot.tailscale?.namespaceExists),
    'tailscale namespace exists',
    'Tailscale operator namespace must exist.',
  );
  addCheck(
    checks,
    Boolean(snapshot.tailscale?.operatorReady),
    'tailscale operator ready',
    'Tailscale operator deployment must be ready.',
  );

  const bridgeEnabled = Boolean(snapshot.helmValues?.redisPublisherBridgeEnabled);
  const gatewayEnabled = Boolean(snapshot.helmValues?.redisPublisherGatewayEnabled);
  const tailnetEnabled = Boolean(snapshot.helmValues?.redisPublisherGatewayTailscaleEnabled);
  addCheck(
    checks,
    bridgeEnabled,
    'redis publisher bridge enabled',
    'redisPublisherBridge.enabled must be true for activation.',
  );
  addCheck(
    checks,
    gatewayEnabled,
    'redis publisher gateway enabled',
    'redisPublisherGateway.enabled must be true for activation.',
  );
  addCheck(
    checks,
    tailnetEnabled,
    'redis publisher gateway tailnet enabled',
    'redisPublisherGateway.tailscale.enabled must be true for vendor Redis access.',
  );

  if (!bridgeEnabled || !gatewayEnabled || !tailnetEnabled) {
    pending.push({
      name: 'Redis publisher runtime activation',
      detail:
        'Runtime is intentionally disabled. Do not enable until secrets, GSAs, PKI, and approved Terraform/Helm activation are complete.',
    });
  } else {
    const bridge = snapshot.workloads?.deployments?.['redis-publisher-bridge'] || {};
    const gateway = snapshot.workloads?.statefulsets?.['redis-publisher-gateway'] || {};
    addCheck(
      checks,
      workloadReady(bridge),
      'redis-publisher-bridge deployment ready',
      `desired=${bridge.desired || 0} ready=${bridge.ready || 0} available=${bridge.available || 0}`,
    );
    addCheck(
      checks,
      workloadReady(gateway),
      'redis-publisher-gateway statefulset ready',
      `desired=${gateway.desired || 0} ready=${gateway.ready || 0} available=${
        gateway.available || 0
      }`,
    );
    for (const serviceName of ['redis-publisher-gateway', 'redis-publisher-gateway-tailnet']) {
      addCheck(
        checks,
        Boolean(snapshot.workloads?.services?.[serviceName]),
        `${serviceName} service exists`,
        `${serviceName} service must exist.`,
      );
    }
    const tailnet = snapshot.workloads?.tailnetService || {};
    addCheck(
      checks,
      Boolean(tailnet.ready),
      'redis-publisher-gateway-tailnet Tailscale proxy ready',
      `status=${tailnet.conditionStatus || '<missing>'} reason=${
        tailnet.reason || '<missing>'
      } ingress=${tailnet.ingressCount || 0} message=${tailnet.message || '<none>'}`,
    );
  }

  const failed = checks.filter((check) => !check.ok);
  const blockers = buildBlockers(failed, pending);
  const readinessSummary = buildReadinessSummary(checks, failed, pending, blockers);
  const blockerResolutionSummary = buildBlockerResolutionSummary(blockers);
  const readinessPhaseSummary = buildReadinessPhaseSummary(blockers);
  const activationDependencySummary = buildActivationDependencySummary(snapshot);
  const tailnetTagPermissionSummary = buildTailnetTagPermissionSummary(snapshot);
  const targetSummary = buildTargetSummary(snapshot);
  const activationPlan = buildActivationPlan(snapshot, failed);
  const activationPlanSummary = buildActivationPlanSummary(activationPlan);
  const activationSafetySummary = buildActivationSafetySummary(activationPlan);
  const externalConnectivityProofSummary = buildExternalConnectivityProofSummary(
    snapshot.externalConnectivityProof,
    snapshot.externalConnectivityProofInputErrors || [],
  );
  const tenantIsolationCanarySummary = buildTenantIsolationCanarySummary(
    activationPlan,
    snapshot.tenantIsolationCanaryEvidenceRefs,
    snapshot.tenantIsolationCanaryEvidenceInputErrors || [],
    snapshot.tenantIsolationCanaryRequirements,
  );
  const externalLoadProofSummary = buildExternalLoadProofSummary(
    snapshot.externalLoadProofEvidenceRef,
    snapshot.externalLoadProofInputErrors || [],
  );
  const vendorCredentialReleaseSummary = buildVendorCredentialReleaseSummary(
    readinessSummary,
    activationPlanSummary,
    activationSafetySummary,
    externalConnectivityProofSummary,
    tenantIsolationCanarySummary,
    externalLoadProofSummary,
  );
  return {
    ok: failed.length === 0,
    checks,
    failed,
    pending,
    blockers,
    targetSummary,
    readinessSummary,
    blockerResolutionSummary,
    readinessPhaseSummary,
    activationDependencySummary,
    tailnetTagPermissionSummary,
    activationPlan,
    activationPlanSummary,
    activationSafetySummary,
    externalConnectivityProofSummary,
    tenantIsolationCanarySummary,
    externalLoadProofSummary,
    vendorCredentialReleaseSummary,
  };
}

export function formatHumanResult(result) {
  const lines = [];
  lines.push(
    `SUMMARY checks=${result.readinessSummary.passedChecks}/${result.readinessSummary.totalChecks} passPercent=${result.readinessSummary.passPercent} blockers=${result.readinessSummary.blockerCategories.join(',') || 'none'} pending=${result.readinessSummary.pendingCount}`,
  );
  lines.push(
    `RESOLUTION blockers=${result.blockerResolutionSummary.totalBlockerCategories} first=${result.blockerResolutionSummary.firstBlockerCategory || 'none'}`,
  );
  lines.push(
    `PHASES source=${result.readinessPhaseSummary.sourceEvidenceReady ? 'ready' : 'blocked'} external=${result.readinessPhaseSummary.externalDependenciesReady ? 'ready' : 'blocked'} runtime=${result.readinessPhaseSummary.runtimeActivationReady ? 'ready' : 'blocked'} unexpected=${result.readinessPhaseSummary.unexpectedBlockersReady ? 'ready' : 'blocked'}`,
  );
  lines.push(
    `DEPENDENCIES secrets=${result.activationDependencySummary.secretVersionsReady ? 'ready' : `missing:${result.activationDependencySummary.missingSecretVersions.length}`} gsa=${result.activationDependencySummary.workloadIdentityReady ? 'ready' : `missing:${result.activationDependencySummary.missingGsaEmails.length}`} pki=${result.activationDependencySummary.gatewayPkiReady ? 'ready' : `missing:${result.activationDependencySummary.missingPkiKeys.length}`} tailscale=${result.activationDependencySummary.tailscaleReady ? 'ready' : 'blocked'} runtimeFlags=${result.activationDependencySummary.runtimeFlagsReady ? 'ready' : `disabled:${result.activationDependencySummary.disabledRuntimeFlags.length}`}`,
  );
  lines.push(
    `TAILNET_TAG required=${result.tailnetTagPermissionSummary.required ? 'true' : 'false'} ready=${result.tailnetTagPermissionSummary.ready ? 'true' : 'false'} configured=${result.tailnetTagPermissionSummary.configuredServiceTag || 'none'} rejected=${result.tailnetTagPermissionSummary.rejectedRequestedTags.join(',') || 'none'} permissionRejected=${result.tailnetTagPermissionSummary.tagPermissionRejected ? 'true' : 'false'}`,
  );
  lines.push(
    `TARGET project=${result.targetSummary.project} namespace=${result.targetSummary.namespace} release=${result.targetSummary.release} tenantTfvars=${result.targetSummary.tenantTfvars}`,
  );
  lines.push(
    `PLAN_SUMMARY steps=${result.activationPlanSummary.readySteps}/${result.activationPlanSummary.totalSteps} blocked=${result.activationPlanSummary.blockedSteps} firstBlocked=${result.activationPlanSummary.firstBlockedStep || 'none'} final=${result.activationPlanSummary.finalStep || 'none'}`,
  );
  lines.push(
    `SAFETY dryRun=${result.activationSafetySummary.serverSideDryRunRequired ? 'ready' : 'missing'} hideSecrets=${result.activationSafetySummary.dryRunHidesSecrets ? 'ready' : 'missing'} atomic=${result.activationSafetySummary.atomicActivationRequired ? 'ready' : 'missing'} rollback=${result.activationSafetySummary.rollbackPlanAvailable ? 'ready' : 'missing'} canary=${result.activationSafetySummary.tenantIsolationCanariesRequired ? 'ready' : 'missing'}`,
  );
  lines.push(
    `CANARIES status=${result.tenantIsolationCanarySummary.status} required=${result.tenantIsolationCanarySummary.requiredCanaries.length} blockedBy=${result.tenantIsolationCanarySummary.blockedBy.length} missing=${result.tenantIsolationCanarySummary.missingEvidence.length} unsafe=${result.tenantIsolationCanarySummary.unsafeEvidenceRefs.length} unknown=${result.tenantIsolationCanarySummary.unknownEvidenceRefs.length} inputErrors=${result.tenantIsolationCanarySummary.canaryEvidenceInputErrors.length}`,
  );
  lines.push(
    `CONNECTIVITY status=${result.externalConnectivityProofSummary.status} ready=${result.externalConnectivityProofSummary.evidenceReady ? 'true' : 'false'} unsafe=${result.externalConnectivityProofSummary.unsafeArtifact ? 'true' : 'false'} inputErrors=${result.externalConnectivityProofSummary.inputErrors.length}`,
  );
  lines.push(
    `LOAD_PROOF status=${result.externalLoadProofSummary.status} ready=${result.externalLoadProofSummary.evidenceReady ? 'true' : 'false'} unsafe=${result.externalLoadProofSummary.unsafeEvidenceRef ? 'true' : 'false'} inputErrors=${result.externalLoadProofSummary.inputErrors.length}`,
  );
  if (result.tenantIsolationCanarySummary.missingEvidence.length > 0) {
    lines.push(
      `CANARY_MISSING missingEvidence=${result.tenantIsolationCanarySummary.missingEvidence.join(',')}`,
    );
  }
  if (result.tenantIsolationCanarySummary.unsafeEvidenceRefs.length > 0) {
    lines.push(
      `CANARY_UNSAFE unsafeEvidenceRefs=${result.tenantIsolationCanarySummary.unsafeEvidenceRefs.join(',')}`,
    );
  }
  if (result.tenantIsolationCanarySummary.unknownEvidenceRefs.length > 0) {
    lines.push(
      `CANARY_UNKNOWN unknownEvidenceRefs=${result.tenantIsolationCanarySummary.unknownEvidenceRefs.join(',')}`,
    );
  }
  if (result.tenantIsolationCanarySummary.canaryEvidenceInputErrors.length > 0) {
    lines.push(
      `CANARY_INPUT_ERROR canaryEvidenceInputErrors=${result.tenantIsolationCanarySummary.canaryEvidenceInputErrors.join('; ')}`,
    );
  }
  lines.push(
    `CREDENTIAL_RELEASE preflight=${result.vendorCredentialReleaseSummary.status} blockers=${result.vendorCredentialReleaseSummary.blockingCategories.join(',') || 'none'} requiredEvidence=${result.vendorCredentialReleaseSummary.requiredEvidenceBeforeRelease.join('; ')}`,
  );
  for (const check of result.checks) {
    lines.push(`${check.ok ? 'PASS' : 'FAIL'} ${check.name} - ${check.detail}`);
  }
  for (const item of result.pending) {
    lines.push(`PENDING ${item.name} - ${item.detail}`);
  }
  for (const blocker of result.blockers) {
    lines.push(
      `BLOCKER ${blocker.category} - ${blocker.items.join('; ')}; next=${blocker.nextAction}`,
    );
  }
  for (const step of result.activationPlan.steps) {
    const blockedBy = step.blockedBy?.length ? `; blockedBy=${step.blockedBy.join('; ')}` : '';
    lines.push(`PLAN ${step.status} ${step.name} - ${step.command}${blockedBy}`);
  }
  if (result.activationPlan.rollbackPlan) {
    lines.push(
      `ROLLBACK ${result.activationPlan.rollbackPlan.mode} - ${result.activationPlan.rollbackPlan.command}; verify=${result.activationPlan.rollbackPlan.verificationCommand}`,
    );
  }
  return lines;
}

function printResult(result, options) {
  const payload = {
    suite: 'redis-publisher-activation-preflight',
    ok: result.ok,
    checks: result.checks,
    blockers: result.blockers,
    pending: result.pending,
    targetSummary: result.targetSummary,
    readinessSummary: result.readinessSummary,
    blockerResolutionSummary: result.blockerResolutionSummary,
    readinessPhaseSummary: result.readinessPhaseSummary,
    activationDependencySummary: result.activationDependencySummary,
    tailnetTagPermissionSummary: result.tailnetTagPermissionSummary,
    activationPlan: result.activationPlan,
    activationPlanSummary: result.activationPlanSummary,
    activationSafetySummary: result.activationSafetySummary,
    tenantIsolationCanarySummary: result.tenantIsolationCanarySummary,
    externalLoadProofSummary: result.externalLoadProofSummary,
    vendorCredentialReleaseSummary: result.vendorCredentialReleaseSummary,
  };
  if (options.json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  console.log(formatHumanResult(result).join('\n'));
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const snapshot = await collectLiveSnapshot(options);
  const result = evaluateSnapshot(snapshot);
  printResult(result, options);
  if (!result.ok && !options.reportOnly) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`redis-publisher-activation-preflight FAILED: ${error.message}`);
    process.exit(1);
  });
}
