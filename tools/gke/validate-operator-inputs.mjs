#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = path.resolve(__dirname, '..', '..');

export const REQUIRED_FIELDS = [
  ['schemaVersion', 'schema version'],
  ['environment.environmentName', 'environment name'],
  ['environment.tenantProfile', 'tenant profile'],
  ['gcp.projectId', 'GCP project ID'],
  ['gcp.region', 'GCP region'],
  ['gke.clusterName', 'GKE cluster name'],
  ['artifactRegistry.location', 'Artifact Registry location'],
  ['artifactRegistry.repository', 'Artifact Registry repository'],
  ['imageRelease.tagPolicy', 'image tag policy'],
  ['imageRelease.signingMode', 'signing mode'],
  ['imageRelease.sbomMode', 'SBOM mode'],
  ['imageRelease.provenanceMode', 'provenance mode'],
  ['dns.managedZone', 'DNS managed zone'],
  ['dns.appHostname', 'app hostname'],
  ['dns.idpHostname', 'IdP hostname'],
  ['dns.machineIngressHostname', 'machine ingress hostname'],
  ['secretManager.secretPathConvention', 'Secret Manager path convention'],
  ['wif.gsaNamingConvention', 'WIF GSA naming convention'],
  ['dataPlane.cloudSql.keycloakInstance', 'Cloud SQL Keycloak instance placeholder'],
  ['dataPlane.cloudSql.forensicsInstance', 'Cloud SQL forensics instance placeholder'],
  ['dataPlane.mongo.provider', 'Mongo provider'],
  ['dataPlane.mongo.uriSource', 'Mongo URI source placeholder'],
  ['dataPlane.redis.instance', 'Redis instance placeholder'],
  ['dataPlane.gcs.alertsBucket', 'GCS alerts bucket placeholder'],
  ['dataPlane.gcs.watchlistBucket', 'GCS watchlist bucket placeholder'],
  ['dataPlane.gcs.recordingsBucket', 'GCS recordings bucket placeholder'],
  ['dataPlane.gcs.reportsBucket', 'GCS reports bucket placeholder'],
  ['dataPlane.gcs.forensicsBucket', 'GCS forensics bucket placeholder'],
  ['dataPlane.gcs.veleroBucket', 'GCS Velero bucket placeholder'],
  ['ingress.certManagerIssuerMode', 'cert-manager issuer mode'],
  ['ingress.gatewayMode', 'ingress/Gateway mode'],
  ['media.turnEdgeMode', 'TURN edge mode'],
];

const PLACEHOLDER_PATTERN = /<[^>\r\n]+>/;
const PRIVATE_KEY_PATTERN = new RegExp(['BEGIN', '(?:RSA |EC |OPENSSH )?PRIVATE KEY'].join(' '), 'i');
const CREDENTIAL_URI_PATTERN = /^[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^@\s]+@/i;
const SENSITIVE_KEY_PATTERN = /(?:password|passwd|secret|token|credential|privatekey|private_key|apikey|api_key|serviceaccountjson)/i;
const SAFE_NAMING_CONVENTION_PATTERN = /^[a-z0-9._/-]*(?:\{[a-z0-9_-]+\}[a-z0-9._/-]*)+$/i;
const SERVICE_ACCOUNT_TYPE_VALUE = ['service', 'account'].join('_');
const SERVICE_ACCOUNT_JSON_KEYS = [
  ['type', SERVICE_ACCOUNT_TYPE_VALUE],
  ['private_key'],
  ['private_key_id'],
  ['client_email'],
];

