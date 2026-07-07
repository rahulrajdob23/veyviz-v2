import {
  CAPABILITY_PACK_CATALOG,
  CONNECTIVITY_MODES,
  type CapabilityPackCatalogEntry,
  type CapabilityPackState,
  type ConnectivityMode,
} from './capability-pack-catalog';
import {
  findCapabilityPackIdsForMenuId,
  type MenuProjection,
  type MenuProjectionItem,
} from './menu-projection';
import {
  SERVICE_PACK_CATALOG,
  SERVICE_PACK_PLACEMENTS,
  SERVICE_PACK_STATES,
  type ServicePackCatalogEntry,
  type ServicePackPlacement,
  type ServicePackState,
} from './service-pack-catalog';

export const TENANT_DEPLOYMENT_PROFILE_API_VERSION = 'veyviz.io/v1alpha1' as const;
export const TENANT_DEPLOYMENT_PROFILE_KIND = 'TenantDeploymentProfile' as const;
export const ENVIRONMENT_PROFILE_NAMES = ['dev', 'stage', 'prod'] as const;
export const ENVIRONMENT_PROFILE_PLATFORM = 'gke-standard-regional' as const;
export const ISOLATION_TIERS = ['shared', 'premium-cell', 'dedicated-cluster'] as const;
export const INGRESS_CLASSES = ['gke', 'istio-selective'] as const;

export type EnvironmentProfileName = (typeof ENVIRONMENT_PROFILE_NAMES)[number];
export type EnvironmentProfilePlatform = typeof ENVIRONMENT_PROFILE_PLATFORM;
export type IsolationTier = (typeof ISOLATION_TIERS)[number];
export type IngressClass = (typeof INGRESS_CLASSES)[number];

export interface TenantDeploymentProfile {
  apiVersion: typeof TENANT_DEPLOYMENT_PROFILE_API_VERSION;
  kind: typeof TENANT_DEPLOYMENT_PROFILE_KIND;
  metadata: {
    name: string;
    labels?: Record<string, string>;
  };
  spec: {
    tenant: {
      id: string;
      displayName?: string;
      keycloakRealm: string;
      hosts: string[];
    };
    environmentProfile: {
      name: EnvironmentProfileName;
      platform: EnvironmentProfilePlatform;
      region: string;
      clusterRef: string;
    };
    isolation: {
      tier: IsolationTier;
      cellRef: string;
      namespace: string;
      dedicatedClusterApproved?: boolean;
    };
    connectivity: {
      mode: ConnectivityMode;
      ingressClass: IngressClass;
      staticExternalIpRef?: string;
    };
    security: {
      workloadIdentity: true;
      secretManager: true;
      humanAuthRealmRef: string;
      machineAuthIssuerRef?: string;
      machineAuthCaSecretRef?: string;
    };
    capabilityPacks: TenantCapabilityPack[];
    servicePacks: TenantServicePack[];
    menuProjection: MenuProjection;
    validation: TenantDeploymentProfileValidationPolicy;
  };
}

export interface TenantCapabilityPack {
  id: string;
  version: string;
  state: CapabilityPackState;
  servicePackRefs: string[];
}

export interface TenantServicePack {
  id: string;
  version: string;
  state: ServicePackState;
  placement: ServicePackPlacement;
  capabilityPackRefs: string[];
}

export interface TenantDeploymentProfileValidationPolicy {
  denyUnknownCapabilityPacks: true;
  denyUnknownServicePacks: true;
  denyIndependentMenuProjection: true;
  denyServicePackWithoutCapabilityPack: true;
  denyMenuProjectionWithoutCapabilityPack: true;
}

