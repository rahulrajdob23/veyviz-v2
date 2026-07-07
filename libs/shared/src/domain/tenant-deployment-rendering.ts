import {
  CAPABILITY_PACK_CATALOG,
  type CapabilityPackAuthSurface,
  type CapabilityPackCatalogEntry,
  type ConnectivityMode,
} from './capability-pack-catalog';
import { deriveMenuProjectionFromCapabilityPacks, type MenuProjection } from './menu-projection';
import {
  SERVICE_PACK_CATALOG,
  type ServicePackCatalogEntry,
  type ServicePackPlacement,
  type ServicePackState,
} from './service-pack-catalog';
import {
  validateTenantDeploymentProfile,
  type EnvironmentProfileName,
  type EnvironmentProfilePlatform,
  type IngressClass,
  type IsolationTier,
  type TenantCapabilityPack,
  type TenantDeploymentProfile,
  type TenantDeploymentProfileValidationIssue,
  type TenantDeploymentProfileValidationOptions,
  type TenantServicePack,
} from './tenant-deployment-profile';

export type TenantDeploymentRenderMode =
  | 'shared-runtime-reference'
  | 'tenant-dedicated-deployment'
  | 'omitted';

export type TenantDeploymentRenderIssueCode =
  | TenantDeploymentProfileValidationIssue['code']
  | 'unknown-required-service-pack'
  | 'required-service-pack-omitted'
  | 'service-pack-placement-not-allowed'
  | 'service-pack-shared-reference-not-allowed';

export interface TenantDeploymentRenderIssue {
  code: TenantDeploymentRenderIssueCode;
  path: string;
  message: string;
}

export type TenantDeploymentRenderOptions = TenantDeploymentProfileValidationOptions;

export interface RenderedTenantCapabilityPack {
  id: string;
  version: string;
  menuIds: readonly string[];
  routes: readonly string[];
  permissions: readonly string[];
  authSurface: CapabilityPackAuthSurface;
  servicePackRefs: readonly string[];
  connectivityModes: readonly ConnectivityMode[];
  validationChecks: readonly string[];
}

export interface RenderedTenantServicePack {
  id: string;
  version: string;
  state: ServicePackState;
  placement: ServicePackPlacement;
  capabilityPackRefs: readonly string[];
  services: readonly string[];
  allowedPlacements: readonly ServicePackPlacement[];
  sharedDependencies: readonly string[];
  tenantDedicatedResources: readonly string[];
  validationChecks: readonly string[];
  renderMode: TenantDeploymentRenderMode;
}

export interface TenantDeploymentDecisions {
  profileName: string;
  tenantId: string;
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
  };
  connectivity: {
    mode: ConnectivityMode;
    ingressClass: IngressClass;
    staticExternalIpRef?: string;
  };
  enabledCapabilityIds: readonly string[];
  enabledCapabilities: readonly RenderedTenantCapabilityPack[];
  servicePacks: readonly RenderedTenantServicePack[];
  menuProjection: MenuProjection;
}

export class TenantDeploymentRenderError extends Error {
  readonly issues: readonly TenantDeploymentRenderIssue[];

