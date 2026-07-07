#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import yaml from 'js-yaml';

const API_VERSION = 'deploy.veyviz.io/v1alpha1';
const KIND = 'ProductDeploymentConfig';
const ISOLATION_TIERS = ['shared', 'premium-cell', 'dedicated-cluster'];
const ENVIRONMENTS = ['dev', 'stage', 'prod'];

export function validateProductDeploymentConfig(config) {
  const issues = [];
  const root = asRecord(config);

  if (!root) {
    return result(issues, issue('', 'invalid-document-shape', 'config must be an object'));
  }

  if (root.apiVersion !== API_VERSION) {
    issues.push(issue('apiVersion', 'invalid-api-version', `apiVersion must be ${API_VERSION}`));
  }

  if (root.kind !== KIND) {
    issues.push(issue('kind', 'invalid-kind', `kind must be ${KIND}`));
  }

  const spec = asRecord(root.spec);
  if (!spec) {
    issues.push(issue('spec', 'invalid-document-shape', 'spec must be an object'));
    return result(issues);
  }

  validateEnvironment(spec, issues);
  const tenant = validateTenant(spec, issues);
  const resources = validateResourceIsolation(spec, tenant?.isolationTier, issues);
  validateTerraform(spec, issues);
  validateHelm(spec, issues);

  return {
    valid: issues.length === 0,
    issues,
    decisions: buildDecisions(spec, tenant, resources),
  };
}

function validateEnvironment(spec, issues) {
  const environment = readString(spec.environment);
  const region = readString(spec.region);

  if (!ENVIRONMENTS.includes(environment)) {
    issues.push(
      issue('spec.environment', 'invalid-environment', 'environment must be dev, stage, or prod'),
    );
  }

  if (!region) {
    issues.push(issue('spec.region', 'missing-region', 'region is required'));
  }
}

function validateTenant(spec, issues) {
  const tenant = asRecord(spec.tenant);
  if (!tenant) {
    issues.push(issue('spec.tenant', 'missing-tenant', 'tenant must be an object'));
    return undefined;
  }

  const isolationTier = readString(tenant.isolationTier);
  if (!ISOLATION_TIERS.includes(isolationTier)) {
    issues.push(
      issue(
        'spec.tenant.isolationTier',
        'invalid-isolation-tier',
        'isolationTier must be shared, premium-cell, or dedicated-cluster',
      ),
    );
  }

  if (!readString(tenant.id)) {
    issues.push(issue('spec.tenant.id', 'missing-tenant-id', 'tenant.id is required'));
  }

  const domains = asRecord(tenant.domains);
  for (const domainName of ['hub', 'admin', 'ingest']) {
    if (!readString(domains?.[domainName])) {
      issues.push(
        issue(
          `spec.tenant.domains.${domainName}`,
          'missing-domain',
          `${domainName} domain is required`,
        ),
      );
    }
  }

  return {
    id: readString(tenant.id),
    displayName: readString(tenant.displayName),
    isolationTier,
    domains,
  };
}

