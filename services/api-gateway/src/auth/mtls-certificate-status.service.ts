import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import {
  DEVICE_IDENTITY_COMMANDS,
  SERVICE_CLIENT_IDENTITY_COMMANDS,
} from '@veyviz/contracts';
import { firstValueFrom } from 'rxjs';
import { requireOwnerInternalToken } from '../common/owner-internal-token';
import { createInternalTcpClient } from '../common/internal-tcp-client';

type CertificateRow = {
  fingerprint?: string | null;
  revokedAt?: string | Date | null;
  validTo?: string | Date | null;
};

type DeviceCertificateMessage = {
  tenantId: string;
  id: string;
  internalToken?: string;
};

type ServiceClientCertificateMessage = {
  tenantId: string;
  clientId: string;
  internalToken?: string;
};

type ServiceClientRegistryRow = {
  effectiveRuntimePermissions?: unknown;
  grantedRuntimePermissions?: unknown;
};

@Injectable()
export class MtlsCertificateStatusService {
  private readonly logger = new Logger(MtlsCertificateStatusService.name);
  private readonly identityClient: ClientProxy;

  constructor() {
    this.identityClient = createInternalTcpClient({
      hostEnvKeys: ['DEVICE_IDENTITY_SERVICE_HOST'],
      portEnvKeys: ['DEVICE_IDENTITY_SERVICE_PORT'],
      defaultHost: 'device-identity-service',
      defaultPort: 7012,
    });
  }

  async assertDeviceCertificateActive(
    tenantId: string,
    deviceId: string,
    fingerprint: string,
  ) {
    const response = (await this.sendIdentity(
      DEVICE_IDENTITY_COMMANDS.activeCertificate,
      {
        tenantId,
        id: deviceId,
        internalToken: this.requireInternalToken(),
      } satisfies DeviceCertificateMessage,
    )) as { data?: CertificateRow };

    this.assertActiveFingerprint(response?.data, fingerprint);
  }

  async assertServiceClientCertificateActive(
    tenantId: string,
    clientId: string,
    fingerprint: string,
  ) {
    const response = (await this.sendIdentity(
      SERVICE_CLIENT_IDENTITY_COMMANDS.listCertificates,
      {
        tenantId,
        clientId,
        internalToken: this.requireInternalToken(),
      } satisfies ServiceClientCertificateMessage,
    )) as { data?: CertificateRow[] };
    const normalizedFingerprint = this.normalizeFingerprint(fingerprint);
    const rows = response?.data ?? [];
    const matching = rows.find(
      (row) =>
        this.normalizeFingerprint(row.fingerprint) === normalizedFingerprint,
    );

    this.assertActiveFingerprint(matching, fingerprint, {
      certificateCount: rows.length,
      matchedFingerprint: Boolean(matching),
      checkType: 'service-client',
    });

    const registry = (await this.sendIdentity(
      SERVICE_CLIENT_IDENTITY_COMMANDS.registryGet,
      {
        tenantId,
        clientId,
        internalToken: this.requireInternalToken(),
      } satisfies ServiceClientCertificateMessage,
    )) as { data?: ServiceClientRegistryRow };
    return this.permissionList(
      registry?.data?.effectiveRuntimePermissions ??
        registry?.data?.grantedRuntimePermissions,
    );
  }

  private async sendIdentity(cmd: string, payload: Record<string, unknown>) {
    try {
      return await firstValueFrom(this.identityClient.send({ cmd }, payload));
    } catch (error) {
      if (isConfirmedMissingCertificate(error)) {
        this.logger.warn(
          JSON.stringify({
            event: 'mtls_certificate_status_rejected',
            reason: 'active_certificate_missing',
            checkType: cmd,
          }),
        );
        throw new UnauthorizedException('mTLS certificate is not active');
      }
      this.logger.warn(
        JSON.stringify({
          event: 'mtls_certificate_authority_unavailable',
          checkType: cmd,
        }),
      );
      throw new ServiceUnavailableException(
        'mTLS certificate authority is unavailable',
      );
    }
  }

  private assertActiveFingerprint(
    row: CertificateRow | undefined,
    fingerprint: string,
    context?: {
      certificateCount?: number;
      matchedFingerprint?: boolean;
      checkType?: string;
    },
  ) {
    if (!row) {
      this.logInactiveCertificate('missing', context);
      throw new UnauthorizedException('mTLS certificate is not active');
    }
    const expected = this.normalizeFingerprint(fingerprint);
    const actual = this.normalizeFingerprint(row.fingerprint);
    if (!actual || actual !== expected) {
      this.logInactiveCertificate('fingerprint_mismatch', context);
      throw new UnauthorizedException('mTLS certificate is not active');
    }
    if (row.revokedAt) {
      this.logInactiveCertificate('revoked', context);
      throw new UnauthorizedException('mTLS certificate is not active');
    }
    if (this.isExpired(row.validTo)) {
      this.logInactiveCertificate('expired', context);
      throw new UnauthorizedException('mTLS certificate is not active');
    }
  }

  private logInactiveCertificate(
    reason: string,
    context?: {
      certificateCount?: number;
      matchedFingerprint?: boolean;
      checkType?: string;
    },
  ) {
    this.logger.warn(
      JSON.stringify({
        event: 'mtls_certificate_status_rejected',
        reason,
        checkType: context?.checkType ?? 'unknown',
        certificateCount: context?.certificateCount,
        matchedFingerprint: context?.matchedFingerprint,
      }),
    );
  }

  private requireInternalToken() {
    const token = requireOwnerInternalToken(
      'Device Identity',
      'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN',
      'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE',
    );
    if (!token) {
      throw new UnauthorizedException(
        'mTLS certificate status check unavailable',
      );
    }
    return token;
  }

  private normalizeFingerprint(value?: string | null) {
    const compact = value?.replace(/:/g, '').trim() ?? '';
    if (!compact) {
      return '';
    }
    if (/^[0-9a-f]{64}$/i.test(compact)) {
      return compact.toLowerCase();
    }
    const base64 = compact.replace(/-/g, '+').replace(/_/g, '/');
    if (/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
      const decoded = Buffer.from(base64, 'base64');
      if (decoded.length === 32) {
        return decoded.toString('hex');
      }
    }
    return compact.toLowerCase();
  }

  private permissionList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return Array.from(
      new Set(
        value
          .filter((entry): entry is string => typeof entry === 'string')
          .map((entry) => entry.trim())
          .filter(Boolean),
      ),
    );
  }

  private isExpired(value?: string | Date | null) {
    if (!value) {
      return false;
    }
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) && date <= new Date();
  }
}

function isConfirmedMissingCertificate(error: unknown) {
  if (typeof error === 'string') {
    return error.toLowerCase().includes('active certificate not found');
  }
  if (!error || typeof error !== 'object') return false;
  const candidate = error as {
    getStatus?: () => number;
    status?: number;
    statusCode?: number;
    message?: string;
    error?: string;
    response?: { statusCode?: number; message?: string };
  };
  const status =
    (typeof candidate.getStatus === 'function'
      ? candidate.getStatus()
      : undefined) ??
    candidate.status ??
    candidate.statusCode ??
    candidate.response?.statusCode;
  const message =
    `${candidate.message ?? ''} ${candidate.error ?? ''} ${candidate.response?.message ?? ''}`.toLowerCase();
  return status === 404 || message.includes('active certificate not found');
}