  constructor(issues: readonly TenantDeploymentRenderIssue[]) {
    super(issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n'));
    this.name = 'TenantDeploymentRenderError';
    this.issues = issues;
  }
}

export function renderTenantDeploymentDecisions(
  profile: TenantDeploymentProfile,
  options: TenantDeploymentRenderOptions = {},
): TenantDeploymentDecisions {
  const validation = validateTenantDeploymentProfile(profile, options);
  if (!validation.valid) {
    throw new TenantDeploymentRenderError(validation.issues);
  }

  const capabilityCatalog = options.capabilityCatalog ?? CAPABILITY_PACK_CATALOG;
  const servicePackCatalog = options.servicePackCatalog ?? SERVICE_PACK_CATALOG;
  const capabilityCatalogById = indexCatalogById(capabilityCatalog);
  const servicePackCatalogById = indexCatalogById(servicePackCatalog);
  const enabledCapabilityPacks = profile.spec.capabilityPacks.filter(
    (capabilityPack) => capabilityPack.state === 'enabled',
  );
  const enabledCapabilityIds = enabledCapabilityPacks.map((capabilityPack) => capabilityPack.id);
  const requiredServicePackRefs = collectRequiredServicePackRefs(
    enabledCapabilityPacks,
    capabilityCatalogById,
  );
  const explicitServicePacksById = indexTenantServicePacks(profile.spec.servicePacks);
  const issues = validateRequiredServicePackRefs(requiredServicePackRefs, servicePackCatalogById);

  const enabledCapabilities = enabledCapabilityPacks.flatMap((capabilityPack) => {
    const catalogEntry = capabilityCatalogById.get(capabilityPack.id);
    if (!catalogEntry) {
      return [];
    }

    return [renderCapabilityPack(capabilityPack, catalogEntry)];
  });
  const servicePacks = servicePackCatalog.map((catalogEntry) =>
    renderServicePackDecision(
      catalogEntry,
      requiredServicePackRefs,
      explicitServicePacksById.get(catalogEntry.id),
      profile.spec.isolation.tier,
      issues,
    ),
  );

  if (issues.length > 0) {
    throw new TenantDeploymentRenderError(issues);
  }

  return {
    profileName: profile.metadata.name,
    tenantId: profile.spec.tenant.id,
    environmentProfile: profile.spec.environmentProfile,
    isolation: {
      tier: profile.spec.isolation.tier,
      cellRef: profile.spec.isolation.cellRef,
      namespace: profile.spec.isolation.namespace,
    },
    connectivity: profile.spec.connectivity,
    enabledCapabilityIds,
    enabledCapabilities,
    servicePacks,
    menuProjection: deriveMenuProjectionFromCapabilityPacks(
      profile.spec.capabilityPacks,
      capabilityCatalog,
    ),
  };
}

function renderCapabilityPack(
  capabilityPack: TenantCapabilityPack,
  catalogEntry: CapabilityPackCatalogEntry,
): RenderedTenantCapabilityPack {
  return {
    id: capabilityPack.id,
    version: capabilityPack.version,
    menuIds: catalogEntry.menuIds,
    routes: catalogEntry.routes,
    permissions: catalogEntry.permissions,
    authSurface: catalogEntry.authSurface,
    servicePackRefs:
      capabilityPack.servicePackRefs.length > 0
        ? capabilityPack.servicePackRefs
        : catalogEntry.servicePackRefs,
    connectivityModes: catalogEntry.connectivityModes,
    validationChecks: catalogEntry.validationChecks,
  };
}

function renderServicePackDecision(
  catalogEntry: ServicePackCatalogEntry,
  requiredServicePackRefs: ReadonlyMap<string, readonly string[]>,
  explicitServicePack: TenantServicePack | undefined,
  isolationTier: IsolationTier,
  issues: TenantDeploymentRenderIssue[],
): RenderedTenantServicePack {
  const requiredCapabilityPackRefs = requiredServicePackRefs.get(catalogEntry.id) ?? [];
  const required = requiredCapabilityPackRefs.length > 0;
  const defaults = defaultServicePackStateForIsolation(isolationTier);
  const state = required ? (explicitServicePack?.state ?? defaults.state) : 'omitted';
  const placement = required
    ? (explicitServicePack?.placement ?? defaults.placement)
    : (explicitServicePack?.placement ?? 'shared');
  const capabilityPackRefs = required ? requiredCapabilityPackRefs : [];

  validateRenderedServicePackPlacement(catalogEntry, state, placement, isolationTier, issues);

  if (required && state === 'omitted') {
    issues.push({
      code: 'required-service-pack-omitted',
      path: servicePackPath(catalogEntry.id),
      message: `ServicePack "${catalogEntry.id}" is required by enabled CapabilityPack refs and cannot be omitted.`,
    });
  }

  return {
    id: catalogEntry.id,
    version: explicitServicePack?.version ?? catalogEntry.version,
    state,
    placement,
    capabilityPackRefs,
    services: catalogEntry.services,
    allowedPlacements: catalogEntry.allowedPlacements,
    sharedDependencies: catalogEntry.sharedDependencies,
    tenantDedicatedResources: catalogEntry.tenantDedicatedResources,
    validationChecks: catalogEntry.validationChecks,
    renderMode: renderModeForState(state),
  };
}

function validateRenderedServicePackPlacement(
  catalogEntry: ServicePackCatalogEntry,
  state: ServicePackState,
  placement: ServicePackPlacement,
  isolationTier: IsolationTier,
  issues: TenantDeploymentRenderIssue[],
): void {
  if (state === 'omitted') {
    return;
  }

  if (!catalogEntry.allowedPlacements.includes(placement)) {
    issues.push({
      code: 'service-pack-placement-not-allowed',
      path: servicePackPath(catalogEntry.id),
      message: `ServicePack "${catalogEntry.id}" cannot use ${placement} placement.`,
    });
  }

  if (state === 'shared-reference' && !catalogEntry.sharedReferenceAllowed) {
    issues.push({
      code: 'service-pack-shared-reference-not-allowed',
      path: servicePackPath(catalogEntry.id),
      message: `ServicePack "${catalogEntry.id}" does not allow shared-reference state.`,
    });
  }

  if (isolationTier === 'shared' && (state !== 'shared-reference' || placement !== 'shared')) {
    issues.push({
      code: 'invalid-service-pack-placement-for-isolation',
      path: servicePackPath(catalogEntry.id),
      message: `ServicePack "${catalogEntry.id}" must render as shared-reference with shared placement for shared tenants.`,
    });
    return;
  }

  if (
    (isolationTier === 'premium-cell' || isolationTier === 'dedicated-cluster') &&
    (state !== 'deployed' || placement !== 'tenant-dedicated')
  ) {
    issues.push({
      code: 'invalid-service-pack-placement-for-isolation',
      path: servicePackPath(catalogEntry.id),
      message: `ServicePack "${catalogEntry.id}" must render as deployed with tenant-dedicated placement for ${isolationTier} tenants.`,
    });
  }
}

function defaultServicePackStateForIsolation(isolationTier: IsolationTier): {
  state: ServicePackState;
  placement: ServicePackPlacement;
} {
  if (isolationTier === 'shared') {
    return {
      state: 'shared-reference',
      placement: 'shared',
    };
  }

  return {
    state: 'deployed',
    placement: 'tenant-dedicated',
  };
}

function renderModeForState(state: ServicePackState): TenantDeploymentRenderMode {
  if (state === 'shared-reference') {
    return 'shared-runtime-reference';
  }

  if (state === 'deployed') {
    return 'tenant-dedicated-deployment';
  }

  return 'omitted';
}

function collectRequiredServicePackRefs(
  enabledCapabilityPacks: readonly TenantCapabilityPack[],
  capabilityCatalogById: ReadonlyMap<string, CapabilityPackCatalogEntry>,
): Map<string, string[]> {
  const requiredServicePackRefs = new Map<string, string[]>();

  for (const capabilityPack of enabledCapabilityPacks) {
    const catalogEntry = capabilityCatalogById.get(capabilityPack.id);
    const servicePackRefs =
      capabilityPack.servicePackRefs.length > 0
        ? capabilityPack.servicePackRefs
        : (catalogEntry?.servicePackRefs ?? []);

    for (const servicePackId of servicePackRefs) {
      const capabilityPackRefs = requiredServicePackRefs.get(servicePackId) ?? [];
      capabilityPackRefs.push(capabilityPack.id);
      requiredServicePackRefs.set(servicePackId, capabilityPackRefs);
    }
  }

  return requiredServicePackRefs;
}

function validateRequiredServicePackRefs(
  requiredServicePackRefs: ReadonlyMap<string, readonly string[]>,
  servicePackCatalogById: ReadonlyMap<string, ServicePackCatalogEntry>,
): TenantDeploymentRenderIssue[] {
  const issues: TenantDeploymentRenderIssue[] = [];

  for (const servicePackId of requiredServicePackRefs.keys()) {
    if (!servicePackCatalogById.has(servicePackId)) {
      issues.push({
        code: 'unknown-required-service-pack',
        path: servicePackPath(servicePackId),
        message: `Required ServicePack "${servicePackId}" is not present in the ServicePack catalog.`,
      });
    }
  }

  return issues;
}

function indexCatalogById<Entry extends { id: string }>(
  entries: readonly Entry[],
): ReadonlyMap<string, Entry> {
  return new Map(entries.map((entry) => [entry.id, entry]));
}

function indexTenantServicePacks(
  servicePacks: readonly TenantServicePack[],
): ReadonlyMap<string, TenantServicePack> {
  return new Map(servicePacks.map((servicePack) => [servicePack.id, servicePack]));
}

function servicePackPath(servicePackId: string): string {
  return `spec.servicePacks[id=${servicePackId}]`;
}
