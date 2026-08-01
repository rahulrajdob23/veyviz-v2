import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from './permissions.decorator';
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
import { isIP } from 'node:net';
import {
  getRequestAuditMetadata,
  resolveRequestSourceIp,
} from '../common/request-audit';

type RequestHeaders = Record<string, string | string[] | undefined>;
type PermissionRequest = {
  user?: RequestUser;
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
    const required = this.reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required?.length) {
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
    const path = this.requestPath(req.url);
    const requestAudit = getRequestAuditMetadata(req);
    const userAgent = requestAudit.userAgent;
    const auditSourceIp = permissionContext?.sourceIp ?? requestAudit.sourceIp;
    const cacheIdentity = this.authorizationCacheIdentity(
      req.user,
      requestAudit.method,
      path,
    );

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
        },
        requestId: requestAudit.requestId,
        sourceIp: auditSourceIp,
        userAgent,
      });
      return true;
    }

    const tokenPermissions = req.user.permissions ?? [];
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
    if (
      !hasRequiredPermission &&
      !this.requiresResolvedScopedPermission(path) &&
      this.isScopeAwareRoute(path, requestAudit.method) &&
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

  private requestPath(url?: string): string {
    return (url ?? '').split('?')[0]?.toLowerCase() ?? '';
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
    const normalizedMethod = (method ?? 'GET').toUpperCase();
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
        path === '/api/recordings' ||
        path.startsWith('/api/recordings/') ||
        path === '/api/forensics/searches' ||
        path.startsWith('/api/forensics/searches/') ||
        path === '/api/operations-ledger' ||
        path.startsWith('/api/operations-ledger/') ||
        path.startsWith('/api/analytics/')
      );
    }

    if (
      normalizedMethod === 'POST' &&
      (isMobileOwnerRoute ||
        path === '/api/ws/ticket' ||
        path === '/api/forensics/searches' ||
        path.startsWith('/api/operations-ledger/') ||
        path === '/api/live/hd' ||
        this.isAiRuleCriteriaRoute(path) ||
        this.isTopologyCameraCalibrationRoute(path) ||
        this.isServiceClientTopologyCallbackRoute(path) ||
        path === '/api/live/hd-leases' ||
        path === '/api/live/sd-h264-leases' ||
        path === '/api/live/ptz')
    ) {
      return true;
    }

    return (
      (normalizedMethod === 'PATCH' ||
        normalizedMethod === 'PUT' ||
        normalizedMethod === 'DELETE') &&
      (path.startsWith('/api/operations-ledger/') ||
        path.startsWith('/api/live/hd-leases/') ||
        path.startsWith('/api/live/sd-h264-leases/') ||
        this.isTopologyCameraCalibrationRoute(path))
    );
  }

  private extractPermissionResolveContext(
    req: PermissionRequest,
  ): PermissionResolveContext | undefined {
    const path = (req.url ?? '').split('?')[0]?.toLowerCase() ?? '';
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

  private shouldTrustForwardedHeaders(directIp: string): boolean {
    const trustedCidrsRaw = process.env.API_TRUSTED_PROXY_CIDRS?.trim();
    if (!trustedCidrsRaw) {
      return false;
    }
    const trustedCidrs = trustedCidrsRaw
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    return trustedCidrs.some((entry) =>
      this.ipMatchesCidrOrAddress(directIp, entry),
    );
  }

  private normalizeIp(value?: string): string | undefined {
    if (!value) return undefined;
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (trimmed.startsWith('::ffff:')) {
      return trimmed.slice(7);
    }
    return trimmed;
  }

  private ipMatchesCidrOrAddress(ip: string, entry: string): boolean {
    if (!entry.includes('/')) {
      return this.normalizeIp(entry) === ip;
    }
    const [network, bitsRaw] = entry.split('/');
    const normalizedNetwork = this.normalizeIp(network);
    const bits = Number(bitsRaw);
    if (!normalizedNetwork || !Number.isInteger(bits)) {
      return false;
    }

    if (isIP(ip) === 4 && isIP(normalizedNetwork) === 4) {
      return this.ipv4InCidr(ip, normalizedNetwork, bits);
    }
    if (isIP(ip) === 6 && isIP(normalizedNetwork) === 6) {
      return this.ipv6InCidr(ip, normalizedNetwork, bits);
    }
    return false;
  }

  private ipv4InCidr(ip: string, network: string, bits: number): boolean {
    if (bits < 0 || bits > 32) return false;
    const ipInt = this.ipv4ToInt(ip);
    const networkInt = this.ipv4ToInt(network);
    if (ipInt === undefined || networkInt === undefined) return false;
    const mask = bits === 0 ? 0 : ~((1 << (32 - bits)) - 1) >>> 0;
    return (ipInt & mask) === (networkInt & mask);
  }

  private ipv4ToInt(ip: string): number | undefined {
    const octets = ip.split('.').map((segment) => Number(segment));
    if (
      octets.length !== 4 ||
      octets.some(
        (octet) => !Number.isInteger(octet) || octet < 0 || octet > 255,
      )
    ) {
      return undefined;
    }
    return (
      ((octets[0] << 24) >>> 0) +
      (octets[1] << 16) +
      (octets[2] << 8) +
      octets[3]
    );
  }

  private ipv6InCidr(ip: string, network: string, bits: number): boolean {
    if (bits < 0 || bits > 128) return false;
    const ipBytes = this.ipv6ToBytes(ip);
    const networkBytes = this.ipv6ToBytes(network);
    if (!ipBytes || !networkBytes) return false;

    const fullBytes = Math.floor(bits / 8);
    const remainderBits = bits % 8;
    for (let index = 0; index < fullBytes; index += 1) {
      if (ipBytes[index] !== networkBytes[index]) {
        return false;
      }
    }
    if (remainderBits === 0) {
      return true;
    }
    const mask = (0xff << (8 - remainderBits)) & 0xff;
    return (ipBytes[fullBytes] & mask) === (networkBytes[fullBytes] & mask);
  }

  private ipv6ToBytes(ip: string): Uint8Array | undefined {
    const segments = this.expandIpv6(ip);
    if (!segments) return undefined;
    const bytes = new Uint8Array(16);
    segments.forEach((segment, index) => {
      bytes[index * 2] = (segment >> 8) & 0xff;
      bytes[index * 2 + 1] = segment & 0xff;
    });
    return bytes;
  }

  private expandIpv6(ip: string): number[] | undefined {
    if (isIP(ip) !== 6) return undefined;
    const [head, tail] = ip.split('::');
    const headParts = head ? head.split(':').filter(Boolean) : [];
    const tailParts = tail ? tail.split(':').filter(Boolean) : [];

    let tailSegments = tailParts;
    if (
      tailParts.length > 0 &&
      tailParts[tailParts.length - 1]?.includes('.')
    ) {
      const ipv4Tail = this.expandIpv4EmbeddedIpv6(
        tailParts[tailParts.length - 1] as string,
      );
      if (!ipv4Tail) return undefined;
      tailSegments = [...tailParts.slice(0, -1), ...ipv4Tail];
    }
    if (
      headParts.length > 0 &&
      headParts[headParts.length - 1]?.includes('.')
    ) {
      const ipv4Head = this.expandIpv4EmbeddedIpv6(
        headParts[headParts.length - 1] as string,
      );
      if (!ipv4Head) return undefined;
      headParts.splice(headParts.length - 1, 1, ...ipv4Head);
    }

    const missingSegments = 8 - (headParts.length + tailSegments.length);
    if (missingSegments < 0) return undefined;

    const expanded = [
      ...headParts,
      ...Array(missingSegments).fill('0'),
      ...tailSegments,
    ];
    if (expanded.length !== 8) return undefined;

    const numbers = expanded.map((segment) => Number.parseInt(segment, 16));
    if (
      numbers.some(
        (segment) => Number.isNaN(segment) || segment < 0 || segment > 0xffff,
      )
    ) {
      return undefined;
    }
    return numbers;
  }

  private expandIpv4EmbeddedIpv6(ipv4: string): string[] | undefined {
    const value = this.ipv4ToInt(ipv4);
    if (value === undefined) return undefined;
    return [
      ((value >>> 16) & 0xffff).toString(16),
      (value & 0xffff).toString(16),
    ];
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

  private firstHeaderIp(
    value: string | string[] | undefined,
  ): string | undefined {
    if (Array.isArray(value)) {
      return this.firstHeaderIp(value[0]);
    }
    if (typeof value !== 'string') return undefined;
    const first = value.split(',')[0]?.trim();
    return first || undefined;
  }
}