export function parseArgs(argv) {
  const args = {
    inputPath: null,
    mode: null,
    confirmProduction: false,
    confirmCloudMutation: false,
    errors: [],
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--mode') {
      args.mode = argv[index + 1] ?? null;
      index += 1;
      continue;
    }

    if (value === '--confirm-production') {
      args.confirmProduction = true;
      continue;
    }

    if (value === '--confirm-cloud-mutation') {
      args.confirmCloudMutation = true;
      continue;
    }

    if (value.startsWith('--')) {
      args.errors.push(`unknown option ${value}`);
      continue;
    }

    if (args.inputPath) {
      args.errors.push(`unexpected extra input path ${value}`);
      continue;
    }

    args.inputPath = value;
  }

  if (!args.inputPath) {
    args.errors.push('explicit operator input YAML path is required');
  }

  if (!['plan', 'execute'].includes(args.mode ?? '')) {
    args.errors.push('mode must be one of: plan, execute');
  }

  return args;
}

export async function loadOperatorInputFile(inputPath, yaml = null) {
  const parser = yaml ?? (await loadYamlParser());
  const text = await fs.readFile(inputPath, 'utf8');
  const parsed = parser.load(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('operator input YAML must contain a mapping object');
  }

  return { text, parsed };
}

export function validateOperatorInputs(config, options) {
  const issues = [];
  const checked = [];
  const skipped = [];
  const mode = options.mode;

  for (const [fieldPath, label] of REQUIRED_FIELDS) {
    const value = getPath(config, fieldPath);
    if (value === undefined || value === null || value === '') {
      issues.push(`${fieldPath} is required (${label})`);
      continue;
    }

    checked.push(fieldPath);
  }

  const allValues = collectLeafValues(config);
  checked.push('embedded secret scan');

  issues.push(...validateEmbeddedSecretSafety(allValues));

  if (mode === 'execute') {
    checked.push('execute placeholder scan');
    for (const leaf of allValues) {
      if (typeof leaf.value === 'string' && PLACEHOLDER_PATTERN.test(leaf.value)) {
        issues.push(`${leaf.path} placeholder remains in execute mode: ${leaf.value}`);
      }
    }
  } else {
    skipped.push('execute placeholder scan skipped in plan mode');
  }

  checked.push('production confirmation gate');
  if (mode === 'execute' && isProductionEnvironment(getPath(config, 'environment.environmentName'))) {
    if (!options.confirmProduction) {
      issues.push('production mode requires --confirm-production');
    }

    if (!options.confirmCloudMutation) {
      issues.push('production mode requires --confirm-cloud-mutation');
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    checked,
    skipped,
    blocked: issues.length,
  };
}

export function validateEmbeddedSecretSafety(leaves) {
  const issues = [];

  for (const leaf of leaves) {
    const key = leaf.path.split('.').at(-1) ?? leaf.path;
    const keyForMatch = key.replace(/[-_]/g, '').toLowerCase();
    const value = leaf.value;
    const text = typeof value === 'string' ? value : JSON.stringify(value);

    if (!text) {
      continue;
    }

    if (PRIVATE_KEY_PATTERN.test(text)) {
      issues.push(`${leaf.path} contains private key material`);
    }

    if (CREDENTIAL_URI_PATTERN.test(text)) {
      issues.push(`${leaf.path} contains credential-bearing URI`);
    }

    if (looksLikeServiceAccountJson(text)) {
      issues.push(`${leaf.path} contains service account JSON content`);
    }

    if (
      SENSITIVE_KEY_PATTERN.test(keyForMatch) &&
      !isAllowedSensitivePlaceholder(text) &&
      !isAllowedSensitiveMetadataField(leaf.path, text)
    ) {
      issues.push(`${leaf.path} contains secret-like value; use Secret Manager references or placeholders only`);
    }
  }

  return unique(issues);
}

function isAllowedSensitivePlaceholder(value) {
  return PLACEHOLDER_PATTERN.test(value) && !PRIVATE_KEY_PATTERN.test(value) && !looksLikeServiceAccountJson(value);
}

function isAllowedSensitiveMetadataField(fieldPath, value) {
  return fieldPath === 'secretManager.secretPathConvention' && SAFE_NAMING_CONVENTION_PATTERN.test(value);
}

function looksLikeServiceAccountJson(value) {
  if (typeof value !== 'string') {
    return false;
  }

  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    parsed = null;
  }

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return SERVICE_ACCOUNT_JSON_KEYS.some(([key, expected]) => {
      if (!(key in parsed)) {
        return false;
      }

      return expected ? parsed[key] === expected : true;
    });
  }

  return value.includes(`"type":"${SERVICE_ACCOUNT_TYPE_VALUE}"`) || value.includes(`"type": "${SERVICE_ACCOUNT_TYPE_VALUE}"`);
}

