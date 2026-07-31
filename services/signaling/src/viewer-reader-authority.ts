import { createHash, randomUUID } from 'node:crypto';
import type {
  ViewerCapacityLimits,
  ViewerClientSurface,
  ViewerSecurityEvent,
  ViewerSessionRecord,
  ViewerSessionSelector,
  ViewerSessionStore,
  ViewerTransportProtocol,
} from './viewer-session-types.js';

class ViewerAuthorityError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, message: string, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export type WebRtcControlSession = {
  id: string;
  protocol: 'rtsp' | 'webrtc';
  path?: string;
  createdAt?: number;
};
export type WebRtcReaderControl = {
  terminateExact(
    id: string,
    protocol?: 'rtsp' | 'webrtc',
  ): Promise<{ confirmedAbsent: true; attempts: number }>;
  listAll(): Promise<WebRtcControlSession[]>;
  getExact(id: string, protocol?: 'rtsp' | 'webrtc'): Promise<WebRtcControlSession | null>;
};

type AuthorityOptions = {
  now?: () => number;
  instanceId?: string;
  perTenantLimit?: number;
  perSubjectLimit?: number;
  humanPerTenantLimit?: number;
  humanPerSubjectLimit?: number;
  machinePerTenantLimit?: number;
  machinePerSubjectLimit?: number;
  webPerSubjectLimit?: number;
  mobilePerSubjectLimit?: number;
  maxTicketTtlMs?: number;
  tombstoneTtlMs?: number;
  batchSize?: number;
  concurrency?: number;
  kickLockTtlMs?: number;
  eventRetentionMs?: number;
  recoveryGraceMs?: number;
  recoveryLimit?: number;
  humanLeaseTtlMs?: number;
  machineLeaseTtlMs?: number;
  rolloutObservationMs?: number;
  unknownRequiredPasses?: number;
  renewalRetryJitterMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
  random?: () => number;
  tenantQuotaByTenant?: Record<
    string,
    {
      human?: Partial<ViewerCapacityLimits['human']>;
      machine?: Partial<ViewerCapacityLimits['machine']>;
      surfaces?: Partial<ViewerCapacityLimits['surfaces']>;
    }
  >;
};

export class ViewerReaderAuthority {
  private readonly store: ViewerSessionStore;
  private readonly mediaMtx: WebRtcReaderControl;
  private readonly now: () => number;
  private readonly instanceId: string;
  private readonly limits: ViewerCapacityLimits;
  private readonly maxTicketTtlMs: number;
  private readonly batchSize: number;
  private readonly concurrency: number;
  private readonly kickLockTtlMs: number;
  private readonly eventRetentionMs: number;
  private readonly recoveryGraceMs: number;
  private readonly recoveryLimit: number;

  private readonly humanLeaseTtlMs: number;
  private readonly machineLeaseTtlMs: number;
  private readonly rolloutObservationMs: number;
  private readonly unknownRequiredPasses: number;
  private readonly humanRenewalIntervalMs: number;
  private readonly machineRenewalIntervalMs: number;
  private readonly startedAt: number;
  private readonly rolloutEpoch: string;
  private readonly tenantQuotaByTenant: NonNullable<AuthorityOptions['tenantQuotaByTenant']>;
  private readonly renewalRetryJitterMs: number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly random: () => number;
  private securityEventStreamHealthy = false;

