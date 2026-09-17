import { z } from 'zod';

import { OperationsRulePackIdSchema } from './operations-ledger';

/**
 * The runtime tenant-catalog projection document (pack 03 WI-4).
 *
 * Today "the tenant list" is not one thing: it is five independent deploy-time surfaces
 * rendered from Helm `tenantCatalog.tenants` into ConfigMaps (00-current-state C1). Creating a
 * tenant without a deploy means replacing all five coherently, or a tenant exists on some
 * screens and not others. This module is the wire contract for the single document that
 * replaces them: `revision` plus the five surfaces, generated from the tenant aggregate and the
 * entitlement snapshot by ONE function. L1 builds that function and shares it with the pack 01
 * WI-2 import-parity test; this file only fixes the shape.
 *
 * The shapes below are field-for-field faithful to the ACTUAL producers and consumers, verified
 * on 2026-08-05:
 *  - producer: `deploy/helm/veyviz-hub/templates/_helpers.tpl:181-264`
 *    (`tenantDiscoveryConfigJson`, `tenantWorkspaceCatalogJson`, `reportTenantCatalogJson`,
 *    `operationsLedgerTenantConfigJson`)
 *  - consumers: `apps/web/lib/auth/tenant-discovery.ts:1-69`,
 *    `libs/shared/src/domain/tenant-workspace-catalog.ts:1-47`,
 *    `services/reports/src/services/reports.service.ts:73,117-129`
 *  - validation gate: `tools/deploy/validate-helm-runtime-chart.mjs:628-651`
 *
 * This module is reachable from the browser through the `@veyviz/shared` barrel, so it stays
 * free of Node built-ins.
 */

/**
 * The safe-realm charset every consumer independently enforces before it will accept a catalog
 * key (`SAFE_REALM_KEY` in tenant-workspace-catalog.ts, `SAFE_REALM_PATTERN` in
 * tenant-discovery.ts). A realm that fails this is silently dropped downstream, so the
 * projection refuses it at the source instead.
 */
export const tenantRealmSchema = z
  .string()
  .regex(/^[A-Za-z0-9._-]+$/)
  .min(1)
  .max(100);

/**
 * Surface 1 — `TENANT_DISCOVERY_CONFIG_JSON`: web login discovery + gateway tenant labels.
 *
 * `emails` and `emailDomains` are always-present arrays: the Helm helper defaults both to `[]`
 * (`_helpers.tpl:187-189`), so a consumer never has to distinguish "absent" from "empty". The
 * projection keeps that guarantee rather than making them optional.
 */
export const tenantDiscoveryEntrySchema = z.object({
  realm: tenantRealmSchema,
  displayName: z.string().trim().min(1).max(200),
  emails: z.array(z.string().trim().min(1)),
  emailDomains: z.array(z.string().trim().min(1)),
});

export const tenantDiscoveryProjectionSchema = z.object({
  tenants: z.array(tenantDiscoveryEntrySchema),
});

/**
 * Surface 2 — `TENANT_WORKSPACE_CATALOG_JSON`: analytics / topology / web workspace names.
 *
 * A map keyed by realm, matching `parseTenantWorkspaceCatalog`. `siteName` is optional because
 * that parser omits the key entirely when the value is blank.
 */
export const tenantWorkspaceCatalogEntrySchema = z.object({
  displayName: z.string().trim().min(1),
  siteName: z.string().trim().min(1).optional(),
});

export const tenantWorkspaceCatalogProjectionSchema = z.record(
  tenantRealmSchema,
  tenantWorkspaceCatalogEntrySchema,
);

/**
 * Surface 3 — `REPORT_TENANT_CATALOG_JSON`: the reports scheduler's ONLY tenant source.
 *
 * Every field is optional on the wire, matching `TenantReportIdentity` in reports.service.ts;
 * 160 is that service's `REPORT_IDENTITY_FIELD_MAX_LENGTH`, past which it truncates.
 *
 * The chart validator (`validate-helm-runtime-chart.mjs:628-651`) additionally requires a
 * non-blank `siteName` AND `preparedFor` for every allowlisted tenant. That stays a
 * deploy/validation-gate rule, deliberately not a wire rule: the gate is asserting that a
 * production catalog is complete, while the wire shape must be able to carry a tenant that is
 * mid-provisioning and not yet complete.
 */
export const tenantReportCatalogEntrySchema = z.object({
  siteName: z.string().max(160).optional(),
  siteLocation: z.string().max(160).optional(),
  preparedFor: z.string().max(160).optional(),
  siteScope: z.string().max(160).optional(),
});

export const tenantReportCatalogProjectionSchema = z.record(
  tenantRealmSchema,
  tenantReportCatalogEntrySchema,
);

