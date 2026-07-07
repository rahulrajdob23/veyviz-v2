import { Injectable, Optional } from '@nestjs/common';
import { ClientProxy, ClientProxyFactory, RpcException, Transport } from '@nestjs/microservices';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { firstValueFrom } from 'rxjs';
import type { OperationsLedgerCommand } from './contracts/operations-ledger-command-contracts';
import { OperationsLedgerOutboxStore } from './outbox/operations-ledger-outbox.store';

type AuthorizedOperationsLedgerPayload = Record<string, unknown> & {
  tenantId: string;
};

@Injectable()
export class OperationsLedgerService {
  private readonly analyticsCompatibilityClient: ClientProxy;

  constructor(
    @Optional()
    analyticsCompatibilityClient?: ClientProxy,
    @Optional()
    private readonly outbox?: OperationsLedgerOutboxStore,
  ) {
    this.analyticsCompatibilityClient = ClientProxyFactory.create({
      transport: Transport.TCP,
      options: {
        host:
          this.readFirstEnv(['ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST']) ?? 'analytics-service',
        port: this.readFirstNumberEnv(['ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT']) ?? 7001,
      },
    });
    if (analyticsCompatibilityClient) {
      this.analyticsCompatibilityClient = analyticsCompatibilityClient;
    }
  }

  handleCommand(command: OperationsLedgerCommand, payload: unknown) {
    const authorizedPayload = this.requireAuthorizedPayload(payload);
    if (command === 'operations.ledger.lpr_visit_decision.record') {
      return this.recordNativeLprVisitDecision(command, authorizedPayload);
    }
    return firstValueFrom(
      this.analyticsCompatibilityClient.send({ cmd: command }, authorizedPayload),
    );
  }

  rejectWriteUntilTrafficSwitch(command: OperationsLedgerCommand): never {
    throw new RpcException({
      statusCode: 501,
      error: 'OPERATIONS_LEDGER_TRAFFIC_NOT_SWITCHED',
      command,
    });
  }

  private readFirstEnv(keys: string[]) {
    for (const key of keys) {
      const value = process.env[key]?.trim();
      if (value) return value;
    }
    return undefined;
  }

  private readFirstNumberEnv(keys: string[]) {
    for (const key of keys) {
      const raw = process.env[key]?.trim();
      if (!raw) continue;
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return undefined;
  }

  private requireAuthorizedPayload(payload: unknown): AuthorizedOperationsLedgerPayload {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new RpcException({ statusCode: 400, error: 'INVALID_OPERATIONS_LEDGER_PAYLOAD' });
    }

    const candidate = payload as Record<string, unknown>;
    const tenantId = this.readString(candidate.tenantId).trim();
    if (!tenantId) {
      throw new RpcException({ statusCode: 400, error: 'TENANT_REQUIRED' });
    }

    const suppliedToken = this.readString(candidate.internalToken).trim();
    if (!suppliedToken || suppliedToken !== this.readInternalServiceToken()) {
      throw new RpcException({ statusCode: 403, error: 'INVALID_INTERNAL_TOKEN' });
    }

    return {
      ...candidate,
      tenantId,
    };
  }

  private readInternalServiceToken(): string {
    const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    if (tokenFile) {
      const token = readFileSync(tokenFile, 'utf8').trim();
      if (!token) {
        throw new RpcException({ statusCode: 500, error: 'INTERNAL_SERVICE_TOKEN_FILE_EMPTY' });
      }
      return token;
    }

    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new RpcException({ statusCode: 500, error: 'INTERNAL_SERVICE_TOKEN_REQUIRED' });
    }
    return token;
  }

  private readString(value: unknown): string {
    return typeof value === 'string' ? value : '';
  }

  private async recordNativeLprVisitDecision(
    command: OperationsLedgerCommand,
    payload: AuthorizedOperationsLedgerPayload,
  ) {
    if (!this.outbox) {
      throw new RpcException({ statusCode: 500, error: 'OPERATIONS_LEDGER_OUTBOX_REQUIRED' });
    }
    for (const field of ['visitId', 'actionId', 'decision', 'plateText', 'cameraId']) {
      if (!this.readString(payload[field]).trim()) {
        throw new RpcException({
          statusCode: 400,
          error: 'INVALID_LPR_VISIT_DECISION_PAYLOAD',
          field,
        });
      }
    }

    const record = await this.outbox.enqueue({
      tenantId: payload.tenantId,
      command,
      eventType: 'lpr.visit_decision_recorded.v1',
      payloadDigest: this.stablePayloadDigest(this.omitInternalToken(payload)),
    });

    return {
      accepted: true,
      eventId: record._id,
      status: record.status,
      tenantId: record.tenantId,
      command,
    };
  }

  private omitInternalToken(payload: AuthorizedOperationsLedgerPayload) {
    const { internalToken: _internalToken, ...safePayload } = payload;
    return safePayload;
  }

  private stablePayloadDigest(payload: Record<string, unknown>) {
    return createHash('sha256').update(this.stableStringify(payload)).digest('hex');
  }

  private stableStringify(value: unknown): string {
    if (Array.isArray(value)) {
      return `[${value.map((item) => this.stableStringify(item)).join(',')}]`;
    }
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      return `{${Object.keys(record)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${this.stableStringify(record[key])}`)
        .join(',')}}`;
    }
    return JSON.stringify(value);
  }
}
