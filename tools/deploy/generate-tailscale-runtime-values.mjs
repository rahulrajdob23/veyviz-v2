#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import yaml from 'js-yaml';

// The chart hard-codes this SecretProviderClass name, so it is a chart contract, not an
// environment identity. Everything else below is checked for SHAPE and INTERNAL CONSISTENCY
// (and, when the caller passes --project / --secret-prefix, against the target this run
// declared) so any environment can be deployed from the same generator.
const EXPECTED_PROVIDER_CLASS = 'tailscale-oauth';
const CLIENT_ID_SUFFIX = '-tailscale-oauth-client-id';
const CLIENT_SECRET_SUFFIX = '-tailscale-oauth-client-secret';
const PROJECT_ID_PATTERN = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u;
const SERVICE_ACCOUNT_PATTERN =
  /^([a-z][a-z0-9-]{4,28}[a-z0-9])@([a-z][a-z0-9-]{4,28}[a-z0-9])\.iam\.gserviceaccount\.com$/u;

export function buildTailscaleRuntimeValues(terraformOutput, expected = {}) {
  const wrapper = terraformOutput?.tailscale_operator_runtime;
  const runtime = wrapper && typeof wrapper === 'object' ? wrapper.value : terraformOutput;
  const issues = [];

  if (wrapper && wrapper.sensitive !== false) {
    issues.push('tailscale_operator_runtime must be explicitly non-sensitive');
  }
  if (!runtime || typeof runtime !== 'object' || Array.isArray(runtime)) {
    return { valid: false, issues: ['tailscale_operator_runtime must be an object'], values: null };
  }

  const projectId = requiredString(runtime.project_id, 'project_id', issues);
  const serviceAccountEmail = requiredString(
    runtime.service_account_email,
    'service_account_email',
    issues,
  );
  const clientIdSecret = requiredString(
    runtime.oauth_client_id_secret,
    'oauth_client_id_secret',
    issues,
  );
  const clientSecretSecret = requiredString(
    runtime.oauth_client_secret_secret,
    'oauth_client_secret_secret',
    issues,
  );
  const providerClass = requiredString(
    runtime.secret_provider_class_name,
    'secret_provider_class_name',
    issues,
  );
  // Per-environment tailnet identity. Terraform owns the literals; this file only
  // checks they are hostname/tag-shaped.
  const operatorHostname = requiredString(runtime.operator_hostname, 'operator_hostname', issues);
  const operatorTags = requiredTagList(runtime.operator_tags, 'operator_tags', issues);
  const proxyTag = requiredTag(runtime.proxy_tag, 'proxy_tag', issues);

  if (operatorHostname && !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/u.test(operatorHostname)) {
    issues.push('operator_hostname must be a lowercase DNS label');
  }

  if (projectId && !PROJECT_ID_PATTERN.test(projectId)) {
    issues.push('project_id is not a GCP project id');
  }
  if (projectId && expected.project && projectId !== expected.project) {
    issues.push(`project_id ${projectId} is not the deploy target ${expected.project}`);
  }

  // A cross-project or wrong-workload service account is the failure this guard exists for:
  // it must live in the same project the output names, and be the Tailscale operator's own.
  const serviceAccountMatch = serviceAccountEmail
    ? SERVICE_ACCOUNT_PATTERN.exec(serviceAccountEmail)
    : null;
  if (serviceAccountEmail && !serviceAccountMatch) {
    issues.push('service_account_email is not a GCP service account address');
  } else if (serviceAccountMatch) {
    const [, accountId, accountProject] = serviceAccountMatch;
    if (projectId && accountProject !== projectId) {
      issues.push(
        `service_account_email belongs to project ${accountProject} but project_id is ${projectId}`,
      );
    }
    if (!accountId.includes('tailscale')) {
      issues.push('service_account_email is not the Terraform-owned Tailscale operator identity');
    }
  }

  // Both secrets come from one Terraform secret_prefix, so they must agree with each other.
  let secretPrefix = '';
  if (clientIdSecret) {
    if (!clientIdSecret.endsWith(CLIENT_ID_SUFFIX) || clientIdSecret === CLIENT_ID_SUFFIX) {
      issues.push(`oauth_client_id_secret must be <secret-prefix>${CLIENT_ID_SUFFIX}`);
    } else {
      secretPrefix = clientIdSecret.slice(0, -CLIENT_ID_SUFFIX.length);
    }
  }
  if (
    clientSecretSecret &&
    secretPrefix &&
    clientSecretSecret !== `${secretPrefix}${CLIENT_SECRET_SUFFIX}`
  ) {
    issues.push(
      'oauth_client_secret_secret does not share the secret prefix of oauth_client_id_secret',
    );
  }
  if (secretPrefix && expected.secretPrefix && secretPrefix !== expected.secretPrefix) {
    issues.push(
      `Tailscale OAuth secrets carry prefix ${secretPrefix} but this run targets ${expected.secretPrefix}`,
    );
  }

  if (providerClass && providerClass !== EXPECTED_PROVIDER_CLASS) {
    issues.push('secret_provider_class_name must be tailscale-oauth');
  }

  const values = {
    gcpProjectId: projectId,
    oauthSecretManager: {
      enabled: true,
      secretProviderClassName: providerClass,
      clientIdSecretName: clientIdSecret,
      clientSecretSecretName: clientSecretSecret,
    },
    'tailscale-operator': {
      oauthSecretVolume: {
        csi: {
          driver: 'secrets-store-gke.csi.k8s.io',
          readOnly: true,
          volumeAttributes: { secretProviderClass: providerClass },
        },
      },
      operatorConfig: {
        hostname: operatorHostname,
        defaultTags: operatorTags,
        serviceAccountAnnotations: {
          'iam.gke.io/gcp-service-account': serviceAccountEmail,
        },
      },
      proxyConfig: {
        defaultTags: proxyTag,
      },
    },
  };

  return { valid: issues.length === 0, issues, values: issues.length === 0 ? values : null };
}