  constructor(
    store: ViewerSessionStore,
    mediaMtx: WebRtcReaderControl,
    options: AuthorityOptions = {},
  ) {
    this.store = store;
    this.mediaMtx = mediaMtx;
    this.now = options.now ?? Date.now;
    this.instanceId = options.instanceId ?? randomUUID();
    this.limits = {
      human: {
        perTenant: bounded(
          options.humanPerTenantLimit ?? options.perTenantLimit ?? 2_000,
          1,
          100_000,
        ),
        perSubject: bounded(
          options.humanPerSubjectLimit ?? options.perSubjectLimit ?? 16,
          1,
          1_000,
        ),
      },
      machine: {
        perTenant: bounded(options.machinePerTenantLimit ?? 500, 1, 100_000),
        perSubject: bounded(options.machinePerSubjectLimit ?? 64, 1, 1_000),
      },
      surfaces: {
        web: {
          perSubject: bounded(options.webPerSubjectLimit ?? 16, 1, 1_000),
        },
        mobile: {
          perSubject: bounded(options.mobilePerSubjectLimit ?? 16, 1, 1_000),
        },
        machine: {
          perSubject: bounded(options.machinePerSubjectLimit ?? 64, 1, 1_000),
        },
      },
      tombstoneTtlMs: bounded(options.tombstoneTtlMs ?? 300_000, 60_000, 3_600_000),
    };
    this.maxTicketTtlMs = bounded(options.maxTicketTtlMs ?? 120_000, 15_000, 120_000);
    this.batchSize = bounded(options.batchSize ?? 100, 1, 1_000);
    this.concurrency = bounded(options.concurrency ?? 8, 1, 64);
    this.kickLockTtlMs = bounded(options.kickLockTtlMs ?? 4_000, 1_000, 30_000);
    this.eventRetentionMs = bounded(options.eventRetentionMs ?? 86_400_000, 60_000, 604_800_000);
    this.recoveryGraceMs = bounded(options.recoveryGraceMs ?? 60_000, 60_000, 600_000);
    this.recoveryLimit = bounded(options.recoveryLimit ?? 10_000, 100, 10_000);
    this.humanLeaseTtlMs = bounded(options.humanLeaseTtlMs ?? 900_000, 60_000, 3_600_000);
    this.machineLeaseTtlMs = bounded(options.machineLeaseTtlMs ?? 3_600_000, 60_000, 7_200_000);
    this.humanRenewalIntervalMs = 300_000;
    this.machineRenewalIntervalMs = 900_000;
    this.rolloutObservationMs = bounded(options.rolloutObservationMs ?? 90_000, 0, 600_000);
    this.unknownRequiredPasses = bounded(options.unknownRequiredPasses ?? 2, 2, 10);
    this.startedAt = this.now();
    this.rolloutEpoch = randomUUID();
    this.tenantQuotaByTenant = options.tenantQuotaByTenant ?? {};
    this.renewalRetryJitterMs = bounded(options.renewalRetryJitterMs ?? 250, 0, 5_000);
    this.sleep =
      options.sleep ??
      ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
    this.random = options.random ?? Math.random;
  }

  setSecurityEventStreamHealthy(healthy: boolean) {
    this.securityEventStreamHealthy = healthy;
  }

  isSecurityEventStreamHealthy() {
    return this.securityEventStreamHealthy;
  }

  // register/renew/close are reached straight from an HTTP body, so they take the body as it
  // arrives and let the field validators below decide what is real. Declaring a typed input here
  // would only be true because the caller asserted it.
  async register(input: Record<string, unknown>) {
    const record = registration(
      input,
      this.now(),
      this.maxTicketTtlMs,
      this.humanLeaseTtlMs,
      this.machineLeaseTtlMs,
    );
    const result = await this.store.register(record, this.limitsFor(record));
    return {
      registered: true,
      readerId: record.mediaSessionId,
      idempotent: result === 'idempotent',
      expiresAt: record.expiresAt,
      admissionExpiresAt: record.admissionExpiresAt,
      leaseExpiresAt: record.expiresAt,
      leaseClass: record.leaseClass,
      renewAfterMs:
        record.leaseClass === 'machine'
          ? this.machineRenewalIntervalMs
          : this.humanRenewalIntervalMs,
      state: record.state,
    };
  }

