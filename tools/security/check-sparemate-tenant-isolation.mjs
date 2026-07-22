#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import yaml from 'js-yaml';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..');
export const DEFAULT_VALUES_PATH = path.join(
  repoRoot,
  'deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml',
);

const ACTIVE_TENANT = 'sparemate';
const RETIRED_TENANTS = ['indian-oil-corp'];
const DISABLED_MODULES = ['operationsLedger', 'forensics'];

function strings(values) {
  return Array.isArray(values)
    ? values
        .filter((value) => typeof value === 'string')
        .map((value) => value.trim())
        .filter(Boolean)
    : [];
}
function commaList(value) {
  return typeof value === 'string'
    ? value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
    : [];
}
function unique(values) {
  return new Set(values).size === values.length;
}
function sameSet(left, right) {
  return left.length === right.length && left.every((value) => right.includes(value));
}

export function validateSparemateTenantProfile(values) {
  const errors = [];
  const tenants = Array.isArray(values?.tenantCatalog?.tenants) ? values.tenantCatalog.tenants : [];
  const tenantIds = tenants
    .map((tenant) => tenant?.realm ?? tenant?.id)
    .filter((tenantId) => typeof tenantId === 'string' && tenantId.trim())
    .map((tenantId) => tenantId.trim());
  const allowedTenants = strings(values?.mobileApi?.allowedTenants);
  const runtimeAllowedTenants = commaList(
    values?.runtimePlaceholders?.['keycloak-allowed-tenants-overlay'],
  );
  const keycloakRealms = Array.isArray(values?.keycloakBootstrap?.extraRealms)
    ? values.keycloakBootstrap.extraRealms
        .map((realm) => realm?.realm)
        .filter((realm) => typeof realm === 'string' && realm.trim())
        .map((realm) => realm.trim())
    : [];

  if (!tenantIds.length || !unique(tenantIds))
    errors.push('tenantCatalog must contain unique non-empty tenant realms.');
  if (!tenantIds.includes(ACTIVE_TENANT))
    errors.push(`${ACTIVE_TENANT} must be an independent active tenant realm.`);
  for (const retiredTenant of RETIRED_TENANTS) {
    if (tenantIds.includes(retiredTenant))
      errors.push(`${retiredTenant} must be absent from the active tenant catalog.`);
    if (allowedTenants.includes(retiredTenant))
      errors.push(`${retiredTenant} must be absent from the Mobile allowlist.`);
    if (runtimeAllowedTenants.includes(retiredTenant))
      errors.push(`${retiredTenant} must be absent from the Keycloak runtime allowlist.`);
    if (keycloakRealms.includes(retiredTenant))
      errors.push(`${retiredTenant} must be absent from future Keycloak bootstrap jobs.`);
  }
  if (!sameSet(tenantIds, allowedTenants))
    errors.push('Mobile allowed tenants must exactly match the active tenant catalog.');
  if (!sameSet(tenantIds, runtimeAllowedTenants))
    errors.push('Keycloak runtime allowed tenants must exactly match the active tenant catalog.');

  const sparemate = tenants.find((tenant) => (tenant?.realm ?? tenant?.id) === ACTIVE_TENANT);
  if (sparemate) {
    if (sparemate.displayName !== 'Sparemate')
      errors.push('Sparemate must use the customer-facing display name Sparemate.');
    for (const moduleName of DISABLED_MODULES) {
      if (sparemate?.modules?.[moduleName] !== false)
        errors.push(`Sparemate ${moduleName} must be explicitly disabled.`);
    }
    const discoveryEmails = strings(sparemate?.discovery?.emails).map((value) =>
      value.toLowerCase(),
    );
    const discoveryDomains = strings(sparemate?.discovery?.emailDomains);
    if (!discoveryEmails.includes('sparemate-admin@veyviz.com'))
      errors.push('Sparemate discovery must include its explicitly provisioned admin identity.');
    if (!discoveryEmails.includes('sparemate-viewer@veyviz.com'))
      errors.push('Sparemate discovery must include its explicitly provisioned viewer identity.');
    if (discoveryDomains.length)
      errors.push('Sparemate domain-wide discovery must remain disabled during pre-onboarding.');
    if (/indian[ -]?oil|indianoil/i.test(JSON.stringify(sparemate)))
      errors.push(
        'Sparemate configuration must not inherit Indian Oil identity or report metadata.',
      );
  }
  if (!keycloakRealms.includes(ACTIVE_TENANT))
    errors.push('Sparemate must have an independent Keycloak bootstrap realm.');
  const sparemateRealm = values?.keycloakBootstrap?.extraRealms?.find?.(
    (realm) => realm?.realm === ACTIVE_TENANT,
  );
  if (sparemateRealm) {
    const admin = String(sparemateRealm.adminUsername ?? '')
      .trim()
      .toLowerCase();
    const viewer = String(sparemateRealm.viewerUsername ?? '')
      .trim()
      .toLowerCase();
    if (admin !== 'sparemate-admin@veyviz.com' || viewer !== 'sparemate-viewer@veyviz.com')
      errors.push(
        'Sparemate Keycloak bootstrap identities must use the approved separate accounts.',
      );
    if (!admin || !viewer || admin === viewer)
      errors.push('Sparemate admin and viewer bootstrap identities must be distinct.');
  }
  return errors;
}

