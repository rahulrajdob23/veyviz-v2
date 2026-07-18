import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import {
  assertSafeLiveReaderSecurityEvent,
  buildLiveReaderSecurityEvent,
  opaqueSecurityHash,
  type LiveReaderAuthorizationChange,
  type LiveReaderPrincipalType,
  type LiveReaderSecurityEvent,
  type NewLiveReaderSecurityEvent,
} from './live-reader-security-event';
import { LiveReaderSecurityOutboxEntity } from '../models/live-reader-security-outbox.model';

export class SecurityEnforcementIncompleteError extends Error {
  readonly code = 'iam_live_reader_security_enforcement_incomplete';

  constructor(operation: string) {
    super(`Security enforcement is incomplete for ${operation}`);
    this.name = 'SecurityEnforcementIncompleteError';
  }
}

@Injectable()
export class LiveReaderSecurityOutboxService {
  constructor(
    @InjectModel(LiveReaderSecurityOutboxEntity.name)
    private readonly outboxModel: Model<LiveReaderSecurityOutboxEntity>,
  ) {}

  async withSecurityTransaction<T>(
    operation: string,
    handler: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    let session: ClientSession | undefined;
    try {
      session = await this.outboxModel.db.startSession();
      let result!: T;
      let completed = false;
      await session.withTransaction(async () => {
        result = await handler(session as ClientSession);
        completed = true;
      });
      if (!completed) {
        throw new Error('security transaction handler did not complete');
      }
      return result;
    } catch (error) {
      if (error instanceof SecurityEnforcementIncompleteError) throw error;
      throw new SecurityEnforcementIncompleteError(operation);
    } finally {
      await session?.endSession();
    }
  }

  async append(
    session: ClientSession,
    input: NewLiveReaderSecurityEvent,
  ): Promise<LiveReaderSecurityEvent> {
    const event = buildLiveReaderSecurityEvent(input);
    assertSafeLiveReaderSecurityEvent(event);
    await this.outboxModel.create([this.toPersistence(event)], { session });
    return event;
  }

  async appendMany(
    session: ClientSession,
    inputs: NewLiveReaderSecurityEvent[],
  ): Promise<LiveReaderSecurityEvent[]> {
    const events = inputs.map((input) => buildLiveReaderSecurityEvent(input));
    events.forEach(assertSafeLiveReaderSecurityEvent);
    if (events.length > 0) {
      await this.outboxModel.insertMany(events.map((event) => this.toPersistence(event)), {
        session,
        ordered: true,
      });
    }
    return events;
  }

  async enqueuePrincipalInvalidation(input: {
    tenantId: string;
    principalType: LiveReaderPrincipalType;
    principalId: string;
    reason: string;
    authorizationChange?: LiveReaderAuthorizationChange;
    cameraIds?: string[];
  }): Promise<LiveReaderSecurityEvent> {
    return this.withSecurityTransaction(input.reason, (session) =>
      this.append(session, {
        type: 'iam.live-reader.principal-authorization-invalidated.v1',
        tenantId: input.tenantId,
        principalType: input.principalType,
        principalIdHash: opaqueSecurityHash(input.principalId),
        reason: input.reason,
        authorizationChange: input.authorizationChange ?? 'reduction',
        cameraIds: input.cameraIds,
      }),
    );
  }

  async enqueueTenantSessionsRevoked(input: {
    tenantId: string;
    reason: string;
  }): Promise<LiveReaderSecurityEvent> {
    return this.withSecurityTransaction(input.reason, (session) =>
      this.append(session, {
        type: 'iam.live-reader.tenant-sessions-revoked.v1',
        tenantId: input.tenantId,
        reason: input.reason,
      }),
    );
  }

  principalInvalidation(input: {
    tenantId: string;
    principalType: LiveReaderPrincipalType;
    principalId: string;
    reason: string;
    occurredAt?: Date;
    authzVersion?: number;
    authorizationChange?: LiveReaderAuthorizationChange;
    cameraIds?: string[];
  }): NewLiveReaderSecurityEvent {
    return {
      type: 'iam.live-reader.principal-authorization-invalidated.v1',
      tenantId: input.tenantId,
      principalType: input.principalType,
      principalIdHash: opaqueSecurityHash(input.principalId),
      reason: input.reason,
      occurredAt: input.occurredAt,
      authzVersion: input.authzVersion,
      authorizationChange: input.authorizationChange ?? 'reduction',
      cameraIds: input.cameraIds,
    };
  }

  private toPersistence(event: LiveReaderSecurityEvent) {
    return {
      ...event,
      occurredAt: new Date(event.occurredAt),
      status: 'pending' as const,
      attempts: 0,
      nextAttemptAt: new Date(),
    };
  }
}
