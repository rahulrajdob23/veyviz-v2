import { BadRequestException, HttpException } from '@nestjs/common';
import { ClientProxyFactory } from '@nestjs/microservices';
import { NEVER, TimeoutError, of, throwError } from 'rxjs';

import {
  TenancyEntitlementSnapshotClient,
  asRefusalOrOutage,
  createEntitlementSnapshotReader,
} from './tenancy-entitlements.client';
import {
  TENANT_ROLE_BOOTSTRAP_REASONS,
  TenantRoleBootstrapService,
} from '../domain/tenant-role-bootstrap.service';

const POINTER = { tenantId: 'acme-corp', planId: 'business-monthly', entitlementRevision: 4 };

const PLAINTEXT = {
  TENANCY_SERVICE_HOST: 'tenancy-service',
  TENANCY_SERVICE_PORT: '7015',
  INTERNAL_SERVICE_TLS_ENABLED: 'false',
} as NodeJS.ProcessEnv;

/**
 * Exactly what a caller receives when `services/tenancy` refuses over Nest TCP.
 *
 * NOT invented: `services/tenancy/src/http-rpc-exception.filter.ts` catches its own
 * `BadRequestException` and `throwError`s a PLAIN OBJECT of this shape. The class, the prototype and
 * `getStatus()` do not survive the wire, which is the entire reason `asRefusalOrOutage` exists.
 */
function tenancyRefusal(status = 400, message = 'requires planId') {
  return { status, statusCode: status, message, error: 'BadRequestException' };
}

function send(result: unknown, mode: 'value' | 'error' = 'value') {
  const client = {
    send: jest.fn(() => (mode === 'value' ? of(result) : throwError(() => result))),
  };
  jest.spyOn(ClientProxyFactory, 'create').mockReturnValue(client as never);
  return client;
}

describe('createEntitlementSnapshotReader', () => {
  afterEach(() => jest.restoreAllMocks());

  // The reason `readerUnconfigured` and `readerUnreachable` are two codes is that one clears with a
  // deploy and the other with a retry. Defaulting the host — which `PolicyAuditClient` does — would
  // make an unwired cell dial a name that resolves to nothing and report an outage that is really a
  // missing ConfigMap key.
  //
  // MUTATION PROOF: default the host to 'tenancy-service' and this goes red.
  it('is absent on a cell that has not been told where the entitlement authority is', () => {
    expect(createEntitlementSnapshotReader({})).toBeUndefined();
    expect(createEntitlementSnapshotReader({ TENANCY_SERVICE_HOST: '   ' })).toBeUndefined();
  });

  it('exists once the host is configured', () => {
    expect(createEntitlementSnapshotReader(PLAINTEXT)).toBeInstanceOf(
      TenancyEntitlementSnapshotClient,
    );
  });

  // An absent reader must reach `TenantRoleBootstrapService` as absent, not as a broken one.
  it('an unconfigured reader leaves the bootstrap command refusing with the unconfigured code', async () => {
    const service = new TenantRoleBootstrapService(
      {} as never,
      { record: jest.fn() } as never,
      createEntitlementSnapshotReader({}),
    );

    await expect(
      service.bootstrapRoles({
        ...POINTER,
        tenantAggregateId: '11111111-1111-4111-8111-111111111111',
      }),
    ).resolves.toMatchObject({
      success: false,
      reason: TENANT_ROLE_BOOTSTRAP_REASONS.readerUnconfigured,
    });
  });
});

describe('asRefusalOrOutage', () => {
  // THE ONE THAT MATTERS. `TenantRoleBootstrapService.readSnapshot` branches on
  // `error instanceof HttpException && error.getStatus() < 500`. Without this translation that test
  // is false for every refusal tenancy states, so a permanently malformed pointer is reported as an
  // outage and re-driven until `tenancy_attempts_exhausted` instead of failing once.
  //
  // MUTATION PROOF: return `error` unchanged for the 4xx case and this goes red.
  it('restores the status tenancy stated, so a refusal stays terminal', () => {
    const restored = asRefusalOrOutage(tenancyRefusal());

    expect(restored).toBeInstanceOf(HttpException);
    expect((restored as HttpException).getStatus()).toBe(400);
  });

  it('reads statusCode when status is absent, and accepts the string form', () => {
    expect((asRefusalOrOutage({ statusCode: '403' }) as HttpException).getStatus()).toBe(403);
  });

  // A real outage must NOT be converted, or it becomes terminal and a tenant that would have
  // succeeded on the next attempt is parked on a human.
  //
  // MUTATION PROOF: widen the range to `status >= 400` with no upper bound and this goes red.
  it('passes a 5xx, a bare error and a non-object through untouched', () => {
    const outage = tenancyRefusal(503, 'connect ECONNREFUSED');
    expect(asRefusalOrOutage(outage)).toBe(outage);

    const socket = new Error('ECONNRESET');
    expect(asRefusalOrOutage(socket)).toBe(socket);
    expect(asRefusalOrOutage('closed')).toBe('closed');
    expect(asRefusalOrOutage(undefined)).toBeUndefined();
  });

  it('leaves a real HttpException alone rather than rebuilding it', () => {
    const refusal = new BadRequestException('already typed');
    expect(asRefusalOrOutage(refusal)).toBe(refusal);
  });
});