  async renew(input: Record<string, unknown>) {
    const now = this.now();
    const readerId = exactUuid(input.readerId);
    const tenantId = part(input.tenantId, 'tenantId');
    const subjectHash = digest(input.subjectHash, 'subjectHash');
    const current = await this.store.get(readerId);
    if (!current || current.tenantId !== tenantId || current.subjectHash !== subjectHash) {
      throw new ViewerAuthorityError(
        404,
        'viewer session was not found',
        'viewer_session_not_found',
      );
    }
    if (current.state !== 'active') {
      throw new ViewerAuthorityError(
        409,
        'viewer session is not active',
        'viewer_session_not_active',
      );
    }
    if (!this.securityEventStreamHealthy) {
      throw new ViewerAuthorityError(
        503,
        'viewer security event stream is unavailable',
        'viewer_security_event_stream_unavailable',
      );
    }
    const ttl = current.leaseClass === 'machine' ? this.machineLeaseTtlMs : this.humanLeaseTtlMs;
    const renewed = await this.renewLease(current, now + ttl, now);
    if (!renewed) {
      throw new ViewerAuthorityError(
        409,
        'viewer session could not be renewed',
        'viewer_renewal_conflict',
      );
    }
    return {
      renewed: true,
      readerId,
      expiresAt: renewed.expiresAt,
      leaseExpiresAt: renewed.expiresAt,
      renewalCount: renewed.renewalCount,
      renewAfterMs:
        renewed.leaseClass === 'machine'
          ? this.machineRenewalIntervalMs
          : this.humanRenewalIntervalMs,
      state: renewed.state,
    };
  }

  async close(input: Record<string, unknown>) {
    const readerId = exactUuid(input.readerId);
    const current = await this.store.get(readerId);
    if (
      !current ||
      current.tenantId !== part(input.tenantId, 'tenantId') ||
      current.subjectHash !== digest(input.subjectHash, 'subjectHash')
    ) {
      throw new ViewerAuthorityError(
        404,
        'viewer session was not found',
        'viewer_session_not_found',
      );
    }
    const closed = await this.terminateOne(current, 'client_closed');

    return { closed, readerId, state: 'terminated' as const };
  }
  async terminate(selector: ViewerSessionSelector, reason: string) {
    const exact = selectorValue(selector);
    return this.terminateSelectorPaged(exact, safeReason(reason));
  }

  async applySecurityEvent(event: ViewerSecurityEvent) {
    const exact = eventValue(event);
    const claim = await this.store.claimSecurityEvent(exact, this.eventRetentionMs);
    if (claim === 'stale') {
      return { accepted: true, outcome: claim, selected: 0, terminated: 0 };
    }
    let selected = 0;
    let terminated = 0;
    for (const selector of eventSelectors(exact)) {
      const result = await this.terminateSelectorPaged(selector, exact.reason);
      selected += result.selected;
      terminated += result.terminated;
    }
    return {
      accepted: true,
      outcome: claim,
      selected,
      terminated,
    };
  }

  async drainExpired() {
    const due = await this.store.listDue(this.now(), this.batchSize);
    return this.terminateRecords(due, 'lease_expired');
  }