export function validateDisabledModuleAuthorizationSources({ operationsLedger, forensics }) {
  const errors = [];
  if (
    !/resolveTenantOperationsLedgerConfig/.test(operationsLedger) ||
    !/Operations Ledger is disabled for this tenant/.test(operationsLedger) ||
    !/ForbiddenException/.test(operationsLedger)
  )
    errors.push('Operations Ledger API must reject tenants whose module is disabled.');
  if (
    !/resolveTenantForensicsConfig/.test(forensics) ||
    !/Forensics is disabled for this tenant/.test(forensics) ||
    !/ForbiddenException/.test(forensics)
  )
    errors.push('Forensics API must reject tenants whose module is disabled.');
  return errors;
}

export function validateWrongTenantRegressionSources({ iam, topology, forensics }) {
  const errors = [];
  if (!/without deleting the same id from another tenant/.test(iam))
    errors.push('IAM must retain its cross-tenant same-id regression proof.');
  if (!/tenantId/.test(topology) || !/rejects/.test(topology))
    errors.push('Topology must retain tenant-bound rejection regression proof.');
  if (
    !/tenantId/.test(forensics) ||
    !/(another tenant|cross-tenant|different tenant)/i.test(forensics)
  )
    errors.push('Forensics must retain a tenant-bound negative-access regression proof.');
  return errors;
}

function read(relativePath) {
  return readFileSync(path.join(repoRoot, relativePath), 'utf8');
}
function main() {
  const valuesPath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_VALUES_PATH;
  const values = yaml.load(readFileSync(valuesPath, 'utf8'));
  const errors = [
    ...validateSparemateTenantProfile(values),
    ...validateDisabledModuleAuthorizationSources({
      operationsLedger: read(
        'services/api-gateway/src/api/operations-ledger/operations-ledger.service.ts',
      ),
      forensics: read('services/api-gateway/src/api/forensics/forensics.service.ts'),
    }),
    ...validateWrongTenantRegressionSources({
      iam: read('services/iam/src/domain/iam.bindings.spec.ts'),
      topology: read('services/topology/src/domains/topology/topology.service.spec.ts'),
      forensics: read('services/forensics/src/services/forensics.store.spec.ts'),
    }),
  ];
  if (errors.length) {
    console.error('Sparemate tenant isolation gate failed:');
    errors.forEach((error) => console.error(`- ${error}`));
    process.exit(1);
  }
  console.log('Sparemate tenant isolation gate passed.');
}
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) main();
