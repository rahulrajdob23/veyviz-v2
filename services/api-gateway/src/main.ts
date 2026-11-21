import { createMeasurementBatchBodyParser } from './common/measurement-batch-body-parser';
import { BadRequestException, Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { patchNestJsSwagger } from 'nestjs-zod';
import { extendZodWithOpenApi } from '@anatine/zod-openapi';
import { z } from 'zod';
import { WebSocketServer } from 'ws';
import type { IncomingMessage } from 'http';
import { readFileSync } from 'node:fs';
import { AppModule } from './app.module';
import { ProblemDetailsFilter } from './common/problem.filter';
import { RealtimeWsService, TenantWebSocket } from './ws/realtime-ws.service';
import { DashboardStatsSubscriptions } from './ws/dashboard-stats-subscriptions';
import { RequestTracingInterceptor } from './common/request-tracing.interceptor';
import { metricsRegistry } from './common/metrics';
import { createProtectedMetricsHandler } from './common/metrics-endpoint';
import { RevocationsResolverService } from './auth/revocations-resolver.service';
import { PermissionsResolverService } from './auth/permissions-resolver.service';
import { authorizeWsTicket } from './auth/tenant-state-ws-gate';
import { closeSocketWhenTicketExpires } from '@veyviz/shared/dist/ws/socket-expiry';
import { AppI18nService } from './i18n/app-i18n.service';
import * as bodyParser from 'body-parser';
import {
  WS_TICKET_SCOPES,
  consumeWsTicketForScopes,
  type WsTicketScope,
} from './ws/ws-ticket-store';
import {
  createMobileAuthRateLimitMiddleware,
  createRateLimitMiddleware,
} from './common/rate-limit.middleware';
import { createSdpBodyParser } from './common/sdp-body-parser';
import { PROVIDER_CALLBACK_MAX_BYTES } from './common/provider-callback-transport';

extendZodWithOpenApi(z);
patchNestJsSwagger();

type AuthenticatedUpgradeRequest = IncomingMessage & {
  __tenantId?: string;
  __sessionSid?: string;
  __sessionJti?: string;
  __ticketScope?: WsTicketScope;
  __principalSub?: string;
  __principalIds?: string[];
  __sourceIp?: string;
  __ticketExpiresAt?: number;
  __permissionCameraIds?: TenantWebSocket['permissionCameraIds'];
};

async function bootstrap() {
  hydrateFileBackedEnv([
    'INTERNAL_SERVICE_TOKEN',
    'METRICS_INTERNAL_TOKEN',
    'JWT_SIGNING_PRIVATE_KEY',
    'RTSP_PUBLISH_JWT_PRIVATE_KEY',
    'RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM',
    'MEDIA_MTX_VIEWER_PASSWORD',
    'WS_TICKET_SECRET',
    'FORENSICS_SERVICE_JWT_SECRET',
    'FORENSICS_SERVICE_JWT_SECRETS',
    'KEYCLOAK_ADMIN',
    'KEYCLOAK_ADMIN_PASSWORD',
  ]);

  const app = await NestFactory.create(AppModule);

  // SEC-04: Restrict CORS to configured origins (no permissive fallback)
  const allowedOriginsRaw = process.env.CORS_ALLOWED_ORIGINS;
  if (!allowedOriginsRaw) {
    throw new Error(
      'CRITICAL FATAL: CORS_ALLOWED_ORIGINS environment variable is missing.',
    );
  }
  const allowedOrigins = allowedOriginsRaw
    .split(',')
    .map((o) => normalizeOrigin(o.trim()))
    .filter(Boolean);
  if (allowedOrigins.some((origin) => origin === 'null')) {
    throw new Error(
      'CRITICAL FATAL: CORS allowed origins cannot include null.',
    );
  }
  if (allowedOrigins.some((origin) => !/^https?:\/\//.test(origin))) {
    throw new Error(
      'CRITICAL FATAL: CORS_ALLOWED_ORIGINS entries must be full HTTP/HTTPS origins.',
    );
  }

  if (!allowedOrigins.length) {
    throw new Error(
      'CRITICAL FATAL: CORS_ALLOWED_ORIGINS must include at least one origin.',
    );
  }
  if (allowedOrigins.includes('*')) {
    throw new Error(
      'CRITICAL FATAL: CORS wildcard origin (*) is not allowed in gateway.',
    );
  }
  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
  });

  app.use(createRateLimitMiddleware());

  app.use(
    [
      '/api/alerts/provider-delivery-callbacks/v1',
      '/api/alerts/meta-webhook',
      '/api/reports/provider-delivery-callbacks/v1',
    ],
    bodyParser.raw({
      type: 'application/json',
      limit: PROVIDER_CALLBACK_MAX_BYTES,
    }),
  );

  const bodyLimit = process.env.API_BODY_LIMIT ?? '20mb';
  app.use(createSdpBodyParser());
  app.use(createMeasurementBatchBodyParser());
  app.use(bodyParser.json({ limit: bodyLimit }));
  app.use(bodyParser.urlencoded({ limit: bodyLimit, extended: true }));
  app.use(createMobileAuthRateLimitMiddleware());

  const appI18n = app.get(AppI18nService);
  app.useGlobalPipes(
    new ValidationPipe({
      transform: false,
      whitelist: false,
      forbidUnknownValues: false,
      exceptionFactory: (errors) => {
        const lang = appI18n.currentLocale();
        return new BadRequestException({
          message: appI18n.t('problem.detail.validationFailed', lang),
          errors: appI18n.formatValidationErrors(errors, lang),
        });
      },
    }),
  );
  app.useGlobalFilters(app.get(ProblemDetailsFilter));
  app.useGlobalInterceptors(new RequestTracingInterceptor());

  const httpAdapter = app.getHttpAdapter().getInstance();
  const metricsToken = getMetricsInternalToken();
  httpAdapter.get(
    '/metrics',
    createProtectedMetricsHandler({
      token: metricsToken,
      contentType: metricsRegistry.contentType,
      renderMetrics: () => metricsRegistry.metrics(),
    }),
  );

  const docsEnabled = process.env.API_DOCS_ENABLED === 'true';
  if (docsEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('VeyViz Hub API')
      .setDescription('HTTP API for the VeyViz platform')
      .setVersion('0.1')
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('docs', app, document);
  }

  const configService = app.get(ConfigService);
  const port =
    parsePositiveInteger(configService.get<string>('API_PORT')) ??
    parsePositiveInteger(process.env.API_PORT) ??
    4000;

  const internalToken = getInternalServiceToken();
  if (!internalToken) {
    throw new Error(
      'CRITICAL: INTERNAL_SERVICE_TOKEN is required for internal service calls.',
    );
  }

  const host =
    configService.get<string>('API_HOST')?.trim() ||
    process.env.API_HOST?.trim() ||
    '0.0.0.0';

  await app.listen(port, host);
  const alertsPath = process.env.ALERTS_WS_PATH ?? '/ws/alerts';
  const routeGroups = (process.env.API_GATEWAY_ROUTE_GROUPS ?? '')
    .split(',')
    .map((group) => group.trim().toLowerCase())
    .filter(Boolean);
  const enableGatewayAlertsWs = process.env.ENABLE_GATEWAY_ALERTS_WS === 'true';
  const enableRealtimeWs =
    enableGatewayAlertsWs &&
    (routeGroups.length === 0 || routeGroups.includes('core'));
  const revocationsResolver = app.get(RevocationsResolverService);

  if (enableRealtimeWs) {
    const permissionsResolver = app.get(PermissionsResolverService);
    const server = app.getHttpServer();
    const wsAllowedOrigins = allowedOrigins.map((origin) =>
      normalizeOrigin(origin),
    );

    const wss = new WebSocketServer({
      server,
      path: alertsPath,
      verifyClient: (info, callback) => {
        if (
          !isAllowedWebSocketOrigin(info.req.headers.origin, wsAllowedOrigins)
        ) {
          Logger.warn(
            `[WS] Connection rejected: invalid origin ${info.req.headers.origin ?? '<empty>'}`,
            'RealtimeWs',
          );
          callback(false, 403, 'Forbidden: origin not allowed');
          return;
        }

        if (hasQueryToken(info.req.url)) {
          Logger.warn(
            `[WS] Connection rejected: credentials were provided in query parameters`,
            'RealtimeWs',
          );
          callback(
            false,
            400,
            'Unauthorized: query token parameters are not allowed',
          );
          return;
        }

        const auth = extractWsAuth(info.req);
        if (!auth) {
          Logger.warn(
            '[WS] Connection rejected: no authentication token',
            'RealtimeWs',
          );
          callback(false, 401, 'Unauthorized: token required');
          return;
        }

        if (auth.kind === 'ticket') {
          void consumeWsTicketForScopes(auth.value, WS_TICKET_SCOPES)
            .then(async (consumed) => {
              if (!consumed) {
                Logger.warn(
                  '[WS] Connection rejected: invalid/expired ticket',
                  'RealtimeWs',
                );
                callback(false, 401, 'Unauthorized: invalid ticket');
                return;
              }
              // Revocation, tenant presence and the pack 06 WI-1 suspension check, in one tested
              // function. `/ws/alerts` is a raw `ws` upgrade and never passes through `OidcGuard`,
              // so none of it is inherited — and while these three lived inline here, nothing could
              // test them and the suspension check was simply missing.
              const authorized = await authorizeWsTicket(consumed, (t, s, j) =>
                revocationsResolver.isRevoked(t, s, j),
              );
              if (!authorized.ok) {
                Logger.warn(
                  `[WS] Connection rejected: ${authorized.reason}`,
                  'RealtimeWs',
                );
                callback(
                  false,
                  authorized.code,
                  `Unauthorized: ${authorized.reason}`,
                );
                return;
              }
              const consumedTenantId = authorized.tenantId;
              const principalIds = Array.from(
                new Set(
                  [consumed.sub, ...(consumed.principalIds ?? [])]
                    .map((id) => id.trim())
                    .filter(Boolean),
                ),
              );
              const cameraPermissions: (keyof NonNullable<
                TenantWebSocket['permissionCameraIds']
              >)[] =
                consumed.scope === 'dashboard'
                  ? ['alerts.alerts.read', 'dashboard.events.read']
                  : consumed.scope === 'analytics'
                    ? ['analytics.perimeters.read']
                  : consumed.scope === 'alerts'
                    ? ['alerts.alerts.read']
                    : consumed.scope === 'lnpr'
                      ? ['analytics.lnpr.read']
                      : [];
              const permissionCameraIds: TenantWebSocket['permissionCameraIds'] =
                {};
              for (const permission of cameraPermissions) {
                permissionCameraIds[permission] = new Set(
                  await permissionsResolver.resolveAllowedCameraIds(
                    consumedTenantId,
                    'user',
                    principalIds,
                    permission,
                    consumed.sourceIp,
                  ),
                );
              }
              const upgradeReq = info.req as AuthenticatedUpgradeRequest;
              upgradeReq.__permissionCameraIds = permissionCameraIds;
              upgradeReq.__tenantId = consumedTenantId;
              upgradeReq.__sessionSid = consumed.sid;
              upgradeReq.__sessionJti = consumed.jti;
              upgradeReq.__ticketExpiresAt = consumed.expiresAt;
              upgradeReq.__ticketScope = consumed.scope;
              upgradeReq.__principalSub = consumed.sub;
              upgradeReq.__principalIds = consumed.principalIds;
              upgradeReq.__sourceIp = consumed.sourceIp;
              Logger.log(
                `[WS] Authenticated connection via ${consumed.scope} ticket for tenant: ${consumedTenantId}`,
                'RealtimeWs',
              );
              callback(true);
            })
            .catch(() => {
              Logger.warn(
                '[WS] Connection rejected: ticket verification failed',
                'RealtimeWs',
              );
              callback(false, 401, 'Unauthorized: invalid ticket');
            });
          return;
        }

        Logger.warn(
          '[WS] Connection rejected: bearer auth is disabled; ticket auth is required',
          'RealtimeWs',
        );
        callback(false, 401, 'Unauthorized: ticket required');
      },
    });

    wss.on('connection', (ws: TenantWebSocket, req: IncomingMessage) => {
      const upgradeReq = req as AuthenticatedUpgradeRequest;
      const websocketTenantId = upgradeReq.__tenantId?.trim() ?? '';
      if (!websocketTenantId) {
        Logger.warn(
          '[WS] Closing authenticated socket without tenant context',
          'RealtimeWs',
        );
        ws.close(1008, 'tenant required');
        return;
      }
      ws.tenantId = websocketTenantId;
      ws.sessionSid = upgradeReq.__sessionSid;
      ws.sessionJti = upgradeReq.__sessionJti;
      ws.ticketScope = upgradeReq.__ticketScope;
      ws.principalSub = upgradeReq.__principalSub;
      ws.principalIds = new Set([
        ws.principalSub ?? '',
        ...(upgradeReq.__principalIds ?? []),
      ]);
      ws.permissionCameraIds = upgradeReq.__permissionCameraIds;
      ws.isAuthenticated = true;
      const ticketExpiresAt = upgradeReq.__ticketExpiresAt;
      if (ws.ticketScope === 'dashboard-stats') {
        if (!ws.principalSub || !ticketExpiresAt) {
          ws.close(1008, 'principal required');
          return;
        }
        app.get(DashboardStatsSubscriptions).attach(ws, {
          tenantId: websocketTenantId,
          sub: ws.principalSub,
          principalIds: upgradeReq.__principalIds ?? [],
          sid: upgradeReq.__sessionSid,
          jti: upgradeReq.__sessionJti,
          expiresAt: ticketExpiresAt,
          sourceIp: upgradeReq.__sourceIp,
        });
      }

      let awaitingPong = false;
      ws.on('pong', () => {
        awaitingPong = false;
      });
      // Send an alerts ping before the staging edge's 30-second idle timeout.
      const keepaliveMs = ws.ticketScope === 'alerts' ? 15_000 : 30_000;
      const keepalive = setInterval(() => {
        if (ws.readyState === ws.OPEN) {
          if (ws.ticketScope === 'dashboard-stats' && awaitingPong) {
            ws.terminate();
            return;
          }
          awaitingPong = true;
          ws.ping();
        } else {
          clearInterval(keepalive);
        }
      }, keepaliveMs);
      // The shared bound, not a fourth copy. This used to be inline here and NOWHERE ELSE, so the
      // same ticket mechanism held `/signaling/events`, signalling's `/ws/alerts`, `/ws/sd` and
      // `/ws/state` open until the client chose to disconnect. It also used to skip the timer
      // entirely when the ticket carried no readable expiry; the shared helper closes instead.
      closeSocketWhenTicketExpires(ws, ticketExpiresAt);

      ws.on('close', () => {
        clearInterval(keepalive);
      });
    });

    app.get(RealtimeWsService).setServer(wss);
  } else {
    Logger.log(
      `[api-gateway] Realtime WS disabled (ENABLE_GATEWAY_ALERTS_WS=${String(enableGatewayAlertsWs)}; route groups: ${routeGroups.join(',') || 'n/a'})`,
    );
  }

  const url = await app.getUrl();
  Logger.log(`API running at ${url}`);
  if (docsEnabled) {
    Logger.log(`Swagger docs available at ${url}/docs`);
  } else {
    Logger.log('Swagger docs disabled (API_DOCS_ENABLED=false)');
  }
  Logger.log(
    `[api-gateway] startup: route groups: ${process.env.API_GATEWAY_ROUTE_GROUPS}; instance: ${process.env.GATEWAY_INSTANCE_ID ?? 'default'}`,
  );
  Logger.log(
    `[api-gateway] listening on http://localhost:${port}  |  WS alerts: ${alertsPath}`,
  );
}

