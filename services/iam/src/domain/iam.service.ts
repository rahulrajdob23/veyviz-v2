import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'crypto';
import type { ClientSession, Model } from 'mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { CANONICAL_PERMISSION_CATALOG } from '@veyviz/shared/dist/domain/permission-catalog';
import type { IamDemoAccessBootstrapInput } from '@veyviz/contracts';
import { IamPermissionEntity } from '../models/iam-permission.model';
import { IamRoleEntity } from '../models/iam-role.model';
import { IamRolePermissionEntity } from '../models/iam-role-permission.model';
import {
  IAM_BINDING_NO_CONSTRAINTS_HASH,
  IAM_BINDING_NATURAL_UNIQUE_INDEX,
  IamPrincipalBindingEntity,
} from '../models/iam-principal-binding.model';
import { PolicyAuditClient } from '../clients/policy-audit.client';
import { LiveReaderSecurityOutboxService } from './live-reader-security-outbox.service';

const PRINCIPAL_TYPES = new Set(['user', 'client', 'device']);
const SCOPES = new Set(['global', 'site', 'camera', 'zone']);
const PERMISSION_SEGMENT_RE = /^[a-z][a-z0-9_-]*$/;
const CONSTRAINT_SCOPE_TYPES = new Set(['global', 'site', 'zone', 'camera', 'custom']);
const DAYS_OF_WEEK = new Set(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']);
const CIDR_RE = /^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/;
const DEFAULT_IAM_TRACE_SLOW_MS = 250;
const IAM_BINDING_NATURAL_INDEX_KEY = {
  tenantId: 1,
  principalType: 1,
  principalId: 1,
  roleId: 1,
  scope: 1,
  scopeId: 1,
  constraintsHash: 1,
} as const;
const IAM_BINDING_LEGACY_NATURAL_INDEX_KEY = {
  tenantId: 1,
  principalType: 1,
  principalId: 1,
  roleId: 1,
  scope: 1,
  scopeId: 1,
} as const;

const LEGACY_TO_CANONICAL_PERMISSION_MAP: Record<string, string[]> = {
  'alert.view': ['alerts.alerts.read', 'alerts.stats.read'],
  'alert.manage': ['alerts.alerts.write', 'alerts.types.configure'],
  'analytics.view': [
    'analytics.perimeters.read',
    'analytics.history.read',
    'analytics.lnpr.read',
    'analytics.kpis.read',
    'analytics.global_kpis.read',
    'analytics.tree_grid.read',
    'analytics.trends.read',
    'analytics.floor_traffic.read',
    'analytics.infrastructure.read',
    'analytics.leaderboards.read',
    'analytics.hot_cold_zones.read',
    'analytics.conversion.read',
    'analytics.directory.read',
  ],
  'analytics.manage': ['analytics.perimeters.delete', 'analytics.camera_resets.execute'],
  'camera.view': ['camera.registry.read', 'camera.streams.read'],
  'camera.update': ['camera.registry.write', 'camera.registry.delete'],
  'camera.control.ptz': ['camera.ptz.control'],
  'recording.view': ['recording.files.read'],
  'lpr.recordings.read': ['recording.files.read'],
  'recording.export': ['recording.signed_urls.export'],
  'recording.delete': ['recording.files.delete'],
  'report.run': ['report.jobs.execute', 'report.uploads.write'],
  'report.view': ['report.summary.read', 'report.template_data.read', 'report.recipients.read'],
  'report.schedule': ['report.recipients.configure'],
  'operations.view': [
    'operations.ledger.read',
    'operations.rules.read',
    'operations.context.read',
    'operations.camera_capability.read',
  ],
  'operations.manage': [
    'operations.ledger.read',
    'operations.events.review',
    'operations.events.export',
    'operations.evidence.view',
    'operations.context.read',
    'operations.context.write',
    'operations.rules.read',
    'operations.rules.write',
    'operations.rules.publish',
    'operations.camera_capability.read',
    'operations.camera_capability.write',
    'operations.reports.run',
  ],
  'role.manage': [
    'iam.roles.read',
    'iam.roles.write',
    'iam.roles.delete',
    'iam.permissions.read',
    'iam.permissions.write',
    'iam.bindings.read',
    'iam.bindings.grant',
    'iam.bindings.revoke',
    'iam.revocations.read',
    'iam.revocations.revoke',
    'iam.audit.read',
    'legal.acceptances.read',
  ],
  'topology.view': [
    'topology.sites.read',
    'topology.zones.read',
    'topology.agents.read',
    'topology.features.read',
    'topology.polygons.read',
    'topology.ai_rule_criteria.read',
  ],
  'topology.manage': [
    'topology.sites.write',
    'topology.sites.delete',
    'topology.zones.write',
    'topology.zones.delete',
    'topology.agents.write',
    'topology.agents.delete',
    'topology.features.write',
    'topology.features.delete',
    'topology.polygons.write',
    'topology.polygons.delete',
    'topology.ai_rule_criteria.write',
    'topology.device_identity.configure',
    'topology.service_identity.configure',
  ],
  'watchlist.view': ['watchlist.people.read', 'watchlist.matches.read'],
  'watchlist.manage': [
    'watchlist.people.write',
    'watchlist.people.delete',
    'watchlist.alerting.configure',
  ],
  'watchlist.subscribers.configure': ['watchlist.alerting.configure'],
  'device.csr': ['device.csr.execute'],
  'device.rotate-cert': ['device.cert_rotation.execute'],
  'device.rtsp-publish': ['device.rtsp_publish.execute'],
  'service_identity.configure': ['topology.service_identity.configure'],
  'media.alert_ingest.ingest': ['alerts.ingest.write'],
  'media.recording_ingest.ingest': ['recordings.ingest.write'],
};

const BUILT_IN_ROLE_SPECS = [
  {
    id: 'device.runtime-publisher',
    name: 'Device Runtime Publisher',
    description:
      'System-managed capability role for enrolled devices; exact camera and agent access remains owned by Device Identity.',
    permissionIds: [
      'device.csr.execute',
      'device.cert_rotation.execute',
      'device.rtsp_publish.execute',
    ],
  },
  {
    id: 'forensics.viewer',
    name: 'Forensics Viewer',
    description: 'Read-only watchlist and historical forensics visibility for investigations.',
    permissionIds: ['watchlist.people.read', 'watchlist.matches.read', 'forensics.searches.read'],
  },
  {
    id: 'forensics.operator',
    name: 'Forensics Operator',
    description:
      'Operational forensics role for launching searches and reviewing secured recording evidence.',
    permissionIds: [
      'watchlist.people.read',
      'watchlist.matches.read',
      'forensics.searches.read',
      'forensics.searches.execute',
      'recording.files.read',
      'recording.signed_urls.export',
      'ws.tickets.execute',
    ],
  },
  {
    id: 'forensics.admin',
    name: 'Forensics Admin',
    description:
      'Administrative watchlist and forensics role for managing people of interest and alert routing.',
    permissionIds: [
      'watchlist.people.read',
      'watchlist.matches.read',
      'forensics.searches.read',
      'forensics.searches.execute',
      'recording.files.read',
      'recording.signed_urls.export',
      'ws.tickets.execute',
      'watchlist.people.write',
      'watchlist.people.delete',
      'watchlist.alerting.configure',
    ],
  },
] as const;

type Level = 'info' | 'error';

function log(level: Level, event: string, details: Record<string, unknown>) {
  const payload = {
    ts: new Date().toISOString(),
    service: 'iam-service',
    level,
    event,
    ...details,
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else {
    console.log(line);
  }
}

function elapsedDurationMs(startedAt: bigint) {
  const elapsedNs = Number(process.hrtime.bigint() - startedAt);
  return Number((elapsedNs / 1_000_000).toFixed(3));
}

function readIamTraceSlowMs() {
  const parsed = Number(process.env.IAM_TRACE_SLOW_MS?.trim() ?? '');
  if (Number.isFinite(parsed) && parsed >= 0) {
    return parsed;
  }
  return DEFAULT_IAM_TRACE_SLOW_MS;
}

function shouldTrace(durationMs: number) {
  return process.env.IAM_TRACE_VERBOSE === 'true' || durationMs >= readIamTraceSlowMs();
}

function normalizePermissionSegment(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return undefined;
  return normalized;
}

function isValidPermissionSegment(value: string): boolean {
  return PERMISSION_SEGMENT_RE.test(value);
}

function parseCanonicalPermissionKey(
  key: string,
): { service: string; resource: string; action: string } | null {
  const parts = key
    .trim()
    .toLowerCase()
    .split('.')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length !== 3) return null;
  const [service, resource, action] = parts;
  if (
    !isValidPermissionSegment(service) ||
    !isValidPermissionSegment(resource) ||
    !isValidPermissionSegment(action)
  ) {
    return null;
  }
  return { service, resource, action };
}

export type PermissionResolveContext = {
  siteId?: string;
  zoneId?: string;
  cameraId?: string;
  sourceIp?: string;
};

type BindingScopeConstraints = {
  siteIds?: string[];
  zoneIds?: string[];
  cameraIds?: string[];
};

type ValidatedBindingConstraints = {
  scope?: {
    type?: 'global' | 'site' | 'zone' | 'camera' | 'custom';
    siteIds?: string[];
    zoneIds?: string[];
    cameraIds?: string[];
  };
  redis?: {
    allowedPrefixes?: string[];
    allowedStreams?: string[];
    allowedChannels?: string[];
    denyPatterns?: string[];
  };
  mongo?: {
    databases?: string[];
    collections?: string[];
    requiredFilter?: Record<string, unknown>;
  };
  time?: {
    notBefore?: string;
    notAfter?: string;
    timezone?: string;
    daysOfWeek?: string[];
  };
  network?: {
    sourceCidrs?: string[];
  };
  limits?: {
    maxRequestsPerMinute?: number;
    maxWritesPerMinute?: number;
  };
};

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  return normalized || undefined;
}

function normalizeIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => (typeof entry === 'string' ? entry.trim() : '')).filter(Boolean);
}

function normalizeStringList(value: unknown): string[] | undefined {
  const list = normalizeIdList(value);
  return list.length ? list : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asNonNegativeInteger(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  if (!Number.isInteger(value) || value < 0) return undefined;
  return value;
}

function resolveLegacyPermissionAliases(permissionId: string): string[] {
  const normalized = permissionId.trim().toLowerCase();
  if (!normalized) return [];
  return LEGACY_TO_CANONICAL_PERMISSION_MAP[normalized] ?? [];
}

function resolveCanonicalToLegacyAliases(permissionId: string): string[] {
  const normalized = permissionId.trim().toLowerCase();
  if (!normalized) return [];
  const aliases: string[] = [];
  Object.entries(LEGACY_TO_CANONICAL_PERMISSION_MAP).forEach(([legacy, canonicalList]) => {
    if (canonicalList.includes(normalized)) {
      aliases.push(legacy);
    }
  });
  return aliases;
}

function allowLegacyPermissionKeys(): boolean {
  return process.env.IAM_ALLOW_LEGACY_PERMISSION_KEYS === 'true';
}

function allowCustomPermissionKeys(): boolean {
  return process.env.IAM_ALLOW_CUSTOM_PERMISSION_KEYS === 'true';
}

function allowPermissionAliases(): boolean {
  return process.env.IAM_ENABLE_PERMISSION_ALIASES !== 'false';
}

function isKnownCanonicalPermission(service: string, resource: string, action: string): boolean {
  const resources = (
    CANONICAL_PERMISSION_CATALOG as Record<string, Record<string, readonly string[]>>
  )[service];
  if (!resources) return false;
  const actions = resources[resource];
  if (!actions) return false;
  return actions.includes(action);
}

function isValidIpv4Cidr(cidr: string): boolean {
  const normalized = cidr.trim();
  if (!CIDR_RE.test(normalized)) return false;
  const [ip, bitsRaw] = normalized.split('/');
  const bits = Number(bitsRaw);
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const octets = ip.split('.').map((segment) => Number(segment));
  return (
    octets.length === 4 &&
    octets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255)
  );
}