function validateResourceIsolation(spec, isolationTier, issues) {
  const resources = asRecord(spec.resourceIsolation);
  if (!resources) {
    issues.push(
      issue(
        'spec.resourceIsolation',
        'missing-resource-isolation',
        'resourceIsolation is required',
      ),
    );
    return undefined;
  }

  const values = {
    namespaceMode: readString(resources.namespaceMode),
    redisMode: readString(resources.redisMode),
    postgresMode: readString(resources.postgresMode),
    mongoMode: readString(resources.mongoMode),
    objectStorageMode: readString(resources.objectStorageMode),
    servicePackMode: readString(resources.servicePackMode),
  };

  if (isolationTier === 'shared') {
    requireExact(issues, values.namespaceMode, 'shared', 'spec.resourceIsolation.namespaceMode');
    requireExact(issues, values.redisMode, 'shared', 'spec.resourceIsolation.redisMode');
    requireExact(issues, values.postgresMode, 'shared', 'spec.resourceIsolation.postgresMode');
    requireExact(issues, values.mongoMode, 'shared-database', 'spec.resourceIsolation.mongoMode');
    requireExact(
      issues,
      values.objectStorageMode,
      'shared-prefix',
      'spec.resourceIsolation.objectStorageMode',
    );
    requireExact(
      issues,
      values.servicePackMode,
      'shared-reference',
      'spec.resourceIsolation.servicePackMode',
    );

    if (Object.values(values).some((value) => String(value).includes('tenant-dedicated'))) {
      issues.push(
        issue(
          'spec.resourceIsolation',
          'shared-tenant-dedicated-resource',
          'shared tenants must reference shared resources, not tenant-dedicated resources',
        ),
      );
    }
  }

  if (isolationTier === 'premium-cell') {
    requireExact(
      issues,
      values.namespaceMode,
      'tenant-dedicated',
      'spec.resourceIsolation.namespaceMode',
    );
    requireExact(issues, values.redisMode, 'tenant-dedicated', 'spec.resourceIsolation.redisMode');
    requireOneOf(
      issues,
      values.postgresMode,
      ['tenant-dedicated', 'dedicated-schema'],
      'spec.resourceIsolation.postgresMode',
    );
    requireOneOf(
      issues,
      values.mongoMode,
      ['tenant-dedicated-database', 'tenant-dedicated-cluster'],
      'spec.resourceIsolation.mongoMode',
    );
    requireOneOf(
      issues,
      values.objectStorageMode,
      ['tenant-dedicated-bucket', 'tenant-dedicated-prefix'],
      'spec.resourceIsolation.objectStorageMode',
    );
    requireExact(
      issues,
      values.servicePackMode,
      'tenant-dedicated',
      'spec.resourceIsolation.servicePackMode',
    );

    if (values.servicePackMode === 'shared-reference') {
      issues.push(
        issue(
          'spec.resourceIsolation.servicePackMode',
          'premium-cell-shared-runtime',
          'premium-cell tenants must deploy tenant-dedicated service packs',
        ),
      );
    }
  }

  if (isolationTier === 'dedicated-cluster') {
    requireExact(
      issues,
      values.namespaceMode,
      'tenant-dedicated',
      'spec.resourceIsolation.namespaceMode',
    );
    requireExact(issues, values.redisMode, 'tenant-dedicated', 'spec.resourceIsolation.redisMode');
    requireExact(
      issues,
      values.postgresMode,
      'tenant-dedicated',
      'spec.resourceIsolation.postgresMode',
    );
    requireExact(
      issues,
      values.mongoMode,
      'tenant-dedicated-cluster',
      'spec.resourceIsolation.mongoMode',
    );
    requireExact(
      issues,
      values.objectStorageMode,
      'tenant-dedicated-bucket',
      'spec.resourceIsolation.objectStorageMode',
    );
    requireExact(
      issues,
      values.servicePackMode,
      'tenant-dedicated',
      'spec.resourceIsolation.servicePackMode',
    );
  }

  return values;
}

function validateTerraform(spec, issues) {
  const terraform = asRecord(spec.terraform);
  if (!terraform) {
    issues.push(
      issue('spec.terraform', 'missing-terraform-config', 'terraform config is required'),
    );
    return;
  }

  if (!readString(terraform.rootModule)) {
    issues.push(
      issue(
        'spec.terraform.rootModule',
        'missing-terraform-root',
        'terraform.rootModule is required',
      ),
    );
  }

  if (!readString(terraform.varFile)) {
    issues.push(
      issue(
        'spec.terraform.varFile',
        'missing-terraform-var-file',
        'terraform.varFile is required',
      ),
    );
  }
}

