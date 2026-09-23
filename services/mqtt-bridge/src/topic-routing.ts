export const BRIDGE_SUBSCRIPTIONS = [
  'tenants/+/agents/+/cameras/+/ai-sessions/ack',
  'tenants/+/agents/+/cameras/+/sd/frame',
  'tenants/+/agents/+/cameras/+/state',
  'tenants/+/agents/+/cameras/+/proc/state',
  'tenants/+/agents/+/heartbeats',
];

export type CameraTopicKind = 'sd-frame' | 'state';

export type ParsedCameraTopic = {
  tenantId: string;
  agentId: string;
  camId: string;
  leaf: string;
  kind: CameraTopicKind;
};

const FALLBACK_DEMAND_SURFACES = new Set([
  'live_grid',
  'fullscreen',
  'camera_detail',
  'dashboard',
  'dashboard_eye',
  'inventory',
  'analytics',
  'drawing',
  'topology',
  'lnpr',
]);
const FALLBACK_DEMAND_PRIORITIES = new Set(['focused', 'visible', 'thumbnail', 'background']);
const FALLBACK_DEMAND_PRIORITY_RANK: Record<FallbackDemandPriority, number> = {
  background: 0,
  thumbnail: 1,
  visible: 1,
  focused: 2,
};

export type FallbackDemandPriority = 'focused' | 'visible' | 'thumbnail' | 'background';
export type FallbackDemandSession = {
  tenantId: string;
  agentId: string;
  cameraId: string;
  surface: string;
  priority: FallbackDemandPriority;
  targetFps: number;
};
export type FallbackDemandPayload = FallbackDemandSession & {
  activeFallbackClients: number;
  lastDemandAt: number;
  expiresAt: number;
};
export type FallbackDemandTarget = {
  key: string;
  agentId?: string;
  cameraId?: string;
};
export type FallbackDemandTicketTarget = {
  agentId?: string;
  cameraId?: string;
};

export function parseCameraTopic(topic: string): ParsedCameraTopic | null {
  const parts = topic.split('/');
  if (
    parts.length < 7 ||
    parts[0] !== 'tenants' ||
    parts[2] !== 'agents' ||
    parts[4] !== 'cameras'
  ) {
    return null;
  }

  const tenantId = parts[1];
  const agentId = parts[3];
  const camId = parts[5];
  const leaf = parts.slice(6).join('/');
  if (!tenantId || !agentId || !camId) return null;

  if (leaf === 'sd/frame') {
    return { tenantId, agentId, camId, leaf, kind: 'sd-frame' };
  }

  if (leaf === 'state' || leaf === 'proc/state') {
    return { tenantId, agentId, camId, leaf, kind: 'state' };
  }

  return null;
}

function sdKey(agentId: string, cameraId: string) {
  return `${agentId}:${cameraId}`;
}

function normalizeAllowlistedValue(value: string | null, allowlist: Set<string>, fallback: string) {
  const normalized =
    value
      ?.trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_') || '';
  return allowlist.has(normalized) ? normalized : fallback;
}

function clampTargetFps(value: string | null) {
  const parsed = value === null ? NaN : Number(value);
  if (!Number.isFinite(parsed)) return 1;
  return Math.max(0.1, Math.min(parsed, 5));
}

export function normalizeFallbackDemandParams(
  query: URLSearchParams,
): Pick<FallbackDemandSession, 'surface' | 'priority' | 'targetFps'> {
  return {
    surface: normalizeAllowlistedValue(query.get('surface'), FALLBACK_DEMAND_SURFACES, 'live_grid'),
    priority: normalizeAllowlistedValue(
      query.get('priority'),
      FALLBACK_DEMAND_PRIORITIES,
      'visible',
    ) as FallbackDemandPriority,
    targetFps: clampTargetFps(query.get('targetFps')),
  };
}

export function parseFallbackDemandTarget(query: URLSearchParams): FallbackDemandTarget | null {
  const queryAgentId = query.get('agentId')?.trim() || '';
  const queryCameraId = query.get('cameraId')?.trim() || '';

  if (queryAgentId && queryCameraId) {
    return {
      key: sdKey(queryAgentId, queryCameraId),
      agentId: queryAgentId,
      cameraId: queryCameraId,
    };
  }

  return null;
}

export function buildFallbackDemandTopic(tenantId: string, agentId: string, cameraId: string) {
  return `tenants/${tenantId}/agents/${agentId}/cameras/${cameraId}/sd/fallback-demand`;
}

