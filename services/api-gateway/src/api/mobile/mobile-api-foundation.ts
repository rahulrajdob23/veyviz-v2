import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';

/**
 * The request shape every mobile controller reads: express plus the request id
 * the tracing interceptor stamps on and the principal the auth guard resolves.
 * Three controllers each carried an identical private copy.
 */
export type MobileRequest = Request & { id?: string; user?: RequestUser };

export type MobileMeta = {
  requestId?: string;
  generatedAt: string;
  page?: number;
  limit?: number;
  total?: number;
  warnings?: string[];
};

export function mobileEnvelope<T>(
  data: T,
  req?: Request & { id?: string },
  meta: Omit<MobileMeta, 'requestId' | 'generatedAt'> = {},
) {
  return {
    data,
    meta: {
      requestId: req?.id,
      generatedAt: new Date().toISOString(),
      ...meta,
    },
  };
}

export function requestIp(req: Request) {
  return req.ip ?? req.socket?.remoteAddress;
}

/** Trimmed, de-duplicated, empty entries dropped. Order of first appearance. */
export function unique(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

/**
 * Fails closed on the mobile tenant boundary: no principal (or no tenant in
 * scope) is 401, a principal whose token names a different tenant is 403.
 */
export function requireMobileUser(
  tenantId: string | undefined,
  user?: RequestUser,
) {
  if (!user?.sub || !tenantId) {
    throw new UnauthorizedException('Authenticated mobile principal required');
  }
  if (user.tenantId.trim().toLowerCase() !== tenantId.trim().toLowerCase()) {
    throw new ForbiddenException('Mobile tenant context mismatch');
  }
  return user;
}
