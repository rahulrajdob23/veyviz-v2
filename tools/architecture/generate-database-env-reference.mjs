#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DATABASE_AUTHORITY_PATH = 'libs/data-authority/src/database-authority.ts';
const SERVICE_DATABASE_CONFIG_PATH = 'libs/data-authority/src/service-database-config.ts';
const EXAMPLE_PATH = 'docs/architecture/generated/service-database-env.example';
const MARKDOWN_PATH = 'docs/architecture/generated/service-database-env-reference.md';
const JSON_PATH = 'artifacts/architecture/latest/service-database-env-reference.json';

const GLOBAL_KEYS = [
  {
    name: 'VEYVIZ_DATABASE_ISOLATION_MODE',
    value: 'logical-db-per-service',
    description: 'Global default isolation mode; service-specific keys override this value.',
  },
  {
    name: 'ALLOW_SHARED_DEV_DATABASE',
    value: 'false',
    description: 'Development-only escape hatch for shared-dev-database.',
  },
];

const GENERATED_FILES = [EXAMPLE_PATH, MARKDOWN_PATH, JSON_PATH];

function readRequiredSource(filePath) {
  return readFileSync(filePath, 'utf8');
}

function extractStringArray(source, exportName) {
  const marker = `export const ${exportName} = [`;
  const start = source.indexOf(marker);
  if (start === -1) {
    throw new Error(`Unable to parse ${exportName} from service database config source.`);
  }

  const blockStart = start + marker.length;
  const end = source.indexOf('] as const;', blockStart);
  if (end === -1) {
    throw new Error(`Unable to find end of ${exportName} in service database config source.`);
  }

  return [...source.slice(blockStart, end).matchAll(/'([^']+)'/g)].map((entry) => entry[1]);
}

function extractServiceAuthorities(source) {
  const services = [];
  const servicePattern =
    /\{\s*serviceId: '([^']+)'[\s\S]*?provider: '([^']+)'[\s\S]*?logicalDatabaseName: '([^']+)'[\s\S]*?logicalUserName: '([^']+)'[\s\S]*?clusterRef: '([^']+)'/g;

  for (const match of source.matchAll(servicePattern)) {
    services.push({
      serviceId: match[1],
      provider: match[2],
      logicalDatabaseName: match[3],
      logicalUserName: match[4],
      clusterRef: match[5],
    });
  }

  if (!services.length) {
    throw new Error('Unable to parse SERVICE_DATABASE_AUTHORITIES from database authority source.');
  }

  return services;
}

function envPrefixForService(serviceId) {
  return serviceId.replace(/-/g, '_').toUpperCase();
}

function buildServiceEnvEntries(service) {
  const prefix = envPrefixForService(service.serviceId);
  const entries = [
    {
      key: `${prefix}_DATABASE_ISOLATION_MODE`,
      value: 'logical-db-per-service',
      description: 'Service-specific isolation mode override.',
    },
    {
      key: `${prefix}_DATABASE_CLUSTER_REF`,
      value: service.clusterRef,
      description: 'Operator-owned database cluster reference.',
    },
  ];

  if (service.provider === 'mongodb') {
    entries.push(
      {
        key: `${prefix}_MONGO_URI_FILE`,
        value: `/var/run/secrets/veyviz/db/${service.serviceId}-mongo-uri`,
        description: 'File path containing the service Mongo URI.',
      },
      {
        key: `${prefix}_MONGO_DB`,
        value: service.logicalDatabaseName,
        description: 'Service-owned Mongo database name.',
      },
      {
        key: `${prefix}_MONGO_USER`,
        value: service.logicalUserName,
        description: 'Least-privilege Mongo user.',
      },
      {
        key: `${prefix}_MONGO_PASSWORD_FILE`,
        value: `/var/run/secrets/veyviz/db/${service.serviceId}-mongo-password`,
        description: 'File path containing the service Mongo credential.',
      },
    );
    return entries;
  }

  if (service.provider === 'postgresql') {
    entries.push(
      {
        key: `${prefix}_DB_URL_FILE`,
        value: `/var/run/secrets/veyviz/db/${service.serviceId}-db-url`,
        description: 'File path containing the service PostgreSQL URL.',
      },
      {
        key: `${prefix}_DB_NAME`,
        value: service.logicalDatabaseName,
        description: 'Service-owned PostgreSQL database name.',
      },
      {
        key: `${prefix}_DB_USER`,
        value: service.logicalUserName,
        description: 'Least-privilege PostgreSQL user.',
      },
      {
        key: `${prefix}_DB_PASSWORD_FILE`,
        value: `/var/run/secrets/veyviz/db/${service.serviceId}-db-password`,
        description: 'File path containing the service PostgreSQL credential.',
      },
    );
    return entries;
  }

  throw new Error(`Unsupported database provider for env reference: ${service.provider}`);
}