  async reconcile() {
    const now = this.now();
    const remote = await this.mediaMtx.listAll();
    const remoteIds = new Set(remote.map((item) => `${item.protocol}:${item.id}`));
    const active = await this.store.listActive(this.recoveryLimit);
    let cleanedRegistry = 0;
    for (const record of active) {
      const remoteKey = `${record.protocol}:${record.mediaSessionId}`;
      if (!remoteIds.has(remoteKey)) {
        const exact = await this.mediaMtx.getExact(record.mediaSessionId, record.protocol);
        if (exact) {
          remote.push(exact);
          remoteIds.add(remoteKey);
          continue;
        }
        await this.store.markTerminated(
          record.mediaSessionId,
          record.tenantId,
          'mediamtx_session_absent',
          now,
          this.limits.tombstoneTtlMs,
        );
        cleanedRegistry += 1;
      }
    }
    let renewed = 0;
    const candidates: Array<{
      id: string;
      protocol: 'rtsp' | 'webrtc';
      record?: ViewerSessionRecord;
    }> = [];
    for (const item of remote) {
      const id = exactUuid(item.id);
      const protocol = item.protocol === 'rtsp' ? 'rtsp' : 'webrtc';
      const record = await this.store.get(id);
      if (record) {
        if (protocol !== record.protocol || (item.path && cleanPath(item.path) !== record.path)) {
          candidates.push({ id, protocol, record });
          continue;
        }
        const renewalInterval =
          record.leaseClass === 'machine'
            ? this.machineRenewalIntervalMs
            : this.humanRenewalIntervalMs;
        if (
          this.securityEventStreamHealthy &&
          now - (record.renewedAt ?? record.createdAt) >= renewalInterval
        ) {
          const ttl =
            record.leaseClass === 'machine' ? this.machineLeaseTtlMs : this.humanLeaseTtlMs;
          if (await this.renewLease(record, now + ttl, now)) {
            renewed += 1;
          }
        }
        continue;
      }
      if (now - this.startedAt < this.rolloutObservationMs) continue;
      const oldEnough = await this.store.noteUntrackedSession(
        id,
        now,
        this.recoveryGraceMs,
        this.unknownRequiredPasses,
        this.rolloutEpoch,
        `${this.rolloutEpoch}:${item.protocol}:${id}`,
      );
      if (oldEnough) candidates.push({ id, protocol });
    }
    const results = await mapLimited(candidates, this.concurrency, async (candidate) => {
      if (candidate.record)
        return this.terminateOne(candidate.record, 'mediamtx_identity_mismatch');
      await this.mediaMtx.terminateExact(candidate.id, candidate.protocol);
      return true;
    });
    return {
      discovered: remote.length,
      cleanedRegistry,
      selected: candidates.length,
      terminated: results.filter(Boolean).length,
      renewed,
    };
  }

  private selectorLimit(selector: ViewerSessionSelector) {
    return selector.kind === 'tenant'
      ? this.limits.human.perTenant + this.limits.machine.perTenant
      : this.limits.human.perSubject + this.limits.machine.perSubject;
  }

  private async renewLease(record: ViewerSessionRecord, expiresAt: number, now: number) {
    try {
      return await this.store.renew(
        record.mediaSessionId,
        record.tenantId,
        record.subjectHash,
        expiresAt,
        now,
        this.limits.tombstoneTtlMs,
      );
    } catch (error) {
      if (!this.securityEventStreamHealthy) throw error;
      const jitterMs = Math.floor(
        Math.max(0, Math.min(1, this.random())) * (this.renewalRetryJitterMs + 1),
      );
      if (jitterMs > 0) await this.sleep(jitterMs);
      if (!this.securityEventStreamHealthy) {
        throw new ViewerAuthorityError(
          503,
          'viewer security event stream is unavailable',
          'viewer_security_event_stream_unavailable',
        );
      }
      return this.store.renew(
        record.mediaSessionId,
        record.tenantId,
        record.subjectHash,
        expiresAt,
        now,
        this.limits.tombstoneTtlMs,
      );
    }
  }

  private limitsFor(record: ViewerSessionRecord): ViewerCapacityLimits {
    const configured = this.tenantQuotaByTenant[record.tenantId];
    if (!configured) return this.limits;
    return {
      human: {
        perTenant: configuredBounded(
          configured.human?.perTenant,
          this.limits.human.perTenant,
          1,
          100_000,
        ),
        perSubject: configuredBounded(
          configured.human?.perSubject,
          this.limits.human.perSubject,
          1,
          1_000,
        ),
      },
      machine: {
        perTenant: configuredBounded(
          configured.machine?.perTenant,
          this.limits.machine.perTenant,
          1,
          100_000,
        ),
        perSubject: configuredBounded(
          configured.machine?.perSubject,
          this.limits.machine.perSubject,
          1,
          1_000,
        ),
      },
      surfaces: {
        web: {
          perSubject: configuredBounded(
            configured.surfaces?.web?.perSubject,
            this.limits.surfaces.web.perSubject,
            1,
            1_000,
          ),
        },
        mobile: {
          perSubject: configuredBounded(
            configured.surfaces?.mobile?.perSubject,
            this.limits.surfaces.mobile.perSubject,
            1,
            1_000,
          ),
        },
        machine: {
          perSubject: configuredBounded(
            configured.surfaces?.machine?.perSubject,
            this.limits.surfaces.machine.perSubject,
            1,
            1_000,
          ),
        },
      },
      tombstoneTtlMs: this.limits.tombstoneTtlMs,
    };
  }