/**
 * Surface 4 — `OPERATIONS_LEDGER_TENANT_CONFIG_JSON`.
 *
 * `enabled` is REQUIRED, unlike the rest. The Helm producer builds the entry as
 * `dict "enabled" $enabled` unconditionally (`_helpers.tpl:240-247`), so it is always on the
 * wire — and an omitted `enabled` does not mean "unknown", it means the consumer falls back to
 * the global default of `true`. Making it optional would let a disabled tenant silently switch
 * ON, which is fail-open on a feature gate.
 *
 * The other four keys ARE conditionally emitted (`_helpers.tpl:248-259`) and stay optional: for
 * those, missing genuinely means "inherit the default".
 *
 * `rulePacks` reuses `OperationsRulePackIdSchema` rather than free text. A rule pack name outside
 * that enum would pass projection validation here and then throw inside operations-ledger, one
 * hop from its source, and the consumer would never ack the revision.
 */
export const tenantOperationsLedgerConfigEntrySchema = z.object({
  enabled: z.boolean(),
  enabledSiteIds: z.array(z.string()).optional(),
  rulePacks: z.array(OperationsRulePackIdSchema).optional(),
  identityEnabled: z.boolean().optional(),
  reportsEnabled: z.boolean().optional(),
});

export const tenantOperationsLedgerConfigProjectionSchema = z.record(
  tenantRealmSchema,
  tenantOperationsLedgerConfigEntrySchema,
);

/**
 * Surface 5 — the allowlists.
 *
 * Today these travel as comma-separated env strings (`KEYCLOAK_ALLOWED_TENANTS`,
 * `MOBILE_API_V1_ALLOWED_TENANTS`, `MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS`). The
 * projection carries them as arrays: CSV splitting is a transport detail of the env fallback,
 * not part of the catalog contract.
 */
export const tenantAllowlistsProjectionSchema = z.object({
  keycloakAllowedTenants: z.array(tenantRealmSchema),
  mobileApiV1AllowedTenants: z.array(tenantRealmSchema),
  mobileNativeCredentialLoginAllowedTenants: z.array(tenantRealmSchema),
});

/**
 * Surface 6 — per-tenant lifecycle state (pack 06 WI-1).
 *
 * WI-1 puts enforcement on the gateway: `OidcGuard` checks the projection's `lifecycleState`
 * after tenant resolution and answers 403 with the stable code `tenant_suspended` for `SUSPENDED`
 * and for the deletion-chain states. That check needs the state on the runtime catalog; without
 * it, suspending a tenant means a redeploy, which is the C1 failure this document exists to
 * remove.
 *
 * The literals are duplicated from `TENANT_LIFECYCLE_STATES` in `@veyviz/contracts` rather than
 * imported: `libs/shared` must not depend on `libs/contracts` — the dependency runs the other way
 * and this module is browser-reachable. `tools/contracts/tenancy-contract-set.test.mjs` pins the
 * two lists equal and in order, so the duplication cannot drift.
 */
export const tenantLifecycleStateSchema = z.enum([
  'DRAFT',
  'VALIDATING',
  'PENDING_APPROVAL',
  'PROVISIONING',
  'VERIFYING',
  'ACTIVE',
  'PROVISIONING_FAILED',
  'SUSPENDING',
  'SUSPENDED',
  'REACTIVATING',
  'DELETION_REQUESTED',
  'FROZEN',
  'RETENTION_HOLD',
  'PURGE_APPROVED',
  'PURGING',
  'DELETED',
  'MIGRATING',
]);

/**
 * The versioned projection document returned by `tenancy.catalog.get`.
 *
 * `revision` is what consumers ack back through `tenancy.component-status.report`; the saga's
 * catalog step does not exit until every consumer reports at least this revision.
 *
 * The `superRefine` is the cross-surface coherence rule, and it is the reason this document
 * exists. Validating the five surfaces independently would accept exactly the C1 split-brain the
 * projection is meant to kill: a realm allowlisted for login but absent from `reportCatalog`
 * signs in fine and its scheduled reports silently never run. Nothing enforces this today except
 * the deploy-time chart validator (`tools/deploy/validate-helm-runtime-chart.mjs:544-718`), which
 * cannot see a catalog produced at runtime.
 *
 * The rule is PRESENCE, not completeness: every `keycloakAllowedTenants` realm must appear in
 * discovery, the workspace catalog, the report catalog AND the operations-ledger config, while
 * the entries themselves stay loose enough to carry a mid-provisioning tenant (see the
 * report-catalog note above). `operationsLedgerConfig` is a presence surface for the same reason
 * as the rest: `resolveBootstrapTenantConfigs` builds its tenant configs from the entries of
 * `OPERATIONS_LEDGER_TENANT_CONFIG_JSON`, so a tenant absent from that map gets no bootstrap
 * config at all — the global defaults fill in missing FIELDS of a present entry, never a missing
 * tenant. "Off" is expressed as an explicit `enabled: false` entry, not as absence.
 *
 * The reverse direction is also checked, with `discovery` as the tenant universe: every key of
 * the workspace catalog, the report catalog and the operations-ledger config, and every realm in
 * all three allowlists, must appear in `discovery.tenants`. Presence alone only catches a tenant
 * that was half-created; the reverse catches one that was half-deleted. A realm left behind in
 * `reportCatalog` keeps being enumerated by the reports scheduler — `REPORT_TENANT_CATALOG_JSON`
 * is its sole tenant source — so a deleted tenant would keep receiving scheduled reports.
 *
 * Finally, every discovery realm must have a `lifecycle` entry: the pack 06 WI-1 gateway check is
 * fail-open if a tenant simply has no state on the projection.
 */
