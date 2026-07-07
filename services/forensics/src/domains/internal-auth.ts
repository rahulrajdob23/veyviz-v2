import type { JWTPayload } from 'jose';
import { requireInternalServiceJwt } from './internal-service-jwt';

export type InternalMessage = {
  tenantId?: string;
  internalToken?: string;
};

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
