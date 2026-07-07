import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import type { Model } from 'mongoose';
import { createHash } from 'crypto';
import { readFileSync } from 'node:fs';
import { firstValueFrom } from 'rxjs';
import { PolicyAuditEntity } from '../models/policy-audit.model';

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

type StructuredPolicyAuditLog = {
  event: 'security.audit';
  schemaVersion: 1;
  recordedAt: string;
  expiresAt: string;
  tenantId: string;
  actorId: string;
  action: string;
  decision: 'allow' | 'deny';
  reason?: string;
  context?: Record<string, unknown>;
  writeSource: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  entryHash: string;
  prevHash?: string;
};

@Injectable()
export class PolicyAuditService implements OnModuleInit {
  private readonly logger = new Logger(PolicyAuditService.name);
  private policyAuditClient?: ClientProxy;

  constructor(
    @InjectModel(PolicyAuditEntity.name)
    private readonly auditModel: Model<PolicyAuditEntity>,
  ) {}

  async onModuleInit() {
    try {
      await this.auditModel.collection.createIndex(
        { tenantId: 1, createdAt: -1, _id: -1 },
        {
          name: 'tenantId_1_createdAt_-1__id_-1',
          background: true,
        },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`policy audit index ensure failed: ${message}`);
    }
  }

  async record(input: PolicyAuditRecordInput) {
    if (this.usePolicyAuditOwnerService()) {
      return this.sendToOwnerService('policy-audit.record', {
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

    const now = new Date();
    const retentionDaysRaw = Number(process.env.POLICY_AUDIT_RETENTION_DAYS ?? '365');
    const retentionDays =
      Number.isFinite(retentionDaysRaw) && retentionDaysRaw > 0
        ? Math.floor(retentionDaysRaw)
        : 365;
    const expiresAt = new Date(now.getTime() + retentionDays * 24 * 60 * 60 * 1000);
    const writeSource = input.writeSource ?? 'api-gateway';

    const previous = (await this.auditModel
      .findOne({ tenantId: input.tenantId })
      .sort({ createdAt: -1, _id: -1 })
      .select({ entryHash: 1 })
      .lean()
      .exec()) as { entryHash?: string } | null;

    const prevHash = previous?.entryHash || '';
    const canonicalPayload = JSON.stringify({
      tenantId: input.tenantId,
      actorId: input.actorId,
      action: input.action,
      decision: input.decision,
      reason: input.reason ?? '',
      context: input.context ?? {},
      writeSource,
      requestId: input.requestId ?? '',
      sourceIp: input.sourceIp ?? '',
      userAgent: input.userAgent ?? '',
      prevHash,
      recordedAt: now.toISOString(),
    });
    const entryHash = createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');

    await this.auditModel.create({
      tenantId: input.tenantId,
      actorId: input.actorId,
      action: input.action,
      decision: input.decision,
      reason: input.reason,
      context: input.context,
      writeSource,
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      prevHash: prevHash || undefined,
      entryHash,
      expiresAt,
    });

    this.emitStructuredAuditLog({
      event: 'security.audit',
      schemaVersion: 1,
      recordedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      tenantId: input.tenantId,
      actorId: input.actorId,
      action: input.action,
      decision: input.decision,
      reason: input.reason,
      context: input.context,
      writeSource,
      requestId: input.requestId,
      sourceIp: input.sourceIp,
      userAgent: input.userAgent,
      entryHash,
      prevHash: prevHash || undefined,
    });
  }

  async list(tenantId: string, limit = 100) {
    if (this.usePolicyAuditOwnerService()) {
      return this.sendToOwnerService('policy-audit.list', {
        tenantId,
        query: { limit },
      });
    }

    const safeLimit = Math.max(1, Math.min(500, Number.isFinite(limit) ? Math.floor(limit) : 100));
    const data = (await this.auditModel
      .find({ tenantId })
      .sort({ createdAt: -1 })
      .limit(safeLimit)
      .lean()
      .exec()) as Array<PolicyAuditEntity>;
    return { data };
  }

  async listByAction(tenantId: string, actionPrefix: string, limit = 100) {
    if (this.usePolicyAuditOwnerService()) {
      return this.sendToOwnerService('policy-audit.list-by-action', {
        tenantId,
        actionPrefix,
        query: { limit },
      });
    }

    const safeLimit = Math.max(1, Math.min(500, Number.isFinite(limit) ? Math.floor(limit) : 100));
    const escaped = actionPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const data = (await this.auditModel
      .find({
        tenantId,
        action: { $regex: `^${escaped}` },
      })
      .sort({ createdAt: -1 })
      .limit(safeLimit)
      .lean()
      .exec()) as Array<PolicyAuditEntity>;
    return { data };
  }

  async listByActions(tenantId: string, actionPrefixes: string[], limit = 100, actorId?: string) {
    if (this.usePolicyAuditOwnerService()) {
      return this.sendToOwnerService('policy-audit.list-by-actions', {
        tenantId,
        actionPrefixes,
        actorId,
        query: { limit },
      });
    }

    const safeLimit = Math.max(1, Math.min(500, Number.isFinite(limit) ? Math.floor(limit) : 100));
    const prefixes = actionPrefixes
      .map((prefix) => prefix.trim())
      .filter(Boolean)
      .map((prefix) => prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!prefixes.length) {
      return { data: [] };
    }
    const data = (await this.auditModel
      .find({
        tenantId,
        ...(actorId ? { actorId } : {}),
        $or: prefixes.map((prefix) => ({
          action: { $regex: `^${prefix}` },
        })),
      })
      .sort({ createdAt: -1 })
      .limit(safeLimit)
      .lean()
      .exec()) as Array<PolicyAuditEntity>;
    return { data };
  }

  private emitStructuredAuditLog(entry: StructuredPolicyAuditLog) {
    try {
      process.stdout.write(`${JSON.stringify(entry)}\n`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`policy audit stdout emit failed: ${message}`);
    }
  }

  private usePolicyAuditOwnerService() {
    return process.env.POLICY_AUDIT_TRAFFIC_SWITCHED === 'true';
  }

  private async sendToOwnerService(cmd: string, payload: Record<string, unknown>) {
    return firstValueFrom(
      this.getPolicyAuditClient().send({ cmd }, this.withInternalToken(payload)),
    );
  }

  private getPolicyAuditClient() {
    if (!this.policyAuditClient) {
      this.policyAuditClient = ClientProxyFactory.create({
        transport: Transport.TCP,
        options: {
          host: process.env.POLICY_AUDIT_SERVICE_HOST?.trim() || 'policy-audit-service',
          port: Number(process.env.POLICY_AUDIT_SERVICE_PORT?.trim() || 7001),
        },
      });
    }
    return this.policyAuditClient;
  }

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
    const internalToken = this.readInternalToken();
    if (!internalToken) {
      throw new Error('INTERNAL_SERVICE_TOKEN is required for policy-audit service calls.');
    }
    return {
      ...payload,
      internalToken,
    };
  }

  private readInternalToken() {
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
}
