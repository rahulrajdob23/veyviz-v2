#!/usr/bin/env node
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const defaultEnvDir = path.join(repoRoot, 'deploy', 'k8s', 'profiles', 'env');
const defaultOutDir = path.join(repoRoot, 'rendered', 'k8s');
const defaultRenderedPrefix = 'rendered/k8s';
const outputFiles = [
  'capability-decisions.json',
  'service-pack-decisions.json',
  'menu-projection.compat.json',
  'env-cell-selection.json',
];
let prettierPromise;
let prettierConfigPromise;

try {
  const args = parseArgs(process.argv.slice(2));

  if (args.tenantPaths.length === 0) {
    printUsage();
    process.exitCode = 2;
  } else {
    const renderer = loadRenderer();
    const yaml = await loadYamlParser();
    const renderedPaths = [];

    for (const tenantPath of args.tenantPaths) {
      const profilePath = path.resolve(process.cwd(), tenantPath);
      const profile = await readStructuredFile(profilePath, yaml);
      const envProfile = await readEnvironmentProfile(profile, args.envDir, yaml);
      const decisions = renderer.renderTenantDeploymentDecisions(profile);
      const artifacts = buildRenderedArtifacts({
        profile,
        envProfile,
        decisions,
        capabilityCatalogById: renderer.CAPABILITY_PACK_CATALOG_BY_ID,
        renderedPrefix: args.renderedPrefix,
      });
      const outputDir = path.join(
        args.outDir,
        safePathSegment(decisions.environmentProfile.name),
        safePathSegment(decisions.isolation.cellRef),
        safePathSegment(decisions.tenantId),
      );

      await writeRenderedArtifacts(outputDir, artifacts);
      renderedPaths.push(toPosixPath(path.relative(repoRoot, outputDir)));
    }

    for (const renderedPath of renderedPaths) {
      console.log(`rendered ${renderedPath}`);
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}

function parseArgs(rawArgs) {
  const args = {
    envDir: defaultEnvDir,
    outDir: defaultOutDir,
    renderedPrefix: defaultRenderedPrefix,
    tenantPaths: [],
  };

  for (let index = 0; index < rawArgs.length; index += 1) {
    const arg = rawArgs[index];

    if (arg === '--env-dir') {
      args.envDir = path.resolve(process.cwd(), readRequiredValue(rawArgs, index, arg));
      index += 1;
      continue;
    }

    if (arg === '--out') {
      args.outDir = path.resolve(process.cwd(), readRequiredValue(rawArgs, index, arg));
      index += 1;
      continue;
    }

    if (arg === '--rendered-prefix') {
      args.renderedPrefix = normalizeRenderedPrefix(readRequiredValue(rawArgs, index, arg));
      index += 1;
      continue;
    }

    if (arg === '--help' || arg === '-h') {
      printUsage();
      process.exit(0);
    }

    if (arg.startsWith('--')) {
      throw new Error(`Unknown option: ${arg}`);
    }

    args.tenantPaths.push(arg);
  }

  return args;
}

function readRequiredValue(rawArgs, index, flag) {
  const value = rawArgs[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`${flag} requires a value.`);
  }

  return value;
}

function printUsage() {
  console.error(
    [
      'Usage: node tools/k8s/render-tenant-deployment-output.mjs [options] <tenant-profile.yaml> [...]',
      '',
      'Options:',
      '  --env-dir <dir>           EnvironmentProfile directory. Defaults to deploy/k8s/profiles/env.',
      '  --out <dir>               Rendered output directory. Defaults to rendered/k8s.',
      '  --rendered-prefix <path>  Repo-relative path recorded in outputs. Defaults to rendered/k8s.',
    ].join('\n'),
  );
}

function loadRenderer() {
  const distDomainDir = path.join(repoRoot, 'libs', 'shared', 'dist', 'domain');

  try {
    return {
      ...require(path.join(distDomainDir, 'tenant-deployment-rendering.js')),
      ...require(path.join(distDomainDir, 'capability-pack-catalog.js')),
    };
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Unable to load shared tenant renderer from ${distDomainDir}.\nRun: pnpm --filter @veyviz/shared build\nCause: ${cause}`,
    );
  }
}

async function readStructuredFile(filePath, yaml) {
  const contents = (await fs.readFile(filePath, 'utf8')).replace(/^\uFEFF/, '');
  const extension = path.extname(filePath).toLowerCase();

  if (extension === '.json') {
    return JSON.parse(contents);
  }

  if (extension === '.yaml' || extension === '.yml') {
    return yaml.load(contents);
  }

  throw new Error(`Unsupported file extension "${extension}" for ${filePath}.`);
}

async function readEnvironmentProfile(profile, envDir, yaml) {
  const environmentName = profile?.spec?.environmentProfile?.name;
  if (typeof environmentName !== 'string') {
    throw new Error('TenantDeploymentProfile spec.environmentProfile.name is required.');
  }

  const envProfilePath = path.join(envDir, `${environmentName}.yaml`);
  const envProfile = await readStructuredFile(envProfilePath, yaml);
  assertEnvironmentProfileMatchesTenant(profile, envProfile, envProfilePath);
  return envProfile;
}

function assertEnvironmentProfileMatchesTenant(profile, envProfile, envProfilePath) {
  const tenantEnv = profile.spec.environmentProfile;
  const selectedEnv = envProfile.spec;
  const envName = envProfile.metadata?.name;
  const mismatches = [];

  if (envName !== tenantEnv.name || selectedEnv?.environment !== tenantEnv.name) {
    mismatches.push(
      `environment name expected ${tenantEnv.name}, got metadata.name=${envName} spec.environment=${selectedEnv?.environment}`,
    );
  }

  if (selectedEnv?.platform !== tenantEnv.platform) {
    mismatches.push(`platform expected ${tenantEnv.platform}, got ${selectedEnv?.platform}`);
  }

  if (selectedEnv?.gcp?.region !== tenantEnv.region) {
    mismatches.push(`region expected ${tenantEnv.region}, got ${selectedEnv?.gcp?.region}`);
  }

  if (selectedEnv?.gcp?.clusterRef !== tenantEnv.clusterRef) {
    mismatches.push(
      `clusterRef expected ${tenantEnv.clusterRef}, got ${selectedEnv?.gcp?.clusterRef}`,
    );
  }

  const allowedConnectivityModes = selectedEnv?.policy?.allowedConnectivityModes;
  if (
    Array.isArray(allowedConnectivityModes) &&
    !allowedConnectivityModes.includes(profile.spec.connectivity.mode)
  ) {
    mismatches.push(
      `connectivity mode ${profile.spec.connectivity.mode} is not allowed by env policy`,
    );
  }

  const allowedIsolationTiers = selectedEnv?.policy?.allowedIsolationTiers;
  if (
    Array.isArray(allowedIsolationTiers) &&
    !allowedIsolationTiers.includes(profile.spec.isolation.tier)
  ) {
    mismatches.push(`isolation tier ${profile.spec.isolation.tier} is not allowed by env policy`);
  }

  if (mismatches.length > 0) {
    throw new Error(
      `EnvironmentProfile ${envProfilePath} does not match tenant selection:\n- ${mismatches.join('\n- ')}`,
    );
  }
}

async function loadYamlParser() {
  try {
    return await import('js-yaml');
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new Error(`YAML parsing requires js-yaml to be available. Cause: ${cause}`);
  }
}

function buildRenderedArtifacts({
  profile,
  envProfile,
  decisions,
  capabilityCatalogById,
  renderedPrefix,
}) {
  const metadataBase = createRenderedMetadataBase(profile, decisions);
  const disabledCapabilityIds = profile.spec.capabilityPacks
    .filter((capabilityPack) => capabilityPack.state === 'disabled')
    .map((capabilityPack) => capabilityPack.id);
  const enabledCapabilityById = new Map(
    decisions.enabledCapabilities.map((capabilityPack) => [capabilityPack.id, capabilityPack]),
  );
  const renderedPath = toPosixPath(
    path.posix.join(
      renderedPrefix,
      decisions.environmentProfile.name,
      decisions.isolation.cellRef,
      decisions.tenantId,
    ),
  );

  return {
    'capability-decisions.json': createCapabilityDecisionsArtifact({
      profile,
      decisions,
      metadataBase,
      disabledCapabilityIds,
      enabledCapabilityById,
      capabilityCatalogById,
    }),
    'service-pack-decisions.json': createServicePackDecisionsArtifact({
      profile,
      decisions,
      metadataBase,
    }),
    'menu-projection.compat.json': createMenuProjectionCompatibilityArtifact({
      profile,
      decisions,
      metadataBase,
    }),
    'env-cell-selection.json': createEnvCellSelectionArtifact({
      profile,
      envProfile,
      decisions,
      metadataBase,
      renderedPath,
    }),
  };
}

function createCapabilityDecisionsArtifact({
  profile,
  decisions,
  metadataBase,
  disabledCapabilityIds,
  enabledCapabilityById,
  capabilityCatalogById,
}) {
  return {
    apiVersion: 'veyviz.io/rendered/v1alpha1',
    kind: 'TenantCapabilityDecisions',
    metadata: withName(metadataBase, `${profile.metadata.name}-capability-decisions`),
    spec: {
      tenant: tenantRef(profile),
      environmentProfile: decisions.environmentProfile,
      isolation: decisions.isolation,
      connectivity: decisions.connectivity,
      enabledCapabilityIds: decisions.enabledCapabilityIds,
      disabledCapabilityIds,
      capabilities: profile.spec.capabilityPacks.map((capabilityPack) => {
        const enabledCapability = enabledCapabilityById.get(capabilityPack.id);
        const catalogEntry = capabilityCatalogById[capabilityPack.id];

        return {
          id: capabilityPack.id,
          version: capabilityPack.version,
          state: capabilityPack.state,
          decision: capabilityPack.state === 'enabled' ? 'enabled' : 'disabled',
          menuIds: enabledCapability?.menuIds ?? catalogEntry?.menuIds ?? [],
          routes: enabledCapability?.routes ?? catalogEntry?.routes ?? [],
          permissions: enabledCapability?.permissions ?? catalogEntry?.permissions ?? [],
          authSurface: enabledCapability?.authSurface ?? catalogEntry?.authSurface ?? 'none',
          servicePackRefs:
            capabilityPack.servicePackRefs.length > 0
              ? capabilityPack.servicePackRefs
              : (catalogEntry?.servicePackRefs ?? []),
          connectivityModes:
            enabledCapability?.connectivityModes ?? catalogEntry?.connectivityModes ?? [],
          validationChecks:
            enabledCapability?.validationChecks ?? catalogEntry?.validationChecks ?? [],
          deniedSurfaces:
            capabilityPack.state === 'disabled'
              ? ['menu', 'routes', 'api', 'tenant-iam-seed', 'jobs', 'machine-credentials']
              : [],
        };
      }),
    },
  };
}

function createServicePackDecisionsArtifact({ profile, decisions, metadataBase }) {
  return {
    apiVersion: 'veyviz.io/rendered/v1alpha1',
    kind: 'TenantServicePackDecisions',
    metadata: withName(metadataBase, `${profile.metadata.name}-service-pack-decisions`),
    spec: {
      tenant: tenantRef(profile),
      environmentProfile: decisions.environmentProfile,
      isolation: decisions.isolation,
      servicePacks: decisions.servicePacks.map((servicePack) => ({
        id: servicePack.id,
        version: servicePack.version,
        state: servicePack.state,
        placement: servicePack.placement,
        renderMode: servicePack.renderMode,
        capabilityPackRefs: servicePack.capabilityPackRefs,
        services: servicePack.services,
        allowedPlacements: servicePack.allowedPlacements,
        sharedDependencies: servicePack.sharedDependencies,
        tenantDedicatedResources: servicePack.tenantDedicatedResources,
        validationChecks: servicePack.validationChecks,
        gitOpsAction: gitOpsActionForServicePack(servicePack.renderMode),
      })),
    },
  };
}

function createMenuProjectionCompatibilityArtifact({ profile, decisions, metadataBase }) {
  const items = decisions.menuProjection.items ?? [];
  const routes = decisions.menuProjection.routes ?? [];
  const visibleMenuIds = items.map((item) => item.menuId);

  return {
    apiVersion: 'veyviz.io/rendered/v1alpha1',
    kind: 'TenantMenuProjectionCompatibility',
    metadata: withName(metadataBase, `${profile.metadata.name}-menu-projection-compat`),
    spec: {
      tenant: tenantRef(profile),
      source: decisions.menuProjection.source,
      independentConfigAllowed: decisions.menuProjection.independentConfigAllowed,
      compatibility: {
        mode: 'generated-from-capability-packs',
        visibleMenuIds,
        legacyMenuVisibility: Object.fromEntries(visibleMenuIds.map((menuId) => [menuId, true])),
        items,
        routes,
      },
      enforcement: {
        menuProjectionDoesNotEnableCapabilities: true,
        routeCapabilityGuardSource: 'capabilityPacks',
      },
    },
  };
}

function createEnvCellSelectionArtifact({
  profile,
  envProfile,
  decisions,
  metadataBase,
  renderedPath,
}) {
  return {
    apiVersion: 'veyviz.io/rendered/v1alpha1',
    kind: 'TenantEnvCellSelection',
    metadata: withName(metadataBase, `${profile.metadata.name}-env-cell-selection`),
    spec: {
      tenant: tenantRef(profile),
      environment: {
        name: envProfile.spec.environment,
        platform: envProfile.spec.platform,
        gcp: envProfile.spec.gcp,
        ingress: envProfile.spec.ingress,
        secrets: envProfile.spec.secrets,
        identity: envProfile.spec.identity,
        state: envProfile.spec.state,
        runtimeConfigController: envProfile.spec.runtimeConfigController,
        policy: envProfile.spec.policy,
      },
      cell: {
        isolationTier: decisions.isolation.tier,
        cellRef: decisions.isolation.cellRef,
        namespace: decisions.isolation.namespace,
        hosts: profile.spec.tenant.hosts,
        connectivityMode: decisions.connectivity.mode,
        ingressClass: decisions.connectivity.ingressClass,
        ...(decisions.connectivity.staticExternalIpRef
          ? { staticExternalIpRef: decisions.connectivity.staticExternalIpRef }
          : {}),
      },
      gitOps: {
        renderedPath,
        tenantOverlayPath: `deploy/k8s/overlays/tenants/${profile.metadata.name}`,
        argoApplicationName: `veyviz-${decisions.environmentProfile.name}-${profile.metadata.name}`,
        appProject: `veyviz-${decisions.environmentProfile.name}`,
        consumption: 'later-argo-application-source',
      },
    },
  };
}

function createRenderedMetadataBase(profile, decisions) {
  return {
    labels: {
      'app.kubernetes.io/part-of': 'veyviz-hub',
      'gitops.veyviz.com/environment': decisions.environmentProfile.name,
      'gitops.veyviz.com/tenant': decisions.tenantId,
      'gitops.veyviz.com/profile': profile.metadata.name,
      'gitops.veyviz.com/cell': decisions.isolation.cellRef,
      'gitops.veyviz.com/isolation-tier': decisions.isolation.tier,
      'gitops.veyviz.com/scope': 'tenant-rendered',
    },
    annotations: {
      'veyviz.io/generated-from': 'TenantDeploymentProfile',
      'veyviz.io/generator': 'tools/k8s/render-tenant-deployment-output.mjs',
      'veyviz.io/source-profile': `deploy/k8s/profiles/tenants/${profile.metadata.name}.yaml`,
    },
  };
}

function withName(metadataBase, name) {
  return {
    name,
    labels: metadataBase.labels,
    annotations: metadataBase.annotations,
  };
}

function tenantRef(profile) {
  return {
    id: profile.spec.tenant.id,
    displayName: profile.spec.tenant.displayName,
    keycloakRealm: profile.spec.tenant.keycloakRealm,
    hosts: profile.spec.tenant.hosts,
    profileName: profile.metadata.name,
  };
}

function gitOpsActionForServicePack(renderMode) {
  if (renderMode === 'shared-runtime-reference') {
    return 'reference-shared-runtime';
  }

  if (renderMode === 'tenant-dedicated-deployment') {
    return 'render-tenant-runtime';
  }

  return 'omit';
}

async function writeRenderedArtifacts(outputDir, artifacts) {
  await fs.mkdir(outputDir, { recursive: true });

  for (const fileName of outputFiles) {
    const outputPath = path.join(outputDir, fileName);
    await fs.writeFile(outputPath, await formatRenderedJson(artifacts[fileName], outputPath));
  }

  const kustomizationPath = path.join(outputDir, 'kustomization.yaml');
  await fs.writeFile(
    kustomizationPath,
    await formatRenderedYaml(createKustomizationYaml(), kustomizationPath),
  );
}

function createKustomizationYaml() {
  return `${[
    'apiVersion: kustomize.config.k8s.io/v1beta1',
    'kind: Kustomization',
    'resources:',
    ...outputFiles.map((fileName) => `  - ${fileName}`),
    '',
  ].join('\n')}`;
}

function stableStringify(value) {
  return JSON.stringify(sortJsonValue(value));
}

async function formatRenderedJson(value, filePath) {
  const prettier = await loadPrettier();
  const options = await loadPrettierConfig(filePath);
  return prettier.format(stableStringify(value), { ...options, filepath: filePath });
}

async function formatRenderedYaml(value, filePath) {
  const prettier = await loadPrettier();
  const options = await loadPrettierConfig(filePath);
  return prettier.format(value, { ...options, filepath: filePath });
}

async function loadPrettier() {
  prettierPromise ??= import('prettier');
  return prettierPromise;
}

async function loadPrettierConfig(filePath) {
  const prettier = await loadPrettier();
  prettierConfigPromise ??= prettier.resolveConfig(filePath).then((config) => config ?? {});
  return prettierConfigPromise;
}

function sortJsonValue(value) {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((key) => value[key] !== undefined)
        .map((key) => [key, sortJsonValue(value[key])]),
    );
  }

  return value;
}

function safePathSegment(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeRenderedPrefix(value) {
  return toPosixPath(value).replace(/^\/+|\/+$/g, '');
}

function toPosixPath(value) {
  return value.split(path.sep).join('/');
}
