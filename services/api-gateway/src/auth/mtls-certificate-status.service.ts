import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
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

@Injectable()
export class MtlsCertificateStatusService {
  private readonly logger = new Logger(MtlsCertificateStatusService.name);
  private readonly topologyClient: ClientProxy;

  constructor() {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
  }

  async assertDeviceCertificateActive(
    tenantId: string,
    deviceId: string,
    fingerprint: string,
  ) {
    const response = (await this.sendTopology('device.certificate.active', {
      tenantId,
      id: deviceId,
      internalToken: this.requireInternalToken(),
    } satisfies DeviceCertificateMessage)) as { data?: CertificateRow };

    this.assertActiveFingerprint(response?.data, fingerprint);
  }

  async assertServiceClientCertificateActive(
    tenantId: string,
    clientId: string,
    fingerprint: string,
  ) {
    const response = (await this.sendTopology(
      'service-client.certificates.list',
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
  }

  private async sendTopology(cmd: string, payload: Record<string, unknown>) {
    try {
      return await firstValueFrom(this.topologyClient.send({ cmd }, payload));
    } catch {
      this.logger.warn(
        JSON.stringify({
          event: 'mtls_certificate_status_lookup_failed',
          checkType: cmd,
        }),
      );
      throw new UnauthorizedException('mTLS certificate is not active');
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
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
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

  private isExpired(value?: string | Date | null) {
    if (!value) {
      return false;
    }
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) && date <= new Date();
  }
}
