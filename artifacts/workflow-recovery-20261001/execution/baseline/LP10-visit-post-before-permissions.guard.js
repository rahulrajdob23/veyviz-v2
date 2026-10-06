"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PermissionsGuard = void 0;
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const permissions_decorator_1 = require("./permissions.decorator");
const permissions_resolver_service_1 = require("./permissions-resolver.service");
const permission_aliases_1 = require("./permission-aliases");
const request_audit_1 = require("../common/request-audit");
let PermissionsGuard = class PermissionsGuard {
    constructor(reflector, resolver) {
        this.reflector = reflector;
        this.resolver = resolver;
    }
    async canActivate(context) {
        const required = this.reflector.getAllAndOverride(permissions_decorator_1.PERMISSIONS_KEY, [context.getHandler(), context.getClass()]);
        if (!required?.length) {
            return true;
        }
        const req = context.switchToHttp().getRequest();
        if (!req.user) {
            throw new common_1.UnauthorizedException('missing user');
        }
        const isAdmin = req.user.roles?.includes('admin') ?? false;
        const tenantId = req.user.tenantId;
        const principalType = req.user.principalType ?? 'user';
        const permissionContext = this.extractPermissionResolveContext(req);
        const path = (0, request_audit_1.readRequestPath)(req) ?? '';
        const requestAudit = (0, request_audit_1.getRequestAuditMetadata)(req);
        const userAgent = requestAudit.userAgent;
        const auditSourceIp = permissionContext?.sourceIp ?? requestAudit.sourceIp;
        const cacheIdentity = this.authorizationCacheIdentity(req.user, requestAudit.method, path);
        if (isAdmin && this.allowAdminPermissionBypass()) {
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
        const tokenPermissions = req.user.permissions ?? [];
        const principalIds = new Set([req.user.sub, ...(req.user.principalIds ?? [])]
            .map((item) => item?.trim())
            .filter((item) => Boolean(item)));
        const boundPermissionSets = await Promise.all([...principalIds].map((principalId) => this.resolver.resolvePermissions(tenantId, principalType, principalId, permissionContext, requestAudit.requestId, ...(cacheIdentity ? [cacheIdentity] : []))));
        const boundPermissions = boundPermissionSets.flat();
        const directPermissions = [...tokenPermissions, ...boundPermissions];
        const userPermissions = (0, permission_aliases_1.expandPermissionAliases)(directPermissions);
        const hasAnyIamPermission = [...userPermissions].some((permission) => permission.startsWith('iam.'));
        const matchedPermission = required.find((permission) => userPermissions.has(permission));
        const hasRequiredPermission = Boolean(matchedPermission);
        let allowedByAnyScopedBinding = false;
        if (!hasRequiredPermission &&
            !permissionContext?.siteId &&
            !permissionContext?.zoneId &&
            !permissionContext?.cameraId &&
            !this.requiresResolvedScopedPermission(path) &&
            this.isScopeAwareRoute(path, requestAudit.method) &&
            principalIds.size > 0) {
            const sourceIp = permissionContext?.sourceIp;
            const checks = await Promise.all([...principalIds].map((principalId) => this.resolver.hasAnyScopedPermission(tenantId, principalType, principalId, required, sourceIp, requestAudit.requestId, ...(cacheIdentity ? [cacheIdentity] : []))));
            allowedByAnyScopedBinding = checks.some(Boolean);
        }
        const allowedByIamBootstrap = isAdmin &&
            this.allowAdminIamBootstrap() &&
            this.isIamRoute(path) &&
            required.every((permission) => permission.startsWith('iam.')) &&
            !hasAnyIamPermission;
        const allowed = hasRequiredPermission ||
            allowedByAnyScopedBinding ||
            allowedByIamBootstrap;
        const aliasUsed = hasRequiredPermission &&
            !(0, permission_aliases_1.hasDirectPermission)(directPermissions, matchedPermission);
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
            throw new common_1.ForbiddenException('insufficient permission');
        }
        return true;
    }
    authorizationCacheIdentity(user, method, path) {
        const normalizedMethod = method?.toUpperCase();
        const operation = this.isIamRoute(path)
            ? 'admin'
            : normalizedMethod === 'GET' || normalizedMethod === 'HEAD'
                ? 'read'
                : 'mutation';
        const sessionKind = user.sid?.trim()
            ? 'sid'
            : user.jti?.trim()
                ? 'jti'
                : undefined;
        const sessionId = sessionKind === 'sid' ? user.sid?.trim() : user.jti?.trim();
        const raw = user.raw;
        const sessionVersion = [raw.session_version, raw.auth_time, raw.iat].find((value) => Number.isSafeInteger(value) && value >= 0);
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
    allowAdminPermissionBypass() {
        return process.env.IAM_ADMIN_PERMISSION_BYPASS === 'true';
    }
    allowAdminIamBootstrap() {
        return process.env.IAM_ALLOW_ADMIN_IAM_BOOTSTRAP === 'true';
    }
    isIamRoute(path) {
        return path === '/api/iam' || path.startsWith('/api/iam/');
    }
    isAiRuleCriteriaRoute(path) {
        return (path.startsWith('/api/topology/cameras/') &&
            path.includes('/ai-rule-criteria'));
    }
    isTopologyCameraCalibrationRoute(path) {
        return (path.startsWith('/api/topology/cameras/') &&
            (path.includes('/calibration') || path.includes('/calibration-frame')));
    }
    isServiceClientTopologyCallbackRoute(path) {
        return path === '/api/topology/calibration-readiness';
    }
    requiresResolvedScopedPermission(path) {
        return (this.isAiRuleCriteriaRoute(path) ||
            this.isTopologyCameraCalibrationRoute(path) ||
            this.isServiceClientTopologyCallbackRoute(path));
    }
    isScopeAwareRoute(path, method) {
        const normalizedMethod = (method ?? 'GET').toUpperCase();
        const isMobileOwnerRoute = path.startsWith('/api/mobile/v1/') &&
            !path.startsWith('/api/mobile/v1/auth/');
        if (normalizedMethod === 'GET') {
            return (isMobileOwnerRoute ||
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
                /^\/api\/alerts\/incidents\/[^/]+$/.test(path) ||
                /^\/api\/alerts\/[^/]+\/deliveries$/.test(path) ||
                /^\/api\/media\/alerts\/[^/]+\/(?:preview|download|clip)$/.test(path) ||
                /^\/api\/media\/recordings\/[^/]+\/(?:clip|thumbnail)$/.test(path) ||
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
                path.startsWith('/api/analytics/'));
        }
        if (normalizedMethod === 'POST' &&
            (isMobileOwnerRoute ||
                path === '/api/ws/ticket' ||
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
                path === '/api/live/ptz')) {
            return true;
        }
        return ((normalizedMethod === 'PATCH' ||
            normalizedMethod === 'PUT' ||
            normalizedMethod === 'DELETE') &&
            (path.startsWith('/api/operations-ledger/') ||
                path.startsWith('/api/live/hd-leases/') ||
                path.startsWith('/api/live/ai-sessions/') ||
                path.startsWith('/api/live/sd-demand-leases/') ||
                path.startsWith('/api/live/sd-h264-leases/') ||
                this.isTopologyCameraCalibrationRoute(path)));
    }
    extractPermissionResolveContext(req) {
        const path = (0, request_audit_1.readRequestPath)(req) ?? '';
        if (this.isTenantWideWatchlistRoute(path)) {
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
            const canonicalSelector = reportSelector === 'query' ? query?.site : body?.site;
            if (canonicalSelector === undefined) {
                const sourceIp = this.resolveSourceIp(req);
                return sourceIp ? { sourceIp } : undefined;
            }
            if (typeof canonicalSelector !== 'string' || !canonicalSelector.trim()) {
                throw new common_1.ForbiddenException('report site scope mismatch');
            }
            const siteId = canonicalSelector.trim();
            if (siteId.toLowerCase() === 'all') {
                const sourceIp = this.resolveSourceIp(req);
                return sourceIp ? { sourceIp } : undefined;
            }
            const competingSiteIds = reportSelector === 'query'
                ? [query?.siteId]
                : [body?.siteId, context?.siteId, query?.siteId];
            for (const selector of competingSiteIds) {
                if (selector === undefined)
                    continue;
                if (typeof selector !== 'string' ||
                    !selector.trim() ||
                    selector.trim() !== siteId) {
                    throw new common_1.ForbiddenException('report site scope mismatch');
                }
            }
            const sourceIp = this.resolveSourceIp(req);
            return { siteId, sourceIp };
        }
        const isSiteTarget = /^\/api\/sites\/[^/]+\/?$/i.test(path);
        if (isSiteTarget ||
            (path.replace(/\/$/, '').toLowerCase() === '/api/sites' &&
                req.method === 'POST')) {
            const siteId = this.firstNonEmptyString(isSiteTarget ? req.params?.id : req.body?.id);
            const source = this.asObject(req.body?.source);
            for (const selector of [
                req.query?.id,
                req.query?.siteId,
                req.body?.id,
                req.body?.siteId,
                source?.siteId,
            ]) {
                if (selector !== undefined &&
                    (typeof selector !== 'string' ||
                        !siteId ||
                        selector.trim() !== siteId)) {
                    throw new common_1.ForbiddenException('site scope mismatch');
                }
            }
            if (isSiteTarget && !siteId)
                throw new common_1.ForbiddenException('site target is required');
            const sourceIp = this.resolveSourceIp(req);
            return siteId || sourceIp ? { siteId, sourceIp } : undefined;
        }
        const topologyPathCameraId = path.startsWith('/api/topology/cameras/')
            ? (this.firstNonEmptyString(req.params?.registryId) ??
                this.cameraIdFromTopologyCameraPath(path))
            : undefined;
        const bodyCameraId = this.firstNonEmptyString(req.body?.cameraId, req.body?.camId, req.body?.registryId);
        if (topologyPathCameraId &&
            bodyCameraId &&
            bodyCameraId !== topologyPathCameraId) {
            throw new common_1.ForbiddenException('camera scope mismatch');
        }
        const siteId = this.firstNonEmptyString(req.params?.siteId, req.query?.siteId, req.body?.siteId) ??
            (path.startsWith('/api/sites/')
                ? this.firstNonEmptyString(req.params?.id)
                : undefined);
        const zoneId = this.firstNonEmptyString(req.params?.zoneId, req.query?.zoneId, req.body?.zoneId) ??
            (path.startsWith('/api/zones/')
                ? this.firstNonEmptyString(req.params?.id)
                : undefined);
        const cameraId = topologyPathCameraId ??
            this.firstNonEmptyString(req.params?.cameraId, req.query?.cameraId, bodyCameraId) ??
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
    isTenantWideWatchlistRoute(path) {
        const normalized = path.replace(/\/$/, '').toLowerCase();
        return (normalized === '/api/watchlist' ||
            normalized.startsWith('/api/watchlist/'));
    }
    reportSiteSelector(path, method) {
        const normalizedPath = path.replace(/\/$/, '').toLowerCase();
        const normalizedMethod = method?.toUpperCase();
        if (normalizedPath === '/api/reports/run') {
            return normalizedMethod === 'POST' ? 'body' : undefined;
        }
        if (normalizedPath === '/api/reports/upload' ||
            normalizedPath === '/api/reports/summary') {
            return normalizedMethod === 'POST' ? 'body' : undefined;
        }
        if (normalizedPath === '/api/reports/template-data' ||
            normalizedPath === '/api/reports/template-html') {
            if (normalizedMethod === 'GET')
                return 'query';
            if (normalizedMethod === 'POST')
                return 'body';
        }
        return undefined;
    }
    isTenantWideReportRoute(path, method) {
        const normalizedPath = path.replace(/\/$/, '').toLowerCase();
        const normalizedMethod = method?.toUpperCase();
        if (normalizedPath === '/api/reports/recipients') {
            return normalizedMethod === 'GET' || normalizedMethod === 'PUT';
        }
        return (/^\/api\/reports\/[^/]+\/deliveries(?:\/retry)?$/.test(normalizedPath) &&
            (normalizedMethod === 'GET' || normalizedMethod === 'POST'));
    }
    resolveSourceIp(req) {
        return (0, request_audit_1.resolveRequestSourceIp)(req, 'auth');
    }
    cameraIdFromTopologyCameraPath(path) {
        const segments = path.split('/').filter(Boolean);
        if (segments[0] === 'api' &&
            segments[1] === 'topology' &&
            segments[2] === 'cameras') {
            return this.firstNonEmptyString(segments[3]);
        }
        return undefined;
    }
    firstNonEmptyString(...values) {
        for (const value of values) {
            if (typeof value === 'string' && value.trim()) {
                return value.trim();
            }
        }
        return undefined;
    }
    asObject(value) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
            return undefined;
        }
        return value;
    }
};
exports.PermissionsGuard = PermissionsGuard;
exports.PermissionsGuard = PermissionsGuard = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [core_1.Reflector,
        permissions_resolver_service_1.PermissionsResolverService])
], PermissionsGuard);