function validateHelm(spec, issues) {
  const helm = asRecord(spec.helm);
  if (!helm) {
    issues.push(issue('spec.helm', 'missing-helm-config', 'helm config is required'));
    return;
  }

  for (const [field, code] of [
    ['chart', 'missing-helm-chart'],
    ['releaseName', 'missing-helm-release'],
    ['namespace', 'missing-helm-namespace'],
  ]) {
    if (!readString(helm[field])) {
      issues.push(issue(`spec.helm.${field}`, code, `helm.${field} is required`));
    }
  }

  if (!Array.isArray(helm.valuesFiles) || helm.valuesFiles.length === 0) {
    issues.push(
      issue('spec.helm.valuesFiles', 'missing-helm-values', 'helm.valuesFiles is required'),
    );
  }
}

function buildDecisions(spec, tenant, resources) {
  const helm = asRecord(spec.helm) ?? {};
  const terraform = asRecord(spec.terraform) ?? {};
  const isolationTier = tenant?.isolationTier;
  const resourceMode = isolationTier === 'shared' ? 'shared' : 'tenant-dedicated';

  return {
    environment: {
      name: readString(spec.environment),
      region: readString(spec.region),
    },
    tenant: {
      id: tenant?.id,
      displayName: tenant?.displayName,
      isolationTier,
      domains: tenant?.domains ?? {},
    },
    terraform: {
      rootModule: readString(terraform.rootModule),
      varFile: readString(terraform.varFile),
      resourceMode,
      redisMode: resources?.redisMode,
      postgresMode: resources?.postgresMode,
      mongoMode: resources?.mongoMode,
      objectStorageMode: resources?.objectStorageMode,
    },
    helm: {
      chart: readString(helm.chart),
      releaseName: readString(helm.releaseName),
      namespace: readString(helm.namespace),
      valuesFiles: Array.isArray(helm.valuesFiles)
        ? helm.valuesFiles.filter((entry) => typeof entry === 'string')
        : [],
      servicePackMode: resources?.servicePackMode,
    },
  };
}

function requireExact(issues, actual, expected, pathName) {
  if (actual !== expected) {
    issues.push(issue(pathName, 'invalid-resource-isolation', `${pathName} must be ${expected}`));
  }
}

function requireOneOf(issues, actual, expectedValues, pathName) {
  if (!expectedValues.includes(actual)) {
    issues.push(
      issue(
        pathName,
        'invalid-resource-isolation',
        `${pathName} must be one of ${expectedValues.join(', ')}`,
      ),
    );
  }
}

function result(issues, extraIssue) {
  if (extraIssue) {
    issues.push(extraIssue);
  }

  return {
    valid: issues.length === 0,
    issues,
    decisions: {},
  };
}

function issue(pathName, code, message) {
  return { path: pathName, code, message };
}

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
}

function readString(value) {
  return typeof value === 'string' ? value : undefined;
}

async function readConfig(filePath) {
  const text = await fs.readFile(filePath, 'utf8');
  const extension = path.extname(filePath).toLowerCase();

  if (extension === '.json') {
    return JSON.parse(text);
  }

  if (extension === '.yaml' || extension === '.yml') {
    return yaml.load(text);
  }

  throw new Error(`Unsupported config extension for ${filePath}`);
}

function printHumanResult(filePath, validation) {
  if (validation.valid) {
    console.log(
      `OK ${filePath}: ${validation.decisions.tenant.id} ${validation.decisions.tenant.isolationTier}`,
    );
    return;
  }

  console.error(`FAIL ${filePath}`);
  for (const validationIssue of validation.issues) {
    console.error(`- ${validationIssue.code} ${validationIssue.path}: ${validationIssue.message}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const files = args.filter((arg) => arg !== '--json');

  if (files.length === 0) {
    console.error(
      'Usage: node tools/deploy/validate-product-deployment-config.mjs [--json] <config.yaml> [...]',
    );
    process.exitCode = 2;
    return;
  }

  const results = [];
  for (const file of files) {
    const filePath = path.resolve(process.cwd(), file);
    const validation = validateProductDeploymentConfig(await readConfig(filePath));
    results.push({ path: filePath, ...validation });
  }

  if (json) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    for (const validation of results) {
      printHumanResult(validation.path, validation);
    }
  }

  if (results.some((validation) => !validation.valid)) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
