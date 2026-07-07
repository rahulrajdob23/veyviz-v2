import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { PermissionsResolverService } from './permissions-resolver.service';
import { expandPermissionAliases } from './permission-aliases';
import { resolveDeviceMtlsIdentity } from './device-mtls-identity';
import { MtlsCertificateStatusService } from './mtls-certificate-status.service';
import type { RequestUser } from './types';

type HeaderValue = string | string[] | undefined;

@Injectable()
export class DeviceMtlsGuard implements CanActivate {
  constructor(
    private readonly permissionsResolver: PermissionsResolverService,
    @Optional()
    private readonly certificateStatus?: MtlsCertificateStatusService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<
      Request & {
        headers: Record<string, HeaderValue>;
        user?: RequestUser;
      }
    >();

    const enforceMtls = process.env.DEVICE_MTLS_ENFORCE === 'true';
    if (!enforceMtls) {
      const roles = req.user?.roles ?? [];
      if (!roles.includes('admin')) {
        throw new ForbiddenException(
          'admin role required when DEVICE_MTLS_ENFORCE=false',
        );
      }
      return true;
    }

    const identity = resolveDeviceMtlsIdentity(req.headers);
    if (!identity.verified) {
      throw new UnauthorizedException('verified client certificate required');
    }
    if (!identity.fingerprint) {
      throw new UnauthorizedException(
        'client certificate fingerprint required',
      );
    }
    if (!identity.deviceId) {
      throw new UnauthorizedException('device identity is required');
    }
    if (!identity.tenantId) {
      throw new UnauthorizedException(
        'device tenant identity is required for mTLS device requests',
      );
    }
    await this.certificateStatus?.assertDeviceCertificateActive(
      identity.tenantId,
      identity.deviceId,
      identity.fingerprint,
    );

    const requiredPermission = this.resolvePermissionByPath(req.path);
    if (requiredPermission) {
      const permissions = await this.permissionsResolver.resolvePermissions(
        identity.tenantId,
        'device',
        identity.deviceId,
      );
      const expandedPermissions = expandPermissionAliases(permissions);
      if (!expandedPermissions.has(requiredPermission)) {
        throw new ForbiddenException('device permission denied');
      }
    }

    this.applyDeviceUser(req, identity.deviceId, identity.tenantId);

    return true;
  }

  private applyDeviceUser(
    req: Request & {
      headers: Record<string, HeaderValue>;
      user?: RequestUser;
    },
    deviceId: string,
    tenantId: string,
  ) {
    req.user = {
      sub: deviceId,
      principalType: 'device',
      tenantId,
      roles: ['device'],
      permissions: [],
      principalIds: [deviceId],
      raw: {},
    };
  }

  private resolvePermissionByPath(path: string | undefined): string | null {
    const normalized = (path ?? '').toLowerCase();
    if (normalized.endsWith('/api/device/csr')) return 'device.csr.execute';
    if (normalized.endsWith('/api/device/rotate-cert'))
      return 'device.cert_rotation.execute';
    if (normalized.endsWith('/api/device/publish-ticket'))
      return 'device.rtsp_publish.execute';
    return null;
  }
}