export type TenantDeploymentProfileValidationIssueCode =
  | 'invalid-document-shape'
  | 'invalid-environment-profile'
  | 'invalid-environment-platform'
  | 'invalid-connectivity-mode'
  | 'invalid-isolation-tier'
  | 'invalid-ingress-class'
  | 'invalid-security-profile'
  | 'invalid-capability-pack-state'
  | 'invalid-service-pack-state'
  | 'invalid-service-pack-placement'
  | 'unknown-capability-pack'
  | 'unknown-service-pack'
  | 'invalid-menu-projection-source'
  | 'independent-menu-projection'
  | 'menu-without-enabled-capability-pack'
  | 'service-pack-without-enabled-capability-pack'
  | 'invalid-service-pack-placement-for-isolation';

export interface TenantDeploymentProfileValidationIssue {
  code: TenantDeploymentProfileValidationIssueCode;
  path: string;
  message: string;
}

export interface TenantDeploymentProfileValidationResult {
  valid: boolean;
  issues: TenantDeploymentProfileValidationIssue[];
}

export interface TenantDeploymentProfileValidationOptions {
  capabilityCatalog?: readonly CapabilityPackCatalogEntry[];
  servicePackCatalog?: readonly ServicePackCatalogEntry[];
}

export function validateTenantDeploymentProfile(
  candidate: unknown,
  options: TenantDeploymentProfileValidationOptions = {},
): TenantDeploymentProfileValidationResult {
  const issues: TenantDeploymentProfileValidationIssue[] = [];
  const profile = asRecord(candidate);

  if (!profile) {
    addIssue(issues, 'invalid-document-shape', '', 'TenantDeploymentProfile must be an object.');
    return toValidationResult(issues);
  }

  const spec = asRecord(profile.spec);
  if (!spec) {
    addIssue(issues, 'invalid-document-shape', 'spec', 'spec must be an object.');
    return toValidationResult(issues);
  }

  validateEnvironmentProfile(spec, issues);
  validateIsolation(spec, issues);
  validateConnectivity(spec, issues);
  validateSecurityProfile(spec, issues);

  const capabilityCatalog = options.capabilityCatalog ?? CAPABILITY_PACK_CATALOG;
  const servicePackCatalog = options.servicePackCatalog ?? SERVICE_PACK_CATALOG;
  const catalogCapabilityIds = new Set(capabilityCatalog.map((entry) => entry.id));
  const catalogServicePackIds = new Set(servicePackCatalog.map((entry) => entry.id));
  const validationPolicy = readValidationPolicy(spec);

  const enabledCapabilityPackIds = collectEnabledCapabilityPackIds(
    spec,
    catalogCapabilityIds,
    validationPolicy,
    issues,
  );

  validateServicePacks(
    spec,
    catalogServicePackIds,
    enabledCapabilityPackIds,
    validationPolicy,
    issues,
  );
  validateMenuProjection(
    spec,
    capabilityCatalog,
    enabledCapabilityPackIds,
    validationPolicy,
    issues,
  );

  return toValidationResult(issues);
}

