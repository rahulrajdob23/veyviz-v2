import type { JWTPayload } from 'jose';
import { requireInternalServiceJwt, type InternalMessage } from './internal-service-jwt';

// The verifier owns the envelope shape; re-export rather than keep a second copy that can drift
// away from what requireInternalServiceJwt actually reads.
export type { InternalMessage };

export type VerifiedInternalServiceJwt = JWTPayload & {
  purpose: string;
  tenantId?: string;
  requestedBy?: {
    sub: string;
    email?: string;
    principalType?: 'user' | 'client' | 'device';
    sid?: string;
    jti?: string;
  };
};

export async function requireInternalServiceToken(
  payload: InternalMessage,
  serviceLabel = 'forensics service',
): Promise<VerifiedInternalServiceJwt> {
  return requireInternalServiceJwt(payload, {
    serviceLabel,
  }) as Promise<VerifiedInternalServiceJwt>;
}
