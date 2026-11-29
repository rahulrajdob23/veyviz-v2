export const SERVICE_CLIENT_PURPOSE_OPTIONS = [
  {
    value: 'watchlist_recognitions_ingest',
    label: 'Watchlist recognitions',
    labelKey: 'purposeOptions.watchlist_recognitions_ingest.label',
    capability: 'watchlist.recognitions.ingest',
    description: 'Save sightings directly in Watchlist.',
    descriptionKey: 'purposeOptions.watchlist_recognitions_ingest.description',
  },
  {
    value: 'alerts_ingest',
    label: 'Alerts ingest',
    labelKey: 'purposeOptions.alerts_ingest.label',
    capability: 'alerts.ingest.write',
    description: 'Write alert ingests from the external runtime.',
    descriptionKey: 'purposeOptions.alerts_ingest.description',
  },
  {
    value: 'recordings_ingest',
    label: 'Recordings ingest',
    labelKey: 'purposeOptions.recordings_ingest.label',
    capability: 'recordings.ingest.write',
    description: 'Write recording ingests from the external runtime.',
    descriptionKey: 'purposeOptions.recordings_ingest.description',
  },
  {
    value: 'lpr_recognitions_ingest',
    label: 'LPR recognitions ingest',
    labelKey: 'purposeOptions.lpr_recognitions_ingest.label',
    capability: 'lpr.recognitions.ingest',
    description: 'Receive LPR recognition ingests for the external runtime.',
    descriptionKey: 'purposeOptions.lpr_recognitions_ingest.description',
  },
  {
    value: 'watchlist_sync',
    label: 'Watchlist sync',
    labelKey: 'purposeOptions.watchlist_sync.label',
    capability: 'watchlist.sync.read',
    description: 'Read watchlist sync updates for the external runtime.',
    descriptionKey: 'purposeOptions.watchlist_sync.description',
  },
  {
    value: 'topology_sync',
    label: 'Topology sync',
    labelKey: 'purposeOptions.topology_sync.label',
    capability: 'topology.sync.read',
    description: 'Read topology sync updates for the external runtime.',
    descriptionKey: 'purposeOptions.topology_sync.description',
  },
  {
    value: 'calibration_readiness',
    label: 'Calibration readiness',
    labelKey: 'purposeOptions.calibration_readiness.label',
    capability: 'topology.calibration_readiness.write',
    description: 'Write AI calibration readiness reports for cameras.',
    descriptionKey: 'purposeOptions.calibration_readiness.description',
  },
  {
    value: 'ai_rule_measurements_ingest',
    label: 'AI rule measurements ingest',
    labelKey: 'purposeOptions.ai_rule_measurements_ingest.label',
    capability: 'topology.ai_rule_measurements.ingest',
    description: 'Write AI rule measurement events for calibrated drawing rules.',
    descriptionKey: 'purposeOptions.ai_rule_measurements_ingest.description',
  },
  {
    value: 'forensics_callbacks',
    label: 'Forensics callbacks',
    labelKey: 'purposeOptions.forensics_callbacks.label',
    capability: 'forensics.callbacks.write',
    description: 'Write forensics callbacks from the external runtime.',
    descriptionKey: 'purposeOptions.forensics_callbacks.description',
  },
  {
    value: 'ai_jobs',
    label: 'AI job execution',
    labelKey: 'purposeOptions.ai_jobs.label',
    capability: 'ai.jobs.execute',
    description: 'Claim assigned AI jobs and submit their results.',
    descriptionKey: 'purposeOptions.ai_jobs.description',
  },
  {
    value: 'self_cert_rotation',
    label: 'Self cert rotation',
    labelKey: 'purposeOptions.self_cert_rotation.label',
    capability: 'service_identity.cert_rotation.execute',
    description: 'Explicitly grants certificate rotation. Never auto-granted.',
    descriptionKey: 'purposeOptions.self_cert_rotation.description',
  },
] as const;

export const SERVICE_CLIENT_PERMISSION_MODEL_OPTIONS = [
  {
    value: 'legacy_full_runtime_bundle_v1',
    label: 'Legacy full runtime bundle v1',
    labelKey: 'permissionModels.legacy_full_runtime_bundle_v1.label',
    description:
      'Back-compat bundle kept for existing clients that still depend on the broad runtime surface.',
  },
  {
    value: 'scoped_runtime_bundle_v2',
    label: 'Scoped runtime bundle v2',
    labelKey: 'permissionModels.scoped_runtime_bundle_v2.label',
    description: 'Least-privilege bundle derived from the requested capabilities.',
  },
] as const;

const SERVICE_CLIENT_LEGACY_RUNTIME_PERMISSIONS = SERVICE_CLIENT_PURPOSE_OPTIONS
  .filter((option) => option.value !== 'ai_jobs')
  .map((option) => option.capability);

