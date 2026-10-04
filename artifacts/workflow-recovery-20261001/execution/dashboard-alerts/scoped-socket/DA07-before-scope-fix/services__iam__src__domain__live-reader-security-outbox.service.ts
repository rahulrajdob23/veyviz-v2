import { HttpException, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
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

export class MongoTransactionPathUnusableError extends Error {
  constructor(
    readonly code:
      | 'iam_mongo_transactions_unsupported'
      | 'iam_mongo_transaction_support_unverified',
    message: string,
  ) {
    super(message);
    this.name = 'MongoTransactionPathUnusableError';
  }
}

@Injectable()
export class LiveReaderSecurityOutboxService implements OnModuleInit {
  private readonly logger = new Logger(LiveReaderSecurityOutboxService.name);

  private transactionPathCheck?: Promise<void>;

  constructor(
    @InjectModel(LiveReaderSecurityOutboxEntity.name)
    private readonly outboxModel: Model<LiveReaderSecurityOutboxEntity>,
  ) {}

  // C8. Every IAM security write goes through withSecurityTransaction below, and
  // startTransaction is only legal against a replica set member or a mongos. On a
  // standalone mongod - or on a `--replSet` mongod that rs.initiate() never ran
  // against - startSession() still succeeds and sessions still work, so the deployment
  // looks fine until the first saga write, which then fails as an HTTP 500 with the
  // permission half-written. Ask once, at startup, and refuse to start instead.
  //
  // There is deliberately no override flag: both supported deployments are replica
  // sets (deploy/helm/veyviz-hub/templates/mongodb.yaml runs rs.initiate; the
  // docker-compose.vm.yml mongo healthcheck is `rs.status().ok === 1`), so a skip
  // switch could only ever disable this gate on the deployments it exists to catch.
  async onModuleInit(): Promise<void> {
    await this.verifyTransactionPathOnce();
  }

  /**
   * The C8 guard, memoized so the other IAM startup hooks can gate on the same one run.
   *
   * Measured, not assumed: @nestjs/core@10.4.20 hooks/on-module-init.hook.js:22 maps every
   * provider to `async instance => instance.onModuleInit()` and materializes that array, then
   * line 43 `await Promise.all(...)`s it. Provider init hooks therefore run CONCURRENTLY, in
   * no defined order - IamService's binding backfill/dedupe and the outbox dispatcher's claim
   * recovery would otherwise mutate an unusable Mongo while this guard was still asking. Both
   * now await this method before their first write.
   *
   * A rejected verification stays memoized on purpose: the second caller must be refused for
   * the same reason as the first, not handed a fresh chance to pass.
   */
  verifyTransactionPathOnce(): Promise<void> {
    this.transactionPathCheck ??= this.verifyTransactionPath();
    return this.transactionPathCheck;
  }

  private async verifyTransactionPath(): Promise<void> {
    const db = this.outboxModel.db.db;
    if (!db) {
      throw new MongoTransactionPathUnusableError(
        'iam_mongo_transaction_support_unverified',
        'IAM refuses to start: the Mongo connection is not established, so its support for ' +
          'the transaction path every IAM security write needs could not be verified.',
      );
    }

    let hello: Record<string, unknown>;
    try {
      // `hello`, not the literal rs.status(): replSetGetStatus requires the clusterMonitor
      // role, which the service account does not hold, so rs.status() would fail against a
      // HEALTHY replica set. `hello` is always answerable and carries the decisive fields.
      hello = (await db.admin().command({ hello: 1 })) as Record<string, unknown>;
    } catch (error) {
      throw new MongoTransactionPathUnusableError(
        'iam_mongo_transaction_support_unverified',
        'IAM refuses to start: Mongo could not be asked whether it supports the transaction ' +
          `path every IAM security write needs (${
            error instanceof Error ? error.message : String(error)
          }). Refused rather than assumed: an unanswered check is not a passed one.`,
      );
    }

    // setName is present only on an initiated replica set member; msg=isdbgrid marks a
    // mongos. logicalSessionTimeoutMinutes is NOT a substitute - a standalone reports it
    // too, which is exactly how this deployment class passes for healthy today.
    const setName = hello.setName;
    const topology =
      typeof setName === 'string' && setName.length > 0
        ? `replica set ${setName}`
        : hello.msg === 'isdbgrid'
          ? 'mongos'
          : null;

    if (!topology) {
      throw new MongoTransactionPathUnusableError(
        'iam_mongo_transactions_unsupported',
        'IAM refuses to start: this Mongo deployment cannot honour transactions, so every IAM ' +
          'security write would fail mid-operation with the change half-applied. Expected a ' +
          'replica set member or a mongos; hello reported ' +
          `setName=${JSON.stringify(hello.setName ?? null)} msg=${JSON.stringify(
            hello.msg ?? null,
          )} isreplicaset=${JSON.stringify(hello.isreplicaset ?? null)}. ` +
          'Run rs.initiate() on the target deployment.',
      );
    }

    // `hello` proves topology MEMBERSHIP, not a usable write path: connect with
    // directConnection=true to a secondary and it answers setName=rs0 + secondary=true, which
    // clears the check above while the first transactional write still fails. So actually open
    // one, on the same connection and model every security write uses.
    //
    // The probe body is a real session-bound read, not an empty callback, and that is load
    // bearing: in the installed mongodb@6.20.0, lib/sessions.js:265-270 short-circuits
    // commitTransaction() when the state is still STARTING_TRANSACTION, transitioning to
    // TRANSACTION_COMMITTED_EMPTY and returning WITHOUT sending anything to the server. Only the
    // first real operation attaches `startTransaction: true` to a command (sessions.js:794-796),
    // so an empty transaction commits locally and would prove nothing at all.
    let session: ClientSession | undefined;
    try {
      session = await this.outboxModel.db.startSession();
      await session.withTransaction(async () => {
        await this.outboxModel
          .findOne({}, { _id: 1 })
          .session(session as ClientSession)
          .exec();
      });
    } catch (error) {
      // Fail closed on every probe outcome, transient included. withTransaction retries
      // TransientTransactionError itself, so anything reaching here has already outlived the
      // driver's own retry window, and a startup check that cannot complete has not passed.
      throw new MongoTransactionPathUnusableError(
        'iam_mongo_transactions_unsupported',
        `IAM refuses to start: Mongo reports ${topology}, but opening a real transaction on it ` +
          'failed, so every IAM security write would fail mid-operation with the change ' +
          `half-applied (${error instanceof Error ? error.message : String(error)}). ` +
          'Check that this connection reaches a writable primary or a mongos.',
      );
    } finally {
      await session?.endSession();
    }

    this.logger.log(`Mongo transaction path verified by probe: ${topology}`);
  }

  /**
   * The blanket conversion in the catch below is DELIBERATE and stays: a Mongo failure, a lost
   * connection or an aborted transaction all mean the same thing to a caller — the security write
   * may be half-applied — and none of them may be reported as anything softer. That is why the
   * `code` is the only thing a caller ever sees. (The archive records what it cost when the real
   * cause was a standalone mongod: every role save surfaced as `internalServerError`. The fix for
   * THAT was the C8 startup probe above, not a looser catch here.)
   *
   * TWO classes pass through, and both for the same reason — they already carry their own verdict,
   * so replacing it destroys information rather than protecting anything:
   *
   * 1. `SecurityEnforcementIncompleteError`, so a nested wrapper does not re-wrap.
   * 2. `HttpException`. An HttpException reaching here was thrown by IAM's OWN handler code, which
   *    is a deliberate refusal ON THE MERITS, not an infrastructure outcome — the driver, mongoose
   *    and this file raise no such class. Measured across every `withAuthorizationMutation` call
   *    site in `iam.service.ts` (five today: `deletePermission`, `upsertRole`, `deleteRole`,
   *    `upsertBinding`, `deleteBinding` — named rather than cited by line, because the line
   *    numbers in this note had already rotted once). Every handler does
   *    its validation BEFORE entering the wrapper, and the only one that throws an HttpException
   *    from inside is `upsertRole`'s entitlement-fence classification in its duplicate-key catch,
   *    which fires on the FIRST write and therefore commits nothing.
   *
   *    RE-DERIVE, DO NOT TRUST THIS LIST: `grep -n withAuthorizationMutation iam.service.ts`. A
   *    sixth call site added without re-reading this note is how the pass-through starts covering
   *    a handler that throws an HttpException after a partial write.
   *
   * FAIL-CLOSED IS UNCHANGED by that pass-through, and this is the load-bearing part: the handler
   * threw, so `withTransaction` has already aborted the transaction and nothing was committed; the
   * call still rejects. Only the REASON survives instead of being overwritten. Erasing it collapsed
   * a permanent 4xx refusal and a retryable outage into one retryable code — RCA class 2, and the
   * exact defect round 2 believed it had closed on this lane.
   */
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
      if (error instanceof HttpException) throw error;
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
      await this.outboxModel.insertMany(
        events.map((event) => this.toPersistence(event)),
        {
          session,
          ordered: true,
        },
      );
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