export function fallbackDemandTargetMatchesTicket(
  target: FallbackDemandTarget,
  ticketTarget: FallbackDemandTicketTarget,
) {
  return (
    Boolean(target.agentId) &&
    Boolean(target.cameraId) &&
    target.agentId === ticketTarget.agentId?.trim() &&
    target.cameraId === ticketTarget.cameraId?.trim()
  );
}

export function summarizeFallbackDemandSessions(
  sessions: Iterable<FallbackDemandSession>,
  fallback: FallbackDemandSession,
  now: number,
  ttlMs: number,
): FallbackDemandPayload {
  let selected = fallback;
  let targetFps = 0;
  let activeFallbackClients = 0;

  for (const session of sessions) {
    activeFallbackClients += 1;
    targetFps = Math.max(targetFps, session.targetFps);
    if (
      FALLBACK_DEMAND_PRIORITY_RANK[session.priority] >
      FALLBACK_DEMAND_PRIORITY_RANK[selected.priority]
    ) {
      selected = session;
    }
  }

  return {
    tenantId: selected.tenantId,
    agentId: selected.agentId,
    cameraId: selected.cameraId,
    activeFallbackClients,
    surface: selected.surface,
    priority: selected.priority,
    targetFps: activeFallbackClients > 0 ? targetFps || 1 : 1,
    lastDemandAt: now,
    expiresAt: now + ttlMs,
  };
}

export class FallbackDemandAggregator {
  private sessions = new Map<string, FallbackDemandSession & { groupKey: string }>();
  private groups = new Map<string, Map<string, FallbackDemandSession>>();

  constructor(
    private readonly now = Date.now,
    private readonly ttlMs = 30_000,
  ) {}

  add(sessionId: string, session: FallbackDemandSession): FallbackDemandPayload {
    const groupKey = this.groupKey(session);
    this.remove(sessionId);
    this.sessions.set(sessionId, { ...session, groupKey });
    let group = this.groups.get(groupKey);
    if (!group) {
      group = new Map();
      this.groups.set(groupKey, group);
    }
    group.set(sessionId, session);
    return this.payloadFor(groupKey, group, session);
  }

  remove(sessionId: string): FallbackDemandPayload | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    this.sessions.delete(sessionId);

    const group = this.groups.get(session.groupKey);
    group?.delete(sessionId);
    if (group && group.size > 0) {
      return this.payloadFor(session.groupKey, group, session);
    }

    this.groups.delete(session.groupKey);
    return this.emptyPayload(session);
  }

  private groupKey(session: Pick<FallbackDemandSession, 'tenantId' | 'agentId' | 'cameraId'>) {
    return `${session.tenantId}::${session.agentId}::${session.cameraId}`;
  }

  private payloadFor(
    _groupKey: string,
    group: Map<string, FallbackDemandSession>,
    fallback: FallbackDemandSession,
  ): FallbackDemandPayload {
    return summarizeFallbackDemandSessions(group.values(), fallback, this.now(), this.ttlMs);
  }

  private emptyPayload(session: FallbackDemandSession): FallbackDemandPayload {
    return summarizeFallbackDemandSessions([], session, this.now(), this.ttlMs);
  }
}

type StoredFallbackDemandSession = FallbackDemandSession & { groupId: string };

export type FallbackDemandRedisClient = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'PX', ttlMs: number): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  sadd(key: string, member: string): Promise<unknown>;
  srem(key: string, member: string): Promise<unknown>;
  smembers(key: string): Promise<string[]>;
  expire(key: string, ttlSeconds: number): Promise<unknown>;
  scan(
    cursor: string,
    matchKeyword: 'MATCH',
    pattern: string,
    countKeyword: 'COUNT',
    count: number,
  ): Promise<[string, string[]]>;
};

export type FallbackDemandTotals = {
  activeFallbackCameras: number;
  activeFallbackClients: number;
};

export class RedisFallbackDemandStore {
  constructor(
    private readonly redis: FallbackDemandRedisClient,
    private readonly now = Date.now,
    private readonly ttlMs = 30_000,
    private readonly prefix = 'mqtt-bridge:sd-fallback-demand',
  ) {}

  async add(sessionId: string, session: FallbackDemandSession): Promise<FallbackDemandPayload> {
    const previous = await this.readSession(sessionId);
    if (previous) {
      await this.redis.srem(this.groupKey(previous.groupId), sessionId);
    }

    const groupId = this.groupId(session);
    const stored: StoredFallbackDemandSession = { ...session, groupId };
    await this.redis.set(this.sessionKey(sessionId), JSON.stringify(stored), 'PX', this.ttlMs);
    await this.redis.sadd(this.groupKey(groupId), sessionId);
    await this.expireGroup(groupId);
    return (await this.aggregate(groupId, stored))!;
  }