function getInternalServiceToken(): string {
  const canonical = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!canonical) {
    throw new Error(
      'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
    );
  }
  return canonical;
}

function getMetricsInternalToken(): string {
  const metricsToken = process.env.METRICS_INTERNAL_TOKEN?.trim() || '';
  if (!metricsToken) {
    throw new Error('METRICS_INTERNAL_TOKEN is required for /metrics access.');
  }
  if (isWeakSecret(metricsToken)) {
    throw new Error(
      'METRICS_INTERNAL_TOKEN appears to be a placeholder/default-like value.',
    );
  }
  return metricsToken;
}

function isWeakSecret(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return true;
  const weakPatterns = [
    '__replace',
    'replace_with',
    'set_at_',
    'change-me',
    'local-dev',
    'example',
    'token-for-',
  ];
  return weakPatterns.some((pattern) => normalized.includes(pattern));
}

function parsePositiveInteger(value?: string | null): number | undefined {
  if (!value) {
    return undefined;
  }
  const parsed = Number(value.trim());
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return undefined;
  }
  return parsed;
}

function normalizeOrigin(origin: string | undefined): string {
  return origin?.trim().replace(/\/$/, '').toLowerCase() ?? '';
}

function isAllowedWebSocketOrigin(
  origin: string | undefined,
  allowedOrigins: string[],
): boolean {
  if (!origin) {
    return false;
  }
  const normalized = normalizeOrigin(origin);
  return allowedOrigins.includes(normalized);
}

