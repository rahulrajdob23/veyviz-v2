import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { IamModule } from '../iam.module';
import {
  LiveReaderSecurityOutboxService,
  MongoTransactionPathUnusableError,
  SecurityEnforcementIncompleteError,
} from './live-reader-security-outbox.service';

describe('LiveReaderSecurityOutboxService', () => {
  it('commits the security mutation and outbox row in one Mongo transaction', async () => {
    const model = modelMock();
    const service = new LiveReaderSecurityOutboxService(model as never);

    const result = await service.withSecurityTransaction('binding_deleted', async (session) => {
      const event = await service.append(session, {
        type: 'iam.live-reader.principal-authorization-invalidated.v1',
        tenantId: 'tenant-a',
        principalType: 'user',
        principalIdHash: `sha256:${'a'.repeat(64)}`,
        reason: 'binding_deleted',
      });
      return event.eventId;
    });

    expect(result).toEqual(expect.any(String));
    expect(model.db.startSession).toHaveBeenCalledTimes(1);
    expect(model.create).toHaveBeenCalledWith(
      [expect.objectContaining({ tenantId: 'tenant-a', status: 'pending' })],
      { session: model.session },
    );
    expect(model.session.endSession).toHaveBeenCalledTimes(1);
  });

  it('fails closed and reports incomplete enforcement when durable enqueue cannot commit', async () => {
    const model = modelMock();
    model.session.withTransaction.mockRejectedValueOnce(new Error('mongo unavailable'));
    const service = new LiveReaderSecurityOutboxService(model as never);

    const error = await service
      .withSecurityTransaction('user_disabled', async () => 'should-not-succeed')
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(SecurityEnforcementIncompleteError);
    expect(error).toMatchObject({ code: 'iam_live_reader_security_enforcement_incomplete' });
  });

  // Round-3 finding 1. The blanket conversion also swallowed the handler's OWN verdict. IAM's
  // entitlement-fence classification (`iam.service.ts:1336-1381`) tells a PERMANENT role-name
  // collision apart from a retryable superseded revision, and both came back out of here as the
  // one retryable enforcement-incomplete code — so the saga re-drove a refusal it could never
  // clear (RCA class 2). Nothing about failing closed changes: the handler threw, the transaction
  // aborted, the call still rejects. Only the reason survives.
  it('passes a handler-thrown HttpException through instead of replacing it with the incomplete code', async () => {
    const model = modelMock();
    const service = new LiveReaderSecurityOutboxService(model as never);

    const error = await service
      .withSecurityTransaction('role_permissions_changed', async () => {
        throw new BadRequestException('role name "prod.admin" is already used by another role');
      })
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getStatus()).toBe(400);
    expect(error).not.toBeInstanceOf(SecurityEnforcementIncompleteError);
  });

  // ...and the pass-through is a seam for IAM's own verdicts, not a general opening. A driver
  // error carries no verdict, so it is still replaced — the two halves are asserted together
  // because one without the other is either a lost classification or a lost fail-closed guarantee.
  it('still fails closed on an infrastructure error raised from inside the handler', async () => {
    const model = modelMock();
    const service = new LiveReaderSecurityOutboxService(model as never);

    const error = await service
      .withSecurityTransaction('role_permissions_changed', async () => {
        throw Object.assign(new Error('E11000 duplicate key error collection'), { code: 11000 });
      })
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(SecurityEnforcementIncompleteError);
    expect(error).toMatchObject({ code: 'iam_live_reader_security_enforcement_incomplete' });
  });

  it('commits a valid void security mutation without mistaking it for an aborted transaction', async () => {
    const model = modelMock();
    const service = new LiveReaderSecurityOutboxService(model as never);

    await expect(
      service.withSecurityTransaction('role_deleted', async (session) => {
        await service.appendMany(session, []);
      }),
    ).resolves.toBeUndefined();
    expect(model.session.withTransaction).toHaveBeenCalledTimes(1);
    expect(model.session.endSession).toHaveBeenCalledTimes(1);
  });

  it('hashes principal identity and never persists the raw principal', async () => {
    const model = modelMock();
    const service = new LiveReaderSecurityOutboxService(model as never);
    await service.enqueuePrincipalInvalidation({
      tenantId: 'tenant-a',
      principalType: 'user',
      principalId: 'raw-user-id',
      reason: 'admin_user_disabled',
    });

    const serialized = JSON.stringify(model.create.mock.calls);
    expect(serialized).not.toContain('raw-user-id');
    expect(serialized).toContain(`sha256:`);
  });
});

