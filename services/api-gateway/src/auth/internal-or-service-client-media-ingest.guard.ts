import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import { performance } from 'node:perf_hooks';
import { expandPermissionAliases } from './permission-aliases';
import {
  PermissionsResolverService,
  type PermissionResolveContext,
} from './permissions-resolver.service';
import type { RequestUser } from './types';
import { MeasurementFrameBatchSchema, MeasurementFrameBatchItemSchema } from '../api/topology/measurement-frame-batch';
import { resolveRequestSourceIp } from '../common/request-audit';

type HeaderValue = string | string[] | undefined;
type IngestScopeRequest = Pick<Request, 'path' | 'body' | 'headers'> & { user?: RequestUser };

const INTERNAL_TOKEN_HEADER = 'x-internal-token';
const SERVICE_CLIENT_INGRESS_HEADER = 'x-machine-ingress-kind';
type AlertIngestMode={kind:'trusted-internal'}|{kind:'client';tenantId:string;principalId:string};
const alertIngestModes=new WeakMap<object,AlertIngestMode>();
const lprIngestCameras = new WeakMap<object, string>();
export function consumeLprIngestCamera(request: object) { const id=lprIngestCameras.get(request); lprIngestCameras.delete(request); return id; }
export function consumeAlertIngestMode(request:object){const mode=alertIngestModes.get(request);alertIngestModes.delete(request);return mode;}