export type ServiceClientAdminStatus = string;
export type ServiceClientOnboardingState = string;
export type ServiceClientCertificateStatus = string;

export type ServiceClientCertificate = {
  serial?: string;
  serialNumber?: string;
  fingerprint?: string;
  issuer?: string;
  subject?: string;
  status?: ServiceClientCertificateStatus;
  validFrom?: string;
  validUntil?: string;
  revokedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type ServiceClientCertificateSummary = {
  status?: ServiceClientCertificateStatus;
  serial?: string;
  serialNumber?: string;
  fingerprint?: string;
  issuer?: string;
  validFrom?: string;
  validUntil?: string;
  revokedAt?: string | null;
};

export type ServiceClientWatchlistSync = {
  clientId?: string;
  domain?: 'watchlist' | 'topology' | 'forensics';
  enabled?: boolean;
  webhookUrl?: string;
  processorEndpointUrl?: string;
  subscribedEvents?: string[];
  replayWindowSeconds?: number;
  replayWindowMinutes?: number;
  signingSecretRef?: string;
  lastDeliveredAt?: string | null;
  lastError?: string | null;
  lastAckedCursor?: string;
  consecutiveFailures?: number;
  nextRetryAt?: string | null;
};

export type ServiceClientIntegrationSync = ServiceClientWatchlistSync & {
  domain?: 'watchlist' | 'topology' | 'forensics';
};

export type WebhookPolicyStatus = {
  integrationAllowlistConfigured: boolean;
  watchlistAllowlistConfigured: boolean;
  topologyAllowlistConfigured: boolean;
  dispatcherAllowlistConfigured: boolean;
  forensicsProcessorEnabled: boolean;
  forensicsProcessorConfigured: boolean;
  forensicsProcessorAllowlistConfigured: boolean;
  forensicsProcessorCallbackConfigured: boolean;
  integrationAllowedWebhookBaseUrls: string[];
  watchlistAllowedWebhookBaseUrls: string[];
  topologyAllowedWebhookBaseUrls: string[];
  forensicsAllowedProcessorBaseUrls: string[];
  forensicsProcessorBaseUrl?: string;
  forensicsProcessorCallbackBaseUrl?: string;
  forensicsCallbackRouteRef?: string;
};

export type ServiceClientSummary = {
  clientId: string;
  displayName: string;
  description?: string;
  vendor?: string;
  owner?: string;
  contactEmail?: string;
  environment?: string;
  requestedPurposes: string[];
  requestedCapabilities: string[];
  adminStatus: ServiceClientAdminStatus;
  onboardingState: ServiceClientOnboardingState;
  certificateSummary?: ServiceClientCertificateSummary | null;
  watchlistSyncEnabled: boolean;
  permissionModel?: string;
  grantedRuntimePermissions: string[];
  effectiveRuntimePermissions: string[];
  lastBootstrapIssuedAt?: string | null;
  createdAt?: string;
  createdBy?: string;
  updatedAt?: string;
  updatedBy?: string;
};

export type ServiceClientMachinePrincipalOption = {
  value: string;
  label: string;
  description: string;
};

export type ServiceClientTranslator = (key: string) => string;

export const AI_DELIVERY_FAMILIES = ['topology', 'watchlist', 'forensics'] as const;
export type AiDeliveryFamily = (typeof AI_DELIVERY_FAMILIES)[number];
export type AiDeliverySettings = {
  mode: 'mqtt' | 'webhook';
  enabled: Record<AiDeliveryFamily, boolean>;
};

const AI_DELIVERY_STATES = [
  'off', 'blocked', 'awaiting_delivery', 'broker_accepted', 'mqtt_received',
  'applied', 'job_completed', 'failed',
] as const;

export type AiDeliveryStatus = {
  state: (typeof AI_DELIVERY_STATES)[number];
  reason?: string;
  at?: string;
};

export type ServiceClientDetail = ServiceClientSummary & {
  certificates: ServiceClientCertificate[];
  watchlistSync?: ServiceClientWatchlistSync | null;
  topologySync?: ServiceClientIntegrationSync | null;
  forensicsProcessor?: ServiceClientIntegrationSync | null;
  aiDelivery: AiDeliverySettings | null;
  aiDeliveryVersion: number | null;
  aiDeliveryStatus: Partial<Record<AiDeliveryFamily, AiDeliveryStatus>>;
};

export type ServiceClientForensicsAiExecutionConfig = {
  tenantId: string;
  serviceClientId: string;
  revision: number;
  state: 'active' | 'disabled' | 'revoked';
  mode: 'live' | 'mock';
  recipeRef: string;
  providerRef: string;
  modelRef: string;
  updatedAt: string;
  updatedBy: string;
  liveReady: boolean;
};

export type BootstrapBundle = {
  clientId: string;
  bootstrapToken: string;
  expiresAt: string;
  caCertificatePem: string;
  caCertificateFingerprint: string;
  bootstrapEndpoint: string;
  rotateEndpoint: string;
  alertsIngestEndpoint?: string;
  recordingsIngestEndpoint?: string;
  lprRecognitionsIngestEndpoint?: string;
  watchlistRecognitionsIngestEndpoint?: string;
  watchlistSnapshotEndpoint?: string;
  watchlistChangesEndpoint?: string;
  topologySnapshotEndpoint?: string;
  topologyChangesEndpoint?: string;
  aiRuleMeasurementsIngestEndpoint?: string;
  forensicsWebhookEndpoint?: string;
  forensicsSearchResultsEndpoint?: string;
};

export function buildServiceClientMachinePrincipalOptions(
  clients: ServiceClientSummary[],
  translate?: ServiceClientTranslator,
): ServiceClientMachinePrincipalOption[] {
  return clients
    .map((client) => {
      const clientId = asString(client.clientId);
      if (!clientId) {
        return null;
      }
      const displayName = asString(client.displayName) || clientId;
      const details = [
        asString(client.vendor),
        asString(client.owner),
        client.adminStatus ? formatAdminStatus(client.adminStatus, translate) : undefined,
        client.onboardingState
          ? formatOnboardingState(client.onboardingState, translate)
          : undefined,
      ].filter(Boolean);
      return {
        value: clientId,
        label: displayName === clientId ? clientId : `${displayName} (${clientId})`,
        description: details.join(' · '),
      };
    })
    .filter((option): option is ServiceClientMachinePrincipalOption => Boolean(option))
    .sort((left, right) => left.label.localeCompare(right.label));
}

type RecordLike = Record<string, unknown>;

function asObject(value: unknown): RecordLike | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as RecordLike) : null;
}