  private async terminateRecords(records: ViewerSessionRecord[], reason: string) {
    const results = await mapLimited(records, this.concurrency, (row) =>
      this.terminateOne(row, reason),
    );
    return { selected: results.length, terminated: results.filter(Boolean).length };
  }

  private async terminateSelectorPaged(selector: ViewerSessionSelector, reason: string) {
    if (this.store.listPage) {
      let cursor: string | undefined;
      let selected = 0;
      let terminated = 0;
      let firstFailure: unknown;
      for (let page = 0; page < 10_000; page += 1) {
        const result = await this.store.listPage(
          selector,
          cursor,
          Math.min(this.batchSize, this.selectorLimit(selector)),
        );
        const attempts = await Promise.allSettled(
          result.records.map((record) => this.terminateOne(record, reason)),
        );
        selected += attempts.length;
        for (const attempt of attempts) {
          if (attempt.status === 'fulfilled' && attempt.value) terminated += 1;
          if (attempt.status === 'rejected' && firstFailure === undefined)
            firstFailure = attempt.reason;
        }
        cursor = result.cursor;
        if (!cursor) break;
        if (page === 9_999) {
          throw new ViewerAuthorityError(
            503,
            'viewer revocation pagination exceeded its safety bound',
            'viewer_revocation_pagination_exhausted',
          );
        }
      }
      if (firstFailure !== undefined) throw firstFailure;
      return { selected, terminated };
    }
    let selected = 0;
    let terminated = 0;
    const pageSize = Math.min(this.batchSize, this.selectorLimit(selector));
    for (let page = 0; page < 1_000; page += 1) {
      const records = await this.store.list(selector, pageSize);
      if (!records.length) break;
      const result = await this.terminateRecords(records, reason);
      selected += result.selected;
      terminated += result.terminated;
      if (result.terminated === 0) break;
      if (page === 999) {
        throw new ViewerAuthorityError(
          503,
          'viewer revocation pagination exceeded its safety bound',
          'viewer_revocation_pagination_exhausted',
        );
      }
    }
    return { selected, terminated };
  }

  private async terminateOne(record: ViewerSessionRecord, reason: string) {
    const pending = await this.store.markTerminationPending(
      record.mediaSessionId,
      record.tenantId,
      reason,
      this.now(),
    );
    if (!pending) return false;
    const owner = `${this.instanceId}:${randomUUID()}`;
    if (!(await this.store.acquireKickLock(record.mediaSessionId, owner, this.kickLockTtlMs))) {
      throw new ViewerAuthorityError(
        503,
        'viewer termination is already in progress',
        'viewer_termination_in_progress',
      );
    }
    try {
      await this.mediaMtx.terminateExact(record.mediaSessionId, record.protocol);
      await this.store.markTerminated(
        record.mediaSessionId,
        record.tenantId,
        reason,
        this.now(),
        this.limits.tombstoneTtlMs,
      );
      return true;
    } finally {
      await this.store.releaseKickLock(record.mediaSessionId, owner);
    }
  }
}

export class ViewerReaderScheduler {
  private readonly authority: ViewerReaderAuthority;
  private readonly expiryIntervalMs: number;
  private readonly recoveryIntervalMs: number;
  private expiryTimer?: NodeJS.Timeout;
  private recoveryTimer?: NodeJS.Timeout;
  private expiryRunning = false;
  private recoveryRunning = false;

