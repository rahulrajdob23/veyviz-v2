import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { RecordingManualActorSchema, type RecordingManualActor } from '@veyviz/contracts';
import type { RequestUser } from '../../auth/types';
import { getPrincipalIds } from '../../common/request-principal';
import type { RtspAuthService } from '../../services/rtsp-auth.service';

export async function recordingManualActor(
  issuer: RtspAuthService | undefined, user: RequestUser | undefined,
  tenantId: string, resourceId: string, purpose: 'recording.delete' | 'recording.retention.configure',
  sourceIp?: string, idempotencyKey?: string,
): Promise<RecordingManualActor> {
  if (!user || user.principalType !== 'user' || user.authnMethod !== 'bearer' ||
    !user.sub || user.sub === 'unknown' || user.tenantId !== tenantId) {
    throw new ForbiddenException('A current authenticated human session is required');
  }
  if (!issuer) throw new ServiceUnavailableException('Recording action authority unavailable');
  const expires = typeof user.raw?.exp === 'number' ? user.raw.exp * 1000 : NaN;
  if (!Number.isFinite(expires) || expires <= Date.now()) throw new ForbiddenException('Human session expired');
  const actor = {
    principalId: user.sub, principalIds: [...new Set([user.sub, ...getPrincipalIds(user)])].sort(),
    sourceIp, idempotencyKey: idempotencyKey ?? 'default',
    authorizedUntil: Math.floor(Math.min(expires, Date.now() + 30_000) / 1000) * 1000,
  };
  if (!RecordingManualActorSchema.omit({ assertion: true }).safeParse(actor).success) {
    throw new ForbiddenException('Invalid recording action context');
  }
  const assertion = await issuer.issueRecordingManualActionTicket({
    tenantId, resourceId, purpose, actor,
    requestedBy: { sub: user.sub, principalType: 'user', sid: user.sid, jti: user.jti },
  });
  return RecordingManualActorSchema.parse({ ...actor, assertion });
}
