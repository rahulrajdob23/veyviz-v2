#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import yaml from 'js-yaml';

const EXPECTED_PROJECT = 'veyviz-product';
const EXPECTED_PROVIDER_CLASS = 'tailscale-oauth';
const EXPECTED_CLIENT_ID_SECRET = 'veyviz-product-premium-cell-tailscale-oauth-client-id';
const EXPECTED_CLIENT_SECRET_SECRET = 'veyviz-product-premium-cell-tailscale-oauth-client-secret';

export function buildTailscaleRuntimeValues(terraformOutput) {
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
  // checks they are tag-shaped, so a new environment needs no change here.
  const operatorHostname = requiredString(runtime.operator_hostname, 'operator_hostname', issues);
  const operatorTags = requiredTagList(runtime.operator_tags, 'operator_tags', issues);
  const proxyTag = requiredTag(runtime.proxy_tag, 'proxy_tag', issues);

  if (operatorHostname && !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/u.test(operatorHostname)) {
    issues.push('operator_hostname must be a lowercase DNS label');
  }

  if (projectId && projectId !== EXPECTED_PROJECT) issues.push('project_id must be veyviz-product');
  if (
    serviceAccountEmail &&
    !/^veyviz-tailscale-[a-z0-9-]+@veyviz-product\.iam\.gserviceaccount\.com$/u.test(
      serviceAccountEmail,
    )
  ) {
    issues.push('service_account_email is not the Terraform-owned Tailscale operator identity');
  }
  if (clientIdSecret && clientIdSecret !== EXPECTED_CLIENT_ID_SECRET) {
    issues.push('oauth_client_id_secret does not match the approved secret');
  }
  if (clientSecretSecret && clientSecretSecret !== EXPECTED_CLIENT_SECRET_SECRET) {
    issues.push('oauth_client_secret_secret does not match the approved secret');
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

export function parseArgs(argv) {
  const args = { input: '', out: '', errors: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key !== '--input' && key !== '--out') {
      args.errors.push(`unknown argument ${key}`);
      continue;
    }
    const value = argv[index + 1] ?? '';
    if (!value || value.startsWith('--')) args.errors.push(`${key} requires a path`);
    else {
      args[key.slice(2)] = value;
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
  const result = buildTailscaleRuntimeValues(input);
  if (!result.valid) throw new Error(result.issues.join('\n'));
  await fs.writeFile(args.out, yaml.dump(result.values, { lineWidth: 120, noRefs: true }), 'utf8');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
