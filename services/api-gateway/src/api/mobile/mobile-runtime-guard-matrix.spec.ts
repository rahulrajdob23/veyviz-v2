import 'reflect-metadata';
import {
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MobileCoreController } from './mobile-core.controller';
import { MobileDevicesController } from './mobile-devices.controller';
import { MobileOperationsController } from './mobile-operations.controller';
import { MobileAuthController } from './mobile-auth.controller';
import { RolesGuard } from '../../auth/roles.guard';
import { PermissionsGuard } from '../../auth/permissions.guard';
import type { RequestUser } from '../../auth/types';

type RuntimeRoute = {
  controller: object;
  methodName: string;
  method: string;
  url: string;
  permission?: string;
};

const protectedRoutes: RuntimeRoute[] = [
  {
    controller: MobileCoreController,
    methodName: 'dashboard',
    method: 'GET',
    url: '/api/mobile/v1/dashboard',
    permission: 'dashboard.snapshots.read',
  },
  {
    controller: MobileCoreController,
    methodName: 'selectSite',
    method: 'POST',
    url: '/api/mobile/v1/sites/select',
    permission: 'topology.sites.read',
  },
  {
    controller: MobileDevicesController,
    methodName: 'list',
    method: 'GET',
    url: '/api/mobile/v1/devices',
    permission: 'topology.sites.read',
  },
  {
    controller: MobileDevicesController,
    methodName: 'notifications',
    method: 'GET',
    url: '/api/mobile/v1/notifications',
    permission: 'alerts.alerts.read',
  },
  {
    controller: MobileOperationsController,
    methodName: 'cameras',
    method: 'GET',
    url: '/api/mobile/v1/cameras',
    permission: 'camera.registry.read',
  },
  {
    controller: MobileOperationsController,
    methodName: 'streamToken',
    method: 'POST',
    url: '/api/mobile/v1/cameras/cam-1/stream-token',
    permission: 'camera.streams.read',
  },
  {
    controller: MobileOperationsController,
    methodName: 'mobileWhepOffer',
    method: 'POST',
    url: '/api/mobile/v1/cameras/cam-1/whep',
    permission: 'camera.streams.read',
  },
  {
    controller: MobileOperationsController,
    methodName: 'mobileWhepSessionPatch',
    method: 'PATCH',
    url: '/api/mobile/v1/cameras/cam-1/whep/sessions/session-1',
    permission: 'camera.streams.read',
  },
  {
    controller: MobileOperationsController,
    methodName: 'mobileWhepSessionDelete',
    method: 'DELETE',
    url: '/api/mobile/v1/cameras/cam-1/whep/sessions/session-1',
    permission: 'camera.streams.read',
  },
  {
    controller: MobileOperationsController,
    methodName: 'exportRecording',
    method: 'POST',
    url: '/api/mobile/v1/recordings/rec-1/export',
    permission: 'recording.signed_urls.export',
  },
  {
    controller: MobileOperationsController,
    methodName: 'recordingPlaybackToken',
    method: 'POST',
    url: '/api/mobile/v1/recordings/rec-1/playback-token',
    permission: 'recording.files.read',
  },
  {
    controller: MobileOperationsController,
    methodName: 'recordingPlaybackClip',
    method: 'GET',
    url: '/api/mobile/v1/recordings/rec-1/playback/clip',
    permission: 'recording.files.read',
  },
  {
    controller: MobileOperationsController,
    methodName: 'recordingExportStatus',
    method: 'GET',
    url: '/api/mobile/v1/recordings/rec-1/exports/job-1',
    permission: 'recording.signed_urls.export',
  },
  {
    controller: MobileOperationsController,
    methodName: 'recordingExportDownloadToken',
    method: 'POST',
    url: '/api/mobile/v1/recordings/rec-1/exports/job-1/download-token',
    permission: 'recording.signed_urls.export',
  },
  {
    controller: MobileOperationsController,
    methodName: 'recordingExportDownload',
    method: 'GET',
    url: '/api/mobile/v1/recordings/rec-1/exports/job-1/download',
    permission: 'recording.signed_urls.export',
  },
  {
    controller: MobileOperationsController,
    methodName: 'plateHistoryByBody',
    method: 'POST',
    url: '/api/mobile/v1/lnpr/plates/history',
    permission: 'analytics.lnpr.read',
  },
  {
    controller: MobileOperationsController,
    methodName: 'occupancySummary',
    method: 'GET',
    url: '/api/mobile/v1/occupancy/summary',
    permission: 'analytics.floor_traffic.read',
  },
  {
    controller: MobileOperationsController,
    methodName: 'analyticsOverview',
    method: 'GET',
    url: '/api/mobile/v1/analytics/overview',
    permission: 'analytics.infrastructure.read',
  },
  {
    controller: MobileOperationsController,
    methodName: 'triageLnprHit',
    method: 'POST',
    url: '/api/mobile/v1/lnpr/hits/hit-1/triage',
    permission: 'lpr.visits.annotate',
  },
];