  constructor(
    authority: ViewerReaderAuthority,
    expiryIntervalMs = 250,
    recoveryIntervalMs = 30_000,
  ) {
    this.authority = authority;
    this.expiryIntervalMs = expiryIntervalMs;
    this.recoveryIntervalMs = recoveryIntervalMs;
  }

  start() {
    if (this.expiryTimer || this.recoveryTimer) return;
    this.expiryTimer = setInterval(
      () => void this.expiryTick(),
      bounded(this.expiryIntervalMs, 250, 500),
    );
    this.recoveryTimer = setInterval(
      () => void this.recoveryTick(),
      bounded(this.recoveryIntervalMs, 5_000, 300_000),
    );
    this.expiryTimer.unref();
    this.recoveryTimer.unref();
  }

  stop() {
    if (this.expiryTimer) clearInterval(this.expiryTimer);
    if (this.recoveryTimer) clearInterval(this.recoveryTimer);
    this.expiryTimer = undefined;
    this.recoveryTimer = undefined;
  }

  private async expiryTick() {
    if (this.expiryRunning) return;
    this.expiryRunning = true;
    try {
      await this.authority.drainExpired();
    } catch {
      // Runtime composition reports low-cardinality failure telemetry.
    } finally {
      this.expiryRunning = false;
    }
  }

  private async recoveryTick() {
    if (this.recoveryRunning) return;
    this.recoveryRunning = true;
    try {
      await this.authority.reconcile();
    } catch {
      // Runtime composition reports low-cardinality failure telemetry.
    } finally {
      this.recoveryRunning = false;
    }
  }
}

function registration(
  input: Record<string, unknown>,
  now: number,
  maxTtlMs: number,
  humanLeaseTtlMs: number,
  machineLeaseTtlMs: number,
): ViewerSessionRecord {
  const tenantId = part(input.tenantId, 'tenantId');
  const agentId = part(input.agentId, 'agentId');
  const cameraId = part(input.cameraId, 'cameraId');
  const variant = part(input.variant, 'variant');
  const protocol = transportProtocol(input.protocol);
  const principal = principalType(input.principalType);
  const leaseClass = principal === 'user' ? 'human' : 'machine';
  if (principal !== 'client' && variant === 'hd_ai') {
    throw new ViewerAuthorityError(
      403,
      'HD_AI readers require a machine principal',
      'viewer_hd_ai_machine_only',
    );
  }
  const sidHash = optionalDigest(input.parentSidHash, 'parentSidHash');
  const jtiHash = optionalDigest(input.parentJtiHash, 'parentJtiHash');
  if (!sidHash && !jtiHash) {
    throw new ViewerAuthorityError(
      400,
      'session binding hash is required',
      'viewer_session_binding_required',
    );
  }
  const path = cleanPath(input.path);
  if (path !== `tenants/${tenantId}/agents/${agentId}/${cameraId}/${variant}`) {
    throw new ViewerAuthorityError(
      403,
      'viewer path does not match canonical identity',
      'viewer_path_mismatch',
    );
  }
  const expiry = input.expiresAt;
  const admissionExpiresAt = typeof expiry === 'string' ? Date.parse(expiry) : Number(expiry);
  if (
    !Number.isFinite(admissionExpiresAt) ||
    admissionExpiresAt <= now ||
    admissionExpiresAt - now > maxTtlMs
  ) {
    throw new ViewerAuthorityError(400, 'viewer expiry is invalid', 'viewer_expiry_invalid');
  }
  return {
    mediaSessionId: exactUuid(input.readerId),
    tenantId,
    subjectHash: digest(input.subjectHash, 'subjectHash'),
    principalType: principal,
    ...(sidHash ? { sidHash } : {}),
    ...(jtiHash ? { jtiHash } : {}),
    grantJtiHash: hashIdentity(exactUuid(input.grantJti)),
    admissionExpiresAt: Math.floor(admissionExpiresAt),
    leaseClass,
    clientSurface: clientSurface(input.clientSurface, principal),
    protocol,
    ...(input.readerQuota === undefined
      ? {}
      : { readerQuota: bounded(Number(input.readerQuota), 1, 10_000) }),
    renewalCount: 0,
    ...(input.authorizationRevision === undefined
      ? {}
      : { authorizationRevision: revision(input.authorizationRevision, 'authorizationRevision') }),
    agentId,
    cameraId,
    variant,
    path,
    state: 'active',
    expiresAt: now + (leaseClass === 'machine' ? machineLeaseTtlMs : humanLeaseTtlMs),
    createdAt: now,
    updatedAt: now,
  };
}