function collectLeafValues(value, prefix = '') {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => collectLeafValues(item, `${prefix}[${index}]`));
  }

  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) => collectLeafValues(child, prefix ? `${prefix}.${key}` : key));
  }

  return [{ path: prefix, value }];
}

function getPath(value, fieldPath) {
  return fieldPath.split('.').reduce((current, key) => {
    if (!current || typeof current !== 'object') {
      return undefined;
    }

    return current[key];
  }, value);
}

function isProductionEnvironment(value) {
  return typeof value === 'string' && /^(prod|production)$/i.test(value.trim());
}

function unique(values) {
  return [...new Set(values)];
}

async function loadYamlParser() {
  try {
    return await import('js-yaml');
  } catch (error) {
    return { load: parseSimpleYamlMapping };
  }
}

function parseSimpleYamlMapping(contents) {
  const root = {};
  const stack = [{ indent: -1, value: root }];

  for (const [lineIndex, rawLine] of contents.split(/\r?\n/).entries()) {
    if (/^\s*(?:#.*)?$/.test(rawLine)) {
      continue;
    }

    const indent = rawLine.match(/^\s*/)?.[0].length ?? 0;
    const line = rawLine.trim();
    const match = /^([A-Za-z0-9_-]+):(?:\s*(.*))?$/.exec(line);
    if (!match) {
      throw new Error(`unsupported YAML shape at line ${lineIndex + 1}: ${line}`);
    }

    while (stack.at(-1).indent >= indent) {
      stack.pop();
    }

    const parent = stack.at(-1).value;
    const key = match[1];
    const rawValue = match[2] ?? '';

    if (rawValue === '') {
      parent[key] = {};
      stack.push({ indent, value: parent[key] });
      continue;
    }

    parent[key] = normalizeScalar(rawValue);
  }

  return root;
}

function normalizeScalar(value) {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }

  if (trimmed === 'true') {
    return true;
  }

  if (trimmed === 'false') {
    return false;
  }

  return trimmed;
}

function formatResult(prefix, mode, result) {
  return [
    `${prefix} operator input validation; mode: ${mode}; checked: ${result.checked.length}; skipped: ${result.skipped.length}; blocked: ${result.blocked}`,
    ...result.skipped.map((item) => `SKIPPED: ${item}`),
    ...result.issues.map((issue) => `- ${issue}`),
  ].join('\n');
}

function usage() {
  return [
    'Usage: node tools/gke/validate-operator-inputs.mjs <operator-inputs.yaml> --mode <plan|execute> [--confirm-production] [--confirm-cloud-mutation]',
    '',
    'The validator reads only the explicit YAML path provided. It does not run cloud commands.',
  ].join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.errors.length > 0) {
    console.error('FAIL operator input validation; mode: unknown; checked: 0; skipped: 0; blocked: ' + args.errors.length);
    for (const issue of args.errors) {
      console.error(`- ${issue}`);
    }
    console.error(usage());
    process.exitCode = 1;
    return;
  }

  const inputPath = path.resolve(defaultRepoRoot, args.inputPath);
  let loaded;
  try {
    loaded = await loadOperatorInputFile(inputPath);
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    console.error('FAIL operator input validation; mode: ' + args.mode + '; checked: 0; skipped: 0; blocked: 1');
    console.error(`- unable to read operator input YAML at ${inputPath}: ${cause}`);
    process.exitCode = 1;
    return;
  }

  const result = validateOperatorInputs(loaded.parsed, args);
  if (!result.ok) {
    console.error(formatResult('FAIL', args.mode, result));
    process.exitCode = 1;
    return;
  }

  console.log(formatResult('PASS', args.mode, result));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exitCode = 1;
  });
}