function buildModel() {
  const authoritySource = readRequiredSource(DATABASE_AUTHORITY_PATH);
  const configSource = readRequiredSource(SERVICE_DATABASE_CONFIG_PATH);
  const services = extractServiceAuthorities(authoritySource).map((service) => ({
    ...service,
    env: buildServiceEnvEntries(service),
  }));
  const requiredEnvKeys = extractStringArray(
    configSource,
    'SERVICE_DATABASE_CONFIG_REQUIRED_ENV_KEYS',
  );

  return {
    globalKeys: GLOBAL_KEYS,
    services,
    requiredEnvKeys,
    generatedFiles: GENERATED_FILES,
    runtimeWiringChanged: false,
  };
}

function renderExample(model) {
  const lines = [
    '# Generated service database environment reference.',
    '# Reference-only: not loaded into runtime and not safe to copy into production as-is.',
    '# Runtime DB wiring remains unchanged until an approved runtime cutover phase.',
    '# Tenant authorization remains required even with logical database isolation.',
    '',
    '# Global defaults',
  ];

  for (const key of model.globalKeys) {
    lines.push(`${key.name}=${key.value}`);
  }

  for (const service of model.services) {
    lines.push('', `# ${service.serviceId} (${service.provider})`);
    for (const entry of service.env) {
      const value = entry.key.endsWith('_MONGO_DB') ? `"${entry.value}"` : entry.value;
      lines.push(`${entry.key}=${value}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

function renderMarkdownTable(headers, rows) {
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => row[index].length)),
  );
  const renderRow = (row) =>
    `| ${row.map((cell, index) => cell.padEnd(widths[index])).join(' | ')} |`;
  const separator = widths.map((width) => '-'.repeat(width));

  return [renderRow(headers), renderRow(separator), ...rows.map(renderRow)];
}

function renderMarkdown(model) {
  const lines = [
    '# Service Database Env Reference',
    '',
    'This generated file is reference-only. It is not loaded into runtime and must not be copied into production as-is.',
    '',
    'Runtime DB wiring remains unchanged until an approved runtime cutover phase. Tenant authorization remains required even when a service uses logical database isolation.',
    '',
    'The permanent production default is `logical-db-per-service`. Dedicated domain or service clusters remain future configuration and Terraform knobs. `shared-dev-database` is development-only.',
    '',
    '## Global Defaults',
    '',
  ];

  lines.push(
    ...renderMarkdownTable(
      ['Key', 'Reference value', 'Notes'],
      model.globalKeys.map((key) => [`\`${key.name}\``, `\`${key.value}\``, key.description]),
    ),
  );

  lines.push('', '## Services', '');

  for (const service of model.services) {
    lines.push(
      `### ${service.serviceId}`,
      '',
      `Provider: \`${service.provider}\``,
      '',
      `Logical database: \`${service.logicalDatabaseName}\``,
      '',
      `Logical user: \`${service.logicalUserName}\``,
      '',
      `Cluster reference: \`${service.clusterRef}\``,
      '',
    );

    lines.push(
      ...renderMarkdownTable(
        ['Key', 'Reference value', 'Notes'],
        service.env.map((entry) => [`\`${entry.key}\``, `\`${entry.value}\``, entry.description]),
      ),
    );

    lines.push('');
  }

  while (lines.at(-1) === '') {
    lines.pop();
  }

  return `${lines.join('\n')}\n`;
}

function writeIfChanged(filePath, contents) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, contents);
}

export function generateDatabaseEnvReference() {
  const model = buildModel();
  const outputs = {
    [EXAMPLE_PATH]: renderExample(model),
    [MARKDOWN_PATH]: renderMarkdown(model),
    [JSON_PATH]: `${JSON.stringify(model, null, 2)}\n`,
  };

  return {
    model,
    outputs,
  };
}

export function writeDatabaseEnvReference() {
  const { model, outputs } = generateDatabaseEnvReference();
  for (const [filePath, contents] of Object.entries(outputs)) {
    writeIfChanged(filePath, contents);
  }
  return model;
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const model = writeDatabaseEnvReference();
  console.log('database env reference generated');
  console.log(`- services: ${model.services.length}`);
  console.log(`- required env keys: ${model.requiredEnvKeys.length}`);
  console.log(`- generated files: ${model.generatedFiles.length}`);
}