// C8: the transaction path is verified at startup, so a Mongo deployment that cannot
// honour transactions is refused at boot instead of discovered mid-saga.
describe('LiveReaderSecurityOutboxService transaction-path verification', () => {
  it('starts against a replica set member', async () => {
    const model = modelMock();
    model.command.mockResolvedValue({
      ok: 1,
      setName: 'rs0',
      isWritablePrimary: true,
      hosts: ['mongodb-0:27017'],
      logicalSessionTimeoutMinutes: 30,
    });

    await expect(
      new LiveReaderSecurityOutboxService(model as never).onModuleInit(),
    ).resolves.toBeUndefined();
    expect(model.command).toHaveBeenCalledWith({ hello: 1 });
    // hello alone is not accepted as proof: a real transaction was opened, and it carried a
    // real session-bound read, because mongodb@6.20.0 commits an empty transaction locally
    // without ever contacting the server (lib/sessions.js:265-270).
    expect(model.db.startSession).toHaveBeenCalledTimes(1);
    expect(model.session.withTransaction).toHaveBeenCalledTimes(1);
    expect(model.findOne).toHaveBeenCalledTimes(1);
    expect(model.probeQuery.session).toHaveBeenCalledWith(model.session);
    expect(model.probeExec).toHaveBeenCalledTimes(1);
    expect(model.session.endSession).toHaveBeenCalledTimes(1);
  });

  it('starts against a mongos', async () => {
    const model = modelMock();
    model.command.mockResolvedValue({ ok: 1, msg: 'isdbgrid', logicalSessionTimeoutMinutes: 30 });

    await expect(
      new LiveReaderSecurityOutboxService(model as never).onModuleInit(),
    ).resolves.toBeUndefined();
  });

  it('refuses to start against a standalone, which reports session support it cannot transact with', async () => {
    const model = modelMock();
    // A standalone answers `hello` happily and even advertises
    // logicalSessionTimeoutMinutes - startSession() works, startTransaction() does not.
    model.command.mockResolvedValue({
      ok: 1,
      isWritablePrimary: true,
      logicalSessionTimeoutMinutes: 30,
    });

    await expect(
      new LiveReaderSecurityOutboxService(model as never).onModuleInit(),
    ).rejects.toMatchObject({
      code: 'iam_mongo_transactions_unsupported',
      message: expect.stringContaining('cannot honour transactions'),
    });
  });

  it('refuses to start against a --replSet mongod that rs.initiate() never ran against', async () => {
    const model = modelMock();
    // The C8 production suspect: a single-pod rs0 that was never initiated. No setName.
    model.command.mockResolvedValue({
      ok: 1,
      isWritablePrimary: false,
      secondary: false,
      info: 'Does not have a valid replica set config',
      isreplicaset: true,
    });

    await expect(
      new LiveReaderSecurityOutboxService(model as never).onModuleInit(),
    ).rejects.toMatchObject({ code: 'iam_mongo_transactions_unsupported' });
  });

  it('refuses to start when the check itself cannot be answered, rather than assuming a pass', async () => {
    const model = modelMock();
    model.command.mockRejectedValue(new Error('connection refused'));

    await expect(
      new LiveReaderSecurityOutboxService(model as never).onModuleInit(),
    ).rejects.toMatchObject({
      code: 'iam_mongo_transaction_support_unverified',
      message: expect.stringContaining('connection refused'),
    });
  });

  it('refuses to start against a secondary, which answers hello with setName but cannot transact', async () => {
    const model = modelMock();
    // directConnection=true to a secondary: setName is present, so the hello classification
    // passes. Only opening a real transaction exposes that this is not a usable write path.
    model.command.mockResolvedValue({
      ok: 1,
      setName: 'rs0',
      isWritablePrimary: false,
      secondary: true,
      hosts: ['mongodb-0:27017', 'mongodb-1:27017'],
      logicalSessionTimeoutMinutes: 30,
    });
    model.probeExec.mockRejectedValue(
      new Error('not primary and secondaryOk=false - NotWritablePrimary'),
    );

    await expect(
      new LiveReaderSecurityOutboxService(model as never).onModuleInit(),
    ).rejects.toMatchObject({
      code: 'iam_mongo_transactions_unsupported',
      message: expect.stringContaining('NotWritablePrimary'),
    });
    expect(model.session.endSession).toHaveBeenCalledTimes(1);
  });

  it('refuses to start against an arbiter, which also reports setName and cannot transact', async () => {
    const model = modelMock();
    model.command.mockResolvedValue({
      ok: 1,
      setName: 'rs0',
      arbiterOnly: true,
      isWritablePrimary: false,
      secondary: false,
      logicalSessionTimeoutMinutes: 30,
    });
    model.probeExec.mockRejectedValue(new Error('node is not in primary or recovering state'));

    await expect(
      new LiveReaderSecurityOutboxService(model as never).onModuleInit(),
    ).rejects.toMatchObject({
      code: 'iam_mongo_transactions_unsupported',
      message: expect.stringContaining('not in primary or recovering state'),
    });
  });

  it('fails closed when the probe transaction errors transiently rather than treating it as a pass', async () => {
    const model = modelMock();
    model.session.withTransaction.mockRejectedValue(
      new Error('TransientTransactionError: unable to acquire quorum'),
    );

    await expect(
      new LiveReaderSecurityOutboxService(model as never).onModuleInit(),
    ).rejects.toMatchObject({
      code: 'iam_mongo_transactions_unsupported',
      message: expect.stringContaining('TransientTransactionError'),
    });
    expect(model.session.endSession).toHaveBeenCalledTimes(1);
  });

  it('runs one verification for concurrent callers, so sibling init hooks share the same answer', async () => {
    const model = modelMock();
    const service = new LiveReaderSecurityOutboxService(model as never);

    await Promise.all([
      service.verifyTransactionPathOnce(),
      service.verifyTransactionPathOnce(),
      service.onModuleInit(),
    ]);

    expect(model.command).toHaveBeenCalledTimes(1);
    expect(model.db.startSession).toHaveBeenCalledTimes(1);
  });

  it('keeps refusing every later caller once the verification has failed', async () => {
    const model = modelMock();
    model.command.mockResolvedValue({ ok: 1, logicalSessionTimeoutMinutes: 30 });
    const service = new LiveReaderSecurityOutboxService(model as never);

    await expect(service.verifyTransactionPathOnce()).rejects.toMatchObject({
      code: 'iam_mongo_transactions_unsupported',
    });
    await expect(service.verifyTransactionPathOnce()).rejects.toMatchObject({
      code: 'iam_mongo_transactions_unsupported',
    });
    expect(model.command).toHaveBeenCalledTimes(1);
  });

  it('refuses to start when the connection is not established', async () => {
    const model = modelMock();
    model.db.db = undefined as never;

    const error = await new LiveReaderSecurityOutboxService(model as never)
      .onModuleInit()
      .catch((thrown: unknown) => thrown);

    // The exact code, not just the class: unverified and unsupported are different verdicts
    // and callers must be able to tell "we could not ask" from "we asked and the answer is no".
    expect(error).toBeInstanceOf(MongoTransactionPathUnusableError);
    expect(error).toMatchObject({
      code: 'iam_mongo_transaction_support_unverified',
      message: expect.stringContaining('Mongo connection is not established'),
    });
  });

  // (c) The check runs before the service accepts commands. It is an onModuleInit hook on
  // a provider registered in IamModule, and NestMicroservice.listen() awaits
  // registerModules() -> callInitHook() before this.server.listen() binds the TCP transport
  // (verified in the installed @nestjs/microservices/nest-microservice.js, lines 46-58 and
  // 106-110). So a rejection here rejects app.listen() and no port is ever opened.
  it('is wired as a module-init hook on a provider IamModule registers', () => {
    expect(typeof LiveReaderSecurityOutboxService.prototype.onModuleInit).toBe('function');
    const providers = Reflect.getMetadata('providers', IamModule) as unknown[];
    expect(providers).toContain(LiveReaderSecurityOutboxService);
  });
});

function modelMock() {
  const session = {
    withTransaction: jest.fn(async (handler) => handler()),
    endSession: jest.fn().mockResolvedValue(undefined),
  };
  const command = jest.fn().mockResolvedValue({ ok: 1, setName: 'rs0' });
  // The startup probe runs a real session-bound read: findOne(...).session(...).exec().
  const probeExec = jest.fn().mockResolvedValue(null);
  const probeQuery: { exec: jest.Mock; session: jest.Mock } = {
    exec: probeExec,
    session: jest.fn(() => probeQuery),
  };
  return {
    session,
    command,
    probeExec,
    probeQuery,
    db: {
      startSession: jest.fn().mockResolvedValue(session),
      db: { admin: () => ({ command }) },
    },
    findOne: jest.fn(() => probeQuery),
    create: jest.fn().mockResolvedValue([]),
    insertMany: jest.fn().mockResolvedValue([]),
  };
}