describe('Mobile API v1 runtime guard matrix', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.clearAllMocks();
  });

  it('allows only public mobile auth login and refresh through OIDC without bearer auth', async () => {
    const guards = createRuntimeGuards();

    await expect(
      guards.oidc.canActivate(
        createContext(
          {
            controller: MobileAuthController,
            methodName: 'login',
            method: 'POST',
            url: '/api/mobile/v1/auth/login',
          },
          createRequest('POST', '/api/mobile/v1/auth/login'),
        ),
      ),
    ).resolves.toBe(true);
    await expect(
      guards.oidc.canActivate(
        createContext(
          {
            controller: MobileAuthController,
            methodName: 'refresh',
            method: 'POST',
            url: '/api/mobile/v1/auth/refresh',
          },
          createRequest('POST', '/api/mobile/v1/auth/refresh'),
        ),
      ),
    ).resolves.toBe(true);
    await expect(
      guards.oidc.canActivate(
        createContext(
          {
            controller: MobileAuthController,
            methodName: 'logout',
            method: 'POST',
            url: '/api/mobile/v1/auth/logout',
          },
          createRequest('POST', '/api/mobile/v1/auth/logout'),
        ),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it.each(protectedRoutes)(
    'denies $url without bearer auth',
    async (route) => {
      const guards = createRuntimeGuards();
      const request = createRequest(route.method, route.url);

      await expect(
        guards.oidc.canActivate(createContext(route, request)),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    },
  );

  it.each(protectedRoutes)(
    'denies $url for unsupported roles',
    async (route) => {
      const guards = createRuntimeGuards();
      const request = createRequest(route.method, route.url, {
        roles: ['auditor'],
        permissions: route.permission ? [route.permission] : [],
      });

      await expect(runGuardChain(route, request, guards)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    },
  );

  it.each(protectedRoutes)(
    'denies $url when required permission is missing',
    async (route) => {
      const guards = createRuntimeGuards();
      const request = createRequest(route.method, route.url, {
        roles: ['viewer'],
        permissions: [],
      });

      await expect(runGuardChain(route, request, guards)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(guards.resolver.recordPolicyDecision).toHaveBeenCalledWith(
        expect.objectContaining({
          decision: 'deny',
          reason: 'missing_required_permission',
        }),
      );
    },
  );

  it.each(protectedRoutes)(
    'allows $url for viewer with required permission',
    async (route) => {
      const guards = createRuntimeGuards();
      const request = createRequest(route.method, route.url, {
        roles: ['viewer'],
        permissions: route.permission ? [route.permission] : [],
      });

      await expect(runGuardChain(route, request, guards)).resolves.toBe(true);
      expect(request.user).toMatchObject({
        sub: 'operator-1',
        tenantId: 'tenant-a',
        roles: ['viewer'],
      });
      expect(guards.resolver.recordPolicyDecision).toHaveBeenCalledWith(
        expect.objectContaining({
          decision: 'allow',
        }),
      );
    },
  );
});

function createRuntimeGuards() {
  process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
  process.env.KEYCLOAK_ISSUER = 'https://issuer.example/realms/tenant-a';
  process.env.KEYCLOAK_JWKS_URL =
    'https://issuer.example/realms/tenant-a/protocol/openid-connect/certs';
  process.env.KEYCLOAK_ALLOWED_TENANTS = 'tenant-a';
  process.env.IAM_ADMIN_PERMISSION_BYPASS = 'false';
  process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP = 'false';
  process.env.WS_TICKET_SECRET = 'test-ws-ticket-secret';

  const revocations = {
    isRevoked: jest.fn().mockResolvedValue(false),
  };
  const resolver = {
    resolvePermissions: jest.fn().mockResolvedValue([]),
    hasAnyScopedPermission: jest.fn().mockResolvedValue(false),
    recordPolicyDecision: jest.fn().mockResolvedValue(undefined),
    recordAuditEvent: jest.fn().mockResolvedValue(undefined),
  };
  const verifier = {
    verifyAssertion: jest.fn().mockImplementation(async ({ token }) => ({
      ok: true,
      payload: decodeTokenPayload(token),
      protectedHeaderAlg: 'RS256',
    })),
  };
  const reflector = new Reflector();
  const { OidcGuard } = require('../../auth/oidc.guard') as typeof import('../../auth/oidc.guard');
  return {
    oidc: new OidcGuard(revocations as never, resolver as never, verifier as never),
    roles: new RolesGuard(reflector),
    permissions: new PermissionsGuard(reflector, resolver as never),
    resolver,
  };
}

async function runGuardChain(
  route: RuntimeRoute,
  request: RuntimeRequest,
  guards: ReturnType<typeof createRuntimeGuards>,
) {
  const context = createContext(route, request);
  await guards.oidc.canActivate(context);
  guards.roles.canActivate(context);
  await guards.permissions.canActivate(context);
  return true;
}

function createContext(route: RuntimeRoute, request: RuntimeRequest): ExecutionContext {
  return {
    getClass: () => route.controller,
    getHandler: () => handlerFor(route),
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

type RuntimeRequest = {
  method: string;
  url: string;
  originalUrl: string;
  headers: Record<string, string | undefined>;
  id: string;
  ip: string;
  user?: RequestUser;
};

function createRequest(
  method: string,
  url: string,
  identity?: {
    roles?: string[];
    permissions?: string[];
  },
): RuntimeRequest {
  return {
    method,
    url,
    originalUrl: url,
    headers: identity
      ? {
          authorization: `Bearer ${bearerToken(identity)}`,
          'user-agent': 'veyviz-mobile-test',
        }
      : {},
    id: `req-${method.toLowerCase()}-${url.replace(/[^a-z0-9]+/gi, '-')}`,
    ip: '10.0.0.5',
  };
}

function bearerToken(identity: { roles?: string[]; permissions?: string[] }) {
  const payload = {
    iss: 'https://issuer.example/realms/tenant-a',
    aud: 'hub-api',
    sub: 'operator-1',
    tenant_id: 'tenant-a',
    realm_access: { roles: identity.roles ?? [] },
    permissions: identity.permissions ?? [],
    sid: 'sid-1',
    jti: 'jti-1',
  };
  return `${encodeBase64Url({ alg: 'RS256', typ: 'JWT' })}.${encodeBase64Url(
    payload,
  )}.signature`;
}

function decodeTokenPayload(token: string) {
  const payload = token.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
}

function encodeBase64Url(value: Record<string, unknown>) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function handlerFor(route: RuntimeRoute) {
  return (route.controller as { prototype: Record<string, object> }).prototype[
    route.methodName
  ];
}
