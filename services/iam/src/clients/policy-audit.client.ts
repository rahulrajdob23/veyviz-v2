import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { firstValueFrom } from 'rxjs';

import { requireSharedInternalToken } from './internal-token';

type AuditRecord = {
  tenantId: string;
  actorId: string;
  action: string;
  decision: 'allow' | 'deny';
  reason?: string;
  context?: Record<string, unknown>;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  writeSource?: string;
};

@Injectable()
export class PolicyAuditClient implements OnModuleDestroy {
  private client?: ClientProxy;

  record(input: AuditRecord) {
    return this.send('policy-audit.record', {
      tenantId: input.tenantId,
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: input.writeSource ?? 'iam-service',
      body: {
        actorId: input.actorId,
        action: input.action,
        decision: input.decision,
        reason: input.reason,
        context: input.context,
      },
    });
  }

  async onModuleDestroy() {
    await this.client?.close();
  }

  private send(command: string, payload: Record<string, unknown>) {
    return firstValueFrom(
      this.getClient().send(
        { cmd: command },
        {
          ...payload,
          internalToken: requireSharedInternalToken('policy audit calls'),
        },
      ),
    );
  }

  private getClient() {
    const host = process.env.POLICY_AUDIT_SERVICE_HOST?.trim() || 'policy-audit-service';
    this.client ??= ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host,
        port: Number(process.env.POLICY_AUDIT_SERVICE_PORT?.trim() || 7001),
        tlsOptions: resolvePolicyAuditTlsOptions(process.env, host),
      },
    });
    return this.client;
  }
}

export function resolvePolicyAuditTlsOptions(
  env: NodeJS.ProcessEnv = process.env,
  servername = 'policy-audit-service',
): ConnectionOptions | undefined {
  const enabled = (env.INTERNAL_SERVICE_TLS_ENABLED ?? 'true').trim().toLowerCase();
  if (['false', '0', 'off'].includes(enabled)) return undefined;

  const caPath =
    env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() || '/run/internal-http-pki/internal-http-ca.crt';
  if (!existsSync(caPath)) {
    throw new Error(`policy-audit CA certificate is missing or unreadable: ${caPath}`);
  }

  return {
    ca: [readFileSync(caPath)],
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
    servername,
  };
}