function extractBearerToken(req: IncomingMessage): string | null {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) return null;
  return auth.slice(7);
}

type WsAuth =
  | { kind: 'bearer'; value: string }
  | { kind: 'ticket'; value: string };

function extractWsProtocolToken(req: IncomingMessage): string | null {
  const protocolHeader = req.headers['sec-websocket-protocol'];
  if (!protocolHeader) return null;

  const protocol = Array.isArray(protocolHeader)
    ? protocolHeader[0]
    : protocolHeader;
  if (!protocol) return null;

  return protocol.split(',')[0]?.trim() ?? null;
}

function extractWsAuth(req: IncomingMessage): WsAuth | null {
  const bearer = extractBearerToken(req);
  if (bearer) return { kind: 'bearer', value: bearer };

  const protocol = extractWsProtocolToken(req);
  if (!protocol) return null;

  const normalized = protocol.trim();
  if (normalized.toLowerCase().startsWith('ticket.')) {
    const value = normalized.slice(7).trim();
    return value ? { kind: 'ticket', value } : null;
  }
  if (normalized.toLowerCase().startsWith('bearer.')) {
    const value = normalized.slice(7).trim();
    return value ? { kind: 'bearer', value } : null;
  }

  return null;
}

function hasQueryToken(url: string | undefined): boolean {
  if (!url || !url.includes('?')) {
    return false;
  }

  const forbiddenKeys = new Set([
    'access_token',
    'id_token',
    'token',
    'ticket',
    'jwt',
    'authorization',
    'assertion',
    'bearer',
  ]);

  try {
    const parsed = new URL(url, 'http://localhost');
    for (const [key] of parsed.searchParams) {
      if (forbiddenKeys.has(key.toLowerCase())) {
        return true;
      }
    }
  } catch {
    return true;
  }
  return false;
}

function hydrateFileBackedEnv(keys: string[]) {
  for (const key of keys) {
    if (process.env[key]?.trim()) continue;
    const filePath = process.env[`${key}_FILE`]?.trim();
    if (!filePath) continue;
    const value = readFileSync(filePath, 'utf8').trim();
    if (value) {
      process.env[key] = value;
    }
  }
}

bootstrap();
