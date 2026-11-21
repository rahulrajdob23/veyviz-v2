import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import Redis from 'ioredis';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import { WebSocket, WebSocketServer } from 'ws';
import type { WsTicketScope } from './ws-ticket-store';
import { redactAlertDiagnostics } from '../common/alert-diagnostics';
import { tenantCapabilityAccess, WS_SCOPE_CAPABILITIES } from '../auth/tenant-capability-access';
import { readPlatformOperatorRealm } from '../api/platform/platform-realm.guard';

export interface TenantWebSocket extends WebSocket {
  tenantId?: string;
  sessionSid?: string;
  sessionJti?: string;
  principalSub?: string;
  principalIds?: ReadonlySet<string>;
  permissionCameraIds?: Partial<
    Record<
      'alerts.alerts.read' | 'dashboard.events.read' | 'analytics.lnpr.read' | 'analytics.perimeters.read',
      ReadonlySet<string>
    >
  >;
  ticketScope?: WsTicketScope;
  isAuthenticated?: boolean;
}

// What the IAM authority actually publishes on this channel is a
// LiveReaderSecurityEvent: it is keyed by `type`, and it carries session
// identifiers only as sha256 hashes (services/iam/src/domain/live-reader-security-event.ts).
// `kind: 'revocation'` with raw sid/jti is the older shape; both are accepted so
// neither side of a rollout leaves a revoked operator's socket open.
const SESSION_REVOKED_EVENT = 'iam.live-reader.session-revoked.v1';
const TENANT_SESSIONS_REVOKED_EVENT =
  'iam.live-reader.tenant-sessions-revoked.v1';
const PRINCIPAL_INVALIDATED_EVENT =
  'iam.live-reader.principal-authorization-invalidated.v1';
const LEGACY_REVOCATION_EVENT = 'revocation';

// IAM's own contract for every hashed identifier it publishes
// (SHA256_RE, services/iam/src/domain/live-reader-security-event.ts:43). A value
// that is a string but not this shape hashes to nothing, matches no socket and
// closes nothing - which is exactly how a revoked operator's websocket stayed
// open with nothing anywhere saying so. Checking "is a non-empty string" is not
// checking the contract.
const OPAQUE_HASH_RE = /^sha256:[a-f0-9]{64}$/;

type ForensicsRealtimeEnvelope = {
  kind: 'forensics.search';
  tenantId?: string;
  sid?: string | null;
  jti?: string | null;
  sub?: string | null;
  payload?: Record<string, unknown>;
};

type RealtimeTarget = {
  tenantId?: string;
  scopes?: WsTicketScope[];
  sessionSid?: string;
  sessionJti?: string;
  principalSub?: string;
  cameraPermission?: keyof NonNullable<TenantWebSocket['permissionCameraIds']>;
  cameraId?: string;
  cameraIds?: readonly string[];
};

const resolveRealtimeRedisUrl = () =>
  resolveSecretEnvValue({
    fileKeys: ['REDIS_URL_FILE', 'WATCHLIST_REDIS_URL_FILE'],
    valueKeys: ['REDIS_URL', 'WATCHLIST_REDIS_URL'],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  });

