import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isExplicitOnlyPermission } from '@veyviz/shared/dist/domain/explicit-permission-policy';
import { PERMISSIONS_KEY } from './permissions.decorator';
import { tenantCapabilityAccess } from './tenant-capability-access';
import type { RequestUser } from './types';
import {
  PermissionsResolverService,
  type AuthorizationCacheIdentity,
  type PermissionResolveContext,
} from './permissions-resolver.service';
import {
  expandPermissionAliases,
  hasDirectPermission,
} from './permission-aliases';
import {
  getRequestAuditMetadata,
  readRequestPath,
  resolveRequestSourceIp,
} from '../common/request-audit';

type RequestHeaders = Record<string, string | string[] | undefined>;
type PermissionRequest = {
  user?: RequestUser;
  path?: unknown;
  url?: string;
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
  headers?: RequestHeaders;
  socket?: { remoteAddress?: string };
  ip?: string;
  method?: string;
};

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly resolver: PermissionsResolverService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requestedPermissions = this.reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requestedPermissions?.length) {
      return true;
    }

    const req = context.switchToHttp().getRequest<PermissionRequest>();
    if (!req.user) {
      throw new UnauthorizedException('missing user');
    }

    const isAdmin = req.user.roles?.includes('admin') ?? false;
    const tenantId = req.user.tenantId;
    const principalType = req.user.principalType ?? 'user';
    const permissionContext = this.extractPermissionResolveContext(req);
    // Empty string when the path is unclassifiable, and that is already the safe direction here:
    // nothing below *grants* on an unmatched path. `path` only ever enables the scoped-binding
    // fallback, the IAM bootstrap allowance and the 'admin' cache label, so failing to classify
    // can only refuse, never admit. Reading `req.url` did the same thing by accident on an
    // absolute-form request line — correct outcome, wrong reason, and it took the fallback and the
    // bootstrap allowance out on legitimate proxy-form traffic.
    const path = readRequestPath(req) ?? '';
    const requestAudit = getRequestAuditMetadata(req);
    // A status/rename update can reactivate an existing role without sending permissionIds.
    const currentGrantRequired = requestedPermissions.some(isExplicitOnlyPermission) ||
      requestedPermissions.includes('iam.roles.write') || requestedPermissions.includes('iam.bindings.grant');
    const userAgent = requestAudit.userAgent;
    const auditSourceIp = permissionContext?.sourceIp ?? requestAudit.sourceIp;
    const available = new Set(await tenantCapabilityAccess.filterPermissions(tenantId, principalType, requestedPermissions));
    const required = requestedPermissions.filter(permission => available.has(permission));
    if (!required.length) {
      void this.resolver.recordPolicyDecision({
        tenantId,
        actorId: req.user.sub,
        action: 'iam.permission.enforce',
        decision: 'deny',
        reason: 'tenant_feature_disabled',
        context: { required: requestedPermissions, context: permissionContext, method: requestAudit.method, path },
        requestId: requestAudit.requestId,
        sourceIp: auditSourceIp,
        userAgent,
      });
      throw new ForbiddenException('Workspace feature is not enabled');
    }
    let cacheIdentity = this.authorizationCacheIdentity(
      req.user,
      requestAudit.method,
      path,
    );
    if (currentGrantRequired && cacheIdentity) cacheIdentity = { ...cacheIdentity, operation: 'mutation' };

    if (isAdmin && !currentGrantRequired && this.allowAdminPermissionBypass()) {
      void this.resolver.recordPolicyDecision({
        tenantId,
        actorId: req.user.sub,
        action: 'iam.permission.enforce',
        decision: 'allow',
        reason: 'admin_permission_bypass',
        context: {
          required,
          context: permissionContext,
          method: requestAudit.method,
          path,
          requestTarget: requestAudit.requestTarget,
        },
        requestId: requestAudit.requestId,
        sourceIp: auditSourceIp,
        userAgent,
      });
      return true;
    }

    const tokenPermissions = currentGrantRequired ? [] : (req.user.permissions ?? []).filter(permission => !isExplicitOnlyPermission(permission));
    const principalIds = new Set(
      [req.user.sub, ...(req.user.principalIds ?? [])]
        .map((item) => item?.trim())
        .filter((item): item is string => Boolean(item)),
    );
    const boundPermissionSets = await Promise.all(
      [...principalIds].map((principalId) =>
        this.resolver.resolvePermissions(
          tenantId,
          principalType,
          principalId,
          permissionContext,
          requestAudit.requestId,
          ...(cacheIdentity ? ([cacheIdentity] as const) : []),
        ),
      ),
    );
    const boundPermissions = boundPermissionSets.flat();
    const directPermissions = [...tokenPermissions, ...boundPermissions];
    const userPermissions = expandPermissionAliases(directPermissions);
    const hasAnyIamPermission = [...userPermissions].some((permission) =>
      permission.startsWith('iam.'),
    );
    const matchedPermission = required.find((permission) =>
      userPermissions.has(permission),
    );
    const hasRequiredPermission = Boolean(matchedPermission);
    let allowedByAnyScopedBinding = false;
    // This prefilter only reaches the owner-backed read handlers; they resolve current camera scope.
    const supervisionScopedPrefilter = context.getClass()?.name === 'SupervisionConfigurationController' &&
      requestAudit.method === 'POST' && required.length === 1 && required[0] === 'topology.supervision.read' &&
      ((path === '/api/topology/supervision-configurations/list' && context.getHandler()?.name === 'list') ||
       (path === '/api/topology/supervision-configurations/read' && context.getHandler()?.name === 'read'));
    const visitScopedPrefilter = context.getClass()?.name === 'OperationsLedgerController' && required.length === 1 && (
      (requestAudit.method === 'GET' && path === '/api/operations-ledger/visits/choices' &&
        context.getHandler()?.name === 'listVisitChoices' && required[0] === 'operations.ledger_visits.read') ||
      (requestAudit.method === 'GET' && path === '/api/operations-ledger/visits' &&
        context.getHandler()?.name === 'listVisits' && required[0] === 'operations.ledger_visits.read') ||
      (requestAudit.method === 'POST' && path === '/api/operations-ledger/visits' &&
        context.getHandler()?.name === 'createVisit' && required[0] === 'operations.ledger_visits.write') ||
      (requestAudit.method === 'POST' && path === '/api/operations-ledger/visits/actions' &&
        context.getHandler()?.name === 'transitionVisit' && required[0] === 'operations.ledger_visits.write')
    );
    if (
      !hasRequiredPermission &&
      (visitScopedPrefilter || supervisionScopedPrefilter || (!permissionContext?.siteId &&
      !permissionContext?.zoneId &&
      !permissionContext?.cameraId)) &&
      !permissionContext?.zoneCreation &&
      !this.requiresResolvedScopedPermission(path) &&
      (!this.responsePolicyRoutePermission(path, requestAudit.method) ||
        (required.length === 1 && required[0] === this.responsePolicyRoutePermission(path, requestAudit.method))) &&
      (supervisionScopedPrefilter || this.isScopeAwareRoute(path, requestAudit.method)) &&
      principalIds.size > 0
    ) {
      const sourceIp = permissionContext?.sourceIp;
      const checks = await Promise.all(
        [...principalIds].map((principalId) =>
          this.resolver.hasAnyScopedPermission(
            tenantId,
            principalType,
            principalId,
            required,
            sourceIp,
            requestAudit.requestId,
            ...(cacheIdentity ? ([cacheIdentity] as const) : []),
          ),
        ),
      );
      allowedByAnyScopedBinding = checks.some(Boolean);
    }
    const allowedByIamBootstrap =
      isAdmin &&
      !currentGrantRequired &&
      this.allowAdminIamBootstrap() &&
      this.isIamRoute(path) &&
      required.every((permission) => permission.startsWith('iam.')) &&
      !hasAnyIamPermission;
    const allowed =
      hasRequiredPermission ||
      allowedByAnyScopedBinding ||
      allowedByIamBootstrap;

    const aliasUsed =
      hasRequiredPermission &&
      !hasDirectPermission(directPermissions, matchedPermission as string);
    void this.resolver.recordPolicyDecision({
      tenantId,
      actorId: req.user.sub,
      action: 'iam.permission.enforce',
      decision: allowed ? 'allow' : 'deny',
      reason: allowed
        ? allowedByIamBootstrap
          ? 'admin_iam_bootstrap_without_permissions'
          : allowedByAnyScopedBinding
            ? 'scope_filtered_route_permission_match'
            : aliasUsed
              ? 'legacy_permission_alias_used'
              : undefined
        : 'missing_required_permission',
      context: {
        required,
        matchedPermission,
        allowedByAnyScopedBinding,
        allowedByIamBootstrap,
        principalIds: [...principalIds],
        principalType,
        context: permissionContext,
        method: requestAudit.method,
        path,
        // Undefined unless the request line disagreed with the routed path, i.e. an absolute-form
        // probe. `path` above stays the routed value so the record still answers "which route".
        requestTarget: requestAudit.requestTarget,
        tokenPermissionCount: tokenPermissions.length,
        bindingPermissionCount: boundPermissions.length,
        hasAnyIamPermission,
      },
      requestId: requestAudit.requestId,
      sourceIp: auditSourceIp,
      userAgent,
    });

    if (!allowed) {
      throw new ForbiddenException('insufficient permission');
    }

    return true;
  }

  private authorizationCacheIdentity(
    user: RequestUser,
    method: string | undefined,
    path: string,
  ): AuthorizationCacheIdentity | undefined {
    const normalizedMethod = method?.toUpperCase();
    const operation: AuthorizationCacheIdentity['operation'] = this.isIamRoute(
      path,
    )
      ? 'admin'
      : normalizedMethod === 'GET' || normalizedMethod === 'HEAD'
        ? 'read'
        : 'mutation';
    const sessionKind = user.sid?.trim()
      ? 'sid'
      : user.jti?.trim()
        ? 'jti'
        : undefined;
    const sessionId =
      sessionKind === 'sid' ? user.sid?.trim() : user.jti?.trim();
    const raw = user.raw as Record<string, unknown>;
    const sessionVersion = [raw.session_version, raw.auth_time, raw.iat].find(
      (value): value is number =>
        Number.isSafeInteger(value) && (value as number) >= 0,
    );
    if (!sessionId || !sessionKind || sessionVersion === undefined) {
      return undefined;
    }
    return {
      operation,
      sessionId,
      sessionKind,
      sessionVersion,
    };
  }

  private allowAdminPermissionBypass(): boolean {
    return process.env.IAM_ADMIN_PERMISSION_BYPASS === 'true';
  }

  private allowAdminIamBootstrap(): boolean {
    return process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP === 'true';
  }

  private isIamRoute(path: string): boolean {
    return path === '/api/iam' || path.startsWith('/api/iam/');
  }

  private isAiRuleCriteriaRoute(path: string): boolean {
    return (
      path.startsWith('/api/topology/cameras/') &&
      path.includes('/ai-rule-criteria')
    );
  }

  private isTopologyCameraCalibrationRoute(path: string): boolean {
    return (
      path.startsWith('/api/topology/cameras/') &&
      (path.includes('/calibration') || path.includes('/calibration-frame'))
    );
  }

  private isServiceClientTopologyCallbackRoute(path: string): boolean {
    return path === '/api/topology/calibration-readiness';
  }

  private requiresResolvedScopedPermission(path: string): boolean {
    return (
      this.isAiRuleCriteriaRoute(path) ||
      this.isTopologyCameraCalibrationRoute(path) ||
      this.isServiceClientTopologyCallbackRoute(path)
    );
  }

  private isScopeAwareRoute(path: string, method?: string): boolean {
    const requestedMethod = (method ?? 'GET').toUpperCase();
    const normalizedMethod = requestedMethod === 'HEAD' ? 'GET' : requestedMethod;
    if (this.isOpaqueOwnerCheckedRoute(path, normalizedMethod)) return true;
    const isMobileOwnerRoute =
      path.startsWith('/api/mobile/v1/') &&
      !path.startsWith('/api/mobile/v1/auth/');
    if (normalizedMethod === 'GET') {
      return (
        isMobileOwnerRoute ||
        path === '/api/agents' ||
        path === '/api/sites' ||
        path === '/api/zones' ||
        path === '/api/cameras' ||
        path === '/api/cameras/registry' ||
        path === '/api/live/cameras' ||
        path === '/api/live/stream-access' ||
        path === '/api/live/rtsp-access' ||
        path === '/api/live/hd-status' ||
        this.isAiRuleCriteriaRoute(path) ||
        this.isTopologyCameraCalibrationRoute(path) ||
        path === '/api/dashboard/snapshot' ||
        path === '/api/dashboard/history' ||
        path === '/api/dashboard/events' ||
        path === '/api/alerts' ||
        path === '/api/alerts/stats' ||
        path === '/api/alerts/taxonomy' ||
        path === '/api/alerts/facets' ||
        path === '/api/alerts/preferences' ||
        /^\/api\/alerts\/incidents\/[^/]+$/.test(path) ||
        /^\/api\/alerts\/incidents\/[^/]+\/deliveries$/.test(path) ||
        /^\/api\/alerts\/[^/]+\/deliveries$/.test(path) ||
        /^\/api\/media\/alerts\/[^/]+\/(?:preview|download|clip)$/.test(path) ||
        /^\/api\/media\/recordings\/[^/]+\/(?:clip|thumbnail)$/.test(path) ||
        path === '/api/recording-catalog' ||
        path.startsWith('/api/recording-catalog/') ||
        path === '/api/recordings' ||
        path.startsWith('/api/recordings/') ||
        path === '/api/forensics/searches' ||
        path.startsWith('/api/forensics/searches/') ||
        /^\/api\/media\/forensics\/[^/]+\/evidence$/.test(path) ||
        path === '/api/operations-ledger' ||
        path.startsWith('/api/operations-ledger/') ||
        path === '/api/lpr/lnpr-events' ||
        path === '/api/lpr/lnpr-stats' ||
        path === '/api/lpr/visit-sessions' ||
        path === '/api/lpr/visit-summary' ||
        /^\/api\/lpr\/visit-sessions\/[^/]+$/.test(path) ||
        path.startsWith('/api/analytics/')
      );
    }

    if (
      normalizedMethod === 'POST' &&
      (isMobileOwnerRoute ||
        path === '/api/ws/ticket' ||
        /^\/api\/lpr\/visit-sessions\/[^/]+\/(?:decision|visitor-log|authority-flag)$/.test(path) ||
        path === '/api/forensics/searches' ||
        path.startsWith('/api/operations-ledger/') ||
        path === '/api/live/hd' ||
        this.isAiRuleCriteriaRoute(path) ||
        this.isTopologyCameraCalibrationRoute(path) ||
        this.isServiceClientTopologyCallbackRoute(path) ||
        path === '/api/live/hd-leases' ||
        path === '/api/live/connector-access' ||
        path === '/api/live/ai-sessions' ||
        path === '/api/live/sd-demand-leases' ||
        path === '/api/live/sd-h264-leases' ||
        path === '/api/live/ptz')
    ) {
      return true;
    }

    if (normalizedMethod === 'PATCH' && path === '/api/alerts/preferences') return true;

    // Live owners resolve the lease/path and recheck the caller's camera access.
    if (
      (normalizedMethod === 'PATCH' || normalizedMethod === 'DELETE') &&
      (/^\/api\/mobile\/v1\/live\/(?:sd-demand-leases|compatibility-leases)\/[A-Za-z0-9_-]{1,160}$/.test(path) ||
        path.startsWith('/api/mobile/v1/live/whep/'))
    ) {
      return true;
    }

    return (
      (normalizedMethod === 'PATCH' ||
        normalizedMethod === 'PUT' ||
        normalizedMethod === 'DELETE') &&
      (path.startsWith('/api/operations-ledger/') ||
        path.startsWith('/api/live/hd-leases/') ||
        path.startsWith('/api/live/ai-sessions/') ||
        path.startsWith('/api/live/sd-demand-leases/') ||
        path.startsWith('/api/live/sd-h264-leases/') ||
        this.isTopologyCameraCalibrationRoute(path))
    );
  }

  private extractPermissionResolveContext(
    req: PermissionRequest,
  ): PermissionResolveContext | undefined {
    // Same routed-path rule. This one is NOT merely a refusal risk: an absolute-form request line
    // made `/api/topology/cameras/` miss, which skipped the camera-scope mismatch check below —
    // a body `cameraId` disagreeing with the one in the path stopped being a 403.
    const path = readRequestPath(req) ?? '';
    if (path.replace(/\/$/, '') === '/api/ticketing/command-tower/v3/ticket-actions' && req.method === 'POST') {
      const siteId = this.firstNonEmptyString(req.query?.siteId);
      const cameraId = this.firstNonEmptyString(req.query?.registryId);
      if (!siteId || !cameraId || req.query?.siteId !== siteId || req.query?.registryId !== cameraId) {
        throw new ForbiddenException('ticket action scope unavailable');
      }
      return { siteId, cameraId, sourceIp: this.resolveSourceIp(req) };
    }
    if (path.replace(/\/$/, '') === '/api/zones' && req.method === 'POST') {
      const floorId = this.firstNonEmptyString(req.body?.floorId);
      if (!floorId) throw new ForbiddenException('zone parent floor is required');
      const source = this.asObject(req.body?.source);
      for (const selectors of [req.query, req.body, source, this.asObject(req.body?.context)]) {
        if (selectors && ['siteId', 'zoneId', 'cameraId'].some((key) => selectors[key] !== undefined))
          throw new ForbiddenException('zone parent scope mismatch');
        if (selectors?.floorId !== undefined &&
            (typeof selectors.floorId !== 'string' || selectors.floorId.trim() !== floorId))
          throw new ForbiddenException('zone parent scope mismatch');
      }
      return { zoneCreation: { floorId }, sourceIp: this.resolveSourceIp(req) };
    }
    if (this.isOpaqueOwnerCheckedRoute(path, req.method)) {
      // Only the owner can resolve these IDs; caller selectors are not authority.
      const sourceIp = this.resolveSourceIp(req);
      return sourceIp ? { sourceIp } : undefined;
    }
    if (
      path.replace(/\/$/, '').toLowerCase() === '/api/cameras/register' &&
      req.method === 'POST'
    ) {
      // Resolve exactly the ID and parent graph consumed by the owner upsert.
      // A new target can be authorized through its existing parent site; an
      // existing target must still pass the owner's current-camera validation.
      const agentId = this.firstNonEmptyString(req.body?.agentId);
      const cameraRef = this.firstNonEmptyString(req.body?.cameraId);
      const siteId = this.firstNonEmptyString(req.body?.siteId);
      if (!agentId || !cameraRef || !siteId)
        throw new ForbiddenException('camera registration parent scope is required');
      const cameraId = this.firstNonEmptyString(req.body?.id) ??
        `${agentId}-${cameraRef}`.replace(/\s+/g, '');
      const zoneId = this.firstNonEmptyString(req.body?.zoneId);
      const sourceIp = this.resolveSourceIp(req);
      return { siteId, zoneId, cameraId, sourceIp, cameraRegistration: { agentId } };
    }
    if (this.isTenantWideWatchlistRoute(path)) {
      // Watchlist owner routes are tenant-wide. Ignore site selectors here so a
      // site-scoped binding cannot turn a tenant-wide response into an allow.
      const sourceIp = this.resolveSourceIp(req);
      return sourceIp ? { sourceIp } : undefined;
    }
    if (this.isTenantWideReportRoute(path, req.method)) {
      const sourceIp = this.resolveSourceIp(req);
      return sourceIp ? { sourceIp } : undefined;
    }
    const reportSelector = this.reportSiteSelector(path, req.method);
    if (reportSelector) {
      const body = this.asObject(req.body);
      const query = this.asObject(req.query);
      const context = this.asObject(body?.context);
      const canonicalSelector =
        reportSelector === 'query' ? query?.site : body?.site;
      // Only the selector consumed by the handler can create site scope. An absent
      // selector or the explicit `all` value remains tenant-wide even if an ignored
      // siteId points at a site the caller can access.
      if (canonicalSelector === undefined) {
        const sourceIp = this.resolveSourceIp(req);
        return sourceIp ? { sourceIp } : undefined;
      }
      if (typeof canonicalSelector !== 'string' || !canonicalSelector.trim()) {
        throw new ForbiddenException('report site scope mismatch');
      }
      const siteId = canonicalSelector.trim();
      if (siteId.toLowerCase() === 'all') {
        const sourceIp = this.resolveSourceIp(req);
        return sourceIp ? { sourceIp } : undefined;
      }

      const competingSiteIds =
        reportSelector === 'query'
          ? [query?.siteId]
          : [body?.siteId, context?.siteId, query?.siteId];
      for (const selector of competingSiteIds) {
        if (selector === undefined) continue;
        if (
          typeof selector !== 'string' ||
          !selector.trim() ||
          selector.trim() !== siteId
        ) {
          throw new ForbiddenException('report site scope mismatch');
        }
      }
      const sourceIp = this.resolveSourceIp(req);
      return { siteId, sourceIp };
    }
    const isSiteTarget = /^\/api\/sites\/[^/]+\/?$/i.test(path);
    if (
      isSiteTarget ||
      (path.replace(/\/$/, '').toLowerCase() === '/api/sites' &&
        req.method === 'POST')
    ) {
      const siteId = this.firstNonEmptyString(
        isSiteTarget ? req.params?.id : req.body?.id,
      );
      const source = this.asObject(req.body?.source);
      // Authorize the same target that the controller sends to Topology. Alternate
      // selectors must never replace the path id (or the POST body's id).
      for (const selector of [
        req.query?.id,
        req.query?.siteId,
        req.body?.id,
        req.body?.siteId,
        source?.siteId,
      ]) {
        if (
          selector !== undefined &&
          (typeof selector !== 'string' ||
            !siteId ||
            selector.trim() !== siteId)
        ) {
          throw new ForbiddenException('site scope mismatch');
        }
      }
      if (isSiteTarget && !siteId)
        throw new ForbiddenException('site target is required');
      const sourceIp = this.resolveSourceIp(req);
      return siteId || sourceIp ? {
        siteId, sourceIp,
        ...(!isSiteTarget && req.method === 'POST' ? { siteUpsert: true as const } : {}),
      } : undefined;
    }
    const topologyPathCameraId = path.startsWith('/api/topology/cameras/')
      ? (this.firstNonEmptyString(req.params?.registryId) ??
        this.cameraIdFromTopologyCameraPath(path))
      : undefined;
    const bodyCameraId = this.firstNonEmptyString(
      req.body?.cameraId,
      req.body?.camId,
      req.body?.registryId,
    );
    if (
      topologyPathCameraId &&
      bodyCameraId &&
      bodyCameraId !== topologyPathCameraId
    ) {
      throw new ForbiddenException('camera scope mismatch');
    }
    const siteId =
      this.firstNonEmptyString(
        req.params?.siteId,
        req.query?.siteId,
        req.body?.siteId,
      ) ??
      (path.startsWith('/api/sites/')
        ? this.firstNonEmptyString(req.params?.id)
        : undefined);
    const zoneId =
      this.firstNonEmptyString(
        req.params?.zoneId,
        req.query?.zoneId,
        req.body?.zoneId,
      ) ??
      (path.startsWith('/api/zones/')
        ? this.firstNonEmptyString(req.params?.id)
        : undefined);
    const cameraId =
      topologyPathCameraId ??
      this.firstNonEmptyString(
        req.params?.cameraId,
        req.query?.cameraId,
        bodyCameraId,
      ) ??
      (path.startsWith('/api/cameras/')
        ? this.firstNonEmptyString(req.params?.id)
        : undefined);
    const source = this.asObject(req.body?.source);
    const sourceSiteId = this.firstNonEmptyString(source?.siteId);
    const sourceZoneId = this.firstNonEmptyString(source?.zoneId);
    const sourceCameraId = this.firstNonEmptyString(source?.cameraId);
    const resolvedSiteId = siteId ?? sourceSiteId;
    const resolvedZoneId = zoneId ?? sourceZoneId;
    const resolvedCameraId = cameraId ?? sourceCameraId;

    const sourceIp = this.resolveSourceIp(req);
    if (!resolvedSiteId && !resolvedZoneId && !resolvedCameraId && !sourceIp)
      return undefined;
    return {
      siteId: resolvedSiteId,
      zoneId: resolvedZoneId,
      cameraId: resolvedCameraId,
      sourceIp,
    };
  }

  private isTenantWideWatchlistRoute(path: string): boolean {
    const normalized = path.replace(/\/$/, '').toLowerCase();
    return (
      normalized === '/api/watchlist' ||
      normalized.startsWith('/api/watchlist/')
    );
  }

  private responsePolicyRoutePermission(path: string, method?: string): string | undefined {
    const normalized = path.replace(/\/$/, '');
    const verb = method?.toUpperCase();
    const root = '/api/alerts/response-policies';
    const item = /^\/api\/alerts\/response-policies\/[^/]+$/;
    if (verb === 'POST' && normalized === root + '/producer-time/read') return 'alerts.response_policies.configure';
    if ((verb === 'GET' && (normalized === root || item.test(normalized))) ||
        (verb === 'POST' && (normalized === root + '/preview' || normalized === root + '/read' || normalized === root + '/catalog' || normalized === root + '/cameras'))) return 'alerts.response_policies.read';
    if ((verb === 'POST' && (normalized === root || /^\/api\/alerts\/response-policies\/[^/]+\/withdraw$/.test(normalized))) ||
        (verb === 'PUT' && item.test(normalized))) return 'alerts.response_policies.configure';
    return undefined;
  }

  private isOpaqueOwnerCheckedRoute(path: string, method?: string): boolean {
    const normalized = path.replace(/\/$/, '');
    const verb = method?.toUpperCase();
    if (this.responsePolicyRoutePermission(normalized, verb)) return true;
    if (verb === 'POST') return (
      /^\/api\/forensics\/searches\/[^/]+\/(?:cancel|retry)$/.test(normalized) ||
      /^\/api\/reports\/[^/]+\/artifact\/refresh$/.test(normalized) ||
      /^\/api\/recordings\/[^/]+\/exports$/.test(normalized) ||
      /^\/api\/recordings\/historical\/(?:capability|sessions|control)$/.test(normalized)
    );
    if (verb === 'PUT' && /^\/api\/recordings\/cameras\/[^/]+\/retention$/.test(normalized)) return true;
    if (verb === 'DELETE') return /^\/api\/recordings\/[^/]+$/.test(normalized);
    return (verb === 'GET' || verb === 'HEAD') && (
      /^\/api\/ticketing\/command-tower\/v3\/(?:site-tickets|site-summary|ticket)$/.test(normalized) ||
      /^\/api\/recordings\/exports\/[^/]+(?:\/content)?$/.test(normalized) ||
      /^\/api\/media\/lpr\/(?:visits|recognitions)\/[^/]+\/snapshot$/.test(normalized) ||
      normalized === '/api/reports/history' ||
      /^\/api\/reports\/[^/]+\/artifact$/.test(normalized)
    );
  }

  private reportSiteSelector(
    path: string,
    method?: string,
  ): 'body' | 'query' | undefined {
    const normalizedPath = path.replace(/\/$/, '').toLowerCase();
    const normalizedMethod = method?.toUpperCase();
    if (normalizedPath === '/api/reports/run') {
      return normalizedMethod === 'POST' ? 'body' : undefined;
    }
    if (
      normalizedPath === '/api/reports/upload' ||
      normalizedPath === '/api/reports/summary'
    ) {
      return normalizedMethod === 'POST' ? 'body' : undefined;
    }
    if (
      normalizedPath === '/api/reports/template-data' ||
      normalizedPath === '/api/reports/template-html'
    ) {
      if (normalizedMethod === 'GET') return 'query';
      if (normalizedMethod === 'POST') return 'body';
    }
    return undefined;
  }

  private isTenantWideReportRoute(path: string, method?: string): boolean {
    const normalizedPath = path.replace(/\/$/, '').toLowerCase();
    const normalizedMethod = method?.toUpperCase();
    if (normalizedPath === '/api/reports/recipients') {
      return normalizedMethod === 'GET' || normalizedMethod === 'PUT';
    }
    return (
      /^\/api\/reports\/[^/]+\/deliveries(?:\/retry)?$/.test(normalizedPath) &&
      (normalizedMethod === 'GET' || normalizedMethod === 'POST')
    );
  }

  private resolveSourceIp(req: PermissionRequest): string | undefined {
    return resolveRequestSourceIp(req, 'auth');
  }

  private cameraIdFromTopologyCameraPath(path: string): string | undefined {
    const segments = path.split('/').filter(Boolean);
    if (
      segments[0] === 'api' &&
      segments[1] === 'topology' &&
      segments[2] === 'cameras'
    ) {
      return this.firstNonEmptyString(segments[3]);
    }
    return undefined;
  }

  private firstNonEmptyString(...values: unknown[]): string | undefined {
    for (const value of values) {
      if (typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }
    return undefined;
  }

  private asObject(value: unknown): Record<string, unknown> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }
    return value as Record<string, unknown>;
  }
}
