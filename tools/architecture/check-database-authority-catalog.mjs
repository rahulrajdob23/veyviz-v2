#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractServiceAuthorities } from './generate-database-env-reference.mjs';

const requiredServices = [
  'alerts',
  'analytics',
  'lpr',
  'operations-ledger',
  'topology',
  'device-identity',
  'runtime-config',
  'watchlist',
  'recordings',
  'reports',
  'forensics',
  'legal',
  'policy-audit',
  'tenancy',
];
const requiredModes = [
  'shared-dev-database',
  'logical-db-per-service',
  'dedicated-domain-cluster',
  'dedicated-service-cluster',
];
const mongoServiceIds = ['operations-ledger', 'tenancy', 'legal'];
const postgresServiceIds = ['device-identity', 'policy-audit', 'forensics'];

/** Source-only drift check. This is not a runtime connection or complete persistent-owner discovery. */
export function checkDatabaseAuthorityCatalog(
  source,
  { legalStartup, legalModule, mongoResolver },
) {
  const errors = [];
  let services;
  try {
    services = extractServiceAuthorities(source);
  } catch (error) {
    return [error.message];
  }
  const byId = new Map(services.map((service) => [service.serviceId, service]));
  for (const service of requiredServices) {
    if (!byId.has(service)) errors.push('Missing database authority serviceId: ' + service);
  }
  for (const mode of requiredModes) {
    if (!source.includes("'" + mode + "'")) errors.push('Missing database isolation mode: ' + mode);
  }
  const defaultMode = source.match(
    /PRODUCTION_DEFAULT_DATABASE_ISOLATION[\s\S]*?=\s*'([^']+)'/,
  )?.[1];
  const developmentMode = source.match(/DEVELOPMENT_DATABASE_ISOLATION[\s\S]*?=\s*'([^']+)'/)?.[1];
  if (defaultMode !== 'logical-db-per-service') {
    errors.push('Default database isolation must be logical-db-per-service.');
  }
  if (developmentMode !== 'shared-dev-database') {
    errors.push('Development compatibility isolation must be shared-dev-database.');
  }
  for (const [provider, ids] of [
    ['mongodb', mongoServiceIds],
    ['postgresql', postgresServiceIds],
  ]) {
    for (const service of ids) {
      if (byId.get(service)?.provider !== provider) {
        errors.push(service + ' must use ' + provider + ' in its own authority entry.');
      }
    }
  }

  // Legal is an active Mongo owner. Never change its startup or secrets to fit an old target row.
  const legal = byId.get('legal');
  const prefix = legalStartup.match(/envPrefix:\s*'([^']+)'/)?.[1];
  const database = legalStartup.match(/defaultDatabase:\s*'([^']+)'/)?.[1];
  if (
    !/MongooseModule\.forRootAsync\(/.test(legalStartup) ||
    !/resolveServiceMongoAuthority\(/.test(legalStartup) ||
    !/imports:\s*\[\s*MongoModule,/.test(legalModule) ||
    prefix !== 'LEGAL' ||
    !database
  ) {
    errors.push(
      'Legal source must declare its active LEGAL Mongo owner before catalog comparison.',
    );
  }
  if (legal?.logicalDatabaseName !== database) {
    errors.push('Legal catalog database must match its source startup default.');
  }
  if (
    JSON.stringify(legal?.catalogSecretRefs) !== JSON.stringify(['LEGAL_MONGO_URI_FILE']) ||
    !/const uriFile = value\(\u0060\$\{envPrefix\}_MONGO_URI_FILE\u0060\)/.test(mongoResolver)
  ) {
    errors.push('Legal catalog must name only the active mounted LEGAL_MONGO_URI_FILE reference.');
  }
  return errors;
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const errors = checkDatabaseAuthorityCatalog(
    readFileSync('libs/data-authority/src/database-authority.ts', 'utf8'),
    {
      legalStartup: readFileSync('services/legal/src/config/mongo.module.ts', 'utf8'),
      legalModule: readFileSync('services/legal/src/legal.module.ts', 'utf8'),
      mongoResolver: readFileSync('libs/shared/src/config/service-mongo.ts', 'utf8'),
    },
  );
  if (errors.length) {
    console.error('database authority catalog check FAILED');
    for (const error of errors) console.error('- ' + error);
    process.exitCode = 1;
  } else {
    console.log('database authority catalog check PASSED');
    console.log('- Legal provider/default/connection-reference source match; runtime unchanged');
    console.log(
      '- complete active-owner coverage and runtime enforcement remain separate D06 work',
    );
  }
}