function unwrapRecord(value: unknown): RecordLike | null {
  const obj = asObject(value);
  if (!obj) return null;

  const candidates = ['data', 'item', 'client', 'serviceClient', 'result'];
  for (const key of candidates) {
    const nested = asObject(obj[key]);
    if (nested) {
      return nested;
    }
  }

  return obj;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asBoolean(value: unknown): boolean {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function unwrapArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const obj = asObject(value);
  if (!obj) return [];

  const candidates = ['items', 'data', 'clients', 'serviceClients', 'certificates', 'rows'];
  for (const key of candidates) {
    const candidate = obj[key];
    if (Array.isArray(candidate)) {
      return candidate;
    }
  }
  return [];
}

function normalizeStringArray(value: unknown): string[] {
  const array = Array.isArray(value) ? value : unwrapArray(value);
  return array
    .map((entry) => {
      if (typeof entry === 'string') return entry.trim();
      if (typeof entry === 'number') return String(entry);
      if (entry && typeof entry === 'object') {
        const obj = entry as RecordLike;
        return asString(obj.value) || asString(obj.key) || asString(obj.id) || asString(obj.name);
      }
      return '';
    })
    .filter((entry): entry is string => Boolean(entry));
}

function getPurposeOption(value: string) {
  return SERVICE_CLIENT_PURPOSE_OPTIONS.find((entry) => entry.value === value);
}

function normalizePermissionModelValue(
  value: string | undefined,
  requestedPurposes: string[],
  grantedRuntimePermissions: string[],
): string {
  const explicit = asString(value).toLowerCase();
  if (explicit) {
    if (
      explicit === 'legacy_full_runtime_bundle_v1' ||
      explicit.includes('legacy') ||
      explicit.includes('standard runtime permission bundle') ||
      explicit.includes('full runtime bundle')
    ) {
      return 'legacy_full_runtime_bundle_v1';
    }
    if (explicit === 'scoped_runtime_bundle_v2' || explicit.includes('scoped')) {
      return 'scoped_runtime_bundle_v2';
    }
    return asString(value);
  }

  if (!requestedPurposes.length && !grantedRuntimePermissions.length) {
    return 'legacy_full_runtime_bundle_v1';
  }

  const requestedCapabilities = resolveServiceClientRequestedCapabilities(requestedPurposes);
  if (!requestedCapabilities.length) {
    return 'legacy_full_runtime_bundle_v1';
  }

  if (!grantedRuntimePermissions.length) {
    return 'scoped_runtime_bundle_v2';
  }

  const grantedSet = new Set(grantedRuntimePermissions);
  const requestedSet = new Set(requestedCapabilities);
  const grantedMatchesRequested =
    grantedRuntimePermissions.every((permission) => requestedSet.has(permission)) &&
    requestedCapabilities.every((permission) => grantedSet.has(permission));

  return grantedMatchesRequested ? 'scoped_runtime_bundle_v2' : 'legacy_full_runtime_bundle_v1';
}

function readPermissionModelValue(obj: RecordLike): string {
  const direct = asString(obj.permissionModel);
  if (direct) {
    return direct;
  }
  const nested = asObject(obj.permissionModel);
  if (nested) {
    return asString(nested.code) || asString(nested.label);
  }
  return (
    asString(obj.permissionModelCode) ||
    asString(obj.permissionModelLabel) ||
    asString(obj.permissionModelState)
  );
}

export function formatPurposeCapability(value: string): string {
  return getPurposeOption(value)?.capability ?? value;
}

export function resolveServiceClientRequestedCapabilities(requestedPurposes: string[]): string[] {
  return requestedPurposes.map((purpose) => formatPurposeCapability(purpose));
}

export function resolveServiceClientEffectiveRuntimePermissions(client: {
  requestedPurposes?: string[];
  permissionModel?: string;
  grantedRuntimePermissions?: string[];
  effectiveRuntimePermissions?: unknown;
}): string[] {
  const providedEffectivePermissions = normalizeStringArray(client.effectiveRuntimePermissions);
  if (providedEffectivePermissions.length) {
    return providedEffectivePermissions;
  }

  const grantedRuntimePermissions = normalizeStringArray(client.grantedRuntimePermissions);
  if (grantedRuntimePermissions.length) {
    return grantedRuntimePermissions;
  }

  if (asString(client.permissionModel) === 'legacy_full_runtime_bundle_v1') {
    return [...SERVICE_CLIENT_LEGACY_RUNTIME_PERMISSIONS];
  }

  return resolveServiceClientRequestedCapabilities(client.requestedPurposes ?? []);
}

export function formatPermissionModelLabel(
  value?: string | null,
  translate?: ServiceClientTranslator,
): string {
  const normalized = asString(value);
  if (!normalized) {
    const fallback = SERVICE_CLIENT_PERMISSION_MODEL_OPTIONS[0];
    return translate?.(fallback.labelKey) ?? fallback.label;
  }

  const option = SERVICE_CLIENT_PERMISSION_MODEL_OPTIONS.find(
    (entry) => entry.value === normalized,
  );
  if (option) {
    return translate?.(option.labelKey) ?? option.label;
  }

  return translate?.('common.permissionModelUnavailable') ?? 'Permission model unavailable';
}

function inferCertificateStatus(obj: RecordLike): string | undefined {
  const explicit = asString(obj.status) || asString(obj.state);
  if (explicit) {
    return explicit;
  }

  if (asString(obj.revokedAt)) {
    return 'revoked';
  }

  const validUntil = asString(obj.validUntil) || asString(obj.validTo) || asString(obj.notAfter);
  if (validUntil) {
    const expiresAt = Date.parse(validUntil);
    if (Number.isFinite(expiresAt)) {
      return expiresAt > Date.now() ? 'active' : 'expired';
    }
  }

  return undefined;
}

function normalizeCertificate(record: unknown): ServiceClientCertificate {
  const obj = unwrapRecord(record) ?? {};
  return {
    serial: asString(obj.serial) || undefined,
    serialNumber: asString(obj.serialNumber) || undefined,
    fingerprint: asString(obj.fingerprint) || undefined,
    issuer: asString(obj.issuer) || undefined,
    subject: asString(obj.subject) || undefined,
    status: inferCertificateStatus(obj),
    validFrom: asString(obj.validFrom) || asString(obj.notBefore) || undefined,
    validUntil:
      asString(obj.validUntil) || asString(obj.validTo) || asString(obj.notAfter) || undefined,
    revokedAt: asString(obj.revokedAt) || null,
    createdAt: asString(obj.createdAt) || undefined,
    updatedAt: asString(obj.updatedAt) || undefined,
  };
}

function normalizeCertificateSummary(record: unknown): ServiceClientCertificateSummary | null {
  const obj = unwrapRecord(record);
  if (!obj) return null;
  const fingerprint = asString(obj.fingerprint) || undefined;
  const serial = asString(obj.serial) || asString(obj.serialNumber) || undefined;
  const status = inferCertificateStatus(obj);
  if (!fingerprint && !serial && !status) {
    return null;
  }
  return {
    status,
    serial,
    serialNumber: serial,
    fingerprint,
    issuer: asString(obj.issuer) || undefined,
    validFrom: asString(obj.validFrom) || asString(obj.notBefore) || undefined,
    validUntil:
      asString(obj.validUntil) || asString(obj.validTo) || asString(obj.notAfter) || undefined,
    revokedAt: asString(obj.revokedAt) || null,
  };
}

function deriveOnboardingState(
  record: RecordLike,
  certificates: ServiceClientCertificate[],
): string {
  const explicit = asString(record.onboardingState) || asString(record.state);
  if (explicit) {
    return explicit;
  }

  const summary = normalizeCertificateSummary(record.certificateSummary) ?? undefined;
  const summaryStatus = asString(summary?.status) || '';
  if (summaryStatus) {
    if (summaryStatus === 'active') return 'certificate_active';
    if (summaryStatus === 'revoked') return 'certificate_revoked';
    if (summaryStatus === 'expired') return 'certificate_expired';
    return summaryStatus;
  }

  const activeCertificate = certificates.find((certificate) => {
    const status = asString(certificate.status) || '';
    const revoked = certificate.revokedAt ? certificate.revokedAt.trim() : '';
    return status === 'active' && !revoked;
  });
  if (activeCertificate) {
    return 'certificate_active';
  }

  const hasRevokedCertificate = certificates.some((certificate) => {
    const status = asString(certificate.status) || '';
    return status === 'revoked' || Boolean(certificate.revokedAt);
  });
  if (hasRevokedCertificate) {
    return 'certificate_revoked';
  }

  const hasExpiredCertificate = certificates.some((certificate) => {
    const status = asString(certificate.status) || '';
    return status === 'expired';
  });
  if (hasExpiredCertificate) {
    return 'certificate_expired';
  }

  if (asString(record.lastBootstrapIssuedAt)) {
    return 'bootstrap_issued';
  }

  return 'not_onboarded';
}

function normalizeServiceClientRecord(record: unknown): ServiceClientSummary {
  const obj = unwrapRecord(record) ?? {};
  const certificates = unwrapArray(obj.certificates).map(normalizeCertificate);
  const summary =
    normalizeCertificateSummary(obj.certificateSummary) ??
    normalizeCertificateSummary(obj.activeCertificate) ??
    (certificates.length > 0 ? normalizeCertificateSummary(certificates[0]) : null);
  const requestedPurposes = normalizeStringArray(
    obj.requestedPurposes ?? obj.capabilities ?? obj.purposes,
  );
  const grantedRuntimePermissions = normalizeStringArray(
    obj.grantedRuntimePermissions ?? obj.grantedPermissions ?? obj.runtimePermissions,
  );
  const requestedCapabilities = normalizeStringArray(obj.requestedCapabilities).length
    ? normalizeStringArray(obj.requestedCapabilities)
    : resolveServiceClientRequestedCapabilities(requestedPurposes);
  const onboardingState = deriveOnboardingState(obj, certificates);
  const adminStatus = asString(obj.adminStatus) || asString(obj.status) || 'active';
  const permissionModel = normalizePermissionModelValue(
    readPermissionModelValue(obj),
    requestedPurposes,
    grantedRuntimePermissions,
  );
  const effectiveRuntimePermissions = resolveServiceClientEffectiveRuntimePermissions({
    requestedPurposes,
    permissionModel,
    grantedRuntimePermissions,
    effectiveRuntimePermissions: obj.effectiveRuntimePermissions,
  });

  return {
    clientId: asString(obj.clientId) || asString(obj.id) || asString(obj.serviceClientId),
    displayName:
      asString(obj.displayName) ||
      asString(obj.name) ||
      asString(obj.clientId) ||
      asString(obj.id) ||
      'Unnamed service-client',
    description: asString(obj.description) || undefined,
    vendor: asString(obj.vendor) || undefined,
    owner: asString(obj.owner) || undefined,
    contactEmail: asString(obj.contactEmail) || undefined,
    environment: asString(obj.environment) || undefined,
    requestedPurposes,
    requestedCapabilities,
    adminStatus,
    onboardingState,
    certificateSummary: summary,
    watchlistSyncEnabled: asBoolean(
      obj.watchlistSyncEnabled ??
        obj.watchlistEnabled ??
        normalizeWatchlistSync(obj.watchlistSync)?.enabled,
    ),
    permissionModel,
    grantedRuntimePermissions,
    effectiveRuntimePermissions,
    lastBootstrapIssuedAt: asString(obj.lastBootstrapIssuedAt) || null,
    createdAt: asString(obj.createdAt) || undefined,
    createdBy: asString(obj.createdBy) || undefined,
    updatedAt: asString(obj.updatedAt) || undefined,
    updatedBy: asString(obj.updatedBy) || undefined,
  };
}

export function normalizeServiceClientCollection(value: unknown): ServiceClientSummary[] {
  return unwrapArray(value).map((entry) => normalizeServiceClientRecord(entry));
}

export function normalizeServiceClientCertificates(value: unknown): ServiceClientCertificate[] {
  return unwrapArray(value).map((entry) => normalizeCertificate(entry));
}

export function normalizeServiceClientDetail(value: unknown): ServiceClientDetail | null {
  const obj = unwrapRecord(value);
  if (!obj) return null;

  const summary = normalizeServiceClientRecord(obj);
  const certificates = normalizeServiceClientCertificates(obj.certificates);
  const watchlistSync = normalizeWatchlistSync(obj.watchlistSync ?? obj.watchlistSyncConfig);
  const topologySync = normalizeIntegrationSync(obj.topologySync ?? obj.topologySyncConfig);
  const forensicsProcessor = normalizeIntegrationSync(
    obj.forensicsProcessor ?? obj.forensicsProcessorConfig,
  );
  const delivery = asObject(obj.aiDelivery);
  const enabled = asObject(delivery?.enabled);
  const aiDelivery: AiDeliverySettings | null =
    (delivery?.mode === 'mqtt' || delivery?.mode === 'webhook') &&
    typeof enabled?.topology === 'boolean' &&
    typeof enabled.watchlist === 'boolean' &&
    typeof enabled.forensics === 'boolean'
      ? { mode: delivery.mode, enabled: { topology: enabled.topology, watchlist: enabled.watchlist, forensics: enabled.forensics } }
      : null;
  const version = obj.aiDeliveryVersion;
  const aiDeliveryVersion = aiDelivery && typeof version === 'number' && Number.isSafeInteger(version) && version > 0
    ? version
    : obj.aiDelivery == null && (version === undefined || version === 0) ? 0 : null;
  const aiDeliveryStatus: ServiceClientDetail['aiDeliveryStatus'] = {};
  const status = asObject(obj.aiDeliveryStatus);
  for (const family of AI_DELIVERY_FAMILIES) {
    const row = asObject(status?.[family]);
    const state = AI_DELIVERY_STATES.find((candidate) => candidate === row?.state);
    if (state) {
      aiDeliveryStatus[family] = {
        state,
        reason: asString(row?.reason) || undefined,
        at: asString(row?.at) || undefined,
      };
    }
  }

  return {
    ...summary,
    certificates,
    watchlistSync,
    topologySync,
    forensicsProcessor,
    aiDelivery,
    aiDeliveryVersion,
    aiDeliveryStatus,
  };
}

export function normalizeWatchlistSync(value: unknown): ServiceClientWatchlistSync | null {
  return normalizeIntegrationSync(value);
}

export function normalizeIntegrationSync(value: unknown): ServiceClientIntegrationSync | null {
  const obj = unwrapRecord(value);
  if (!obj) return null;

  return {
    clientId: asString(obj.clientId) || undefined,
    domain:
      asString(obj.domain) === 'topology' ||
      asString(obj.domain) === 'watchlist' ||
      asString(obj.domain) === 'forensics'
        ? (asString(obj.domain) as 'topology' | 'watchlist' | 'forensics')
        : undefined,
    enabled: 'enabled' in obj ? asBoolean(obj.enabled) : undefined,
    webhookUrl: asString(obj.webhookUrl) || asString(obj.processorEndpointUrl) || undefined,
    processorEndpointUrl:
      asString(obj.processorEndpointUrl) || asString(obj.webhookUrl) || undefined,
    subscribedEvents: normalizeStringArray(obj.subscribedEvents),
    replayWindowSeconds:
      asNumber(obj.replayWindowSeconds) ??
      (asNumber(obj.replayWindowMinutes) !== undefined
        ? asNumber(obj.replayWindowMinutes)! * 60
        : undefined),
    replayWindowMinutes:
      asNumber(obj.replayWindowMinutes) ??
      (asNumber(obj.replayWindowSeconds) !== undefined
        ? Math.round(asNumber(obj.replayWindowSeconds)! / 60)
        : undefined),
    signingSecretRef: asString(obj.signingSecretRef) || undefined,
    lastDeliveredAt: asString(obj.lastDeliveredAt) || null,
    lastError: asString(obj.lastError) || null,
    lastAckedCursor: asString(obj.lastAckedCursor) || undefined,
    consecutiveFailures: asNumber(obj.consecutiveFailures),
    nextRetryAt: asString(obj.nextRetryAt) || null,
  };
}

export function normalizeForensicsAiExecutionConfig(
  value: unknown,
): ServiceClientForensicsAiExecutionConfig | null {
  const obj = unwrapRecord(value);
  if (!obj) return null;
  const state = asString(obj.state);
  const mode = asString(obj.mode);
  const revision = asNumber(obj.revision);
  const tenantId = asString(obj.tenantId);
  const serviceClientId = asString(obj.serviceClientId);
  const recipeRef = asString(obj.recipeRef);
  const providerRef = asString(obj.providerRef);
  const modelRef = asString(obj.modelRef);
  const updatedAt = asString(obj.updatedAt);
  const updatedBy = asString(obj.updatedBy);
  if (
    !tenantId ||
    !serviceClientId ||
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !['active', 'disabled', 'revoked'].includes(state) ||
    !['live', 'mock'].includes(mode) ||
    !recipeRef ||
    !providerRef ||
    !modelRef ||
    !updatedAt ||
    !updatedBy
  ) {
    return null;
  }
  return {
    tenantId,
    serviceClientId,
    revision,
    state: state as ServiceClientForensicsAiExecutionConfig['state'],
    mode: mode as ServiceClientForensicsAiExecutionConfig['mode'],
    recipeRef,
    providerRef,
    modelRef,
    updatedAt,
    updatedBy,
    liveReady: asBoolean(obj.liveReady),
  };
}

export function normalizeWebhookPolicy(value: unknown): WebhookPolicyStatus {
  const obj = unwrapRecord(value) ?? {};
  return {
    integrationAllowlistConfigured: asBoolean(obj.integrationAllowlistConfigured),
    watchlistAllowlistConfigured: asBoolean(obj.watchlistAllowlistConfigured),
    topologyAllowlistConfigured: asBoolean(obj.topologyAllowlistConfigured),
    dispatcherAllowlistConfigured: asBoolean(obj.dispatcherAllowlistConfigured),
    forensicsProcessorEnabled: asBoolean(obj.forensicsProcessorEnabled),
    forensicsProcessorConfigured: asBoolean(obj.forensicsProcessorConfigured),
    forensicsProcessorAllowlistConfigured: asBoolean(obj.forensicsProcessorAllowlistConfigured),
    forensicsProcessorCallbackConfigured: asBoolean(obj.forensicsProcessorCallbackConfigured),
    integrationAllowedWebhookBaseUrls: normalizeStringArray(obj.integrationAllowedWebhookBaseUrls),
    watchlistAllowedWebhookBaseUrls: normalizeStringArray(obj.watchlistAllowedWebhookBaseUrls),
    topologyAllowedWebhookBaseUrls: normalizeStringArray(obj.topologyAllowedWebhookBaseUrls),
    forensicsAllowedProcessorBaseUrls: normalizeStringArray(obj.forensicsAllowedProcessorBaseUrls),
    forensicsProcessorBaseUrl: asString(obj.forensicsProcessorBaseUrl) || undefined,
    forensicsProcessorCallbackBaseUrl: asString(obj.forensicsProcessorCallbackBaseUrl) || undefined,
    forensicsCallbackRouteRef: asString(obj.forensicsCallbackRouteRef) || undefined,
  };
}

export function normalizeBootstrapBundle(value: unknown): BootstrapBundle | null {
  const obj = unwrapRecord(value) ?? {};
  const bootstrapToken = asString(obj.bootstrapToken) || asString(obj.token);
  const expiresAt = asString(obj.expiresAt) || asString(obj.expiry) || asString(obj.expires);
  const caCertificatePem =
    asString(obj.caCertificatePem) || asString(obj.caBundlePem) || asString(obj.caBundle);
  const caCertificateFingerprint =
    asString(obj.caCertificateFingerprint) || asString(obj.caFingerprint);
  const bootstrapEndpoint = asString(obj.bootstrapEndpoint) || asString(obj.endpoint);
  const rotateEndpoint = asString(obj.rotateEndpoint) || asString(obj.rotateUrl);
  const optionalEndpoints = {
    alertsIngestEndpoint: asString(obj.alertsIngestEndpoint) || undefined,
    recordingsIngestEndpoint: asString(obj.recordingsIngestEndpoint) || undefined,
    lprRecognitionsIngestEndpoint: asString(obj.lprRecognitionsIngestEndpoint) || undefined,
    watchlistRecognitionsIngestEndpoint: asString(obj.watchlistRecognitionsIngestEndpoint) || undefined,
    watchlistSnapshotEndpoint: asString(obj.watchlistSnapshotEndpoint) || undefined,
    watchlistChangesEndpoint: asString(obj.watchlistChangesEndpoint) || undefined,
    topologySnapshotEndpoint: asString(obj.topologySnapshotEndpoint) || undefined,
    topologyChangesEndpoint: asString(obj.topologyChangesEndpoint) || undefined,
    aiRuleMeasurementsIngestEndpoint: asString(obj.aiRuleMeasurementsIngestEndpoint) || undefined,
    forensicsWebhookEndpoint: asString(obj.forensicsWebhookEndpoint) || undefined,
    forensicsSearchResultsEndpoint: asString(obj.forensicsSearchResultsEndpoint) || undefined,
  };

  if (
    !bootstrapToken ||
    !expiresAt ||
    !caCertificatePem ||
    !caCertificateFingerprint ||
    !bootstrapEndpoint ||
    !rotateEndpoint
  ) {
    return null;
  }

  const clientId = asString(obj.clientId) || asString(obj.serviceClientId) || 'service-client';

  return {
    clientId,
    bootstrapToken,
    expiresAt,
    caCertificatePem,
    caCertificateFingerprint,
    bootstrapEndpoint,
    rotateEndpoint,
    ...optionalEndpoints,
  };
}

export function hasEffectiveActiveCertificate(client: {
  onboardingState?: string;
  certificateSummary?: ServiceClientCertificateSummary | null;
  certificates?: ServiceClientCertificate[];
}): boolean {
  const onboardingState = asString(client.onboardingState);
  if (onboardingState === 'certificate_active') {
    return true;
  }

  const summaryStatus = asString(client.certificateSummary?.status);
  if (summaryStatus === 'active') {
    return true;
  }

  return (client.certificates ?? []).some((certificate) => {
    const status = asString(certificate.status);
    return status === 'active' && !certificate.revokedAt;
  });
}

export function isBootstrapBlocked(client: { adminStatus?: string }): boolean {
  const status = asString(client.adminStatus);
  return status === 'bootstrap_blocked' || status === 'suspended' || status === 'blocked';
}

export function resolveIssueBootstrapDisabledReason(client: {
  adminStatus?: string;
  onboardingState?: string;
  certificateSummary?: ServiceClientCertificateSummary | null;
  certificates?: ServiceClientCertificate[];
  permissionModel?: string;
  requestedCapabilities?: string[];
  requestedPurposes?: string[];
}): string | null {
  if (isBootstrapBlocked(client)) {
    return 'This blocks new enrollment only. Existing active certificates continue to work until revoked.';
  }

  if (hasEffectiveActiveCertificate(client)) {
    return 'Re-enrollment requires revoking the active certificate first.';
  }

  const permissionModel = asString(client.permissionModel);
  const requestedCapabilities =
    client.requestedCapabilities ??
    resolveServiceClientRequestedCapabilities(client.requestedPurposes ?? []);
  if (permissionModel === 'scoped_runtime_bundle_v2' && requestedCapabilities.length === 0) {
    return 'Scoped runtime bundle v2 needs at least one selected capability before bootstrap.';
  }

  return null;
}

export function formatOnboardingState(
  state?: string | null,
  translate?: ServiceClientTranslator,
): string {
  const value = asString(state);
  if (!value) return translate?.('lifecycle.onboarding.not_onboarded') ?? 'Not onboarded';
  const labels: Record<string, string> = {
    not_onboarded: 'Not onboarded',
    bootstrap_issued: 'Bootstrap issued',
    certificate_active: 'Certificate active',
    certificate_revoked: 'Certificate revoked',
    certificate_expired: 'Certificate expired',
    active: 'Active',
    revoked: 'Revoked',
    expired: 'Expired',
  };
  const label = Object.prototype.hasOwnProperty.call(labels, value) ? labels[value] : undefined;
  const key =
    ['not_onboarded', 'bootstrap_issued', 'certificate_active', 'certificate_revoked', 'certificate_expired'].includes(value)
      ? `lifecycle.onboarding.${value}`
      : ['active', 'revoked', 'expired'].includes(value)
        ? `lifecycle.certificate.${value}`
        : undefined;
  return (key && translate?.(key)) || label ||
    translate?.('common.onboardingStateUnavailable') || 'Enrollment status unavailable';
}

export function formatAdminStatus(
  status?: string | null,
  translate?: ServiceClientTranslator,
): string {
  const value = asString(status);
  if (!value) return translate?.('lifecycle.admin.active') ?? 'Active';
  const labels: Record<string, string> = {
    active: 'Active',
    bootstrap_blocked: 'Bootstrap blocked',
    suspended: 'Bootstrap blocked',
    blocked: 'Bootstrap blocked',
  };
  const label = Object.prototype.hasOwnProperty.call(labels, value) ? labels[value] : undefined;
  const key =
    label
      ? 'lifecycle.admin.' + (value === 'active' ? 'active' : 'bootstrap_blocked')
      : undefined;
  return (key && translate?.(key)) || label ||
    translate?.('common.adminStatusUnavailable') || 'Client status unavailable';
}

export function formatPurposeLabel(value: string, translate?: ServiceClientTranslator): string {
  const option = SERVICE_CLIENT_PURPOSE_OPTIONS.find((entry) => entry.value === value);
  return option ? (translate?.(option.labelKey) ?? option.label) :
    translate?.('common.purposeUnavailable') ?? 'Capability description unavailable';
}

export function buildBootstrapBundleFilename(clientId: string, issuedAt = new Date()): string {
  const slug =
    clientId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'service-client';
  const yyyy = issuedAt.getUTCFullYear();
  const mm = String(issuedAt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(issuedAt.getUTCDate()).padStart(2, '0');
  const hh = String(issuedAt.getUTCHours()).padStart(2, '0');
  const min = String(issuedAt.getUTCMinutes()).padStart(2, '0');
  const ss = String(issuedAt.getUTCSeconds()).padStart(2, '0');
  return `${slug}-bootstrap-bundle-${yyyy}${mm}${dd}-${hh}${min}${ss}.json`;
}