describe('TenancyEntitlementSnapshotClient.read', () => {
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'mesh-token';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  });

  // The wire contract, pinned so a rename on either side is caught here rather than by a live call
  // that finds no handler. The pointer is forwarded field by field and NOTHING else is sent: a
  // reader that added a hint would be supplying part of the answer to its own question.
  it('asks tenancy.entitlements.resolve for exactly the pointer, with the mesh token', async () => {
    const client = send({ status: 'unresolved', tenantId: POINTER.tenantId, failures: [] });

    await new TenancyEntitlementSnapshotClient(PLAINTEXT).read(POINTER);

    expect(client.send).toHaveBeenCalledWith(
      { cmd: 'tenancy.entitlements.resolve' },
      { ...POINTER, internalToken: 'mesh-token' },
    );
  });

  it('returns the resolution unchanged — it parses nothing and judges nothing', async () => {
    const resolution = { status: 'resolved', snapshot: { version: 1 } };
    send(resolution);

    await expect(new TenancyEntitlementSnapshotClient(PLAINTEXT).read(POINTER)).resolves.toBe(
      resolution,
    );
  });

  it('surfaces a tenancy refusal as a 4xx HttpException, and an outage as itself', async () => {
    send(tenancyRefusal(), 'error');
    await expect(new TenancyEntitlementSnapshotClient(PLAINTEXT).read(POINTER)).rejects.toThrow(
      HttpException,
    );

    const outage = tenancyRefusal(503, 'unavailable');
    send(outage, 'error');
    await expect(new TenancyEntitlementSnapshotClient(PLAINTEXT).read(POINTER)).rejects.toEqual(
      outage,
    );
  });

  /**
   * THE INNER CALL GIVES UP BEFORE THE OUTER ONE DOES — round-1 HIGH 4.
   *
   * The chain is `tenancy saga -> iam.tenant.bootstrap-roles -> tenancy.entitlements.resolve`. The
   * OUTER hop already gives up at 30 s, but this one had no timeout at all: the saga abandoned its
   * half and re-drove while the IAM-side call it abandoned stayed live on a socket nobody was
   * reading. Across a tenancy outage those accumulate, one per attempt per operation.
   *
   * A tenancy that NEVER answers must therefore reject here, and reject as an OUTAGE — `rxjs`'s
   * `TimeoutError` carries no status, so `asRefusalOrOutage` passes it through and `readSnapshot`
   * classifies it `readerUnreachable`, which is retryable. A timeout read as a refusal would strand
   * a tenant on a human for a transient fault.
   *
   * MUTATION PROOF: remove the `.pipe(timeout(...))` and this goes red — the test times out with
   * the read still pending, because `NEVER` is exactly what a hung peer looks like.
   */
  it('gives up on a tenancy that never answers, and calls it an outage rather than a refusal', async () => {
    jest.useFakeTimers();
    try {
      jest
        .spyOn(ClientProxyFactory, 'create')
        .mockReturnValue({ send: jest.fn(() => NEVER) } as never);

      const read = new TenancyEntitlementSnapshotClient(PLAINTEXT).read(POINTER);
      const settled = expect(read).rejects.toBeInstanceOf(TimeoutError);
      jest.advanceTimersByTime(10_000);
      await settled;

      // Not an HttpException, which is what `readSnapshot` rethrows as terminal. A timeout is
      // retryable and must stay that way.
      expect(await read.catch((error) => error)).not.toBeInstanceOf(HttpException);
    } finally {
      jest.useRealTimers();
    }
  });

  // Fail closed rather than dialling a default: a pod with no host configured must not silently
  // talk to whatever answers to `tenancy-service`.
  it('refuses to build a client with no host, even if one is asked for directly', async () => {
    await expect(
      new TenancyEntitlementSnapshotClient({} as NodeJS.ProcessEnv).read(POINTER),
    ).rejects.toThrow(/TENANCY_SERVICE_HOST is required/);
  });
});