function clientSurface(
  value: unknown,
  principal: ViewerSessionRecord['principalType'],
): ViewerClientSurface {
  if (principal === 'client' || principal === 'device') {
    if (value !== undefined && value !== 'machine') {
      throw new ViewerAuthorityError(
        400,
        'machine principals require the machine client surface',
        'viewer_client_surface_invalid',
      );
    }
    return 'machine';
  }
  if (value === undefined) return 'web';
  if (value === 'web' || value === 'mobile') return value;
  throw new ViewerAuthorityError(
    400,
    'human viewer client surface is invalid',
    'viewer_client_surface_invalid',
  );
}

function selectorValue(selector: ViewerSessionSelector): ViewerSessionSelector {
  const tenantId = part(selector.tenantId, 'tenantId');
  if (selector.kind === 'tenant') return { kind: 'tenant', tenantId };
  if (!['sid', 'jti', 'subject', 'subject-camera'].includes(selector.kind)) {
    throw new ViewerAuthorityError(400, 'viewer selector is invalid', 'viewer_selector_invalid');
  }
  if (selector.kind === 'subject-camera') {
    return {
      kind: selector.kind,
      tenantId,
      hash: digest(selector.hash, 'selectorHash'),
      cameraId: part(selector.cameraId, 'cameraId'),
    };
  }
  return { kind: selector.kind, tenantId, hash: digest(selector.hash, 'selectorHash') };
}

function eventValue(event: ViewerSecurityEvent): ViewerSecurityEvent {
  if (!event || typeof event !== 'object')
    throw new ViewerAuthorityError(400, 'event is invalid', 'event_invalid');
  if (
    ![
      'iam.live-reader.session-revoked.v1',
      'iam.live-reader.principal-authorization-invalidated.v1',
      'iam.live-reader.tenant-sessions-revoked.v1',
    ].includes(event.type)
  ) {
    throw new ViewerAuthorityError(400, 'event type is invalid', 'event_type_invalid');
  }
  if (!Number.isFinite(Number(event.issuedAt)))
    throw new ViewerAuthorityError(400, 'event time is invalid', 'event_time_invalid');
  return {
    ...event,
    eventId: part(event.eventId, 'eventId'),
    tenantId: part(event.tenantId, 'tenantId'),
    issuedAt: Number(event.issuedAt),
    authzVersion: revision(event.authzVersion, 'authzVersion'),
    ...(event.type === 'iam.live-reader.principal-authorization-invalidated.v1'
      ? {
          authorizationChange:
            event.authorizationChange === 'expansion' ? 'expansion' : 'reduction',
        }
      : {}),
    ...(event.sidHash ? { sidHash: digest(event.sidHash, 'sidHash') } : {}),
    ...(event.jtiHash ? { jtiHash: digest(event.jtiHash, 'jtiHash') } : {}),
    ...(event.principalIdHash
      ? { principalIdHash: digest(event.principalIdHash, 'principalIdHash') }
      : {}),
    ...(event.cameraIds
      ? {
          cameraIds: Array.from(
            new Set(event.cameraIds.map((cameraId) => part(cameraId, 'cameraId'))),
          ).sort(),
        }
      : {}),
    reason: safeReason(event.reason),
    signature: typeof event.signature === 'string' ? event.signature.trim() : '',
  };
}