export const tenantCatalogProjectionSchema = z
  .object({
    revision: z.number().int().positive(),
    generatedAt: z.string().datetime({ offset: true }),
    discovery: tenantDiscoveryProjectionSchema,
    workspaceCatalog: tenantWorkspaceCatalogProjectionSchema,
    reportCatalog: tenantReportCatalogProjectionSchema,
    operationsLedgerConfig: tenantOperationsLedgerConfigProjectionSchema,
    allowlists: tenantAllowlistsProjectionSchema,
    lifecycle: z.record(tenantRealmSchema, tenantLifecycleStateSchema),
  })
  .superRefine((projection, ctx) => {
    const discoveryRealms = new Set(projection.discovery.tenants.map((tenant) => tenant.realm));
    const surfaces = [
      ['discovery', discoveryRealms],
      ['workspaceCatalog', new Set(Object.keys(projection.workspaceCatalog))],
      ['reportCatalog', new Set(Object.keys(projection.reportCatalog))],
      ['operationsLedgerConfig', new Set(Object.keys(projection.operationsLedgerConfig))],
    ] as const;

    for (const realm of projection.allowlists.keycloakAllowedTenants) {
      for (const [surface, present] of surfaces) {
        if (!present.has(realm)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [surface],
            message: `allowlisted tenant ${realm} is missing from ${surface}`,
          });
        }
      }
    }

    for (const [surface, present] of surfaces) {
      if (surface === 'discovery') continue;
      for (const realm of present) {
        if (!discoveryRealms.has(realm)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [surface, realm],
            message: `${surface} carries tenant ${realm}, which is absent from discovery`,
          });
        }
      }
    }

    for (const [allowlist, realms] of Object.entries(projection.allowlists)) {
      for (const realm of realms) {
        if (!discoveryRealms.has(realm)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['allowlists', allowlist],
            message: `allowlist ${allowlist} carries tenant ${realm}, which is absent from discovery`,
          });
        }
      }
    }

    const lifecycleRealms = new Set(Object.keys(projection.lifecycle));
    for (const realm of discoveryRealms) {
      if (!lifecycleRealms.has(realm)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lifecycle', realm],
          message: `discovery tenant ${realm} has no lifecycle state`,
        });
      }
    }
  });

export type TenantRealm = z.infer<typeof tenantRealmSchema>;
export type TenantDiscoveryEntry = z.infer<typeof tenantDiscoveryEntrySchema>;
export type TenantDiscoveryProjection = z.infer<typeof tenantDiscoveryProjectionSchema>;
export type TenantWorkspaceCatalogProjectionEntry = z.infer<
  typeof tenantWorkspaceCatalogEntrySchema
>;
export type TenantWorkspaceCatalogProjection = z.infer<
  typeof tenantWorkspaceCatalogProjectionSchema
>;
export type TenantReportCatalogEntry = z.infer<typeof tenantReportCatalogEntrySchema>;
export type TenantReportCatalogProjection = z.infer<typeof tenantReportCatalogProjectionSchema>;
export type TenantOperationsLedgerConfigEntry = z.infer<
  typeof tenantOperationsLedgerConfigEntrySchema
>;
export type TenantOperationsLedgerConfigProjection = z.infer<
  typeof tenantOperationsLedgerConfigProjectionSchema
>;
export type TenantAllowlistsProjection = z.infer<typeof tenantAllowlistsProjectionSchema>;
export type TenantCatalogLifecycleState = z.infer<typeof tenantLifecycleStateSchema>;
export type TenantCatalogProjection = z.infer<typeof tenantCatalogProjectionSchema>;