@Injectable()
export class InternalOrServiceClientMediaIngestGuard implements CanActivate {
  constructor(
    private readonly permissionsResolver: PermissionsResolverService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<
      Request & {
        headers: Record<string, HeaderValue>;
        user?: RequestUser;
      }
    >();

    const requiredPermission = this.resolvePermissionByPath(req.path);
    if (
      !this.isServiceClientOnlyPath(req.path) &&
      this.hasValidInternalServiceToken(req.headers)
    ) {
      if(this.isAlertIngestPath(req.path))alertIngestModes.set(req,Object.freeze({kind:'trusted-internal'}));
      return true;
    }

    if (!this.hasTrustedServiceClientIngress(req)) {
      throw new ForbiddenException(
        'internal service token or service client ingress required',
      );
    }

    if (req.user?.principalType !== 'client') {
      throw new UnauthorizedException('service client principal required');
    }

    if (!requiredPermission) {
      throw new ForbiddenException('media ingest permission mapping not found');
    }

    if(this.isAlertIngestPath(req.path)){if(req.user.authnMethod!=='service-client-mtls')throw new ForbiddenException('alert_ingest_forbidden');this.assertNoMaskedAlertIdentity(req.body);const tenantId=req.user.tenantId,principalId=req.user.sub;if(!tenantId?.trim()||!principalId?.trim())throw new ForbiddenException('alert_ingest_forbidden');alertIngestModes.set(req,Object.freeze({kind:'client',tenantId,principalId}));return true;}

    if (this.isLprSnapshotPath(req.path)) {
      await this.assertCaptureMediaAllowed(req, requiredPermission);
      return true;
    }

    if (this.isScopedCaptureMediaPath(req.path)) {
      await this.assertCaptureMediaAllowed(req, requiredPermission);
      return true;
    }

    if ((req.path ?? '').toLowerCase().replace(/\/+$/, '').endsWith('/api/topology/measurement-frames/v2/batch')) {
      if (req.user.authnMethod !== 'service-client-mtls') throw new ForbiddenException('Measurement batches require current machine authentication');
      const batch = MeasurementFrameBatchSchema.safeParse(req.body);
      if (!batch.success) throw new BadRequestException('Invalid measurement batch');
      const frames = batch.data.items.flatMap(item => {
        const parsed = MeasurementFrameBatchItemSchema.safeParse(item);
        return parsed.success ? [parsed.data.frame] : [];
      });
      const cameras = new Set<string>();
      const deadline = performance.now() + 5000;
      for (const frame of frames) {
        if (cameras.has(frame.registryId)) continue;
        const remaining = deadline - performance.now();
        if (remaining <= 0) throw new ServiceUnavailableException('Batch camera authority unavailable');
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          this.assertPermissionForRequest({ path: req.path, body: frame, headers: req.headers, user: req.user }, requiredPermission, true),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new ServiceUnavailableException('Batch camera authority unavailable')), remaining); }),
        ]).finally(() => { if (timer) clearTimeout(timer); });
        cameras.add(frame.registryId);
      }
      if (!cameras.size) await this.assertPermissionForRequest(req, requiredPermission, true);
    } else await this.assertPermissionForRequest(req, requiredPermission, this.isCaptureClockPath(req.path));
    return true;
  }

  private async assertPermissionForRequest(req: IngestScopeRequest, requiredPermission: string, freshOnly = false) {
    if (!req.user) throw new UnauthorizedException('service client principal required');
    const permissionContext = this.resolvePermissionContext(req);
    const resolvedPermissions =
      await this.permissionsResolver.resolvePermissions(
        req.user.tenantId,
        'client',
        req.user.sub,
        permissionContext,
      );
    const expandedPermissions = expandPermissionAliases([
      ...(freshOnly ? [] : req.user.permissions ?? []),
      ...resolvedPermissions,
    ]);
    if (!expandedPermissions.has(requiredPermission)) {
      throw new ForbiddenException('service client permission denied');
    }
    await this.assertRequestedCameraAllowed(
      req,
      requiredPermission,
      permissionContext,
    );

  }

  private isLprSnapshotPath(path: string | undefined): boolean {
    const normalized = (path ?? '').toLowerCase().replace(/\/+$/, '');
    return ['/api/lpr/recognitions', '/api/lpr/snapshot-uploads'].some(route => normalized.endsWith(route));
  }

  private isScopedCaptureMediaPath(path: string | undefined): boolean {
    const normalized = (path ?? '').toLowerCase().replace(/\/+$/, '');
    return ['/api/media/alerts/upload-url', '/api/media/recordings/upload-url', '/api/media/recordings'].some(route => normalized.endsWith(route));
  }

  private async assertCaptureMediaAllowed(req: IngestScopeRequest, requiredPermission: string) {
    const user = req.user;
    if (user?.principalType !== 'client' || user.authnMethod !== 'service-client-mtls' || !user.tenantId?.trim() || !user.sub?.trim())
      throw new ForbiddenException('current service client mTLS media authority required');
    const body = this.asRecord(req.body), camera = this.asRecord(body?.camera), rawCameraId = this.firstNonEmptyString(camera?.id);
    const recognition = (req.path ?? '').toLowerCase().replace(/\/+$/, '').endsWith('/api/lpr/recognitions');
    const agentId = this.firstNonEmptyString(this.asRecord(body?.agent)?.id);
    // Existing recognition senders may use local camera + agent; new upload reservations require canonical IDs.
    const cameraId = recognition ? this.toCanonicalCameraId(rawCameraId, agentId) : rawCameraId;
    if (!cameraId && recognition) throw new ForbiddenException('service client camera scope required');
    if (!cameraId || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(cameraId)) throw new BadRequestException('canonical media camera.id required');
    for (const value of [body?.registryId, body?.cameraId, camera?.cameraId]) {
      const alias = this.firstNonEmptyString(value);
      if (alias && alias !== cameraId && alias !== rawCameraId) throw new BadRequestException('media camera identity conflict');
    }
    const sourceIp = resolveRequestSourceIp(req, 'auth');
    const context = { cameraId, ...(sourceIp ? { sourceIp } : {}) };
    const permissions = await this.permissionsResolver.resolvePermissions(user.tenantId, 'client', user.sub, context, undefined, { operation: 'mutation' });
    if (!expandPermissionAliases(permissions).has(requiredPermission)) throw new ForbiddenException('service client media permission denied');
    const cameras = await this.permissionsResolver.resolveAllowedCameraIds(user.tenantId, 'client', [user.sub], requiredPermission, sourceIp, undefined, { operation: 'mutation' });
    if (!cameras.includes(cameraId)) throw new ForbiddenException('service client media camera scope denied');
    if (recognition) lprIngestCameras.set(req, cameraId);
  }

  private hasTrustedServiceClientIngress(
    req: Request & {
      headers: Record<string, HeaderValue>;
      user?: RequestUser;
    },
  ): boolean {
    if (this.isCaptureClockPath(req.path) || (req.path ?? '').toLowerCase().endsWith('/api/topology/crossing-observations/v1')) {
      return req.user?.authnMethod === 'service-client-mtls';
    }
    if (
      this.readHeader(req.headers[SERVICE_CLIENT_INGRESS_HEADER]) ===
      'service-client'
    ) {
      return true;
    }
    return req.user?.authnMethod === 'service-client-mtls';
  }

  private hasValidInternalServiceToken(
    headers: Record<string, HeaderValue>,
  ): boolean {
    const expectedToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!expectedToken) {
      throw new UnauthorizedException(
        'INTERNAL_SERVICE_TOKEN is not configured',
      );
    }
    const providedToken = this.readHeader(headers[INTERNAL_TOKEN_HEADER]);
    return Boolean(providedToken && providedToken === expectedToken);
  }

  private assertNoMaskedAlertIdentity(raw:unknown):void {
    const body=this.asRecord(raw),camera=this.asRecord(body?.camera),floor=this.asRecord(body?.floor),agent=this.asRecord(body?.agent);
    const cameraId=this.firstNonEmptyString(camera?.id),floorId=this.firstNonEmptyString(floor?.id);
    for(const value of [body?.registryId,body?.cameraId,camera?.cameraId]){const id=this.firstNonEmptyString(value);if(id&&cameraId&&id!==cameraId)throw new BadRequestException('alert_ingest_identity_conflict');}
    for(const value of [body?.agentId,agent?.id]){const id=this.firstNonEmptyString(value);if(id&&floorId&&id!==floorId)throw new BadRequestException('alert_ingest_identity_conflict');}
  }

  private isAlertIngestPath(path:string|undefined):boolean {
    const normalized = (path ?? '').toLowerCase().replace(/\/+$/, '');
    return normalized.endsWith('/api/media/alerts') || normalized.endsWith('/api/media/alerts/observations');
  }

  private isCaptureClockPath(path: string | undefined): boolean {
    const normalized = (path ?? '').toLowerCase().replace(/\/+$/, '');
    return normalized.endsWith('/api/topology/measurement-frames/v2/capture-challenge') ||
      normalized.endsWith('/api/topology/measurement-frames/v2/assigned/fresh');
  }

  private scopeBody(req: IngestScopeRequest): Record<string, unknown> | undefined {
    const body = this.asRecord(req.body);
    const normalized = (req.path ?? '').toLowerCase().replace(/\/+$/, '');
    return normalized.endsWith('/api/topology/measurement-frames/v2/assigned/fresh')
      ? this.asRecord(body?.frame) : body;
  }

  private resolvePermissionByPath(path: string | undefined): string | null {
    const normalized = (path ?? '').toLowerCase().replace(/\/+$/, '');
    if (this.isAlertIngestPath(path)) return 'alerts.ingest.write';
    if (normalized.endsWith('/api/media/alerts/upload-url')) {
      return 'alerts.ingest.write';
    }
    if (normalized.endsWith('/api/media/recordings/upload-url')) {
      return 'recordings.ingest.write';
    }
    if (normalized.endsWith('/api/media/recordings')) {
      return 'recordings.ingest.write';
    }
    if (this.isLprSnapshotPath(path)) {
      return 'lpr.recognitions.ingest';
    }
    if (
      normalized.endsWith('/api/topology/ai-rule-measurements') ||
      normalized.endsWith('/api/topology/measurement-frames/v2') ||
      normalized.endsWith('/api/topology/measurement-frames/v2/batch') ||
      this.isCaptureClockPath(path) ||
      normalized.endsWith('/api/topology/crossing-observations/v1')
    ) {
      return 'topology.ai_rule_measurements.ingest';
    }
    return null;
  }

  private isServiceClientOnlyPath(path: string | undefined): boolean {
    const normalized = (path ?? '').toLowerCase().replace(/\/+$/, '');
    return (
      normalized.endsWith('/api/media/alerts/observations') ||
      normalized.endsWith('/api/lpr/snapshot-uploads') ||
      normalized.endsWith('/api/topology/ai-rule-measurements') ||
      normalized.endsWith('/api/topology/measurement-frames/v2') ||
      normalized.endsWith('/api/topology/measurement-frames/v2/batch') ||
      this.isCaptureClockPath(path) ||
      normalized.endsWith('/api/topology/crossing-observations/v1')
    );
  }

  private resolvePermissionContext(
    req: IngestScopeRequest,
  ): PermissionResolveContext | undefined {
    if (!this.shouldResolveCameraContext(req.path)) return undefined;
    const body = this.scopeBody(req);
    const camera = this.asRecord(body?.camera);
    const agent = this.asRecord(body?.agent);
    const rawCameraId = this.firstNonEmptyString(
      body?.registryId,
      body?.cameraId,
      camera?.id,
      camera?.cameraId,
    );
    const agentId = this.firstNonEmptyString(body?.agentId, agent?.id);
    const cameraId = this.toCanonicalCameraId(rawCameraId, agentId);
    const siteId = this.firstNonEmptyString(body?.siteId);
    if (!cameraId && !siteId) return undefined;
    return { cameraId, siteId };
  }

  private shouldResolveCameraContext(path: string | undefined): boolean {
    const normalized = (path ?? '').toLowerCase().replace(/\/+$/, '');
    return (
      normalized.endsWith('/api/lpr/recognitions') ||
      normalized.endsWith('/api/topology/ai-rule-measurements') ||
      normalized.endsWith('/api/topology/measurement-frames/v2') ||
      normalized.endsWith('/api/topology/measurement-frames/v2/batch') ||
      this.isCaptureClockPath(path) ||
      normalized.endsWith('/api/topology/crossing-observations/v1')
    );
  }

  private async assertRequestedCameraAllowed(
    req: IngestScopeRequest,
    requiredPermission: string,
    permissionContext: PermissionResolveContext | undefined,
  ) {
    if (!this.shouldEnforceAllowedCameraScope(req.path)) {
      return;
    }
    const requestedCameraIds = this.resolveRequestedCameraIds(req);
    if (!requestedCameraIds.length || !permissionContext?.cameraId) {
      throw new ForbiddenException('service client camera scope required');
    }
    const principalIds = this.resolvePrincipalIds(req.user);
    const allowedCameraIds =
      await this.permissionsResolver.resolveAllowedCameraIds(
        req.user!.tenantId,
        'client',
        principalIds,
        requiredPermission,
      );
    const allowed = new Set(allowedCameraIds.map((value) => value.trim()));
    if (!requestedCameraIds.some((cameraId) => allowed.has(cameraId))) {
      throw new ForbiddenException('service client camera scope denied');
    }
  }

  private shouldEnforceAllowedCameraScope(path: string | undefined): boolean {
    const normalized = (path ?? '').toLowerCase().replace(/\/+$/, '');
    return (
      normalized.endsWith('/api/lpr/recognitions') ||
      normalized.endsWith('/api/topology/measurement-frames/v2') ||
      normalized.endsWith('/api/topology/measurement-frames/v2/batch') ||
      this.isCaptureClockPath(path) ||
      normalized.endsWith('/api/topology/crossing-observations/v1')
    );
  }

  private resolveRequestedCameraIds(req: IngestScopeRequest): string[] {
    const body = this.scopeBody(req);
    const camera = this.asRecord(body?.camera);
    const agent = this.asRecord(body?.agent);
    const rawCameraId = this.firstNonEmptyString(
      body?.registryId,
      body?.cameraId,
      camera?.id,
      camera?.cameraId,
    );
    const agentId = this.firstNonEmptyString(body?.agentId, agent?.id);
    return Array.from(
      new Set(
        [rawCameraId, this.toCanonicalCameraId(rawCameraId, agentId)].filter(
          (value): value is string => Boolean(value),
        ),
      ),
    );
  }

  private resolvePrincipalIds(user?: RequestUser): string[] {
    if (!user) return [];
    return Array.from(
      new Set(
        [user.sub, ...(user.principalIds ?? [])]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
  }

  private toCanonicalCameraId(
    cameraId: string | undefined,
    agentId: string | undefined,
  ): string | undefined {
    if (!cameraId) return undefined;
    if (!agentId) return cameraId;
    return cameraId.startsWith(`${agentId}-`)
      ? cameraId
      : `${agentId}-${cameraId}`;
  }

  private asRecord(value: unknown): Record<string, unknown> | undefined {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  }

  private firstNonEmptyString(...values: unknown[]): string | undefined {
    for (const value of values) {
      if (typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }
    return undefined;
  }

  private readHeader(value: HeaderValue): string | undefined {
    if (Array.isArray(value)) {
      return value[0]?.trim() || undefined;
    }
    if (typeof value !== 'string') {
      return undefined;
    }
    const trimmed = value.trim();
    return trimmed || undefined;
  }
}