function parseIpv4(input: string): number[] | null {
  const normalized = input.trim();
  if (!normalized) return null;
  const octets = normalized.split('.').map((segment) => Number(segment));
  if (octets.length !== 4) return null;
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null;
  return octets;
}

function ipv4OctetsToInt(octets: number[]): number {
  return ((octets[0] << 24) >>> 0) + (octets[1] << 16) + (octets[2] << 8) + octets[3];
}

function isIpv4InCidr(ip: string, cidr: string): boolean {
  if (!isValidIpv4Cidr(cidr)) return false;
  const ipOctets = parseIpv4(ip);
  if (!ipOctets) return false;
  const [networkIp, bitsRaw] = cidr.split('/');
  const bits = Number(bitsRaw);
  const networkOctets = parseIpv4(networkIp);
  if (!networkOctets) return false;
  const mask = bits === 0 ? 0 : ~((1 << (32 - bits)) - 1) >>> 0;
  const ipInt = ipv4OctetsToInt(ipOctets);
  const networkInt = ipv4OctetsToInt(networkOctets);
  return (ipInt & mask) === (networkInt & mask);
}

function readScopeConstraints(
  constraints: Record<string, unknown> | undefined,
): BindingScopeConstraints | undefined {
  if (!constraints || typeof constraints !== 'object') return undefined;
  const scope = constraints.scope;
  if (!scope || typeof scope !== 'object') return undefined;
  const scopeObject = scope as Record<string, unknown>;
  const siteIds = normalizeIdList(scopeObject.siteIds);
  const zoneIds = normalizeIdList(scopeObject.zoneIds);
  const cameraIds = normalizeIdList(scopeObject.cameraIds);
  if (!siteIds.length && !zoneIds.length && !cameraIds.length) return undefined;
  return {
    siteIds: siteIds.length ? siteIds : undefined,
    zoneIds: zoneIds.length ? zoneIds : undefined,
    cameraIds: cameraIds.length ? cameraIds : undefined,
  };
}

function bindingScopeAllows(
  binding: Pick<IamPrincipalBindingEntity, 'scope' | 'scopeId'>,
  context?: PermissionResolveContext,
): boolean {
  if (binding.scope === 'global') return true;
  if (!context) return false;
  const scopeId = asNonEmptyString(binding.scopeId);
  if (!scopeId) return false;

  if (binding.scope === 'site') {
    return scopeId === asNonEmptyString(context.siteId);
  }
  if (binding.scope === 'zone') {
    return scopeId === asNonEmptyString(context.zoneId);
  }
  if (binding.scope === 'camera') {
    return scopeId === asNonEmptyString(context.cameraId);
  }
  return false;
}

function constraintsAllowContext(
  constraints: Record<string, unknown> | undefined,
  context?: PermissionResolveContext,
): boolean {
  if (!constraints) return true;
  if (!isPlainObject(constraints)) return false;

  const scopeConstraints = readScopeConstraints(constraints);
  if (scopeConstraints) {
    if (!context) return false;

    if (scopeConstraints.siteIds?.length) {
      const siteId = asNonEmptyString(context.siteId);
      if (!siteId || !scopeConstraints.siteIds.includes(siteId)) return false;
    }
    if (scopeConstraints.zoneIds?.length) {
      const zoneId = asNonEmptyString(context.zoneId);
      if (!zoneId || !scopeConstraints.zoneIds.includes(zoneId)) return false;
    }
    if (scopeConstraints.cameraIds?.length) {
      const cameraId = asNonEmptyString(context.cameraId);
      if (!cameraId || !scopeConstraints.cameraIds.includes(cameraId)) return false;
    }
  }

  const time = constraints.time;
  if (isPlainObject(time)) {
    const now = new Date();
    if (typeof time.notBefore === 'string') {
      const notBefore = new Date(time.notBefore);
      if (Number.isNaN(notBefore.getTime()) || now < notBefore) return false;
    }
    if (typeof time.notAfter === 'string') {
      const notAfter = new Date(time.notAfter);
      if (Number.isNaN(notAfter.getTime()) || now > notAfter) return false;
    }
    if (Array.isArray(time.daysOfWeek) && time.daysOfWeek.length) {
      const timezone = typeof time.timezone === 'string' ? time.timezone.trim() : undefined;
      let day: string;
      try {
        day = new Intl.DateTimeFormat('en-US', {
          weekday: 'short',
          timeZone: timezone || 'UTC',
        })
          .format(now)
          .slice(0, 3)
          .toUpperCase();
      } catch {
        return false;
      }
      if (!time.daysOfWeek.includes(day)) return false;
    }
  }

  const network = constraints.network;
  if (isPlainObject(network) && Array.isArray(network.sourceCidrs) && network.sourceCidrs.length) {
    const sourceIp = asNonEmptyString(context?.sourceIp);
    if (!sourceIp) return false;
    const matches = network.sourceCidrs.some(
      (cidr): cidr is string => typeof cidr === 'string' && isIpv4InCidr(sourceIp, cidr),
    );
    if (!matches) return false;
  }

  if (constraints.redis || constraints.mongo || constraints.limits) {
    // These constraints require service-level data-plane enforcement and cannot be
    // safely evaluated in the generic request resolver.
    return false;
  }

  return true;
}

