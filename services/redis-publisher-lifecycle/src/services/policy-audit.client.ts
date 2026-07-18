import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { firstValueFrom } from 'rxjs';

type AuditInput = {
  tenantId: string;
  actorId: string;
  action: string;
  decision: 'allow' | 'deny';
  context?: Record<string, unknown>;
};

@Injectable()
export class PolicyAuditClient implements OnModuleDestroy {
  private client?: ClientProxy;

  record(input: AuditInput) {
    return firstValueFrom(
      this.getClient().send(
        { cmd: 'policy-audit.record' },
        {
          tenantId: input.tenantId,
          body: {
            actorId: input.actorId,
            action: input.action,
            decision: input.decision,
            context: input.context,
          },
          internalToken: this.readInternalToken(),
        },
      ),
    );
  }

  async onModuleDestroy() {
    await this.client?.close();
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

  private readInternalToken() {
    const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const token = tokenFile
      ? readFileSync(tokenFile, 'utf8').trim()
      : process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) throw new Error('INTERNAL_SERVICE_TOKEN is required for Policy Audit calls.');
    return token;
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