function eventSelectors(event: ViewerSecurityEvent): ViewerSessionSelector[] {
  if (event.type === 'iam.live-reader.tenant-sessions-revoked.v1') {
    return [{ kind: 'tenant', tenantId: event.tenantId }];
  }
  if (event.type === 'iam.live-reader.principal-authorization-invalidated.v1') {
    if (event.authorizationChange === 'expansion') return [];
    if (!event.principalIdHash) {
      throw new ViewerAuthorityError(
        400,
        'principal id hash is required',
        'principal_id_hash_required',
      );
    }
    if (event.cameraIds?.length) {
      return event.cameraIds.map((cameraId) => ({
        kind: 'subject-camera' as const,
        tenantId: event.tenantId,
        hash: event.principalIdHash!,
        cameraId,
      }));
    }
    return [{ kind: 'subject', tenantId: event.tenantId, hash: event.principalIdHash }];
  }
  const values: ViewerSessionSelector[] = [];
  if (event.sidHash) values.push({ kind: 'sid', tenantId: event.tenantId, hash: event.sidHash });
  if (event.jtiHash) values.push({ kind: 'jti', tenantId: event.tenantId, hash: event.jtiHash });
  if (!values.length)
    throw new ViewerAuthorityError(400, 'session hash is required', 'session_hash_required');
  return values;
}

function exactUuid(value: unknown) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(normalized)
  ) {
    throw new ViewerAuthorityError(
      400,
      'MediaMTX WebRTC session id is invalid',
      'viewer_session_id_invalid',
    );
  }
  return normalized;
}

function cleanPath(value: unknown) {
  return typeof value === 'string' ? value.trim().replace(/^\/+|\/+$/g, '') : '';
}

function part(value: unknown, field: string) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(normalized)) {
    throw new ViewerAuthorityError(400, `${field} is invalid`, `${field}_invalid`);
  }
  return normalized;
}

function digest(value: unknown, field: string) {
  const supplied = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const normalized = supplied.startsWith('sha256:') ? supplied.slice('sha256:'.length) : supplied;
  if (!/^[0-9a-f]{64}$/.test(normalized)) {
    throw new ViewerAuthorityError(400, `${field} is invalid`, `${field}_invalid`);
  }
  return normalized;
}

function optionalDigest(value: unknown, field: string) {
  return value === undefined || value === null || value === '' ? undefined : digest(value, field);
}

function hashIdentity(value: string) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function transportProtocol(value: unknown): ViewerTransportProtocol {
  if (value === 'webrtc' || value === 'rtsp') return value;
  throw new ViewerAuthorityError(400, 'viewer protocol is invalid', 'viewer_protocol_invalid');
}

function principalType(value: unknown): ViewerSessionRecord['principalType'] {
  if (value === 'user' || value === 'client' || value === 'device') return value;
  throw new ViewerAuthorityError(400, 'principalType is invalid', 'principal_type_invalid');
}

function revision(value: unknown, field: string) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new ViewerAuthorityError(400, `${field} is invalid`, `${field}_invalid`);
  }
  return parsed;
}

function safeReason(value: unknown) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[a-z0-9._:-]{1,80}$/.test(normalized) ? normalized : 'security_invalidation';
}

async function mapLimited<T, R>(rows: T[], concurrency: number, handler: (row: T) => Promise<R>) {
  const output = new Array<R>(rows.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, rows.length) }, async () => {
      while (next < rows.length) {
        const index = next++;
        output[index] = await handler(rows[index]!);
      }
    }),
  );
  return output;
}

function bounded(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, Math.floor(value)));
}

function configuredBounded(value: unknown, fallback: number, minimum: number, maximum: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? bounded(parsed, minimum, maximum) : fallback;
}