  async touch(sessionId: string): Promise<FallbackDemandPayload | null> {
    const stored = await this.readSession(sessionId);
    if (!stored) return null;
    await this.redis.set(this.sessionKey(sessionId), JSON.stringify(stored), 'PX', this.ttlMs);
    await this.expireGroup(stored.groupId);
    return await this.aggregate(stored.groupId, stored);
  }

  async remove(sessionId: string): Promise<FallbackDemandPayload | null> {
    const stored = await this.readSession(sessionId);
    if (!stored) return null;
    await this.redis.del(this.sessionKey(sessionId));
    await this.redis.srem(this.groupKey(stored.groupId), sessionId);
    return await this.aggregate(stored.groupId, stored);
  }

  async snapshotActiveTotals(): Promise<FallbackDemandTotals> {
    let cursor = '0';
    const totals: FallbackDemandTotals = {
      activeFallbackCameras: 0,
      activeFallbackClients: 0,
    };

    do {
      const [nextCursor, groupKeys] = await this.redis.scan(
        cursor,
        'MATCH',
        `${this.prefix}:group:*`,
        'COUNT',
        100,
      );
      cursor = nextCursor;

      for (const key of groupKeys) {
        const prefix = `${this.prefix}:group:`;
        if (!key.startsWith(prefix)) continue;
        const payload = await this.aggregate(key.slice(prefix.length));
        if (!payload || payload.activeFallbackClients <= 0) continue;
        totals.activeFallbackCameras += 1;
        totals.activeFallbackClients += payload.activeFallbackClients;
      }
    } while (cursor !== '0');

    return totals;
  }

  private async aggregate(
    groupId: string,
    fallback?: FallbackDemandSession,
  ): Promise<FallbackDemandPayload | null> {
    const groupKey = this.groupKey(groupId);
    const sessionIds = await this.redis.smembers(groupKey);
    const sessions: FallbackDemandSession[] = [];

    for (const sessionId of sessionIds) {
      const stored = await this.readSession(sessionId);
      if (!stored || stored.groupId !== groupId) {
        await this.redis.srem(groupKey, sessionId);
        continue;
      }
      sessions.push(stored);
    }

    if (sessions.length === 0) {
      await this.redis.del(groupKey);
      return fallback
        ? summarizeFallbackDemandSessions([], fallback, this.now(), this.ttlMs)
        : null;
    }

    await this.expireGroup(groupId);
    return summarizeFallbackDemandSessions(
      sessions,
      fallback ?? sessions[0],
      this.now(),
      this.ttlMs,
    );
  }

  private async readSession(sessionId: string): Promise<StoredFallbackDemandSession | null> {
    const raw = await this.redis.get(this.sessionKey(sessionId));
    if (!raw) return null;
    return this.decodeSession(raw);
  }

  private decodeSession(raw: string): StoredFallbackDemandSession | null {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const tenantId = typeof parsed.tenantId === 'string' ? parsed.tenantId.trim() : '';
      const agentId = typeof parsed.agentId === 'string' ? parsed.agentId.trim() : '';
      const cameraId = typeof parsed.cameraId === 'string' ? parsed.cameraId.trim() : '';
      const surface = typeof parsed.surface === 'string' ? parsed.surface.trim() : '';
      const priority = parsed.priority;
      const targetFps = Number(parsed.targetFps);
      if (
        !tenantId ||
        !agentId ||
        !cameraId ||
        !surface ||
        typeof priority !== 'string' ||
        !FALLBACK_DEMAND_PRIORITIES.has(priority) ||
        !Number.isFinite(targetFps)
      ) {
        return null;
      }
      const session: FallbackDemandSession = {
        tenantId,
        agentId,
        cameraId,
        surface,
        priority: priority as FallbackDemandPriority,
        targetFps,
      };
      const groupId =
        typeof parsed.groupId === 'string' && parsed.groupId.trim()
          ? parsed.groupId.trim()
          : this.groupId(session);
      return { ...session, groupId };
    } catch {
      return null;
    }
  }

  private sessionKey(sessionId: string) {
    return `${this.prefix}:session:${encodeURIComponent(sessionId)}`;
  }

  private groupKey(groupId: string) {
    return `${this.prefix}:group:${groupId}`;
  }

  private groupId(session: Pick<FallbackDemandSession, 'tenantId' | 'agentId' | 'cameraId'>) {
    return [session.tenantId, session.agentId, session.cameraId]
      .map((value) => encodeURIComponent(value))
      .join(':');
  }

  private async expireGroup(groupId: string) {
    await this.redis.expire(this.groupKey(groupId), Math.ceil((this.ttlMs * 2) / 1000));
  }
}