function requiredTag(value, name, issues) {
  const tag = requiredString(value, name, issues);
  if (tag && !/^tag:[a-z0-9][a-z0-9-]*$/u.test(tag)) {
    issues.push(`${name} must be a lowercase tag:name value`);
    return '';
  }
  return tag;
}

function requiredTagList(value, name, issues) {
  if (!Array.isArray(value) || value.length === 0) {
    issues.push(`${name} must be a non-empty array`);
    return [];
  }
  return value.map((entry, index) => requiredTag(entry, `${name}[${index}]`, issues));
}

function requiredString(value, name, issues) {
  if (typeof value !== 'string' || !value.trim()) {
    issues.push(`${name} must be a non-empty string`);
    return '';
  }
  return value.trim();
}

const ARGUMENT_KEYS = new Map([
  ['--input', 'input'],
  ['--out', 'out'],
  ['--project', 'project'],
  ['--secret-prefix', 'secretPrefix'],
]);

export function parseArgs(argv) {
  const args = { input: '', out: '', project: '', secretPrefix: '', errors: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const field = ARGUMENT_KEYS.get(key);
    if (!field) {
      args.errors.push(`unknown argument ${key}`);
      continue;
    }
    const value = argv[index + 1] ?? '';
    if (!value || value.startsWith('--')) args.errors.push(`${key} requires a value`);
    else {
      args[field] = value;
      index += 1;
    }
  }
  if (!args.input) args.errors.push('--input is required');
  if (!args.out) args.errors.push('--out is required');
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.errors.length) throw new Error(args.errors.join('\n'));
  const input = JSON.parse(await fs.readFile(args.input, 'utf8'));
  const result = buildTailscaleRuntimeValues(input, {
    project: args.project,
    secretPrefix: args.secretPrefix,
  });
  if (!result.valid) throw new Error(result.issues.join('\n'));
  await fs.writeFile(args.out, yaml.dump(result.values, { lineWidth: 120, noRefs: true }), 'utf8');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