function stableStringify(value: unknown): string {
  if (value === undefined) {
    return 'null';
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(',')}]`;
  }

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`)
    .join(',')}}`;
}

function pruneEmptyConstraintValue(value: unknown): unknown {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (Array.isArray(value)) {
    const entries = value
      .map((entry) => pruneEmptyConstraintValue(entry))
      .filter((entry) => entry !== undefined);
    return entries.length > 0 ? entries : undefined;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .map(([key, entryValue]) => [key, pruneEmptyConstraintValue(entryValue)] as const)
      .filter(([, entryValue]) => entryValue !== undefined);
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }
  return value;
}

function computeBindingConstraintsHash(constraints: Record<string, unknown> | undefined): string {
  const canonicalConstraints = stableStringify(pruneEmptyConstraintValue(constraints) ?? null);
  return createHash('sha256').update(canonicalConstraints, 'utf8').digest('hex');
}

function indexKeyMatches(
  actual: Record<string, unknown> | undefined,
  expected: Record<string, 1>,
): boolean {
  const actualEntries = Object.entries(actual ?? {});
  const expectedEntries = Object.entries(expected);
  return (
    actualEntries.length === expectedEntries.length &&
    expectedEntries.every(([key, value]) => actual?.[key] === value)
  );
}
function isNamespaceNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; codeName?: unknown; message?: unknown };
  return (
    candidate.code === 26 ||
    candidate.codeName === 'NamespaceNotFound' ||
    (typeof candidate.message === 'string' && candidate.message.includes('ns does not exist'))
  );
}

@Injectable()
export class IamService implements OnModuleInit {
  private readonly logger = new Logger(IamService.name);

  constructor(
    @InjectModel(IamPermissionEntity.name)
    private readonly permissionModel: Model<IamPermissionEntity>,
    @InjectModel(IamRoleEntity.name)
    private readonly roleModel: Model<IamRoleEntity>,
    @InjectModel(IamRolePermissionEntity.name)
    private readonly rolePermissionModel: Model<IamRolePermissionEntity>,
    @InjectModel(IamPrincipalBindingEntity.name)
    private readonly bindingModel: Model<IamPrincipalBindingEntity>,
    private readonly audit: PolicyAuditClient,
    private readonly securityOutbox?: LiveReaderSecurityOutboxService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensurePrincipalBindingNaturalIndex();
  }

  private async ensurePrincipalBindingNaturalIndex(): Promise<void> {
    try {
      await this.backfillPrincipalBindingConstraintHashes();
      await this.dedupePrincipalBindingsByNaturalKey();
      await this.dropLegacyPrincipalBindingNaturalIndexes();
      void this.bindingModel.collection
        .createIndex(IAM_BINDING_NATURAL_INDEX_KEY, {
          name: IAM_BINDING_NATURAL_UNIQUE_INDEX,
          unique: true,
          background: true,
          maxTimeMS: 30_000,
        })
        .then(() => {
          this.logger.log('IAM principal binding v2 unique index is ready');
        })
        .catch((indexError) => {
          this.logger.warn(
            `IAM principal binding v2 unique index creation did not complete: ${
              indexError instanceof Error ? indexError.message : String(indexError)
            }`,
          );
        });
    } catch (error) {
      this.logger.error(
        `Failed to prepare IAM principal binding unique index: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw error;
    }
  }

  private async backfillPrincipalBindingConstraintHashes(): Promise<void> {
    const bindings = (await this.bindingModel.find({}).lean().exec()) as Array<
      IamPrincipalBindingEntity & { _id?: unknown }
    >;
    const updates = bindings
      .map((binding) => ({
        binding,
        constraintsHash: computeBindingConstraintsHash(binding.constraints),
      }))
      .filter(({ binding, constraintsHash }) => binding.constraintsHash !== constraintsHash);

    await Promise.all(
      updates.map(({ binding, constraintsHash }) =>
        this.bindingModel
          .updateOne(this.bindingUpdateIdentity(binding), { $set: { constraintsHash } })
          .exec(),
      ),
    );

    if (updates.length > 0) {
      this.logger.log(`Backfilled constraintsHash for ${updates.length} IAM principal bindings`);
    }
  }

  private async dedupePrincipalBindingsByNaturalKey(): Promise<void> {
    const bindings = (await this.bindingModel.find({}).lean().exec()) as Array<
      IamPrincipalBindingEntity & { _id?: unknown; createdAt?: unknown }
    >;
    const groups = new Map<string, Array<IamPrincipalBindingEntity & { _id?: unknown }>>();

    bindings.forEach((binding) => {
      const key = JSON.stringify(this.bindingNaturalKeyFilter(binding));
      groups.set(key, [...(groups.get(key) ?? []), binding]);
    });

    const duplicateIdEntries = [...groups.values()].flatMap((group) =>
      group
        .slice(1)
        .map((binding) => ({ tenantId: binding.tenantId, id: binding._id }))
        .filter(
          (entry): entry is { tenantId: string; id: NonNullable<typeof entry.id> } =>
            typeof entry.tenantId === 'string' &&
            entry.tenantId.trim().length > 0 &&
            entry.id != null,
        ),
    );
    const duplicateNaturalFilters = [...groups.values()]
      .flatMap((group) => group.slice(1))
      .filter((binding) => binding._id == null)
      .map((binding) => ({ tenantId: binding.tenantId, id: binding.id }))
      .filter((filter) => filter.tenantId && filter.id);

    if (duplicateIdEntries.length > 0) {
      const duplicateIdsByTenant = duplicateIdEntries.reduce((byTenant, entry) => {
        const ids = byTenant.get(entry.tenantId) ?? [];
        ids.push(entry.id);
        byTenant.set(entry.tenantId, ids);
        return byTenant;
      }, new Map<string, Array<NonNullable<(typeof duplicateIdEntries)[number]['id']>>>());
      await Promise.all(
        [...duplicateIdsByTenant.entries()].map(([tenantId, ids]) =>
          this.bindingModel.deleteMany({ tenantId, _id: { $in: ids } }).exec(),
        ),
      );
    }
    if (duplicateNaturalFilters.length > 0) {
      await this.bindingModel.deleteMany({ $or: duplicateNaturalFilters }).exec();
    }

    const deletedCount = duplicateIdEntries.length + duplicateNaturalFilters.length;
    if (deletedCount > 0) {
      this.logger.warn(`Removed ${deletedCount} duplicate IAM principal bindings before indexing`);
    }
  }

  private async dropLegacyPrincipalBindingNaturalIndexes(): Promise<void> {
    let indexes: Array<{ name?: string; key?: Record<string, unknown> }>;
    try {
      indexes = (await this.bindingModel.collection.indexes()) as Array<{
        name?: string;
        key?: Record<string, unknown>;
      }>;
    } catch (error) {
      if (isNamespaceNotFound(error)) {
        this.logger.log('IAM principal binding collection is new; no legacy indexes to remove');
        return;
      }
      throw error;
    }
    const legacyIndexNames = indexes
      .filter(
        (index) =>
          index.name &&
          index.name !== '_id_' &&
          index.name !== IAM_BINDING_NATURAL_UNIQUE_INDEX &&
          indexKeyMatches(index.key, IAM_BINDING_LEGACY_NATURAL_INDEX_KEY),
      )
      .map((index) => index.name as string);

    await Promise.all(
      legacyIndexNames.map((indexName) => this.bindingModel.collection.dropIndex(indexName)),
    );
  }

  private bindingUpdateIdentity(binding: IamPrincipalBindingEntity & { _id?: unknown }) {
    const tenantId = typeof binding.tenantId === 'string' ? binding.tenantId.trim() : '';
    if (!tenantId) {
      throw new Error('tenantId is required for IAM binding update');
    }

    return binding._id != null ? { tenantId, _id: binding._id } : { tenantId, id: binding.id };
  }

  private getCatalogGovernanceTenant(): string {
    return process.env.IAM_CATALOG_GOVERNANCE_TENANT?.trim().toLowerCase() || 'platform';
  }

  private catalogMutationEnabled(): boolean {
    return process.env.IAM_CATALOG_MUTATION_ENABLED === 'true';
  }

  private assertCatalogMutationAllowed(tenantId: string, actorId: string) {
    const resolvedTenant = tenantId?.trim().toLowerCase();
    const resolvedActorId = actorId?.trim();
    if (!this.catalogMutationEnabled()) {
      throw new ForbiddenException('permission catalog mutation is disabled');
    }
    if (!resolvedTenant || resolvedTenant !== this.getCatalogGovernanceTenant()) {
      throw new ForbiddenException('permission catalog mutation is limited to governance tenant');
    }
    if (!resolvedActorId) {
      throw new ForbiddenException('actorId is required');
    }
  }

  async bootstrapDemoAccess(input: IamDemoAccessBootstrapInput) {
    const tenantId = input.tenantId?.trim();
    const actorId = input.actorId?.trim();
    if (!tenantId) throw new BadRequestException('tenantId is required');
    if (!actorId) throw new BadRequestException('actorId is required');

    let permissionUpsertCount = 0;
    if (tenantId.toLowerCase() === this.getCatalogGovernanceTenant()) {
      for (const permission of input.permissions) {
        await this.upsertPermission(permission, tenantId, actorId);
        permissionUpsertCount += 1;
      }
    }
    for (const role of input.roles) {
      await this.upsertRole(
        role,
        tenantId,
        actorId,
        typeof role.id === 'string' ? role.id : undefined,
      );
    }
    for (const binding of input.bindings) {
      await this.upsertBinding(
        binding,
        tenantId,
        actorId,
        typeof binding.id === 'string' ? binding.id : undefined,
      );
    }

    return {
      ok: true,
      permissions: permissionUpsertCount,
      roles: input.roles.length,
      bindings: input.bindings.length,
    };
  }

  async listPermissions() {
    const docs = (await this.permissionModel
      .find({})
      .sort({ key: 1 })
      .lean()
      .exec()) as Array<IamPermissionEntity>;
    return { data: docs };
  }

  async upsertPermission(input: Record<string, unknown>, tenantId: string, actorId: string) {
    this.assertCatalogMutationAllowed(tenantId, actorId);
    const service = normalizePermissionSegment(input.service);
    const resource = normalizePermissionSegment(input.resource);
    const action = normalizePermissionSegment(input.action);
    const allowLegacy = allowLegacyPermissionKeys();

    const hasCanonicalParts = Boolean(service && resource && action);
    if (hasCanonicalParts) {
      if (!isValidPermissionSegment(service!)) {
        throw new BadRequestException('service has invalid format');
      }
      if (!isValidPermissionSegment(resource!)) {
        throw new BadRequestException('resource has invalid format');
      }
      if (!isValidPermissionSegment(action!)) {
        throw new BadRequestException('action has invalid format');
      }
    }

    const keyInput = String(input.key ?? '')
      .trim()
      .toLowerCase();
    const parsedFromKey = keyInput ? parseCanonicalPermissionKey(keyInput) : null;
    let key = hasCanonicalParts ? `${service}.${resource}.${action}` : keyInput;

    if (!key) {
      throw new BadRequestException('key is required');
    }

    if (!hasCanonicalParts && !parsedFromKey && !allowLegacy) {
      throw new BadRequestException(
        'permission ID must use service.resource.action format unless IAM_ALLOW_LEGACY_PERMISSION_KEYS=true',
      );
    }

    const resolvedService = hasCanonicalParts ? service : parsedFromKey?.service;
    const resolvedResource = hasCanonicalParts ? resource : parsedFromKey?.resource;
    const resolvedAction = hasCanonicalParts ? action : parsedFromKey?.action;

    if (!allowLegacy && (!resolvedService || !resolvedResource || !resolvedAction)) {
      throw new BadRequestException(
        'permission ID must include canonical service/resource/action values',
      );
    }

    if (resolvedService && resolvedResource && resolvedAction) {
      if (
        !allowCustomPermissionKeys() &&
        !isKnownCanonicalPermission(resolvedService, resolvedResource, resolvedAction)
      ) {
        throw new BadRequestException(
          `unknown canonical permission: ${resolvedService}.${resolvedResource}.${resolvedAction}`,
        );
      }
      key = `${resolvedService}.${resolvedResource}.${resolvedAction}`;
    }

    const payload = {
      key,
      service: resolvedService,
      resource: resolvedResource,
      description: typeof input.description === 'string' ? input.description.trim() : undefined,
      resourceType: typeof input.resourceType === 'string' ? input.resourceType.trim() : undefined,
      action: resolvedAction,
    };

    const permission = await this.permissionModel
      .findOneAndUpdate({ key }, payload, {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true,
      })
      .lean<IamPermissionEntity>()
      .exec();

    await this.audit.record({
      tenantId: 'global',
      actorId,
      action: 'iam.permission.upsert',
      decision: 'allow',
      context: {
        key,
        service: resolvedService,
        resource: resolvedResource,
        action: resolvedAction,
      },
    });

    return permission;
  }

  async deletePermission(permissionId: string, tenantId: string, actorId: string) {
    this.assertCatalogMutationAllowed(tenantId, actorId);
    const key = permissionId.trim().toLowerCase();
    if (!key) {
      throw new BadRequestException('permissionId is required');
    }

    const permission = await this.permissionModel.findOne({ key }).lean().exec();
    if (!permission) {
      return {
        key,
        deleted: false,
        detachedRoleMappings: 0,
        notFound: true,
      };
    }

    const detachedMappings = await this.withAuthorizationMutation(
      'permission_deleted',
      async (session) => {
        const mappingLookup = this.rolePermissionModel.find({ permissionId: key });
        if (session) mappingLookup.session(session);
        const mappings = (await mappingLookup.lean().exec()) as IamRolePermissionEntity[];
        const roleFilters = mappings.map((mapping) => ({
          tenantId: mapping.tenantId,
          roleId: mapping.roleId,
        }));
        let affectedBindings: IamPrincipalBindingEntity[] = [];
        if (roleFilters.length > 0) {
          const bindingLookup = this.bindingModel.find({ $or: roleFilters });
          if (session) bindingLookup.session(session);
          affectedBindings = (await bindingLookup.lean().exec()) as IamPrincipalBindingEntity[];
        }
        const mappingDelete = this.rolePermissionModel.deleteMany({ permissionId: key });
        if (session) mappingDelete.session(session);
        const deleteResult = await mappingDelete.exec();
        const permissionDelete = this.permissionModel.deleteOne({ key });
        if (session) permissionDelete.session(session);
        await permissionDelete.exec();
        if (isLiveReaderPermission(key)) {
          await this.appendPrincipalInvalidations(
            session,
            affectedBindings,
            'permission_deleted',
            'reduction',
          );
        }
        return deleteResult;
      },
    );

    await this.audit.record({
      tenantId: 'global',
      actorId,
      action: 'iam.permission.delete',
      decision: 'allow',
      context: {
        key,
        detachedRoleMappings: detachedMappings.deletedCount ?? 0,
      },
    });

    return {
      key,
      deleted: true,
      detachedRoleMappings: detachedMappings.deletedCount ?? 0,
    };
  }

  async listRoles(tenantId: string) {
    const roles = (await this.roleModel
      .find({ tenantId })
      .sort({ name: 1 })
      .lean()
      .exec()) as Array<IamRoleEntity>;
    const roleIds = roles.map((role) => role.id).filter(Boolean);
    const mappings = roleIds.length
      ? ((await this.rolePermissionModel
          .find({ tenantId, roleId: { $in: roleIds } })
          .lean()
          .exec()) as Array<IamRolePermissionEntity>)
      : [];

    const map = new Map<string, string[]>();
    mappings.forEach((row) => {
      const list = map.get(row.roleId) ?? [];
      list.push(row.permissionId);
      map.set(row.roleId, list);
    });

    const roleById = new Map(roles.map((role) => [role.id, role]));
    const builtInRoles = BUILT_IN_ROLE_SPECS.map((spec) => {
      const existingRole = roleById.get(spec.id);
      const permissionIds = this.resolveBuiltInRolePermissionIds(spec.id, map.get(spec.id));
      return existingRole
        ? {
            ...existingRole,
            permissionIds,
          }
        : {
            tenantId,
            id: spec.id,
            name: spec.name,
            description: spec.description,
            builtIn: true,
            status: 'active' as const,
            permissionIds,
          };
    });
    const nonBuiltInRoles = roles
      .filter((role) => !this.isBuiltInRoleId(role.id))
      .map((role) => ({
        ...role,
        permissionIds: map.get(role.id) ?? [],
      }));

    return {
      data: [...nonBuiltInRoles, ...builtInRoles].sort((left, right) =>
        left.name.localeCompare(right.name),
      ),
    };
  }

  async upsertRole(
    input: Record<string, unknown>,
    tenantId: string,
    actorId: string,
    roleId?: string,
  ) {
    const id = (roleId && roleId.trim()) || String(input.id ?? '').trim() || randomUUID();
    const existingRole = (await this.roleModel
      .findOne({ tenantId, id })
      .lean()
      .exec()) as IamRoleEntity | null;
    if (this.isImmutableBuiltInRole(id, existingRole)) {
      throw new ForbiddenException(`built-in role "${id}" is immutable`);
    }
    if (input.builtIn === true) {
      throw new ForbiddenException('built-in role assignment is reserved for system-managed roles');
    }
    const name = String(input.name ?? '').trim();
    if (!name) {
      throw new BadRequestException('name is required');
    }
    const permissionIds = Array.isArray(input.permissionIds)
      ? input.permissionIds
          .map((item) => (typeof item === 'string' ? item.trim() : ''))
          .filter(Boolean)
      : undefined;
    if (permissionIds) {
      const uniquePermissionIds = Array.from(new Set(permissionIds));
      if (uniquePermissionIds.length) {
        const existingPermissionRows = (await this.permissionModel
          .find({ key: { $in: uniquePermissionIds } }, { key: 1, _id: 0 })
          .lean()
          .exec()) as Array<{ key: string }>;
        const existingPermissionSet = new Set(existingPermissionRows.map((entry) => entry.key));
        const unknownPermissions = uniquePermissionIds.filter(
          (permissionId) => !existingPermissionSet.has(permissionId),
        );
        if (unknownPermissions.length) {
          throw new BadRequestException(`unknown permission IDs: ${unknownPermissions.join(', ')}`);
        }
      }
    }

    const payload = {
      id,
      tenantId,
      name,
      description: typeof input.description === 'string' ? input.description.trim() : undefined,
      builtIn: existingRole?.builtIn ?? false,
      status:
        typeof input.status === 'string' && input.status.trim() ? input.status.trim() : 'active',
    };

    const runUpsert = async (session?: ClientSession) => {
      let affectedBindings: IamPrincipalBindingEntity[] = [];
      let previousPermissionIds: string[] = [];
      if (permissionIds) {
        const previousLookup = this.rolePermissionModel.find(
          { tenantId, roleId: id },
          { permissionId: 1, _id: 0 },
        );
        if (session) previousLookup.session(session);
        previousPermissionIds = (
          (await previousLookup.lean().exec()) as Array<{ permissionId: string }>
        ).map((entry) => entry.permissionId);
        const bindingLookup = this.bindingModel.find({ tenantId, roleId: id });
        if (session) bindingLookup.session(session);
        affectedBindings = (await bindingLookup.lean().exec()) as IamPrincipalBindingEntity[];
      }
      const roleDoc = await this.roleModel
        .findOneAndUpdate({ tenantId, id }, payload, {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
          session,
        })
        .lean<IamRoleEntity>()
        .exec();

      if (permissionIds) {
        if (permissionIds.length) {
          try {
            await this.rolePermissionModel.deleteMany({ tenantId, roleId: id }, { session }).exec();
            await this.rolePermissionModel.insertMany(
              permissionIds.map((permissionId) => ({
                tenantId,
                roleId: id,
                permissionId,
              })),
              { ordered: false, session },
            );
          } catch {
            // ignore duplicate insert collisions during bulk upsert
          }
        } else {
          await this.rolePermissionModel.deleteMany({ tenantId, roleId: id }, { session }).exec();
        }
      }
      if (permissionIds) {
        const authorizationChange = liveReaderAuthorizationChange(
          previousPermissionIds,
          permissionIds,
        );
        if (authorizationChange) {
          await this.appendPrincipalInvalidations(
            session,
            affectedBindings,
            'role_permissions_changed',
            authorizationChange,
          );
        }
      }
      return roleDoc;
    };

    const role = await this.withAuthorizationMutation('role_permissions_changed', runUpsert);

    const permissions = (await this.rolePermissionModel
      .find({ tenantId, roleId: id }, { permissionId: 1, _id: 0 })
      .lean()
      .exec()) as Array<{ permissionId: string }>;

    await this.audit.record({
      tenantId,
      actorId,
      action: 'iam.role.upsert',
      decision: 'allow',
      context: { roleId: id, name, permissionIds: permissions.map((entry) => entry.permissionId) },
    });

    return {
      ...role,
      permissionIds: permissions.map((entry) => entry.permissionId),
    };
  }

  async deleteRole(roleId: string, tenantId: string, actorId: string) {
    const id = roleId.trim();
    const existingRole = (await this.roleModel
      .findOne({ tenantId, id })
      .lean()
      .exec()) as IamRoleEntity | null;
    if (this.isImmutableBuiltInRole(id, existingRole)) {
      throw new ForbiddenException(`built-in role "${id}" cannot be deleted`);
    }
    const runDelete = async (session?: ClientSession) => {
      const bindingLookup = this.bindingModel.find({ tenantId, roleId: id });
      if (session) bindingLookup.session(session);
      const affectedBindings = (await bindingLookup.lean().exec()) as IamPrincipalBindingEntity[];
      const permissionLookup = this.rolePermissionModel.find(
        { tenantId, roleId: id },
        { permissionId: 1, _id: 0 },
      );
      if (session) permissionLookup.session(session);
      const rolePermissions = (
        (await permissionLookup.lean().exec()) as Array<{ permissionId: string }>
      ).map((entry) => entry.permissionId);
      await this.rolePermissionModel.deleteMany({ tenantId, roleId: id }, { session }).exec();
      await this.bindingModel.deleteMany({ tenantId, roleId: id }, { session }).exec();
      await this.roleModel.deleteOne({ tenantId, id }, { session }).exec();
      if (allowsLiveReader(rolePermissions)) {
        await this.appendPrincipalInvalidations(
          session,
          affectedBindings,
          'role_deleted',
          'reduction',
        );
      }
    };
    await this.withAuthorizationMutation('role_deleted', runDelete);
    await this.audit.record({
      tenantId,
      actorId,
      action: 'iam.role.delete',
      decision: 'allow',
      context: { roleId: id },
    });
    return { id };
  }

  private async withMongoTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
    const session = await this.roleModel.db.startSession();
    try {
      let value: T | undefined;
      await session.withTransaction(async () => {
        value = await fn(session);
      });
      return value as T;
    } finally {
      await session.endSession();
    }
  }

  private isTransactionUnsupportedError(error: unknown) {
    const message = error instanceof Error ? error.message : JSON.stringify(error);
    return /transaction|replica set|standalone/i.test(message);
  }

  private async withAuthorizationMutation<T>(
    operation: string,
    handler: (session?: ClientSession) => Promise<T>,
  ): Promise<T> {
    if (this.securityOutbox) {
      return this.securityOutbox.withSecurityTransaction(operation, (session) => handler(session));
    }
    return handler();
  }

  private async appendPrincipalInvalidations(
    session: ClientSession | undefined,
    bindings: Array<
      Pick<
        IamPrincipalBindingEntity,
        'tenantId' | 'principalType' | 'principalId' | 'scope' | 'scopeId' | 'constraints'
      >
    >,
    reason: string,
    authorizationChange: 'reduction' | 'expansion' = 'reduction',
    cameraIdsOverride?: string[],
  ) {
    if (!this.securityOutbox || !session) return;
    const unique = new Map<
      string,
      {
        binding: Pick<IamPrincipalBindingEntity, 'tenantId' | 'principalType' | 'principalId'>;
        cameraIds: Set<string>;
        broad: boolean;
      }
    >();
    bindings.forEach((binding) => {
      const tenantId = binding.tenantId?.trim();
      const principalId = binding.principalId?.trim();
      if (!tenantId || !principalId) return;
      const key = `${tenantId}\0${binding.principalType}\0${principalId}`;
      const current = unique.get(key) ?? {
        binding: { tenantId, principalType: binding.principalType, principalId },
        cameraIds: new Set<string>(),
        broad: false,
      };
      const scopedCameraIds = cameraIdsOverride ?? bindingCameraIds(binding);
      if (scopedCameraIds === undefined) current.broad = true;
      else scopedCameraIds.forEach((cameraId) => current.cameraIds.add(cameraId));
      unique.set(key, current);
    });
    await this.securityOutbox.appendMany(
      session,
      [...unique.values()].map((entry) =>
        this.securityOutbox!.principalInvalidation({
          ...entry.binding,
          reason,
          authorizationChange,
          ...(!entry.broad && entry.cameraIds.size
            ? { cameraIds: [...entry.cameraIds].sort() }
            : {}),
        }),
      ),
    );
  }

  async listBindings(tenantId: string) {
    const docs = (await this.bindingModel
      .find({ tenantId })
      .sort({ createdAt: -1 })
      .lean()
      .exec()) as Array<IamPrincipalBindingEntity>;
    return { data: docs };
  }

  async upsertBinding(
    input: Record<string, unknown>,
    tenantId: string,
    actorId: string,
    bindingId?: string,
  ) {
    const explicitId = (bindingId && bindingId.trim()) || String(input.id ?? '').trim();
    const principalType = String(input.principalType ?? '')
      .trim()
      .toLowerCase();
    const principalId = String(input.principalId ?? '').trim();
    const roleId = String(input.roleId ?? '').trim();
    const scopeRaw = String(input.scope ?? 'global')
      .trim()
      .toLowerCase();
    const scope = scopeRaw || 'global';
    const scopeId = typeof input.scopeId === 'string' ? input.scopeId.trim() : undefined;
    const constraints =
      input.constraints && typeof input.constraints === 'object'
        ? (input.constraints as Record<string, unknown>)
        : undefined;

    if (!PRINCIPAL_TYPES.has(principalType)) {
      throw new BadRequestException('principalType must be user|client|device');
    }
    if (!SCOPES.has(scope)) {
      throw new BadRequestException('scope must be global|site|camera|zone');
    }
    if (!principalId) {
      throw new BadRequestException('principalId is required');
    }
    if (!roleId) {
      throw new BadRequestException('roleId is required');
    }
    const normalizedPrincipalType = principalType as IamPrincipalBindingEntity['principalType'];
    const normalizedBindingScope = scope as IamPrincipalBindingEntity['scope'];

    const role = await this.roleModel.findOne({ tenantId, id: roleId }).lean().exec();
    if (!role) {
      throw new BadRequestException('roleId not found for tenant');
    }

    const rolePermissions = await this.resolveRolePermissionsForValidation(tenantId, roleId);
    const normalizedScopeId = scope === 'global' ? undefined : scopeId;
    const normalizedConstraints = this.validateAndNormalizeConstraints(
      constraints,
      scope,
      normalizedScopeId,
      rolePermissions,
    );
    const constraintsHash = computeBindingConstraintsHash(normalizedConstraints);

    const naturalKey = this.bindingNaturalKeyFilter({
      tenantId,
      principalType: normalizedPrincipalType,
      principalId,
      roleId,
      scope: normalizedBindingScope,
      scopeId: normalizedScopeId,
      constraintsHash,
    });
    const { binding, id, payload } = await this.withAuthorizationMutation(
      'binding_changed',
      async (session) => {
        const naturalLookup = this.bindingModel.findOne(naturalKey);
        if (session) naturalLookup.session(session);
        const existingNaturalBinding = (await naturalLookup
          .lean()
          .exec()) as IamPrincipalBindingEntity | null;
        const explicitLookup =
          explicitId && !existingNaturalBinding
            ? this.bindingModel.findOne({ tenantId, id: explicitId })
            : null;
        if (session && explicitLookup) explicitLookup.session(session);
        const previousBinding = explicitLookup
          ? ((await explicitLookup.lean().exec()) as IamPrincipalBindingEntity | null)
          : null;
        const id = existingNaturalBinding?.id ?? (explicitId || randomUUID());
        const updateFilter = existingNaturalBinding
          ? { tenantId, id: existingNaturalBinding.id }
          : explicitId
            ? { tenantId, id: explicitId }
            : naturalKey;
        const payload = { id, ...naturalKey, constraints: normalizedConstraints };
        const update = this.bindingModel.findOneAndUpdate(updateFilter, payload, {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
          session,
        });
        const binding = await update.lean<IamPrincipalBindingEntity>().exec();
        if (previousBinding) {
          const previousRolePermissions = await this.resolveRolePermissionsForValidation(
            tenantId,
            previousBinding.roleId,
          );
          const previousLive = allowsLiveReader(previousRolePermissions.map((entry) => entry.key));
          const nextLive = allowsLiveReader(rolePermissions.map((entry) => entry.key));
          const samePrincipal =
            previousBinding.tenantId === payload.tenantId &&
            previousBinding.principalType === payload.principalType &&
            previousBinding.principalId === payload.principalId;
          if (samePrincipal && previousLive && nextLive) {
            const delta = bindingCameraDelta(previousBinding, payload);
            if (delta?.change) {
              await this.appendPrincipalInvalidations(
                session,
                [previousBinding],
                'binding_changed',
                delta.change,
                delta.cameraIds,
              );
            }
          } else {
            if (previousLive)
              await this.appendPrincipalInvalidations(
                session,
                [previousBinding],
                'binding_changed',
                'reduction',
                bindingCameraIds(previousBinding),
              );
            if (nextLive)
              await this.appendPrincipalInvalidations(
                session,
                [payload],
                'binding_changed',
                'expansion',
                bindingCameraIds(payload),
              );
          }
        }
        return { binding, id, payload };
      },
    );

    await this.audit.record({
      tenantId,
      actorId,
      action: 'iam.binding.upsert',
      decision: 'allow',
      context: {
        bindingId: id,
        principalType,
        principalId,
        roleId,
        scope,
        scopeId: payload.scopeId,
        constraints: payload.constraints,
      },
    });

    return binding;
  }

  async deleteBinding(bindingId: string, tenantId: string, actorId: string) {
    const id = bindingId.trim();
    const deletedEquivalentBindings = await this.withAuthorizationMutation(
      'binding_deleted',
      async (session) => {
        const lookup = this.bindingModel.findOne({ tenantId, id });
        if (session) lookup.session(session);
        const existingBinding = (await lookup.lean().exec()) as IamPrincipalBindingEntity | null;
        if (!existingBinding) return undefined;
        const rolePermissions = await this.resolveRolePermissionsForValidation(
          tenantId,
          existingBinding.roleId,
        );
        const deleteResult = await this.deleteEquivalentPrincipalBindings(existingBinding, session);
        if (allowsLiveReader(rolePermissions.map((entry) => entry.key))) {
          await this.appendPrincipalInvalidations(
            session,
            [existingBinding],
            'binding_deleted',
            'reduction',
            bindingCameraIds(existingBinding),
          );
        }
        return deleteResult.deletedCount;
      },
    );
    await this.audit.record({
      tenantId,
      actorId,
      action: 'iam.binding.delete',
      decision: 'allow',
      context: {
        bindingId: id,
        deletedEquivalentBindings,
      },
    });
    return { id, deletedEquivalentBindings };
  }

  private async deleteEquivalentPrincipalBindings(
    binding: IamPrincipalBindingEntity,
    session?: ClientSession,
  ) {
    const targetConstraintsHash = this.bindingConstraintsHash(binding);
    const lookup = this.bindingModel.find(this.bindingNaturalKeyBaseFilter(binding));
    if (session) lookup.session(session);
    const candidates = (await lookup.lean().exec()) as Array<
      IamPrincipalBindingEntity & { _id?: unknown }
    >;
    const equivalentBindings = candidates.filter(
      (candidate) => this.bindingConstraintsHash(candidate) === targetConstraintsHash,
    );
    const objectIds = equivalentBindings
      .map((candidate) => candidate._id)
      .filter((id): id is NonNullable<typeof id> => id != null);
    const naturalIds = equivalentBindings
      .filter((candidate) => candidate._id == null)
      .map((candidate) => candidate.id)
      .filter(Boolean);

    let objectIdDeleteResult = { deletedCount: 0 };
    if (objectIds.length > 0) {
      const deletion = this.bindingModel.deleteMany({
        tenantId: binding.tenantId,
        _id: { $in: objectIds },
      });
      if (session) deletion.session(session);
      objectIdDeleteResult = await deletion.exec();
    }
    let naturalIdDeleteResult = { deletedCount: 0 };
    if (naturalIds.length > 0) {
      const deletion = this.bindingModel.deleteMany({
        tenantId: binding.tenantId,
        id: { $in: naturalIds },
      });
      if (session) deletion.session(session);
      naturalIdDeleteResult = await deletion.exec();
    }

    return {
      deletedCount:
        (objectIdDeleteResult.deletedCount ?? 0) + (naturalIdDeleteResult.deletedCount ?? 0),
    };
  }

  async migrateLegacyRolePermissions(tenantId: string, actorId: string) {
    const mappings = (await this.rolePermissionModel
      .find({ tenantId })
      .lean()
      .exec()) as Array<IamRolePermissionEntity>;

    const byRole = new Map<string, Set<string>>();
    mappings.forEach((mapping) => {
      const permissionIds = byRole.get(mapping.roleId) ?? new Set<string>();
      permissionIds.add(mapping.permissionId);
      byRole.set(mapping.roleId, permissionIds);
    });

    let updatedRoles = 0;
    let updatedMappings = 0;
    const missingCanonicalPermissions = new Set<string>();

    for (const [roleId, permissionSet] of byRole.entries()) {
      const expanded = new Set<string>();
      let hasLegacy = false;

      permissionSet.forEach((permissionId) => {
        const aliases = resolveLegacyPermissionAliases(permissionId);
        if (aliases.length) {
          hasLegacy = true;
          aliases.forEach((alias) => expanded.add(alias));
          return;
        }
        expanded.add(permissionId);
      });

      if (!hasLegacy) {
        continue;
      }

      const expandedIds = [...expanded];
      expandedIds.forEach((permissionId) => {
        if (parseCanonicalPermissionKey(permissionId)) {
          missingCanonicalPermissions.add(permissionId);
        }
      });

      await this.rolePermissionModel.deleteMany({ tenantId, roleId }).exec();
      if (expandedIds.length) {
        try {
          await this.rolePermissionModel.insertMany(
            expandedIds.map((permissionId) => ({ tenantId, roleId, permissionId })),
            { ordered: false },
          );
        } catch {
          // ignore duplicate collisions in concurrent migrations
        }
      }
      updatedRoles += 1;
      updatedMappings += expandedIds.length;
    }

    if (missingCanonicalPermissions.size) {
      const existingPermissionRows = (await this.permissionModel
        .find({ key: { $in: [...missingCanonicalPermissions] } }, { key: 1, _id: 0 })
        .lean()
        .exec()) as Array<{ key: string }>;
      const existing = new Set(existingPermissionRows.map((row) => row.key));
      const toCreate = [...missingCanonicalPermissions].filter(
        (permissionId) => !existing.has(permissionId),
      );
      if (toCreate.length) {
        try {
          await this.permissionModel.insertMany(
            toCreate.map((permissionId) => {
              const parsed = parseCanonicalPermissionKey(permissionId);
              return {
                key: permissionId,
                service: parsed?.service,
                resource: parsed?.resource,
                action: parsed?.action,
                description: 'Created during legacy permission migration',
              };
            }),
            { ordered: false },
          );
        } catch {
          // ignore duplicate collisions in concurrent migrations
        }
      }
    }

    await this.audit.record({
      tenantId,
      actorId,
      action: 'iam.roles.migrate_legacy_permissions',
      decision: 'allow',
      context: { updatedRoles, updatedMappings },
    });

    return { updatedRoles, updatedMappings };
  }

  private async resolveRolePermissionsForValidation(tenantId: string, roleId: string) {
    const mappings = (await this.rolePermissionModel
      .find({ tenantId, roleId }, { permissionId: 1, _id: 0 })
      .lean()
      .exec()) as Array<{ permissionId: string }>;
    const permissionIds = mappings.map((row) => row.permissionId).filter(Boolean);
    if (!permissionIds.length)
      return [] as Array<{
        key: string;
        service?: string;
        resource?: string;
        action?: string;
      }>;

    const permissionRows = (await this.permissionModel
      .find({ key: { $in: permissionIds } }, { key: 1, service: 1, resource: 1, action: 1, _id: 0 })
      .lean()
      .exec()) as Array<{ key: string; service?: string; resource?: string; action?: string }>;
    const byKey = new Map(permissionRows.map((row) => [row.key, row]));

    return permissionIds.map((permissionId) => {
      const row = byKey.get(permissionId);
      if (row) {
        return row;
      }
      const parsed = parseCanonicalPermissionKey(permissionId);
      return {
        key: permissionId,
        service: parsed?.service,
        resource: parsed?.resource,
        action: parsed?.action,
      };
    });
  }

  private validateAndNormalizeConstraints(
    constraints: Record<string, unknown> | undefined,
    scope: string,
    scopeId: string | undefined,
    rolePermissions: Array<{ key: string; service?: string; resource?: string; action?: string }>,
  ): ValidatedBindingConstraints | undefined {
    if (!constraints) return undefined;
    if (!isPlainObject(constraints)) {
      throw new BadRequestException('constraints must be a JSON object');
    }

    const knownKeys = new Set(['scope', 'redis', 'mongo', 'time', 'network', 'limits']);
    const unknownKeys = Object.keys(constraints).filter((key) => !knownKeys.has(key));
    if (unknownKeys.length) {
      throw new BadRequestException(`unsupported constraint keys: ${unknownKeys.join(', ')}`);
    }

    const normalized: ValidatedBindingConstraints = {};

    if (constraints.scope !== undefined) {
      if (!isPlainObject(constraints.scope)) {
        throw new BadRequestException('constraints.scope must be an object');
      }
      const typeRaw = asNonEmptyString(constraints.scope.type);
      if (typeRaw && !CONSTRAINT_SCOPE_TYPES.has(typeRaw)) {
        throw new BadRequestException(
          'constraints.scope.type must be global|site|zone|camera|custom',
        );
      }
      const siteIds = normalizeStringList(constraints.scope.siteIds);
      const zoneIds = normalizeStringList(constraints.scope.zoneIds);
      const cameraIds = normalizeStringList(constraints.scope.cameraIds);
      normalized.scope = {
        type: typeRaw as 'global' | 'site' | 'zone' | 'camera' | 'custom' | undefined,
        siteIds,
        zoneIds,
        cameraIds,
      };
    }

    if (constraints.redis !== undefined) {
      if (!rolePermissions.some((permission) => permission.service === 'redis')) {
        throw new BadRequestException(
          'redis constraints require at least one redis permission in the role',
        );
      }
      if (!isPlainObject(constraints.redis)) {
        throw new BadRequestException('constraints.redis must be an object');
      }
      const redis = {
        allowedPrefixes: normalizeStringList(constraints.redis.allowedPrefixes),
        allowedStreams: normalizeStringList(constraints.redis.allowedStreams),
        allowedChannels: normalizeStringList(constraints.redis.allowedChannels),
        denyPatterns: normalizeStringList(constraints.redis.denyPatterns),
      };
      normalized.redis = redis;
    }

    if (constraints.mongo !== undefined) {
      if (!rolePermissions.some((permission) => permission.service === 'mongo')) {
        throw new BadRequestException(
          'mongo constraints require at least one mongo permission in the role',
        );
      }
      if (!isPlainObject(constraints.mongo)) {
        throw new BadRequestException('constraints.mongo must be an object');
      }
      const requiredFilter = constraints.mongo.requiredFilter;
      if (requiredFilter !== undefined && !isPlainObject(requiredFilter)) {
        throw new BadRequestException('constraints.mongo.requiredFilter must be an object');
      }
      normalized.mongo = {
        databases: normalizeStringList(constraints.mongo.databases),
        collections: normalizeStringList(constraints.mongo.collections),
        requiredFilter: requiredFilter as Record<string, unknown> | undefined,
      };
    }

    if (constraints.time !== undefined) {
      if (!isPlainObject(constraints.time)) {
        throw new BadRequestException('constraints.time must be an object');
      }
      const notBefore = asNonEmptyString(constraints.time.notBefore);
      const notAfter = asNonEmptyString(constraints.time.notAfter);
      if (notBefore && Number.isNaN(new Date(notBefore).getTime())) {
        throw new BadRequestException(
          'constraints.time.notBefore must be a valid RFC3339 datetime',
        );
      }
      if (notAfter && Number.isNaN(new Date(notAfter).getTime())) {
        throw new BadRequestException('constraints.time.notAfter must be a valid RFC3339 datetime');
      }
      if (notBefore && notAfter && new Date(notBefore) > new Date(notAfter)) {
        throw new BadRequestException('constraints.time.notBefore must be before notAfter');
      }
      const timezone = asNonEmptyString(constraints.time.timezone);
      if (timezone) {
        try {
          Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date());
        } catch {
          throw new BadRequestException('constraints.time.timezone must be a valid IANA timezone');
        }
      }
      const daysOfWeek = normalizeStringList(constraints.time.daysOfWeek)?.map((day) =>
        day.toUpperCase(),
      );
      if (daysOfWeek?.some((day) => !DAYS_OF_WEEK.has(day))) {
        throw new BadRequestException('constraints.time.daysOfWeek supports MON..SUN only');
      }
      normalized.time = { notBefore, notAfter, timezone, daysOfWeek };
    }

    if (constraints.network !== undefined) {
      if (!isPlainObject(constraints.network)) {
        throw new BadRequestException('constraints.network must be an object');
      }
      const sourceCidrs = normalizeStringList(constraints.network.sourceCidrs);
      if (sourceCidrs?.some((cidr) => !isValidIpv4Cidr(cidr))) {
        throw new BadRequestException(
          'constraints.network.sourceCidrs must be valid IPv4 CIDR values',
        );
      }
      normalized.network = { sourceCidrs };
    }

    if (constraints.limits !== undefined) {
      if (!isPlainObject(constraints.limits)) {
        throw new BadRequestException('constraints.limits must be an object');
      }
      const maxRequestsPerMinute = asNonNegativeInteger(constraints.limits.maxRequestsPerMinute);
      const maxWritesPerMinute = asNonNegativeInteger(constraints.limits.maxWritesPerMinute);
      if (
        constraints.limits.maxRequestsPerMinute !== undefined &&
        maxRequestsPerMinute === undefined
      ) {
        throw new BadRequestException(
          'constraints.limits.maxRequestsPerMinute must be a non-negative integer',
        );
      }
      if (constraints.limits.maxWritesPerMinute !== undefined && maxWritesPerMinute === undefined) {
        throw new BadRequestException(
          'constraints.limits.maxWritesPerMinute must be a non-negative integer',
        );
      }
      normalized.limits = { maxRequestsPerMinute, maxWritesPerMinute };
    }

    if (scope !== 'global' && !scopeId) {
      throw new BadRequestException('scopeId is required when scope is site|camera|zone');
    }
    if (scope === 'site' && normalized.scope?.siteIds?.length && scopeId) {
      if (!normalized.scope.siteIds.includes(scopeId)) {
        throw new BadRequestException('constraints.scope.siteIds must include binding scopeId');
      }
    }
    if (scope === 'zone' && normalized.scope?.zoneIds?.length && scopeId) {
      if (!normalized.scope.zoneIds.includes(scopeId)) {
        throw new BadRequestException('constraints.scope.zoneIds must include binding scopeId');
      }
    }
    if (scope === 'camera' && normalized.scope?.cameraIds?.length && scopeId) {
      if (!normalized.scope.cameraIds.includes(scopeId)) {
        throw new BadRequestException('constraints.scope.cameraIds must include binding scopeId');
      }
    }

    if (
      !normalized.scope &&
      !normalized.redis &&
      !normalized.mongo &&
      !normalized.time &&
      !normalized.network &&
      !normalized.limits
    ) {
      return undefined;
    }
    return normalized;
  }

  private bindingNaturalKeyFilter(
    binding: Pick<
      IamPrincipalBindingEntity,
      | 'tenantId'
      | 'principalType'
      | 'principalId'
      | 'roleId'
      | 'scope'
      | 'scopeId'
      | 'constraints'
      | 'constraintsHash'
    >,
  ) {
    return {
      ...this.bindingNaturalKeyBaseFilter(binding),
      constraintsHash: this.bindingConstraintsHash(binding),
    };
  }

  private bindingNaturalKeyBaseFilter(
    binding: Pick<
      IamPrincipalBindingEntity,
      'tenantId' | 'principalType' | 'principalId' | 'roleId' | 'scope' | 'scopeId'
    >,
  ) {
    return {
      tenantId: binding.tenantId,
      principalType: binding.principalType,
      principalId: binding.principalId,
      roleId: binding.roleId,
      scope: binding.scope,
      scopeId: binding.scopeId,
    };
  }

  private bindingConstraintsHash(
    binding: Pick<IamPrincipalBindingEntity, 'constraints' | 'constraintsHash'>,
  ): string {
    return typeof binding.constraintsHash === 'string' && binding.constraintsHash.trim()
      ? binding.constraintsHash
      : computeBindingConstraintsHash(binding.constraints);
  }

  async resolvePrincipalPermissions(
    tenantId: string,
    principalId: string,
    principalType = 'user',
    context?: PermissionResolveContext,
    requestId?: string,
  ) {
    const startedAt = process.hrtime.bigint();
    let bindingsQueryMs = 0;
    let bindingFilterMs = 0;
    let rolePermissionQueryMs = 0;
    let bindingCount = 0;
    let roleCount = 0;

    const finish = (permissionKeys: string[]) => {
      this.traceAuthorizationResolution('iam_permissions_resolve', startedAt, {
        requestId,
        tenantId,
        principalType,
        bindingsQueryMs,
        bindingFilterMs,
        rolePermissionQueryMs,
        bindingCount,
        roleCount,
        permissionCount: permissionKeys.length,
        hasSiteScope: Boolean(context?.siteId),
        hasZoneScope: Boolean(context?.zoneId),
        hasCameraScope: Boolean(context?.cameraId),
        hasSourceIp: Boolean(context?.sourceIp),
      });
      return { data: permissionKeys };
    };

    try {
      const bindingsQueryStartedAt = process.hrtime.bigint();
      const allBindings = (await this.bindingModel
        .find({
          tenantId,
          principalType,
          principalId,
        })
        .lean()
        .exec()) as Array<IamPrincipalBindingEntity>;
      bindingsQueryMs = elapsedDurationMs(bindingsQueryStartedAt);

      const bindingFilterStartedAt = process.hrtime.bigint();
      const bindings = allBindings.filter(
        (binding) =>
          bindingScopeAllows(binding, context) &&
          constraintsAllowContext(binding.constraints, context),
      );
      bindingFilterMs = elapsedDurationMs(bindingFilterStartedAt);
      bindingCount = bindings.length;

      if (!bindings.length) {
        return finish([]);
      }

      const roleIds = [...new Set(bindings.map((binding) => binding.roleId).filter(Boolean))];
      roleCount = roleIds.length;
      if (!roleIds.length) {
        return finish([]);
      }

      const rolePermissionQueryStartedAt = process.hrtime.bigint();
      const mappingRows = (await this.rolePermissionModel
        .find({ tenantId, roleId: { $in: roleIds } }, { roleId: 1, permissionId: 1, _id: 0 })
        .lean()
        .exec()) as Array<{ roleId: string; permissionId: string }>;
      rolePermissionQueryMs = elapsedDurationMs(rolePermissionQueryStartedAt);
      const permissionByRole = new Map<string, Set<string>>();
      mappingRows.forEach((row) => {
        const roleId = row.roleId?.trim();
        const permission = row.permissionId?.trim().toLowerCase();
        if (!roleId || !permission) return;
        const set = permissionByRole.get(roleId) ?? new Set<string>();
        set.add(permission);
        permissionByRole.set(roleId, set);
      });
      this.mergeBuiltInRolePermissions(roleIds, permissionByRole);

      if (!permissionByRole.size) {
        return finish([]);
      }

      const permissionKeys = [
        ...new Set([...permissionByRole.values()].flatMap((set) => [...set])),
      ];
      return finish(permissionKeys);
    } catch (error) {
      this.traceAuthorizationResolution(
        'iam_permissions_resolve',
        startedAt,
        {
          requestId,
          tenantId,
          principalType,
          bindingsQueryMs,
          bindingFilterMs,
          rolePermissionQueryMs,
          bindingCount,
          roleCount,
          hasSiteScope: Boolean(context?.siteId),
          hasZoneScope: Boolean(context?.zoneId),
          hasCameraScope: Boolean(context?.cameraId),
          hasSourceIp: Boolean(context?.sourceIp),
        },
        error,
      );
      throw error;
    }
  }

  async resolveAllowedCameraIdsForPermission(input: {
    tenantId: string;
    principalType: 'user' | 'client' | 'device';
    principalIds: string[];
    permissionId: string;
    cameras: Array<{
      cameraId: string;
      siteId?: string;
      zoneId?: string;
    }>;
    sourceIp?: string;
    requestId?: string;
  }): Promise<Set<string>> {
    const startedAt = process.hrtime.bigint();
    const ensureBuiltInMs = 0;
    let bindingsQueryMs = 0;
    let rolePermissionQueryMs = 0;
    let candidateFilterMs = 0;
    let cameraLoopMs = 0;
    let bindingCount = 0;
    let roleCount = 0;

    const finish = (allowedCameraIds: Set<string>, cameraCount: number) => {
      this.traceAuthorizationResolution('iam_allowed_camera_ids_resolve', startedAt, {
        requestId: input.requestId,
        tenantId: input.tenantId,
        principalType: input.principalType,
        ensureBuiltInMs,
        bindingsQueryMs,
        rolePermissionQueryMs,
        candidateFilterMs,
        cameraLoopMs,
        bindingCount,
        roleCount,
        cameraCount,
        allowedCameraCount: allowedCameraIds.size,
      });
      return allowedCameraIds;
    };

    const tenantId = input.tenantId?.trim();
    const principalType = input.principalType;
    const permissionId = input.permissionId?.trim().toLowerCase();
    const principalIds = Array.from(
      new Set(
        (input.principalIds ?? [])
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
    const cameras = (input.cameras ?? []).filter(
      (camera): camera is { cameraId: string; siteId?: string; zoneId?: string } =>
        Boolean(camera?.cameraId?.trim()),
    );

    if (!tenantId || !permissionId || !principalIds.length || !cameras.length) {
      return finish(new Set<string>(), cameras.length);
    }

    const bindingsQueryStartedAt = process.hrtime.bigint();
    const allBindings = (await this.bindingModel
      .find({
        tenantId,
        principalType,
        principalId: { $in: principalIds },
      })
      .lean()
      .exec()) as Array<IamPrincipalBindingEntity>;
    bindingsQueryMs = elapsedDurationMs(bindingsQueryStartedAt);
    bindingCount = allBindings.length;
    if (!allBindings.length) {
      return finish(new Set<string>(), cameras.length);
    }

    const roleIds = Array.from(
      new Set(allBindings.map((binding) => binding.roleId).filter(Boolean)),
    );
    roleCount = roleIds.length;
    if (!roleIds.length) {
      return finish(new Set<string>(), cameras.length);
    }

    const rolePermissionQueryStartedAt = process.hrtime.bigint();
    const mappingRows = (await this.rolePermissionModel
      .find({ tenantId, roleId: { $in: roleIds } }, { roleId: 1, permissionId: 1, _id: 0 })
      .lean()
      .exec()) as Array<{ roleId: string; permissionId: string }>;
    rolePermissionQueryMs = elapsedDurationMs(rolePermissionQueryStartedAt);

    const requiredVariants = this.buildPermissionVariants(permissionId);

    const permissionByRole = new Map<string, Set<string>>();
    mappingRows.forEach((row) => {
      const roleId = row.roleId?.trim();
      const permission = row.permissionId?.trim().toLowerCase();
      if (!roleId || !permission) return;
      const set = permissionByRole.get(roleId) ?? new Set<string>();
      set.add(permission);
      permissionByRole.set(roleId, set);
    });
    this.mergeBuiltInRolePermissions(roleIds, permissionByRole);
    if (!permissionByRole.size) {
      return finish(new Set<string>(), cameras.length);
    }

    const candidateFilterStartedAt = process.hrtime.bigint();
    const candidateBindings = allBindings.filter((binding) => {
      const permissionSet = permissionByRole.get(binding.roleId);
      if (!permissionSet?.size) return false;
      for (const variant of requiredVariants) {
        if (permissionSet.has(variant)) {
          return true;
        }
      }
      return false;
    });
    candidateFilterMs = elapsedDurationMs(candidateFilterStartedAt);
    if (!candidateBindings.length) {
      return finish(new Set<string>(), cameras.length);
    }

    const allowedCameraIds = new Set<string>();
    const cameraLoopStartedAt = process.hrtime.bigint();
    for (const camera of cameras) {
      const context: PermissionResolveContext = {
        siteId: camera.siteId?.trim() || undefined,
        zoneId: camera.zoneId?.trim() || undefined,
        cameraId: camera.cameraId.trim(),
        sourceIp: input.sourceIp?.trim() || undefined,
      };
      const allowed = candidateBindings.some(
        (binding) =>
          bindingScopeAllows(binding, context) &&
          constraintsAllowContext(binding.constraints, context),
      );
      if (allowed) {
        allowedCameraIds.add(camera.cameraId.trim());
      }
    }
    cameraLoopMs = elapsedDurationMs(cameraLoopStartedAt);

    return finish(allowedCameraIds, cameras.length);
  }

  async hasPrincipalPermissionInAnyScope(input: {
    tenantId: string;
    principalType: 'user' | 'client' | 'device';
    principalId: string;
    requiredPermissions: string[];
    sourceIp?: string;
    requestId?: string;
  }): Promise<boolean> {
    const result = await this.resolvePrincipalPermissionsInAnyScope(input);
    return result.data.length > 0;
  }

  async resolvePrincipalPermissionsInAnyScope(input: {
    tenantId: string;
    principalType: 'user' | 'client' | 'device';
    principalId: string;
    requiredPermissions: string[];
    sourceIp?: string;
    requestId?: string;
  }): Promise<{ data: string[] }> {
    const startedAt = process.hrtime.bigint();
    let bindingsQueryMs = 0;
    let rolePermissionQueryMs = 0;
    let bindingScanMs = 0;
    let bindingCount = 0;
    let roleCount = 0;

    const finish = (allowedPermissions: string[], requiredPermissionCount: number) => {
      const sortedAllowedPermissions = [...allowedPermissions].sort((left, right) =>
        left.localeCompare(right),
      );
      this.traceAuthorizationResolution('iam_permissions_resolve_any_scope', startedAt, {
        requestId: input.requestId,
        tenantId: input.tenantId,
        principalType: input.principalType,
        bindingsQueryMs,
        rolePermissionQueryMs,
        bindingScanMs,
        bindingCount,
        roleCount,
        requiredPermissionCount,
        allowedPermissionCount: sortedAllowedPermissions.length,
        allowed: sortedAllowedPermissions.length > 0,
      });
      return { data: sortedAllowedPermissions };
    };

    const tenantId = input.tenantId?.trim();
    const principalType = input.principalType;
    const principalId = input.principalId?.trim();
    const requiredPermissions = Array.from(
      new Set(
        (input.requiredPermissions ?? [])
          .map((permission) => permission?.trim().toLowerCase())
          .filter((permission): permission is string => Boolean(permission)),
      ),
    );
    if (!tenantId || !principalId || !requiredPermissions.length) {
      return finish([], requiredPermissions.length);
    }

    const bindingsQueryStartedAt = process.hrtime.bigint();
    const bindings = (await this.bindingModel
      .find({ tenantId, principalType, principalId })
      .lean()
      .exec()) as Array<IamPrincipalBindingEntity>;
    bindingsQueryMs = elapsedDurationMs(bindingsQueryStartedAt);
    bindingCount = bindings.length;
    if (!bindings.length) {
      return finish([], requiredPermissions.length);
    }

    const roleIds = Array.from(new Set(bindings.map((binding) => binding.roleId).filter(Boolean)));
    roleCount = roleIds.length;
    if (!roleIds.length) {
      return finish([], requiredPermissions.length);
    }

    const rolePermissionQueryStartedAt = process.hrtime.bigint();
    const mappingRows = (await this.rolePermissionModel
      .find({ tenantId, roleId: { $in: roleIds } }, { roleId: 1, permissionId: 1, _id: 0 })
      .lean()
      .exec()) as Array<{ roleId: string; permissionId: string }>;
    rolePermissionQueryMs = elapsedDurationMs(rolePermissionQueryStartedAt);

    const permissionByRole = new Map<string, Set<string>>();
    mappingRows.forEach((row) => {
      const roleId = row.roleId?.trim();
      const permission = row.permissionId?.trim().toLowerCase();
      if (!roleId || !permission) return;
      const set = permissionByRole.get(roleId) ?? new Set<string>();
      set.add(permission);
      permissionByRole.set(roleId, set);
    });
    this.mergeBuiltInRolePermissions(roleIds, permissionByRole);
    if (!permissionByRole.size) {
      return finish([], requiredPermissions.length);
    }

    const variantsByRequired = requiredPermissions.map((permission) => ({
      permission,
      variants: this.buildPermissionVariants(permission),
    }));
    const sourceIp = input.sourceIp?.trim() || undefined;
    const allowedPermissions = new Set<string>();

    const bindingScanStartedAt = process.hrtime.bigint();
    bindings.forEach((binding) => {
      const rolePermissions = permissionByRole.get(binding.roleId);
      if (!rolePermissions?.size) return;

      const scopeConstraints = readScopeConstraints(
        isPlainObject(binding.constraints) ? binding.constraints : undefined,
      );
      const context: PermissionResolveContext = {
        sourceIp,
        siteId:
          binding.scope === 'site'
            ? asNonEmptyString(binding.scopeId)
            : scopeConstraints?.siteIds?.[0],
        zoneId:
          binding.scope === 'zone'
            ? asNonEmptyString(binding.scopeId)
            : scopeConstraints?.zoneIds?.[0],
        cameraId:
          binding.scope === 'camera'
            ? asNonEmptyString(binding.scopeId)
            : scopeConstraints?.cameraIds?.[0],
      };

      if (
        !bindingScopeAllows(binding, context) ||
        !constraintsAllowContext(binding.constraints, context)
      ) {
        return;
      }

      variantsByRequired.forEach(({ permission, variants }) => {
        for (const variant of variants) {
          if (rolePermissions.has(variant)) {
            allowedPermissions.add(permission);
            break;
          }
        }
      });
    });
    bindingScanMs = elapsedDurationMs(bindingScanStartedAt);
    return finish([...allowedPermissions], requiredPermissions.length);
  }

  private buildPermissionVariants(permissionId: string): Set<string> {
    const normalized = permissionId.trim().toLowerCase();
    const variants = new Set<string>([normalized]);
    if (!allowPermissionAliases()) {
      return variants;
    }
    resolveCanonicalToLegacyAliases(normalized).forEach((alias) => variants.add(alias));
    resolveLegacyPermissionAliases(normalized).forEach((canonical) => variants.add(canonical));
    return variants;
  }

  private isBuiltInRoleId(roleId: string): boolean {
    return BUILT_IN_ROLE_SPECS.some((role) => role.id === roleId);
  }

  private isImmutableBuiltInRole(
    roleId: string,
    existingRole?: Pick<IamRoleEntity, 'builtIn'> | null,
  ): boolean {
    return this.isBuiltInRoleId(roleId) || Boolean(existingRole?.builtIn);
  }

  async seedBuiltInRoles(tenantId: string, actorId: string, requestId?: string) {
    const resolvedTenantId = tenantId?.trim();
    const resolvedActorId = actorId?.trim();
    if (!resolvedTenantId) {
      throw new BadRequestException('tenantId is required');
    }
    if (!resolvedActorId) {
      throw new BadRequestException('actorId is required');
    }

    const startedAt = process.hrtime.bigint();
    for (const role of BUILT_IN_ROLE_SPECS) {
      await Promise.all(
        role.permissionIds.map((permissionId) => this.ensurePermissionCatalogEntry(permissionId)),
      );

      await this.roleModel
        .updateOne(
          { tenantId: resolvedTenantId, id: role.id },
          {
            $setOnInsert: {
              tenantId: resolvedTenantId,
              id: role.id,
            },
            $set: {
              name: role.name,
              description: role.description,
              builtIn: true,
              status: 'active',
            },
          },
          { upsert: true },
        )
        .exec();

      await this.rolePermissionModel
        .deleteMany({
          tenantId: resolvedTenantId,
          roleId: role.id,
          permissionId: { $nin: [...role.permissionIds] },
        })
        .exec();

      await Promise.all(
        role.permissionIds.map((permissionId) =>
          this.rolePermissionModel
            .updateOne(
              { tenantId: resolvedTenantId, roleId: role.id, permissionId },
              {
                $setOnInsert: {
                  tenantId: resolvedTenantId,
                  roleId: role.id,
                  permissionId,
                },
              },
              { upsert: true },
            )
            .exec(),
        ),
      );
    }

    const permissionCount = BUILT_IN_ROLE_SPECS.reduce(
      (count, role) => count + role.permissionIds.length,
      0,
    );
    this.traceAuthorizationResolution('iam_builtin_roles_seed', startedAt, {
      tenantId: resolvedTenantId,
      actorId: resolvedActorId,
      requestId,
      builtInRoleCount: BUILT_IN_ROLE_SPECS.length,
      permissionCount,
    });

    await this.audit.record({
      tenantId: resolvedTenantId,
      actorId: resolvedActorId,
      action: 'iam.roles.seed_built_in',
      decision: 'allow',
      context: {
        builtInRoleIds: BUILT_IN_ROLE_SPECS.map((role) => role.id),
        permissionCount,
      },
      requestId,
    });

    return {
      tenantId: resolvedTenantId,
      builtInRoleIds: BUILT_IN_ROLE_SPECS.map((role) => role.id),
      builtInRoleCount: BUILT_IN_ROLE_SPECS.length,
      permissionCount,
    };
  }

  async reconcileDeviceRuntimeAccess(input: {
    tenantId: string;
    deviceId: string;
    enabled: boolean;
    requestId?: string;
  }) {
    const tenantId = input.tenantId?.trim();
    const deviceId = input.deviceId?.trim();
    if (!tenantId) throw new BadRequestException('tenantId is required');
    if (!deviceId) throw new BadRequestException('deviceId is required');

    const role = BUILT_IN_ROLE_SPECS.find((entry) => entry.id === 'device.runtime-publisher');
    if (!role) throw new Error('device runtime role specification is missing');
    const bindingId = `device-runtime-${createHash('sha256')
      .update(`${tenantId}\0${deviceId}`)
      .digest('hex')
      .slice(0, 32)}`;

    if (!input.enabled) {
      const deleted = await this.bindingModel
        .deleteMany({
          tenantId,
          principalType: 'device',
          principalId: deviceId,
          roleId: role.id,
        })
        .exec();
      await this.audit.record({
        tenantId,
        actorId: 'device-identity-service',
        action: 'iam.device_runtime.reconcile',
        decision: 'allow',
        context: { deviceId, enabled: false, deletedBindings: deleted.deletedCount ?? 0 },
        requestId: input.requestId,
      });
      return {
        data: {
          tenantId,
          deviceId,
          enabled: false,
          bindingId: null,
          deletedBindings: deleted.deletedCount ?? 0,
        },
      };
    }

    await Promise.all(role.permissionIds.map((id) => this.ensurePermissionCatalogEntry(id)));
    await this.roleModel
      .updateOne(
        { tenantId, id: role.id },
        {
          $setOnInsert: { tenantId, id: role.id },
          $set: {
            name: role.name,
            description: role.description,
            builtIn: true,
            status: 'active',
          },
        },
        { upsert: true },
      )
      .exec();
    await this.rolePermissionModel
      .deleteMany({ tenantId, roleId: role.id, permissionId: { $nin: [...role.permissionIds] } })
      .exec();
    await Promise.all(
      role.permissionIds.map((permissionId) =>
        this.rolePermissionModel
          .updateOne(
            { tenantId, roleId: role.id, permissionId },
            { $setOnInsert: { tenantId, roleId: role.id, permissionId } },
            { upsert: true },
          )
          .exec(),
      ),
    );
    await this.bindingModel
      .updateOne(
        {
          tenantId,
          principalType: 'device',
          principalId: deviceId,
          roleId: role.id,
          scope: 'global',
          scopeId: { $exists: false },
          constraintsHash: IAM_BINDING_NO_CONSTRAINTS_HASH,
        },
        {
          $setOnInsert: {
            id: bindingId,
            tenantId,
            principalType: 'device',
            principalId: deviceId,
            roleId: role.id,
            scope: 'global',
            constraintsHash: IAM_BINDING_NO_CONSTRAINTS_HASH,
          },
        },
        { upsert: true },
      )
      .exec();
    await this.audit.record({
      tenantId,
      actorId: 'device-identity-service',
      action: 'iam.device_runtime.reconcile',
      decision: 'allow',
      context: { deviceId, enabled: true, roleId: role.id, bindingId },
      requestId: input.requestId,
    });
    return { data: { tenantId, deviceId, enabled: true, roleId: role.id, bindingId } };
  }

  private async ensurePermissionCatalogEntry(permissionId: string) {
    const [service, resource, action] = permissionId
      .split('.')
      .map((part) => part.trim())
      .filter(Boolean);
    if (!service || !resource || !action) {
      return;
    }

    await this.permissionModel
      .updateOne(
        { key: permissionId },
        {
          $setOnInsert: {
            key: permissionId,
            service,
            resource,
            action,
            description: `Auto-managed permission for ${permissionId}`,
          },
        },
        { upsert: true },
      )
      .exec();
  }

  private resolveBuiltInRolePermissionIds(
    roleId: string,
    permissionIds?: Iterable<string>,
  ): string[] {
    const inherited = new Set<string>();
    for (const value of permissionIds ?? []) {
      const normalized = value.trim().toLowerCase();
      if (normalized) {
        inherited.add(normalized);
      }
    }

    const spec = BUILT_IN_ROLE_SPECS.find((role) => role.id === roleId);
    spec?.permissionIds.forEach((permissionId) => {
      const normalized = permissionId.trim().toLowerCase();
      if (normalized) {
        inherited.add(normalized);
      }
    });

    return [...inherited].sort((left, right) => left.localeCompare(right));
  }

  private mergeBuiltInRolePermissions(
    roleIds: string[],
    permissionByRole: Map<string, Set<string>>,
  ) {
    for (const roleId of roleIds) {
      const resolvedRoleId = roleId?.trim();
      if (!resolvedRoleId) {
        continue;
      }
      const builtInPermissionIds = this.resolveBuiltInRolePermissionIds(resolvedRoleId);
      if (!builtInPermissionIds.length) {
        continue;
      }
      const permissionSet = permissionByRole.get(resolvedRoleId) ?? new Set<string>();
      builtInPermissionIds.forEach((permissionId) => permissionSet.add(permissionId));
      permissionByRole.set(resolvedRoleId, permissionSet);
    }
  }

  private traceAuthorizationResolution(
    event: string,
    startedAt: bigint,
    details: Record<string, unknown>,
    error?: unknown,
  ) {
    const durationMs = elapsedDurationMs(startedAt);
    if (!error && !shouldTrace(durationMs)) {
      return;
    }

    log(error ? 'error' : 'info', error ? `${event}_error` : `${event}_complete`, {
      ...details,
      durationMs,
      message: error instanceof Error ? error.message : undefined,
    });
  }
}

function isLiveReaderPermission(value: string | { key?: string }) {
  const permission = (typeof value === 'string' ? value : (value.key ?? '')).trim().toLowerCase();
  return permission === '*' || permission === 'camera.streams.read' || permission === 'camera.view';
}

function allowsLiveReader(values: readonly (string | { key?: string })[]) {
  return values.some(isLiveReaderPermission);
}

function liveReaderAuthorizationChange(
  previous: readonly string[],
  next: readonly string[],
): 'reduction' | 'expansion' | undefined {
  const before = allowsLiveReader(previous);
  const after = allowsLiveReader(next);
  if (before === after) return undefined;
  return before ? 'reduction' : 'expansion';
}

function bindingCameraIds(
  binding: Pick<IamPrincipalBindingEntity, 'scope' | 'scopeId' | 'constraints'>,
): string[] | undefined {
  if (binding.scope === 'camera' && binding.scopeId?.trim()) return [binding.scopeId.trim()];
  const constraints = binding.constraints as { scope?: { cameraIds?: unknown } } | undefined;
  const values = constraints?.scope?.cameraIds;
  if (!Array.isArray(values)) return undefined;
  const cameraIds = [
    ...new Set(values.map((value) => String(value).trim()).filter(Boolean)),
  ].sort();
  return cameraIds.length ? cameraIds : undefined;
}

function bindingCameraDelta(
  previous: Pick<IamPrincipalBindingEntity, 'scope' | 'scopeId' | 'constraints'>,
  next: Pick<IamPrincipalBindingEntity, 'scope' | 'scopeId' | 'constraints'>,
): { change: 'reduction' | 'expansion'; cameraIds?: string[] } | undefined {
  const before = bindingCameraIds(previous);
  const after = bindingCameraIds(next);
  if (before === undefined && after === undefined) return undefined;
  if (before === undefined) return { change: 'reduction' };
  if (after === undefined) return { change: 'expansion', cameraIds: before };
  const afterSet = new Set(after);
  const removed = before.filter((cameraId) => !afterSet.has(cameraId));
  if (removed.length) return { change: 'reduction', cameraIds: removed };
  const beforeSet = new Set(before);
  const added = after.filter((cameraId) => !beforeSet.has(cameraId));
  return added.length ? { change: 'expansion', cameraIds: added } : undefined;
}