export function assertValidTenantDeploymentProfile(
  candidate: unknown,
  options: TenantDeploymentProfileValidationOptions = {},
): asserts candidate is TenantDeploymentProfile {
  const result = validateTenantDeploymentProfile(candidate, options);
  if (!result.valid) {
    throw new Error(result.issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n'));
  }
}

function validateEnvironmentProfile(
  spec: Record<string, unknown>,
  issues: TenantDeploymentProfileValidationIssue[],
): void {
  const environmentProfile = asRecord(spec.environmentProfile);
  if (!environmentProfile) {
    addIssue(
      issues,
      'invalid-environment-profile',
      'spec.environmentProfile',
      'environmentProfile must be an object.',
    );
    return;
  }

  if (!isOneOf(ENVIRONMENT_PROFILE_NAMES, environmentProfile.name)) {
    addIssue(
      issues,
      'invalid-environment-profile',
      'spec.environmentProfile.name',
      'environmentProfile.name must be one of dev, stage, or prod.',
    );
  }

  if (environmentProfile.platform !== ENVIRONMENT_PROFILE_PLATFORM) {
    addIssue(
      issues,
      'invalid-environment-platform',
      'spec.environmentProfile.platform',
      'environmentProfile.platform must be gke-standard-regional.',
    );
  }
}

function validateIsolation(
  spec: Record<string, unknown>,
  issues: TenantDeploymentProfileValidationIssue[],
): void {
  const isolation = asRecord(spec.isolation);
  if (!isolation) {
    addIssue(issues, 'invalid-isolation-tier', 'spec.isolation', 'isolation must be an object.');
    return;
  }

  if (!isOneOf(ISOLATION_TIERS, isolation.tier)) {
    addIssue(
      issues,
      'invalid-isolation-tier',
      'spec.isolation.tier',
      'isolation.tier must be shared, premium-cell, or dedicated-cluster.',
    );
  }
}

function validateConnectivity(
  spec: Record<string, unknown>,
  issues: TenantDeploymentProfileValidationIssue[],
): void {
  const connectivity = asRecord(spec.connectivity);
  if (!connectivity) {
    addIssue(
      issues,
      'invalid-connectivity-mode',
      'spec.connectivity',
      'connectivity must be an object.',
    );
    return;
  }

  if (!isOneOf(CONNECTIVITY_MODES, connectivity.mode)) {
    addIssue(
      issues,
      'invalid-connectivity-mode',
      'spec.connectivity.mode',
      'connectivity.mode must be tailscale, customer-vpn, dual, or public-mtls.',
    );
  }

  if (!isOneOf(INGRESS_CLASSES, connectivity.ingressClass)) {
    addIssue(
      issues,
      'invalid-ingress-class',
      'spec.connectivity.ingressClass',
      'connectivity.ingressClass must be gke or istio-selective.',
    );
  }
}

function validateSecurityProfile(
  spec: Record<string, unknown>,
  issues: TenantDeploymentProfileValidationIssue[],
): void {
  const security = asRecord(spec.security);
  if (!security) {
    addIssue(issues, 'invalid-security-profile', 'spec.security', 'security must be an object.');
    return;
  }

  if (security.workloadIdentity !== true) {
    addIssue(
      issues,
      'invalid-security-profile',
      'spec.security.workloadIdentity',
      'security.workloadIdentity must be true.',
    );
  }

  if (security.secretManager !== true) {
    addIssue(
      issues,
      'invalid-security-profile',
      'spec.security.secretManager',
      'security.secretManager must be true.',
    );
  }
}

function collectEnabledCapabilityPackIds(
  spec: Record<string, unknown>,
  catalogCapabilityIds: ReadonlySet<string>,
  validationPolicy: ResolvedValidationPolicy,
  issues: TenantDeploymentProfileValidationIssue[],
): Set<string> {
  const enabledCapabilityPackIds = new Set<string>();
  const capabilityPacks = readRecordArray(spec.capabilityPacks);

  capabilityPacks.forEach((capabilityPack, index) => {
    const path = `spec.capabilityPacks[${index}]`;
    const id = readString(capabilityPack.id);
    const state = readString(capabilityPack.state);

    if (!isOneOf(['enabled', 'disabled'] as const, state)) {
      addIssue(
        issues,
        'invalid-capability-pack-state',
        `${path}.state`,
        'capability pack state must be enabled or disabled.',
      );
    }

    if (id && validationPolicy.denyUnknownCapabilityPacks && !catalogCapabilityIds.has(id)) {
      addIssue(issues, 'unknown-capability-pack', `${path}.id`, `Unknown CapabilityPack "${id}".`);
    }

    if (id && state === 'enabled') {
      enabledCapabilityPackIds.add(id);
    }
  });

  return enabledCapabilityPackIds;
}

function validateServicePacks(
  spec: Record<string, unknown>,
  catalogServicePackIds: ReadonlySet<string>,
  enabledCapabilityPackIds: ReadonlySet<string>,
  validationPolicy: ResolvedValidationPolicy,
  issues: TenantDeploymentProfileValidationIssue[],
): void {
  const servicePacks = readRecordArray(spec.servicePacks);
  const isolationTier = readString(asRecord(spec.isolation)?.tier);

  servicePacks.forEach((servicePack, index) => {
    const path = `spec.servicePacks[${index}]`;
    const id = readString(servicePack.id);
    const state = readString(servicePack.state);
    const placement = readString(servicePack.placement);
    const capabilityPackRefs = readStringArray(servicePack.capabilityPackRefs);

    if (!isOneOf(SERVICE_PACK_STATES, state)) {
      addIssue(
        issues,
        'invalid-service-pack-state',
        `${path}.state`,
        'service pack state must be deployed, shared-reference, or omitted.',
      );
    }

    if (!isOneOf(SERVICE_PACK_PLACEMENTS, placement)) {
      addIssue(
        issues,
        'invalid-service-pack-placement',
        `${path}.placement`,
        'service pack placement must be shared or tenant-dedicated.',
      );
    }

    if (id && validationPolicy.denyUnknownServicePacks && !catalogServicePackIds.has(id)) {
      addIssue(issues, 'unknown-service-pack', `${path}.id`, `Unknown ServicePack "${id}".`);
    }

    if (
      validationPolicy.denyServicePackWithoutCapabilityPack &&
      (state === 'deployed' || state === 'shared-reference') &&
      !capabilityPackRefs.some((capabilityPackId) => enabledCapabilityPackIds.has(capabilityPackId))
    ) {
      addIssue(
        issues,
        'service-pack-without-enabled-capability-pack',
        `${path}.capabilityPackRefs`,
        `ServicePack "${id ?? '(missing id)'}" is ${state} without an enabled CapabilityPack.`,
      );
    }

    validateServicePackPlacementForIsolation(path, id, state, placement, isolationTier, issues);
  });
}

function validateServicePackPlacementForIsolation(
  path: string,
  id: string | undefined,
  state: string | undefined,
  placement: string | undefined,
  isolationTier: string | undefined,
  issues: TenantDeploymentProfileValidationIssue[],
): void {
  if (state === 'omitted' || !isOneOf(SERVICE_PACK_STATES, state)) {
    return;
  }

  if (!isOneOf(SERVICE_PACK_PLACEMENTS, placement) || !isOneOf(ISOLATION_TIERS, isolationTier)) {
    return;
  }

  if (isolationTier === 'shared' && (state !== 'shared-reference' || placement !== 'shared')) {
    addIssue(
      issues,
      'invalid-service-pack-placement-for-isolation',
      path,
      `ServicePack "${id ?? '(missing id)'}" must be a shared-reference with shared placement for shared tenants.`,
    );
    return;
  }

  if (
    (isolationTier === 'premium-cell' || isolationTier === 'dedicated-cluster') &&
    (state !== 'deployed' || placement !== 'tenant-dedicated')
  ) {
    addIssue(
      issues,
      'invalid-service-pack-placement-for-isolation',
      path,
      `ServicePack "${id ?? '(missing id)'}" must be deployed with tenant-dedicated placement for ${isolationTier} tenants.`,
    );
  }
}

function validateMenuProjection(
  spec: Record<string, unknown>,
  capabilityCatalog: readonly CapabilityPackCatalogEntry[],
  enabledCapabilityPackIds: ReadonlySet<string>,
  validationPolicy: ResolvedValidationPolicy,
  issues: TenantDeploymentProfileValidationIssue[],
): void {
  const menuProjection = asRecord(spec.menuProjection);
  if (!menuProjection) {
    addIssue(
      issues,
      'invalid-menu-projection-source',
      'spec.menuProjection',
      'menuProjection must be an object.',
    );
    return;
  }

  if (menuProjection.source !== 'capabilityPacks') {
    addIssue(
      issues,
      'invalid-menu-projection-source',
      'spec.menuProjection.source',
      'menuProjection.source must be capabilityPacks.',
    );
  }

  if (
    validationPolicy.denyIndependentMenuProjection &&
    menuProjection.independentConfigAllowed !== false
  ) {
    addIssue(
      issues,
      'independent-menu-projection',
      'spec.menuProjection.independentConfigAllowed',
      'menuProjection.independentConfigAllowed must be false.',
    );
  }

  if (!validationPolicy.denyMenuProjectionWithoutCapabilityPack) {
    return;
  }

  readMenuProjectionItems(menuProjection).forEach((item, index) => {
    const candidateCapabilityPackIds = resolveMenuItemCapabilityPackIds(item, capabilityCatalog);
    const hasEnabledCapabilityPack = candidateCapabilityPackIds.some((capabilityPackId) =>
      enabledCapabilityPackIds.has(capabilityPackId),
    );

    if (!hasEnabledCapabilityPack) {
      addIssue(
        issues,
        'menu-without-enabled-capability-pack',
        `spec.menuProjection.items[${index}]`,
        `MenuProjection item "${item.menuId}" has no enabled owning CapabilityPack.`,
      );
    }
  });
}

function resolveMenuItemCapabilityPackIds(
  item: MenuProjectionItem,
  capabilityCatalog: readonly CapabilityPackCatalogEntry[],
): string[] {
  if (item.capabilityPackId) {
    return [item.capabilityPackId];
  }

  return findCapabilityPackIdsForMenuId(item.menuId, capabilityCatalog);
}

function readMenuProjectionItems(menuProjection: Record<string, unknown>): MenuProjectionItem[] {
  return readRecordArray(menuProjection.items).flatMap((item) => {
    const menuId = readString(item.menuId);
    if (!menuId) {
      return [];
    }

    const capabilityPackId = readString(item.capabilityPackId);
    const routes = readStringArray(item.routes);

    return [
      {
        menuId,
        ...(capabilityPackId ? { capabilityPackId } : {}),
        ...(routes.length > 0 ? { routes } : {}),
      },
    ];
  });
}

type ResolvedValidationPolicy = {
  [Key in keyof TenantDeploymentProfileValidationPolicy]: boolean;
};

function readValidationPolicy(spec: Record<string, unknown>): ResolvedValidationPolicy {
  const validation = asRecord(spec.validation) ?? {};

  return {
    denyUnknownCapabilityPacks: readBoolean(validation.denyUnknownCapabilityPacks, true),
    denyUnknownServicePacks: readBoolean(validation.denyUnknownServicePacks, true),
    denyIndependentMenuProjection: readBoolean(validation.denyIndependentMenuProjection, true),
    denyServicePackWithoutCapabilityPack: readBoolean(
      validation.denyServicePackWithoutCapabilityPack,
      true,
    ),
    denyMenuProjectionWithoutCapabilityPack: readBoolean(
      validation.denyMenuProjectionWithoutCapabilityPack,
      true,
    ),
  };
}

function toValidationResult(
  issues: TenantDeploymentProfileValidationIssue[],
): TenantDeploymentProfileValidationResult {
  return {
    valid: issues.length === 0,
    issues,
  };
}

function addIssue(
  issues: TenantDeploymentProfileValidationIssue[],
  code: TenantDeploymentProfileValidationIssueCode,
  path: string,
  message: string,
): void {
  issues.push({ code, path, message });
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  return undefined;
}

function readRecordArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((entry) => {
    const record = asRecord(entry);
    return record ? [record] : [];
  });
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((entry): entry is string => typeof entry === 'string');
}

function readBoolean(value: unknown, defaultValue: boolean): boolean {
  return typeof value === 'boolean' ? value : defaultValue;
}

function isOneOf<const Values extends readonly string[]>(
  values: Values,
  value: unknown,
): value is Values[number] {
  return typeof value === 'string' && values.includes(value);
}
