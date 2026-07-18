import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { existsSync, readFileSync } from 'node:fs';
import type { ConnectionOptions } from 'node:tls';
import { firstValueFrom } from 'rxjs';

type PolicyAuditRecordInput = {
  tenantId: string;
  actorId: string;
  action: string;
  decision: 'allow' | 'deny';
  reason?: string;
  context?: Record<string, unknown>;
  writeSource?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

type PolicyAuditCommand =
  | 'policy-audit.record'
  | 'policy-audit.list'
  | 'policy-audit.list-by-action'
  | 'policy-audit.list-by-actions';

@Injectable()
export class PolicyAuditService implements OnModuleDestroy {
  private readonly logger = new Logger(PolicyAuditService.name);
  private policyAuditClient?: ClientProxy;

  record(input: PolicyAuditRecordInput) {
    return this.send('policy-audit.record', {
      tenantId: input.tenantId,
      body: {
        actorId: input.actorId,
        action: input.action,
        decision: input.decision,
        reason: input.reason,
        context: input.context,
      },
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      writeSource: input.writeSource,
    });
  }

  list(tenantId: string, limit = 100) {
    return this.send('policy-audit.list', { tenantId, query: { limit } });
  }

  listByAction(tenantId: string, actionPrefix: string, limit = 100) {
    return this.send('policy-audit.list-by-action', {
      tenantId,
      actionPrefix,
      query: { limit },
    });
  }

  listByActions(tenantId: string, actionPrefixes: string[], limit = 100, actorId?: string) {
    return this.send('policy-audit.list-by-actions', {
      tenantId,
      actionPrefixes,
      actorId,
      query: { limit },
    });
  }

  async onModuleDestroy() {
    await this.policyAuditClient?.close();
  }

  private async send(command: PolicyAuditCommand, payload: Record<string, unknown>) {
    const attempts = this.rpcAttempts();
    let lastError: unknown;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await firstValueFrom(
          this.getPolicyAuditClient().send({ cmd: command }, this.withInternalToken(payload)),
        );
      } catch (error) {
        lastError = error;
        await this.resetClient();
        if (attempt < attempts) {
          this.logger.warn(
            `policy-audit RPC ${command} failed; reconnecting before retry ${attempt + 1}/${attempts}`,
          );
        }
      }
    }

    throw lastError;
  }

  private rpcAttempts() {
    const configured = Number(process.env.POLICY_AUDIT_RPC_ATTEMPTS ?? '3');
    return Number.isFinite(configured) ? Math.min(5, Math.max(1, Math.floor(configured))) : 3;
  }

  private async resetClient() {
    const client = this.policyAuditClient;
    this.policyAuditClient = undefined;
    if (!client) return;
    try {
      await Promise.resolve(client.close());
    } catch {
      // The failed transport is discarded; the next attempt creates a fresh client.
    }
  }

  private getPolicyAuditClient() {
    if (!this.policyAuditClient) {
      const host = process.env.POLICY_AUDIT_SERVICE_HOST?.trim() || 'policy-audit-service';
      this.policyAuditClient = ClientProxyFactory.create({
        transport: Transport.TCP,
        options: {
          host,
          port: Number(process.env.POLICY_AUDIT_SERVICE_PORT?.trim() || 7001),
          tlsOptions: resolvePolicyAuditTlsOptions(process.env, host),
        },
      });
    }
    return this.policyAuditClient;
  }

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
    const internalToken = readInternalToken();
    if (!internalToken) {
      throw new Error('INTERNAL_SERVICE_TOKEN is required for policy-audit service calls.');
    }
    return { ...payload, internalToken };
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

function readInternalToken() {
  const inlineToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (inlineToken) return inlineToken;
  const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
  if (!tokenFile) return undefined;
  try {
    return readFileSync(tokenFile, 'utf8').trim() || undefined;
  } catch {
    return undefined;
  }
}
