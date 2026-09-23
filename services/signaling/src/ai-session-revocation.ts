import { createHash } from 'node:crypto';
import type Redis from 'ioredis';
import type { AiSession, AiSessionOwner } from './ai-session-owner.js';
import type { ViewerSecurityEvent } from './viewer-session-types.js';

type Job = Pick<AiSession, 'tenantId' | 'clientId' | 'sessionId'>;
/** Uses the existing signed event stream as the retry queue. Persist recipients
 * before closing any session: a retry must still deliver a previously failed close. */
export class AiSessionRevocationFanout {
  private readonly owner: Pick<AiSessionOwner, 'list'>;
  private readonly redis: () => Pick<Redis, 'get' | 'set'>;
  private readonly token: string;
  private readonly fetcher: typeof fetch;
  private readonly gateway: string;
  constructor(
    owner: Pick<AiSessionOwner, 'list'>,
    redis: () => Pick<Redis, 'get' | 'set'>,
    token: string,
    fetcher: typeof fetch = fetch,
    gateway = process.env.AI_SESSION_REVOCATION_GATEWAY_BASE || 'http://api-gateway-core:3001',
  ) {
    this.owner = owner;
    this.redis = redis;
    this.token = token;
    this.fetcher = fetcher;
    this.gateway = gateway.replace(/\/$/, '');
  }
  async apply(event: ViewerSecurityEvent): Promise<void> {
    if (
      event.authorizationChange === 'expansion' ||
      event.type === 'iam.live-reader.session-revoked.v1'
    )
      return;
    if (event.type !== 'iam.live-reader.tenant-sessions-revoked.v1' && !event.principalIdHash)
      return;
    return this.deliver(event.tenantId, event.eventId, event.reason, record => {
      if (record.createdAt * 1000 > event.issuedAt) return false;
      if (event.principalIdHash && event.principalIdHash !== `sha256:${createHash('sha256').update(record.clientId).digest('hex')}`) return false;
      return !event.cameraIds?.length || event.cameraIds.includes(record.resourceId) || event.cameraIds.includes(record.cameraId);
    });
  }

  async reconcileCertificates(input: Record<string, unknown>) {
    if (typeof input.tenantId !== 'string' || !/^[A-Za-z0-9._-]{1,180}$/.test(input.tenantId) ||
        typeof input.eventId !== 'string' || input.eventId.length > 256 || !Array.isArray(input.invalidations) || input.invalidations.length > 500) {
      throw new Error('ai_certificate_invalidation_invalid');
    }
    const revoked = new Map<string, number>();
    for (const item of input.invalidations) {
      if (!item || typeof item.clientId !== 'string' || !Number.isSafeInteger(item.revokedAt) || item.revokedAt <= 0) {
        throw new Error('ai_certificate_invalidation_invalid');
      }
      revoked.set(item.clientId, item.revokedAt);
    }
    await this.deliver(input.tenantId, `certificate:${input.eventId}`, 'certificate_or_client_revoked',
      record => record.createdAt * 1000 <= (revoked.get(record.clientId) ?? 0));
    return { applied: true };
  }

  private async deliver(tenantId: string, eventId: string, reason: string, select: (record: AiSession) => boolean) {
    const key = `live:ai-revocation:v1:${tenantId}:${createHash('sha256').update(eventId).digest('hex')}`;
    let raw = await this.redis().get(key);
    if (!raw) {
      const records = await this.owner.list({ tenantId });
      const jobs: Job[] = records
        .filter(select)
        .map(({ tenantId, clientId, sessionId }) => ({ tenantId, clientId, sessionId }));
      await this.redis().set(key, JSON.stringify(jobs), 'PX', 86_400_000, 'NX');
      raw = await this.redis().get(key);
    }
    if (!raw) throw new Error('ai_revocation_outbox_unavailable');
    const jobs = JSON.parse(raw) as Job[];
    if (
      !Array.isArray(jobs) ||
      jobs.length > 500 ||
      jobs.some(
        (job) =>
          job.tenantId !== tenantId ||
          typeof job.clientId !== 'string' ||
          typeof job.sessionId !== 'string',
      )
    )
      throw new Error('ai_revocation_outbox_invalid');
    for (let offset = 0; offset < jobs.length; offset += 16) {
      const results = await Promise.allSettled(
        jobs.slice(offset, offset + 16).map(async (job) => {
          const response = await this.fetcher(
            `${this.gateway}/api/internal/live/ai-sessions/revoke`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-internal-token': this.token },
              body: JSON.stringify({ ...job, eventId, reason }),
              signal: AbortSignal.timeout(4000),
              redirect: 'error',
            },
          );
          if (!response.ok) throw new Error('ai_revocation_delivery_failed');
        }),
      );
      if (results.some((result) => result.status === 'rejected'))
        throw new Error('ai_revocation_delivery_failed');
    }
  }
}