@Injectable()
export class RealtimeWsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeWsService.name);
  private readonly redisUrl = resolveRealtimeRedisUrl();
  private readonly alertEventChannel =
    process.env.ALERTS_EVENT_CHANNEL ?? 'alerts:realtime';
  private readonly forensicsEventChannel =
    process.env.FORENSICS_EVENT_CHANNEL ?? 'forensics:realtime';
  private readonly revocationChannel =
    process.env.IAM_REVOCATION_CHANNEL?.trim() || 'iam:revocations';
  private subscriber: Redis | null = null;
  private publisher: Redis | null = null;
  private wss: WebSocketServer | null = null;

  setServer(wss: WebSocketServer) {
    this.wss = wss;
  }

  async onModuleInit() {
    if (process.env.ENABLE_GATEWAY_ALERTS_WS !== 'true') {
      this.logger.log(
        'Gateway realtime ws service disabled by ENABLE_GATEWAY_ALERTS_WS flag.',
      );
      return;
    }

    if (!this.redisUrl) {
      this.logger.warn(
        'REDIS_URL is not configured; cross-instance alert fanout is disabled.',
      );
      return;
    }

    const subscriber = new Redis(this.redisUrl, { lazyConnect: true });
    const publisher = new Redis(this.redisUrl, { lazyConnect: true });
    await subscriber.connect();
    await publisher.connect();
    await subscriber.subscribe(
      this.alertEventChannel,
      this.forensicsEventChannel,
      this.revocationChannel,
    );
    subscriber.on('message', (channel, message) => {
      if (channel === this.alertEventChannel) {
        this.handleAlertEvent(message).catch((error) => {
          this.logger.warn(
            `Failed processing alert realtime event: ${(error as Error).message}`,
          );
        });
        return;
      }
      if (channel === this.forensicsEventChannel) {
        this.handleForensicsEvent(message).catch((error) => {
          this.logger.warn(
            `Failed processing forensics realtime event: ${(error as Error).message}`,
          );
        });
        return;
      }
      if (channel === this.revocationChannel) {
        this.handleRevocationEvent(message).catch((error) => {
          this.logger.warn(
            `Failed processing revocation realtime event: ${(error as Error).message}`,
          );
        });
      }
    });
    this.subscriber = subscriber;
    this.publisher = publisher;
  }

  async onModuleDestroy() {
    await this.subscriber?.quit();
    await this.publisher?.quit();
    this.subscriber = null;
    this.publisher = null;
  }

  async broadcast(obj: unknown, target: RealtimeTarget = {}) {
    const tenantId = target.tenantId?.trim();
    if (!tenantId || !this.wss) return;

    const clients = [...this.wss.clients].filter((raw): raw is TenantWebSocket =>
      raw.readyState === WebSocket.OPEN && (raw as TenantWebSocket).tenantId === tenantId,
    );
    if (!clients.length) return;

    const capabilities = tenantId === readPlatformOperatorRealm()
      ? null
      : await tenantCapabilityAccess.current(tenantId).then(
        (current) => new Set(current.capabilities),
        () => new Set<string>(),
      );
    const featureDisabled = (client: TenantWebSocket) => {
      const capability = WS_SCOPE_CAPABILITIES[client.ticketScope ?? ''];
      return capabilities !== null && (!capability || !capabilities.has(capability));
    };
    this.closeRevokedSockets(tenantId, featureDisabled);

    // Dashboard tickets also carry Alerts frames. The ticket's module does
    // not authorize Alerts after that module is withdrawn.
    if (capabilities !== null && target.cameraPermission === 'alerts.alerts.read' &&
      !capabilities.has(WS_SCOPE_CAPABILITIES.alerts)) return;

    const data = JSON.stringify(obj);
    clients.forEach((client) => {
      if (client.readyState !== WebSocket.OPEN || featureDisabled(client)) return;
      if (target.cameraPermission) {
        const cameras = target.cameraIds ?? (target.cameraId ? [target.cameraId] : []);
        const allowed = client.permissionCameraIds?.[target.cameraPermission];
        if (!cameras.length || !client.isAuthenticated || !client.principalSub?.trim() ||
          !allowed || !cameras.every(camera => allowed.has(camera))) return;
      }
      if (
        target.scopes?.length &&
        (!client.ticketScope || !target.scopes.includes(client.ticketScope))
      ) {
        return;
      }
      if (
        target.sessionSid &&
        (!client.sessionSid || client.sessionSid !== target.sessionSid)
      ) {
        return;
      }
      if (
        target.sessionJti &&
        (!client.sessionJti || client.sessionJti !== target.sessionJti)
      ) {
        return;
      }
      if (
        target.principalSub &&
        (!client.principalSub || client.principalSub !== target.principalSub)
      ) {
        return;
      }
      client.send(data);
    });
  }

  async publishForensicsSearch(
    payload: Record<string, unknown>,
    target: Pick<
      RealtimeTarget,
      'tenantId' | 'sessionSid' | 'sessionJti' | 'principalSub'
    >,
  ) {
    if (!this.hasValidForensicsTarget([target.sessionSid, target.sessionJti, target.principalSub])) return;
    const envelope: ForensicsRealtimeEnvelope = {
      kind: 'forensics.search',
      tenantId: target.tenantId,
      sid: target.sessionSid ?? null,
      jti: target.sessionJti ?? null,
      sub: target.principalSub ?? null,
      payload,
    };

    if (!this.publisher) {
      await this.broadcast(
        {
          kind: 'forensics.search',
          search: payload,
        },
        {
          tenantId: target.tenantId,
          scopes: ['forensics'],
          sessionSid: target.sessionSid,
          sessionJti: target.sessionJti,
          principalSub: target.principalSub,
        },
      );
      return;
    }

    try {
      await this.publisher.publish(
        this.forensicsEventChannel,
        JSON.stringify(envelope),
      );
    } catch (error) {
      this.logger.warn(
        `Failed publishing forensics realtime event: ${(error as Error).message}`,
      );
      await this.broadcast(
        {
          kind: 'forensics.search',
          search: payload,
        },
        {
          tenantId: target.tenantId,
          scopes: ['forensics'],
          sessionSid: target.sessionSid,
          sessionJti: target.sessionJti,
          principalSub: target.principalSub,
        },
      );
    }
  }

  private async handleAlertEvent(message: string | Buffer) {
    const envelope = this.safeParse(this.alertEventChannel, message.toString());
    if (!envelope) {
      return;
    }
    const payload = this.readObject(envelope, 'payload');
    if (!payload) {
      return;
    }
    const kind = this.readString(envelope, 'kind');
    const tenantId = this.readString(envelope, 'tenantId');
    if (kind === 'analytics_update') {
      if (!Array.isArray(payload.items)) return;
      const cameraIds = new Set<string>();
      for (const item of payload.items) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const cameraId = this.readString(item as Record<string, unknown>, 'cameraId');
        if (cameraId) cameraIds.add(cameraId);
      }
      // Measurements remain behind authorized REST; a notice never relays another camera's values.
      const notifications = [...cameraIds].map(cameraId => this.broadcast({ kind, cameraId }, {
        tenantId,
        scopes: ['analytics'],
        cameraPermission: 'analytics.perimeters.read',
        cameraId,
      }));
      await Promise.all(notifications);
      return;
    }
    if (kind === 'incident_response_changed') {
      const incidentId = this.readString(payload, 'incidentId');
      const cameras = payload.registryIds;
      if (!incidentId || incidentId.length > 200 ||
        !Number.isSafeInteger(payload.revision) || Number(payload.revision) <= 0 ||
        !Number.isSafeInteger(payload.ts) || Number(payload.ts) < 0 ||
        !Array.isArray(cameras) || !cameras.length || cameras.length > 64 ||
        !cameras.every((camera): camera is string => typeof camera === 'string' && camera.length > 0 && camera.length <= 200 && camera.trim() === camera) ||
        new Set(cameras).size !== cameras.length) return;
      // An invalidation reveals the correlated incident only to readers of every member.
      await this.broadcast({kind, incidentId, revision:payload.revision, ts:payload.ts}, {
        tenantId, scopes:['alerts'], cameraPermission:'alerts.alerts.read', cameraIds:cameras,
      });
      return;
    }
    if (kind === 'alert') {
      await this.broadcast(
        redactAlertDiagnostics({ ...payload, kind }),
        {
          tenantId,
          scopes: ['alerts', 'dashboard'],
          cameraPermission: 'alerts.alerts.read',
          cameraId: this.readString(payload, 'cameraId'),
        },
      );
      return;
    }
    if (kind === 'occupancy') {
      await this.broadcast(
        { ...payload, kind },
        {
          tenantId,
          scopes: ['dashboard'],
          cameraPermission: 'dashboard.events.read',
          cameraId: this.readString(payload, 'cameraId'),
        },
      );
      return;
    }
    if (kind === 'lnpr_update') {
      await this.broadcast(
        { ...payload, kind },
        {
          tenantId,
          scopes: ['lnpr'],
          cameraPermission: 'analytics.lnpr.read',
          cameraId: this.readString(payload, 'cameraId'),
        },
      );
    }
  }

  private async handleForensicsEvent(message: string | Buffer) {
    const envelope = this.safeParse(
      this.forensicsEventChannel,
      message.toString(),
    );
    if (!envelope || this.readString(envelope, 'kind') !== 'forensics.search') {
      return;
    }
    if (!this.hasValidForensicsTarget([envelope.sid, envelope.jti, envelope.sub])) return;
    const payload = this.readObject(envelope, 'payload');
    if (!payload) {
      return;
    }
    await this.broadcast(
      {
        kind: 'forensics.search',
        search: payload,
      },
      {
        tenantId: this.readString(envelope, 'tenantId'),
        scopes: ['forensics'],
        sessionSid: this.readString(envelope, 'sid'),
        sessionJti: this.readString(envelope, 'jti'),
        principalSub: this.readString(envelope, 'sub'),
      },
    );
  }

  private async handleRevocationEvent(message: string | Buffer) {
    const event = this.safeParse(this.revocationChannel, message.toString());
    if (!event) return;

    // Every early return below used to be silent, and each one is a revoked
    // operator whose websocket stays open with nothing anywhere saying so. An
    // envelope this handler cannot act on is a failure, not a no-op, so it is
    // logged.
    const type =
      this.readString(event, 'type') ?? this.readString(event, 'kind');
    const revokesEverySession = type === TENANT_SESSIONS_REVOKED_EVENT;
    if (
      !revokesEverySession &&
      type !== SESSION_REVOKED_EVENT &&
      type !== LEGACY_REVOCATION_EVENT &&
      type !== PRINCIPAL_INVALIDATED_EVENT
    ) {
      this.logger.warn(
        `Ignored a revocation envelope of unhandled type "${type ?? 'missing'}"; no websocket was closed.`,
      );
      return;
    }

    const tenantId = this.readString(event, 'tenantId');
    if (!tenantId) {
      this.logger.warn(
        `Ignored a "${type}" revocation envelope with no tenantId; no websocket was closed.`,
      );
      return;
    }

    if (type === PRINCIPAL_INVALIDATED_EVENT) {
      // This used to close nothing, justified by "every request re-resolves
      // authorization". An open websocket makes no requests - it is a push
      // channel - so nothing re-resolves anything while it is open, and until
      // its ticket expires (main.ts closes the socket at ticket expiry, so at
      // most WS_TICKET_TTL_MS) it keeps receiving everything its scope covers,
      // including cameras the principal has just lost. Closing it is exact and
      // cheap: the client reconnects and gets a ticket cut from the reduced
      // permissions. An expansion takes nothing away, so it closes nothing.
      if (this.readString(event, 'authorizationChange') === 'expansion') {
        return;
      }
      const principalIdHash = this.readOpaqueHash(
        event,
        'principalIdHash',
        type,
      );
      if (!principalIdHash) {
        this.logger.warn(
          `Ignored a "${type}" envelope for tenant ${tenantId} carrying no usable principalIdHash; no websocket was closed.`,
        );
        return;
      }
      this.closeRevokedSockets(tenantId, (client) =>
        [client.principalSub, ...(client.principalIds ?? [])].some(
          (principalId) =>
            this.opaqueSessionHash(principalId) === principalIdHash,
        ),
      );
      return;
    }

    const sid = this.readString(event, 'sid');
    const jti = this.readString(event, 'jti');
    const sidHash = this.readOpaqueHash(event, 'sidHash', type);
    const jtiHash = this.readOpaqueHash(event, 'jtiHash', type);
    if (!revokesEverySession && !sid && !jti && !sidHash && !jtiHash) {
      this.logger.warn(
        `Ignored a "${type}" revocation envelope for tenant ${tenantId} carrying no session identifier; no websocket was closed.`,
      );
      return;
    }

    this.closeRevokedSockets(
      tenantId,
      (client) =>
        revokesEverySession ||
        Boolean(sid && client.sessionSid === sid) ||
        Boolean(jti && client.sessionJti === jti) ||
        Boolean(
          sidHash && this.opaqueSessionHash(client.sessionSid) === sidHash,
        ) ||
        Boolean(
          jtiHash && this.opaqueSessionHash(client.sessionJti) === jtiHash,
        ),
    );
  }

  private closeRevokedSockets(
    tenantId: string,
    matches: (client: TenantWebSocket) => boolean,
  ) {
    this.wss?.clients.forEach((raw: WebSocket) => {
      const client = raw as TenantWebSocket;
      if (client.readyState !== WebSocket.OPEN) return;
      if (client.tenantId !== tenantId) return;
      if (!matches(client)) return;
      try {
        client.close(4003, 'session revoked');
      } catch {
        // ignore close race
      }
    });
  }

  // Mirrors opaqueSecurityHash in services/iam/src/domain/live-reader-security-event.ts:
  // the IAM authority never puts a raw session id on the wire, so matching a live
  // socket against a revocation means hashing the socket's id the same way.
  private opaqueSessionHash(value: string | undefined) {
    const normalized = value?.trim();
    if (!normalized) return undefined;
    return `sha256:${createHash('sha256').update(normalized, 'utf8').digest('hex')}`;
  }

  // Returns the parsed envelope as what it actually is - an untyped bag of
  // unknowns - instead of `JSON.parse(value) as T`. That cast was a promise, not
  // a check: Redis is a public-ish surface inside the cluster, and a payload of
  // `5`, `"x"` or `[...]` satisfied every type here while `envelope.tenantId`
  // read undefined and `event.type.trim()` threw. Callers narrow field by field
  // with readString/readObject/readOpaqueHash.
  private safeParse(
    channel: string,
    value: string,
  ): Record<string, unknown> | null {
    let parsed: unknown;
    try {
      parsed = JSON.parse(value);
    } catch (error) {
      // Dropping the envelope is right - a half-read message must not be
      // broadcast - but doing it in silence is not. Every other failure in this
      // file is logged, and the three callers here are an alert that never
      // reaches a phone, a forensics result that never appears, and a REVOCATION
      // that never closes the revoked operator's socket. An unparseable
      // revocation is a session that stays open, and nothing said so.
      this.logger.warn(
        `Discarded unparseable realtime envelope on ${channel}: ${(error as Error).message}`,
      );
      return null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this.logger.warn(
        `Discarded a realtime envelope on ${channel} that is not a JSON object.`,
      );
      return null;
    }
    return parsed as Record<string, unknown>;
  }

  private readString(source: Record<string, unknown>, field: string) {
    const value = source[field];
    if (typeof value !== 'string') return undefined;
    return value.trim() || undefined;
  }

  private hasValidForensicsTarget(targets: unknown[]): boolean {
    return targets.some((target) => target != null) &&
      targets.every((target) => target == null || (typeof target === 'string' && Boolean(target.trim())));
  }

  private readObject(source: Record<string, unknown>, field: string) {
    const value = source[field];
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    return value as Record<string, unknown>;
  }

  private readOpaqueHash(
    source: Record<string, unknown>,
    field: string,
    type: string,
  ) {
    const raw = source[field];
    if (raw === undefined || raw === null) return undefined;
    const value = typeof raw === 'string' ? raw.trim() : String(raw);
    if (!value) return undefined;
    if (!OPAQUE_HASH_RE.test(value)) {
      this.logger.warn(
        `Ignored a malformed ${field} on a "${type}" revocation envelope; IAM publishes sha256:<64 lowercase hex>. No websocket was closed by it.`,
      );
      return undefined;
    }
    return value;
  }
}
