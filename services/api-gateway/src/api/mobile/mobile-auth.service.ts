import {
  Injectable,
  NotImplementedException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { decodeJwt } from 'jose';
import { createHmac, randomUUID } from 'node:crypto';
import {
  sendNestTcpInternalRpc,
  SINGLE_TRANSIENT_TCP_RETRY,
} from '../../common/internal-rpc-client';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import type {
  MobileLoginInput,
  MobileLogoutAllInput,
  MobileLogoutInput,
  MobileRefreshInput,
} from './mobile-auth.schemas';
import type { RequestUser } from '../../auth/types';

type MobileTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  session_state?: string;
  sid?: string;
  id_token?: string;
};

type MobileAuthSuccess = {
  data: {
    accessToken: string;
    expiresAt: string;
    refreshToken: string;
    refreshExpiresAt?: string;
    sessionId: string;
    deviceId: string;
    requiresMfa: false;
  };
  meta: Record<string, unknown>;
};

type RequestContext = {
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

type VerifiedRefreshSession = {
  data?: {
    tenantId?: string;
    principalSub?: string;
    sessionId?: string;
    deviceId?: string;
  } | null;
};

@Injectable()
export class MobileAuthService {
  private readonly topologyClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
  }

  async login(
    input: MobileLoginInput,
    context: RequestContext = {},
  ): Promise<MobileAuthSuccess> {
    const token = await this.requestToken(
      new URLSearchParams({
        grant_type: 'authorization_code',
        code: input.code,
        code_verifier: input.codeVerifier,
        redirect_uri: input.redirectUri,
      }),
    );
    const principal = this.resolveTokenPrincipal(token, input.tenantId);
    const sessionId =
      principal.sid || token.sid?.trim() || token.session_state?.trim() || randomUUID();
    const success = this.toAuthSuccess(token, sessionId, input.device.deviceId);

    await this.sendTopology('mobile.session.create', principal.tenantId, {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      body: {
        principalSub: principal.sub,
        sessionId,
        refreshTokenHash: this.hashRefreshToken(this.requireRefreshToken(token)),
        accessExpiresAt: success.data.expiresAt,
        refreshExpiresAt: success.data.refreshExpiresAt,
        device: input.device,
      },
    });

    return success;
  }

  async refresh(
    input: MobileRefreshInput,
    context: RequestContext = {},
  ): Promise<MobileAuthSuccess> {
    const presentedRefreshTokenHash = this.hashRefreshToken(input.refreshToken);
    const verified = (await this.sendTopology('mobile.session.verify-refresh', input.tenantId, {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      body: {
        sessionId: input.sessionId,
        deviceId: input.deviceId,
        presentedRefreshTokenHash,
      },
    })) as VerifiedRefreshSession;

    const token = await this.requestToken(
      new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: input.refreshToken,
      }),
    );
    const principal = this.resolveTokenPrincipal(token, input.tenantId);
    if (
      verified.data?.tenantId !== principal.tenantId ||
      verified.data?.principalSub !== principal.sub ||
      verified.data?.sessionId !== input.sessionId ||
      verified.data?.deviceId !== input.deviceId
    ) {
      throw new UnauthorizedException('mobile auth refreshed token mismatch');
    }
    const success = this.toAuthSuccess(token, input.sessionId, input.deviceId);

    await this.sendTopology('mobile.session.rotate-refresh', input.tenantId, {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      body: {
        sessionId: input.sessionId,
        deviceId: input.deviceId,
        nextRefreshTokenHash: this.hashRefreshToken(this.requireRefreshToken(token)),
        accessExpiresAt: success.data.expiresAt,
        refreshExpiresAt: success.data.refreshExpiresAt,
      },
    });

    return success;
  }

  async logout(
    input: MobileLogoutInput,
    user?: RequestUser,
    context: RequestContext = {},
  ): Promise<{ data: { revoked: boolean; sessionId?: string }; meta: Record<string, unknown> }> {
    const sessionId = input.sessionId?.trim() || user?.sid?.trim();
    const tenantId = this.resolveUserBoundTenant(input.tenantId, user);
    const principalSub = user?.sub?.trim();
    if (!tenantId || !principalSub) {
      return { data: { revoked: false, sessionId }, meta: {} };
    }
    const revokedBearer = await this.revokeCurrentBearer(
      tenantId,
      user,
      principalSub,
      'mobile_logout',
    );
    if (!sessionId) {
      return { data: { revoked: revokedBearer, sessionId }, meta: {} };
    }
    const result = (await this.sendTopology('mobile.session.revoke', tenantId, {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      actorId: user?.sub,
      body: {
        principalSub,
        sessionId,
        deviceId: input.deviceId,
        currentSid: user?.sid?.trim(),
      },
    })) as { data?: { revoked?: boolean; sessionId?: string } };

    return {
      data: {
        revoked: Boolean(result.data?.revoked),
        sessionId: result.data?.sessionId ?? sessionId,
      },
      meta: {},
    };
  }

  async logoutAll(
    input: MobileLogoutAllInput,
    user?: RequestUser,
    context: RequestContext = {},
  ): Promise<{ data: { revokedSessions: number }; meta: Record<string, unknown> }> {
    const tenantId = this.resolveUserBoundTenant(input.tenantId, user);
    const principalSub = user?.sub?.trim();
    if (!tenantId || !principalSub) {
      return { data: { revokedSessions: 0 }, meta: {} };
    }
    if (!input.exceptCurrent) {
      await this.revokeCurrentBearer(
        tenantId,
        user,
        principalSub,
        'mobile_logout_all',
      );
    }
    const result = (await this.sendTopology('mobile.session.revoke-principal', tenantId, {
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      userAgent: context.userAgent,
      actorId: user?.sub,
      body: {
        principalSub,
        exceptSessionId: input.exceptCurrent ? user?.sid?.trim() : undefined,
        currentSid: user?.sid?.trim(),
      },
    })) as { data?: { revokedSessions?: number } };
    return {
      data: { revokedSessions: result.data?.revokedSessions ?? 0 },
      meta: {},
    };
  }

  private async sendTopology(
    command: string,
    tenantId: string,
    payload: Record<string, unknown>,
  ) {
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      throw new ServiceUnavailableException(
        'INTERNAL_SERVICE_TOKEN is required for mobile auth session storage',
      );
    }
    return sendNestTcpInternalRpc(
      this.topologyClient,
      {
        tenantId,
        command,
        payload: {
          ...payload,
          tenantId,
          internalToken,
        },
      },
      SINGLE_TRANSIENT_TCP_RETRY,
    );
  }

  private async revokeCurrentBearer(
    tenantId: string,
    user: RequestUser | undefined,
    principalSub: string,
    reason: 'mobile_logout' | 'mobile_logout_all',
  ) {
    const sid = user?.sid?.trim();
    const jti = user?.jti?.trim();
    if (!sid && !jti) {
      return false;
    }
    await this.sendTopology('iam.revocations.create', tenantId, {
      actorId: principalSub,
      body: {
        ...(sid ? { sid } : {}),
        ...(jti ? { jti } : {}),
        reason,
      },
    });
    return true;
  }

  private async requestToken(form: URLSearchParams): Promise<MobileTokenResponse> {
    const tokenUrl = process.env.MOBILE_OIDC_TOKEN_URL?.trim();
    const clientId = process.env.MOBILE_OIDC_CLIENT_ID?.trim();
    if (!tokenUrl || !clientId) {
      throw new NotImplementedException('MOBILE_ACTION_BACKEND_PENDING');
    }
    form.set('client_id', clientId);
    const clientSecret = process.env.MOBILE_OIDC_CLIENT_SECRET?.trim();
    if (clientSecret) {
      form.set('client_secret', clientSecret);
    }

    const response = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      cache: 'no-store',
    });
    if (!response.ok) {
      throw new UnauthorizedException('mobile auth exchange failed');
    }
    const token = (await response.json()) as MobileTokenResponse;
    if (!token.access_token || !token.refresh_token) {
      throw new ServiceUnavailableException('mobile auth response was incomplete');
    }
    return token;
  }

  private toAuthSuccess(
    token: MobileTokenResponse,
    sessionId: string,
    deviceId: string,
  ): MobileAuthSuccess {
    const expiresIn = typeof token.expires_in === 'number' ? token.expires_in : 900;
    const refreshExpiresIn =
      typeof token.refresh_expires_in === 'number'
        ? token.refresh_expires_in
        : undefined;
    const now = Date.now();
    return {
      data: {
        accessToken: token.access_token!,
        expiresAt: new Date(now + expiresIn * 1000).toISOString(),
        refreshToken: token.refresh_token!,
        refreshExpiresAt: refreshExpiresIn
          ? new Date(now + refreshExpiresIn * 1000).toISOString()
          : undefined,
        sessionId,
        deviceId,
        requiresMfa: false,
      },
      meta: {},
    };
  }

  private resolveTokenPrincipal(token: MobileTokenResponse, tenantIdHint?: string) {
    const accessClaims = this.decodeClaims(token.access_token);
    const idClaims = this.decodeClaims(token.id_token);
    const sub = stringClaim(accessClaims.sub) || stringClaim(idClaims.sub);
    const tokenTenantId =
      stringClaim(accessClaims.tenant_id) ||
      stringClaim(accessClaims.tenantId) ||
      stringClaim(idClaims.tenant_id) ||
      stringClaim(idClaims.tenantId);
    const tenantId = tokenTenantId;
    if (tenantIdHint?.trim() && tokenTenantId && tenantIdHint.trim() !== tokenTenantId) {
      throw new UnauthorizedException('mobile auth tenant mismatch');
    }
    if (!sub || !tenantId) {
      throw new ServiceUnavailableException(
        'mobile auth token is missing tenant or subject claims',
      );
    }
    return {
      sub,
      tenantId,
      sid: stringClaim(accessClaims.sid) || stringClaim(idClaims.sid),
    };
  }

  private resolveUserBoundTenant(tenantIdHint?: string, user?: RequestUser) {
    const userTenantId = user?.tenantId?.trim();
    const requestedTenantId = tenantIdHint?.trim();
    if (requestedTenantId && userTenantId && requestedTenantId !== userTenantId) {
      throw new UnauthorizedException('mobile auth tenant mismatch');
    }
    return userTenantId || requestedTenantId;
  }

  private decodeClaims(token?: string) {
    if (!token) {
      return {};
    }
    try {
      return decodeJwt(token);
    } catch {
      return {};
    }
  }

  private requireRefreshToken(token: MobileTokenResponse) {
    if (!token.refresh_token) {
      throw new ServiceUnavailableException('mobile auth response was incomplete');
    }
    return token.refresh_token;
  }

  private hashRefreshToken(refreshToken: string) {
    const secret =
      process.env.MOBILE_REFRESH_TOKEN_HASH_SECRET?.trim() ||
      process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!secret) {
      throw new ServiceUnavailableException(
        'mobile refresh token hash secret is not configured',
      );
    }
    return createHmac('sha256', secret).update(refreshToken).digest('hex');
  }
}

function stringClaim(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
