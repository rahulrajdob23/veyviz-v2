import {
  BadGatewayException,
  ForbiddenException,
  HttpException,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { PLATFORM_TENANT_ID } from '@veyviz/contracts';
import { NEVER, of, throwError } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import type { AppI18nService } from '../../i18n/app-i18n.service';
import { ProblemDetailsFilter } from '../../common/problem.filter';
import { downstreamCommandFailuresTotal } from '../../common/metrics';
import {
  classifyDownstreamFailure,
  MalformedOwnerReplyError,
  PlatformTenantsService,
} from './platform-tenants.service';

/** The one label set this suite cares about — reset so each test starts from zero. */
async function downstreamFailureCount(): Promise<number> {
  const metric = await downstreamCommandFailuresTotal.get();
  return metric.values.reduce((sum, entry) => sum + entry.value, 0);
}

const mockSend = jest.fn();
const mockClose = jest.fn();

// Only the socket is faked. `sendNestTcpInternalRpc`, `executeInternalRpc`, the timeout race, the
// retry budget, the circuit breaker and the tenant-consistency assertion all run for real — an
// earlier version of this file mocked the whole adapter, which made the timeout test a fiction
// that would have passed with no timeout policy configured at all.
jest.mock('../../common/internal-tcp-client', () => ({
  __esModule: true,
  createInternalTcpClient: () => ({ send: mockSend, close: mockClose }),
}));

const TENANT_RECORD = {
  id: 'tenant-1',
  slug: 'kgf-studio',
  displayName: 'KGF Studio',
  lifecycleState: 'ACTIVE',
  planId: 'premium',
  planRevision: 3,
  entitlementRevision: 4,
  dataRegion: 'asia-south1',
  isolationTier: 'shared',
  cellId: 'veyviz-product',
  desiredConfigurationRevision: 7,
  observedConfigurationRevision: 7,
  supportAccessPolicy: 'jit',
  retentionPolicy: 'standard',
  createdBy: 'operator-1',
};

function upstreamRejects(payload: unknown) {
  mockSend.mockReturnValue(throwError(() => payload));
}

describe('PlatformTenantsService', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const originalTimeout = process.env.PLATFORM_TENANTS_INTERNAL_RPC_TIMEOUT_MS;

  beforeEach(() => {
    jest.clearAllMocks();
    downstreamCommandFailuresTotal.reset();
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
    // Keeps the timeout tests fast, and is itself the proof that the key is read (RCA class 4).
    process.env.PLATFORM_TENANTS_INTERNAL_RPC_TIMEOUT_MS = '60';
  });

  afterAll(() => {
    if (originalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    if (originalTimeout === undefined)
      delete process.env.PLATFORM_TENANTS_INTERNAL_RPC_TIMEOUT_MS;
    else process.env.PLATFORM_TENANTS_INTERNAL_RPC_TIMEOUT_MS = originalTimeout;
  });

  it('fans out tenancy.tenant.list pinned to the platform tenant, with the internal token', async () => {
    mockSend.mockReturnValue(of([TENANT_RECORD]));

    await new PlatformTenantsService().listTenants();

    const [pattern, payload] = mockSend.mock.calls[0] as [
      { cmd: string },
      Record<string, unknown>,
    ];

    expect(pattern).toEqual({ cmd: 'tenancy.tenant.list' });
    // The payload tenantId is the only one that reaches services/tenancy's PlatformCommandGuard:
    // the Nest TCP transport puts nothing else on the wire.
    expect(payload.tenantId).toBe(PLATFORM_TENANT_ID);
    expect(payload.internalToken).toBe('internal-token');
  });

  it('never forwards the caller session — the payload carries no bearer or raw JWT', async () => {
    mockSend.mockReturnValue(of([]));

    await new PlatformTenantsService().listTenants();

    const [, payload] = mockSend.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    expect(Object.keys(payload).sort()).toEqual(['internalToken', 'tenantId']);
  });

  it('wraps the record array in the { items } envelope without reshaping a record', async () => {
    mockSend.mockReturnValue(of([TENANT_RECORD]));

    const result = await new PlatformTenantsService().listTenants();

    expect(result).toEqual({ items: [TENANT_RECORD] });
    expect(result.items[0]).toEqual(TENANT_RECORD);
  });

  it('returns an empty inventory only from a successful empty read', async () => {
    mockSend.mockReturnValue(of([]));

    await expect(new PlatformTenantsService().listTenants()).resolves.toEqual({
      items: [],
    });
  });

  it('refuses to present a non-array upstream answer as an inventory', async () => {
    mockSend.mockReturnValue(of({ items: [] }));

    await expect(new PlatformTenantsService().listTenants()).rejects.toThrow(
      BadGatewayException,
    );
  });

  it('translates a tenancy refusal into 502, never into the operator being forbidden', async () => {
    upstreamRejects({
      status: 403,
      statusCode: 403,
      message: "platform-scope commands require tenantId 'platform'",
    });

    const error = await new PlatformTenantsService()
      .listTenants()
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(BadGatewayException);
    expect(error).not.toBeInstanceOf(ForbiddenException);
  });

  it('keeps the upstream status for faults the operator can act on', async () => {
    upstreamRejects({
      status: 404,
      statusCode: 404,
      message: 'no tenant with id x',
    });

    await expect(new PlatformTenantsService().listTenants()).rejects.toThrow(
      NotFoundException,
    );
  });

  it('turns a tenancy call that never answers into 504, through the real timeout path', async () => {
    // The socket is accepted and nothing ever comes back — the realistic hang. Nothing is
    // injected: the 504 is produced by the configured timeout policy racing the transport.
    mockSend.mockReturnValue(NEVER);

    const started = Date.now();
    const error = (await new PlatformTenantsService()
      .listTenants()
      .catch((thrown: unknown) => thrown)) as HttpException;

    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(504);
    expect(Date.now() - started).toBeGreaterThanOrEqual(50);
  });

  it('reads PLATFORM_TENANTS_INTERNAL_RPC_TIMEOUT_MS, and falls back when it is not a positive number', async () => {
    mockSend.mockReturnValue(NEVER);

    for (const bad of ['0', '-1', 'abc', '']) {
      process.env.PLATFORM_TENANTS_INTERNAL_RPC_TIMEOUT_MS = bad;
      const service = new PlatformTenantsService();
      // A rejected-but-slow assertion would take the 3000ms fallback, so prove the fallback is
      // chosen by racing it instead of waiting it out.
      const settled = await Promise.race([
        service.listTenants().catch(() => 'timed-out-early'),
        new Promise((resolve) =>
          setTimeout(() => resolve('still-waiting'), 200),
        ),
      ]);
      expect(settled).toBe('still-waiting');
    }
  });

  it('fails closed when the gateway has no internal service token', async () => {
    delete process.env.INTERNAL_SERVICE_TOKEN;

    await expect(new PlatformTenantsService().listTenants()).rejects.toThrow(
      /INTERNAL_SERVICE_TOKEN/,
    );
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('six consecutive upstream 404s all stay 404 — a healthy owner never opens the breaker', async () => {
    // The breaker asks "is tenancy sick?". A 404 answers no: the owner is alive, reachable, and
    // it looked. Counting it meant five requests for tenants that do not exist tripped the shared
    // breaker, and since ONE breaker backs list/create/get/approve/operations, an operator holding
    // only `platform.tenants.view` could deny tenant creation for 30 seconds by asking for five
    // ids that are not there.
    upstreamRejects({
      status: 404,
      statusCode: 404,
      message: 'no tenant with id x',
    });
    const service = new PlatformTenantsService();

    for (let attempt = 0; attempt < 6; attempt += 1) {
      const error = (await service
        .listTenants()
        .catch((thrown: unknown) => thrown)) as HttpException;
      expect(error).toBeInstanceOf(NotFoundException);
      expect(error.getStatus()).toBe(404);
    }

    // And the other four routes are still reachable, which is the part the operator noticed.
    mockSend.mockReturnValue(of([TENANT_RECORD]));
    await expect(service.listTenants()).resolves.toEqual({
      items: [TENANT_RECORD],
    });
  });

  it('still opens the breaker when the socket keeps failing — the classifier is not "never count"', async () => {
    // The mutation half of the test above. A transport failure IS evidence the upstream is sick,
    // and it must still trip the breaker or the classifier has simply disabled it.
    upstreamRejects(
      Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
    );
    const service = new PlatformTenantsService();

    // One retry per call, so two recorded failures per call against a threshold of five.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const error = (await service
        .listTenants()
        .catch((thrown: unknown) => thrown)) as HttpException;
      expect(error.getStatus()).toBe(503);
      expect(JSON.stringify(error.getResponse())).not.toContain('CIRCUIT_OPEN');
    }

    const opened = (await service
      .listTenants()
      .catch((thrown: unknown) => thrown)) as HttpException;
    expect(opened.getStatus()).toBe(503);
    expect(JSON.stringify(opened.getResponse())).toContain('CIRCUIT_OPEN');
  });

  it('does not count an ordinary 404 as a downstream failure, but does count a transport error', async () => {
    // `veyviz_api_downstream_command_failures_total` claims to count downstream FAILURES — the
    // same thing the breaker's classifier decides. A 404 for an unknown tenant id is the owner
    // answering correctly, not evidence tenancy is unhealthy, so it must not inflate this counter
    // any more than it opens the breaker.
    upstreamRejects({
      status: 404,
      statusCode: 404,
      message: 'no tenant with id x',
    });
    await new PlatformTenantsService()
      .listTenants()
      .catch((thrown: unknown) => thrown);
    expect(await downstreamFailureCount()).toBe(0);

    upstreamRejects(
      Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
    );
    await new PlatformTenantsService()
      .listTenants()
      .catch((thrown: unknown) => thrown);
    expect(await downstreamFailureCount()).toBeGreaterThan(0);
  });

  /* -------------------------------------------------------------------------------------------
   * One row per error kind, with BOTH answers stated — and several answer differently.
   * That difference is the whole point: the breaker asks "is tenancy sick?", the counter asks
   * "did the caller's command fail?". Round 2 made the counter record every rejection (inflating
   * it with ordinary 404s); round 3 over-corrected and made it borrow the breaker's predicate,
   * which hid unserved commands, internal 401/403, 408 and 429 — every one a failure the operator
   * suffered, all of which reach the browser as a 5xx. Collapsing the two predicates back into one
   * fails a named row here whichever direction it is collapsed in.
   *
   * ROUND 5 widened it to the BOUNDARIES rather than only the middle. The rows added here are the
   * ones the earlier table left untested: 401 and 408 (the other side of the `call-refused` line),
   * 409 (the other member of `domain-refusal`, which had only ever been proved through 404), an
   * owner-stated 500 and a real timeout (both `owner-fault` by two different routes), and the kind
   * whose transport call resolves but whose validation still turns it into a rejection.
   *
   * `arrange`, not `reject`: the malformed row's mock RESOLVES — the socket succeeds. The row has
   * meant three different things in three rounds, and the earlier text here got the middle one
   * wrong, so all three are stated once:
   *
   * - ROUND 4 and earlier validated AFTER `call` returned. The 502 was raised outside `call`'s
   *   catch entirely, so neither instrument saw it — that is when the row genuinely was "not a
   *   rejection at all".
   * - ROUND 5 moved validation inside `call`'s try but still after the RPC resolved. The telemetry
   *   catch DID run from then on (this table's `isCommandFailure: true` is that proof), while
   *   `executeInternalRpc` had already called `recordSuccess()` — so the counter saw a failure and
   *   the breaker saw a success, for one reply.
   * - ROUND 6 moved validation inside the transport (`call`'s `sendAndValidate`), so
   *   `executeInternalRpc` turns the same resolved mock into a caught failure at its own boundary.
   *   One attempt, one verdict. It is a rejection to both instruments now; only the mock's
   *   arrangement still resolves.
   * ---------------------------------------------------------------------------------------- */
  const CLASSIFICATION_TABLE = [
    {
      kind: 'an unserved command — no @MessagePattern on the owner',
      arrange: () =>
        upstreamRejects(
          'There is no matching message handler defined in the remote service.',
        ),
      isCommandFailure: true,
      opensBreaker: false,
    },
    {
      kind: 'a tenancy 403 about the credentials THIS gateway mounts',
      arrange: () =>
        upstreamRejects({
          status: 403,
          statusCode: 403,
          message: "platform-scope commands require tenantId 'platform'",
        }),
      isCommandFailure: true,
      opensBreaker: false,
    },
    {
      kind: 'a tenancy 401 — the internal token this side never mounted',
      arrange: () =>
        upstreamRejects({
          status: 401,
          statusCode: 401,
          message: 'internal service token is required',
        }),
      isCommandFailure: true,
      opensBreaker: false,
    },
    {
      kind: 'a tenancy 429 shedding load',
      arrange: () =>
        upstreamRejects({
          status: 429,
          statusCode: 429,
          message: 'too many platform commands',
        }),
      isCommandFailure: true,
      opensBreaker: false,
    },
    {
      kind: "an owner-stated 408 — tenancy's own deadline, not ours",
      arrange: () =>
        upstreamRejects({
          status: 408,
          statusCode: 408,
          message: 'tenancy request timeout',
        }),
      isCommandFailure: true,
      opensBreaker: false,
    },
    {
      kind: 'an ordinary 404 for a tenant that does not exist',
      arrange: () =>
        upstreamRejects({
          status: 404,
          statusCode: 404,
          message: 'no tenant with id x',
        }),
      isCommandFailure: false,
      opensBreaker: false,
    },
    {
      kind: 'a 409 conflict — the other half of domain-refusal, never proved before',
      arrange: () =>
        upstreamRejects({
          status: 409,
          statusCode: 409,
          message: 'idempotency key already used with a different body',
        }),
      isCommandFailure: false,
      opensBreaker: false,
    },
    {
      kind: 'an owner-stated 500',
      arrange: () =>
        upstreamRejects({
          status: 500,
          statusCode: 500,
          message: 'tenancy failed to read its own store',
        }),
      isCommandFailure: true,
      opensBreaker: true,
    },
    {
      kind: 'a real timeout — accepted, never answered',
      // Not an injected error: the 504 is produced by the configured timeout policy racing the
      // transport, the same way the standalone timeout test above produces it.
      arrange: () => mockSend.mockReturnValue(NEVER),
      isCommandFailure: true,
      opensBreaker: true,
    },
    {
      kind: 'a transport failure',
      arrange: () =>
        upstreamRejects(
          Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
        ),
      isCommandFailure: true,
      opensBreaker: true,
    },
    {
      kind: 'a MALFORMED reply — the transport succeeded and the answer is unusable',
      arrange: () => mockSend.mockReturnValue(of({ items: [] })),
      isCommandFailure: true,
      // TRUE as of round 6. Round 5 said false on two grounds and both were wrong: the
      // `recordSuccess()` that made the arithmetic argument work only fired because validation sat
      // outside the RPC's operation boundary, and the shape checks are NOT stricter than tenancy's
      // own contract (`stepResults` is mandatory, `approveTenant` always names an approver). An
      // owner replying with something this route cannot use is an owner breaking its contract.
      opensBreaker: true,
    },
  ] as const;

  /** Whether repeated identical failures ever reach the breaker's threshold of five. */
  async function circuitEverOpens(arrange: () => void): Promise<boolean> {
    const service = new PlatformTenantsService();
    // Eight is comfortably past the threshold for the slowest row (one recorded failure per call);
    // a transport error records two per call and would open on the third.
    for (let attempt = 0; attempt < 8; attempt += 1) {
      arrange();
      const thrown: unknown = await service
        .listTenants()
        .catch((error: unknown) => error);
      if (
        thrown instanceof HttpException &&
        JSON.stringify(thrown.getResponse()).includes('CIRCUIT_OPEN')
      ) {
        return true;
      }
    }
    return false;
  }

  for (const row of CLASSIFICATION_TABLE) {
    it(`counts ${row.kind} as a downstream command failure: ${row.isCommandFailure}`, async () => {
      row.arrange();
      await new PlatformTenantsService()
        .listTenants()
        .catch((thrown: unknown) => thrown);

      expect(await downstreamFailureCount()).toBe(row.isCommandFailure ? 1 : 0);
    });

    it(`counts ${row.kind} against the circuit breaker: ${row.opensBreaker}`, async () => {
      expect(await circuitEverOpens(row.arrange)).toBe(row.opensBreaker);
    });
  }

  it('classifies a MalformedOwnerReplyError as malformed-reply, not owner-fault', () => {
    // The two rows above this test cannot catch the `MalformedOwnerReplyError` branch being
    // deleted: `COUNTS_AGAINST_BREAKER` and `COUNTS_AS_COMMAND_FAILURE` both give the SAME answer
    // for `malformed-reply` and `owner-fault`, so a deleted branch reclassifies silently and every
    // policy-level test stays green. This asserts the KIND directly, at the one place that can see
    // the difference.
    expect(
      classifyDownstreamFailure(new MalformedOwnerReplyError('unusable reply')),
    ).toBe('malformed-reply');
    expect(
      classifyDownstreamFailure(
        Object.assign(new Error('tenancy failed to read its own store'), {
          statusCode: 500,
        }),
      ),
    ).toBe('owner-fault');
  });

  it("a tenant mismatch is this gateway's fault — neither instrument may blame tenancy", async () => {
    // `call` is private; go around the type system the same way a stray future call site would —
    // by handing it a payload whose `tenantId` disagrees with the fixed `PLATFORM_TENANT_ID` the
    // request envelope always carries. Nothing is sent either way; what this pins is who gets
    // BLAMED for a call this gateway refused to build, and the two instruments fail differently:
    //
    // - delete the preflight and the only remaining copy is the one inside
    //   `createNestTcpInternalRpcTransport`'s transport, which fires within `executeInternalRpc`'s
    //   try. `countsAgainstBreaker` classifies a status-less `Error` as `owner-fault`, and five of
    //   them open the breaker on all five routes. The `sawCircuitOpen` assertion catches that.
    // - leave the preflight but put it back under `call`'s try and the breaker stays clean while
    //   the catch records `veyviz_api_downstream_command_failures_total{service: 'tenancy'}` once
    //   per attempt. The count assertion catches that, and nothing else in this file does.
    const service = new PlatformTenantsService();
    const rawCall = (
      service as unknown as {
        call<T>(
          command: string,
          payload: Record<string, unknown>,
          validate: (result: unknown) => T,
        ): Promise<T>;
      }
    ).call.bind(service);

    let sawCircuitOpen = false;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const thrown: unknown = await rawCall(
        'tenancy.tenant.list',
        { tenantId: 'not-platform' },
        (result) => result,
      ).catch((error: unknown) => error);
      if (
        thrown instanceof HttpException &&
        JSON.stringify(thrown.getResponse()).includes('CIRCUIT_OPEN')
      ) {
        sawCircuitOpen = true;
      }
    }

    expect(sawCircuitOpen).toBe(false);
    // The counter's label is `service: 'tenancy'`. Eight refusals to build a call are not eight
    // tenancy command failures — there is no downstream command to have failed.
    expect(await downstreamFailureCount()).toBe(0);
    // Fails closed before the network, in every version of the code — this pins that half.
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('still answers a malformed reply with the same 502 it always did', async () => {
    // The classification moved; the operator-visible answer must not have. If routing validation
    // through the failure path had changed the status or the sentence, the fix would have traded
    // one RCA class 2 for another.
    mockSend.mockReturnValue(of({ items: [] }));

    const error = (await new PlatformTenantsService()
      .listTenants()
      .catch((thrown: unknown) => thrown)) as HttpException;

    expect(error).toBeInstanceOf(BadGatewayException);
    expect(error.getStatus()).toBe(502);
    expect(error.message).toContain(
      'tenancy.tenant.list did not return a tenant list',
    );
  });

  it('counts a malformed reply on every route, not only the inventory', async () => {
    // The shape checks live on five routes and the counting has to be a property of `call`, not
    // something re-remembered per route. Two more routes, two more counts.
    mockSend.mockReturnValue(of({ operationId: 'op-1', state: 'RUNNING' }));
    await new PlatformTenantsService()
      .getOperation('op-1')
      .catch((thrown: unknown) => thrown);
    expect(await downstreamFailureCount()).toBe(1);

    mockSend.mockReturnValue(of({ id: 'tenant-1', slug: 'kgf-studio' }));
    await new PlatformTenantsService()
      .getTenant('tenant-1')
      .catch((thrown: unknown) => thrown);
    expect(await downstreamFailureCount()).toBe(2);
  });

  it('does not let a malformed reply wipe the breaker failures already banked', async () => {
    // The finding round 5 left open, and the one the table row above cannot see: it is not only
    // that a malformed reply failed to COUNT, it is that it RESET. `executeInternalRpc` calls
    // `breaker.recordSuccess()` the instant the transport resolves, and `recordSuccess` zeroes the
    // failure counter — so a route that answered garbage between two real outages kept handing the
    // breaker a clean slate. Four banked failures plus one malformed reply must be five, not zero.
    const service = new PlatformTenantsService();

    // Two calls x one retry each = four recorded failures, one short of the threshold of five.
    upstreamRejects(
      Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
    );
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const stillClosed = (await service
        .listTenants()
        .catch((thrown: unknown) => thrown)) as HttpException;
      expect(JSON.stringify(stillClosed.getResponse())).not.toContain(
        'CIRCUIT_OPEN',
      );
    }

    // The fifth failure arrives as an intact reply this route cannot use. Same 502 to the operator.
    mockSend.mockReturnValue(of({ items: [] }));
    const malformed = (await service
      .listTenants()
      .catch((thrown: unknown) => thrown)) as HttpException;
    expect(malformed.getStatus()).toBe(502);

    // And the breaker is now open, which is only true if the malformed reply was counted rather
    // than treated as the success that clears the four before it.
    const blocked = (await service
      .listTenants()
      .catch((thrown: unknown) => thrown)) as HttpException;
    expect(JSON.stringify(blocked.getResponse())).toContain('CIRCUIT_OPEN');
  });

  it('never counts its own circuit-open short-circuit as a downstream command failure', async () => {
    // The breaker reporting itself. The failures that opened it were already counted once each;
    // counting the blocked traffic too would multiply one outage by however much of it arrived.
    const service = new PlatformTenantsService();
    upstreamRejects(
      Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
    );
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await service.listTenants().catch((thrown: unknown) => thrown);
    }
    const beforeBlocked = await downstreamFailureCount();

    const blocked = (await service
      .listTenants()
      .catch((thrown: unknown) => thrown)) as HttpException;
    expect(JSON.stringify(blocked.getResponse())).toContain('CIRCUIT_OPEN');
    expect(await downstreamFailureCount()).toBe(beforeBlocked);
  });

  it('closes the client on module destroy', async () => {
    const service = new PlatformTenantsService();
    await service.onModuleDestroy();
    expect(mockClose).toHaveBeenCalled();
  });
});

/* =============================================================================================
 * The write surface: create, read-one, approve, and the operation timeline.
 *
 * `services/tenancy` has answered all four commands since `f84a1a5e` and nothing in this
 * repository could call them. These tests are about the four things this layer actually decides:
 * who the actor is, what the platform scope is, what an assertion says, and how an owner's
 * failure is translated. Everything else belongs to the owner and is not re-asserted here.
 * ========================================================================================== */

const OPERATOR: RequestUser = {
  sub: 'operator-1',
  principalType: 'user',
  email: 'ops@veyviz.com',
  tenantId: 'veyviz-operators',
  roles: [],
  permissions: [],
  sid: 'sid-1',
  jti: 'jti-1',
  raw: {},
};

const TENANT_UUID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

const CREATE_BODY = {
  slug: 'kgf-studio',
  displayName: 'KGF Studio',
  planId: 'premium',
  adminEmail: 'owner@kgf-studio.example',
  idempotencyKey: 'key-1',
};

const ACCEPTED = {
  tenantId: TENANT_UUID,
  operationId: 'op-1',
  state: 'PENDING',
};

const APPROVED = {
  ...TENANT_RECORD,
  id: TENANT_UUID,
  approvedBy: 'operator-1',
};

const OPERATION_RECORD = {
  operationId: 'op-1',
  idempotencyKey: 'key-1',
  operationType: 'tenant.create',
  desiredRevision: 1,
  state: 'RUNNING',
  stepResults: [],
  attemptCount: 1,
  actorId: 'operator-1',
};

function lastCall() {
  const calls = mockSend.mock.calls;
  return calls[calls.length - 1] as [{ cmd: string }, Record<string, unknown>];
}

/** Decodes an unpadded base64url JWT segment the way `services/tenancy` does. */
function decodeSegment(segment: string): Record<string, unknown> {
  return JSON.parse(
    Buffer.from(segment, 'base64url').toString('utf8'),
  ) as Record<string, unknown>;
}

describe('PlatformTenantsService — the tenant write surface', () => {
  const ASSERTION_KEYS = [
    'TENANCY_OPERATOR_ASSERTION_SECRET',
    'TENANCY_OPERATOR_ASSERTION_SECRETS',
    'TENANCY_OPERATOR_ASSERTION_ACTIVE_KID',
    'TENANCY_OPERATOR_ASSERTION_MAX_TTL_SEC',
    'FORENSICS_SERVICE_JWT_SECRET',
    'FORENSICS_SERVICE_JWT_SECRETS',
    'FORENSICS_SERVICE_JWT_ACTIVE_KID',
  ] as const;
  const original = new Map<string, string | undefined>();
  const ASSERTION_SECRET = 'tenancy-operator-assertion-secret';

  beforeAll(() => {
    for (const key of ASSERTION_KEYS) original.set(key, process.env[key]);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
    process.env.PLATFORM_TENANTS_INTERNAL_RPC_TIMEOUT_MS = '60';
    for (const key of ASSERTION_KEYS) delete process.env[key];
    process.env.TENANCY_OPERATOR_ASSERTION_SECRET = ASSERTION_SECRET;
  });

  afterAll(() => {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('sends tenancy.tenant.create platform-scoped, with the actor taken from the session', async () => {
    mockSend.mockReturnValue(of(ACCEPTED));

    await expect(
      new PlatformTenantsService().createTenant(CREATE_BODY, OPERATOR),
    ).resolves.toEqual(ACCEPTED);

    const [pattern, payload] = lastCall();
    expect(pattern).toEqual({ cmd: 'tenancy.tenant.create' });
    expect(payload.tenantId).toBe(PLATFORM_TENANT_ID);
    expect(payload.internalToken).toBe('internal-token');
    expect(payload.actorId).toBe('operator-1');
    // The first administrator's address, threaded through unchanged. Without it `services/iam`'s
    // four invitation commands have no caller and nobody is ever invited to a new tenant
    // (`delivery/contract-requests/l2-5.md` request 1). NOT normalised here — the owner lowercases
    // and validates, and a second normaliser is a second thing that can disagree with the first.
    expect(payload.adminEmail).toBe('owner@kgf-studio.example');
    // The exact key set, so a later field cannot be smuggled onto the wire by a spread.
    expect(Object.keys(payload).sort()).toEqual([
      'actorId',
      'adminEmail',
      'displayName',
      'idempotencyKey',
      'internalToken',
      'planId',
      'slug',
      'tenantId',
    ]);
  });

  it('carries the two contact fields when they are supplied, and only then', async () => {
    mockSend.mockReturnValue(of(ACCEPTED));

    await new PlatformTenantsService().createTenant(
      {
        ...CREATE_BODY,
        contactPhone: '+91 98765 43210',
        businessAddress: '12 MG Road, Bengaluru 560001',
      },
      OPERATOR,
    );

    const [, payload] = lastCall();
    expect(payload.contactPhone).toBe('+91 98765 43210');
    expect(payload.businessAddress).toBe('12 MG Road, Bengaluru 560001');

    // The absent case is already pinned by the exact key set in the test above: a create without
    // them must put neither key on the wire, so the owner never has to decide what an empty string
    // means. Both halves matter, and they are asserted in the two places that can see them.
    //
    // MUTATION PROOF: make either spread unconditional in `createTenant` and the key-set assertion
    // in 'sends tenancy.tenant.create platform-scoped…' goes red; delete either line and this test
    // goes red at `undefined`.
  });

  it('never lets a body-supplied actorId become the recorded creator', async () => {
    mockSend.mockReturnValue(of(ACCEPTED));

    await new PlatformTenantsService().createTenant(
      { ...CREATE_BODY, actorId: 'somebody-else' } as never,
      OPERATOR,
    );

    // The schema refuses this body at the controller. This is the second, load-bearing half: even
    // a body that reached the service carrying an actor cannot put one on the wire, because the
    // payload is built field by field from the verified principal rather than spread.
    const [, payload] = lastCall();
    expect(payload.actorId).toBe('operator-1');
  });

  it('refuses an unauthenticated caller and a machine identity, without spending an RPC', async () => {
    const service = new PlatformTenantsService();

    await expect(service.createTenant(CREATE_BODY, undefined)).rejects.toThrow(
      UnauthorizedException,
    );
    // `PlatformRealmGuard` proves the caller's REALM. It says nothing about whether the principal
    // inside that realm is a person, and a service client provisioned there would otherwise land
    // in `createdBy`/`approvedBy` as a human.
    await expect(
      service.createTenant(CREATE_BODY, {
        ...OPERATOR,
        principalType: 'client',
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.approveTenant(TENANT_UUID, {
        ...OPERATOR,
        principalType: 'device',
      }),
    ).rejects.toThrow(ForbiddenException);

    expect(mockSend).not.toHaveBeenCalled();
  });

  it.each([
    [null],
    [undefined],
    [[]],
    [{}],
    [{ tenantId: TENANT_UUID, operationId: 'op-1' }],
    [{ tenantId: TENANT_UUID, operationId: 'op-1', state: '' }],
  ])('refuses to present %p as an accepted create', async (answer) => {
    mockSend.mockReturnValue(of(answer));

    await expect(
      new PlatformTenantsService().createTenant(CREATE_BODY, OPERATOR),
    ).rejects.toThrow(BadGatewayException);
  });

  it('sends tenancy.tenant.get and keeps a 404 a 404 — that one IS about the tenant', async () => {
    mockSend.mockReturnValue(of({ ...TENANT_RECORD, id: TENANT_UUID }));
    await new PlatformTenantsService().getTenant(TENANT_UUID);

    const [pattern, payload] = lastCall();
    expect(pattern).toEqual({ cmd: 'tenancy.tenant.get' });
    expect(payload).toEqual({
      tenantId: PLATFORM_TENANT_ID,
      id: TENANT_UUID,
      internalToken: 'internal-token',
    });

    upstreamRejects({
      status: 404,
      statusCode: 404,
      message: `no tenant with id ${TENANT_UUID}`,
    });
    await expect(
      new PlatformTenantsService().getTenant(TENANT_UUID),
    ).rejects.toThrow(NotFoundException);
  });

  it('keeps absent, refused and unreachable three different answers', async () => {
    // ABSENT — the owner looked and there is no such tenant.
    upstreamRejects({ status: 404, statusCode: 404, message: 'no tenant' });
    await expect(
      new PlatformTenantsService().getTenant(TENANT_UUID),
    ).rejects.toThrow(NotFoundException);

    // REFUSED — tenancy authenticates the GATEWAY, so its 403 is about our token or our
    // assertion secret, never about the operator's permission. Relaying it would tell an operator
    // who does hold `platform.tenants.view` that they are not allowed.
    upstreamRejects({
      status: 403,
      statusCode: 403,
      message: "platform-scope commands require tenantId 'platform'",
    });
    const refused = await new PlatformTenantsService()
      .getTenant(TENANT_UUID)
      .catch((thrown: unknown) => thrown);
    expect(refused).toBeInstanceOf(BadGatewayException);
    expect(refused).not.toBeInstanceOf(ForbiddenException);

    // UNREACHABLE — the socket is accepted and nothing ever answers.
    mockSend.mockReturnValue(NEVER);
    const hung = (await new PlatformTenantsService()
      .getTenant(TENANT_UUID)
      .catch((thrown: unknown) => thrown)) as HttpException;
    expect(hung.getStatus()).toBe(504);
  });

  it('sends tenancy.operation.get, and an unserved command never reads as "no such operation"', async () => {
    mockSend.mockReturnValue(of(OPERATION_RECORD));
    await expect(
      new PlatformTenantsService().getOperation('op-1'),
    ).resolves.toEqual(OPERATION_RECORD);

    const [pattern, payload] = lastCall();
    expect(pattern).toEqual({ cmd: 'tenancy.operation.get' });
    expect(payload).toEqual({
      tenantId: PLATFORM_TENANT_ID,
      operationId: 'op-1',
      internalToken: 'internal-token',
    });

    // What Nest TCP answers when the remote registers no handler for the pattern
    // (`@nestjs/microservices/constants.js` NO_MESSAGE_HANDLER). It must never render as a 404,
    // which would tell an operator their operation does not exist when in fact nothing answered —
    // and it must not collapse into the same generic 500 an unexpected fault produces, because the
    // remedy is different: deploy the handler, versus go and look at the pod.
    upstreamRejects(
      'There is no matching message handler defined in the remote service.',
    );
    const unserved = (await new PlatformTenantsService()
      .getOperation('op-1')
      .catch((thrown: unknown) => thrown)) as HttpException;
    expect(unserved).not.toBeInstanceOf(NotFoundException);
    expect(unserved).toBeInstanceOf(BadGatewayException);
    expect(unserved.getStatus()).toBe(502);
    expect(unserved.message).toContain(
      'tenancy service does not serve this command',
    );
  });

  it('refuses an operation record with no step timeline', async () => {
    // Absent and empty are different facts the console draws differently: "nothing has run yet"
    // versus "the read did not work".
    const { stepResults: _dropped, ...withoutSteps } = OPERATION_RECORD;
    mockSend.mockReturnValue(of(withoutSteps));

    await expect(
      new PlatformTenantsService().getOperation('op-1'),
    ).rejects.toThrow(BadGatewayException);

    mockSend.mockReturnValue(of({ ...OPERATION_RECORD, stepResults: [] }));
    await expect(
      new PlatformTenantsService().getOperation('op-1'),
    ).resolves.toMatchObject({ stepResults: [] });
  });

  it('mints an approval assertion carrying every claim l1-3 part 2 names', async () => {
    mockSend.mockReturnValue(of(APPROVED));

    await new PlatformTenantsService().approveTenant(TENANT_UUID, OPERATOR);

    const [pattern, payload] = lastCall();
    expect(pattern).toEqual({ cmd: 'tenancy.tenant.approve' });
    // The shared internal token stays exactly where it is: both checks run, and neither
    // substitutes for the other.
    expect(Object.keys(payload).sort()).toEqual([
      'id',
      'internalToken',
      'operatorAssertion',
      'tenantId',
    ]);

    const [header, claims, signature] = (
      payload.operatorAssertion as string
    ).split('.');

    // Decoded claims, not "a string was produced". Every one of these is compared for EQUALITY by
    // `services/tenancy/src/operator-assertion.ts`, so a wrong value here is a refused approval.
    expect(decodeSegment(header)).toMatchObject({ alg: 'HS256', typ: 'JWT' });
    const decoded = decodeSegment(claims);
    expect(decoded).toMatchObject({
      iss: 'veyviz-api-gateway',
      sub: 'api-gateway',
      aud: 'veyviz-tenancy-service',
      tokenUse: 'internal_service',
      purpose: 'tenancy.tenant.approve',
      permission: 'platform.tenants.approve',
      tenantId: PLATFORM_TENANT_ID,
      targetTenantId: TENANT_UUID,
      requestedBy: {
        sub: 'operator-1',
        email: 'ops@veyviz.com',
        // A machine identity must never stand in for a human approving a tenant, and the verifier
        // refuses an ABSENT principal type too. `requireHumanOperator` is what makes this literal
        // honest rather than a laundering step.
        principalType: 'user',
        sid: 'sid-1',
        jti: 'jti-1',
      },
    });

    // The verifier accepts at most 300 seconds of ITS OWN clock, so an over-long ticket is
    // refused there; l1-3 asks for 120 and that is what has to be on the wire.
    const ttl = (decoded.exp as number) - (decoded.iat as number);
    expect(ttl).toBe(120);

    // Signed with the TENANCY ring, verified here with node:crypto rather than with the same jose
    // call that produced it — an independent recomputation, not a twin of the producer.
    // `issueInternalServiceJwt` defaults to the FORENSICS key ring, which is deliberately unset
    // above: a token signed with that secret would be unverifiable on the tenancy side and the
    // failure would surface as an opaque 403 from the owner.
    const expected = createHmac('sha256', ASSERTION_SECRET)
      .update(`${header}.${claims}`)
      .digest('base64url');
    expect(signature).toBe(expected);
    // 32 HMAC bytes is exactly 43 unpadded base64url characters, and the verifier refuses any
    // other length before it decodes anything.
    expect(signature).toHaveLength(43);
  });

  // THE ASSERTION'S `purpose` IS THE COMMAND, AND THE TWO LIFECYCLE DIRECTIONS DO NOT SHARE A
  // TICKET even though they share a permission. `requireOperatorAssertion` compares `purpose` for
  // equality against the command it is answering, so a suspend ticket presented at reactivate is
  // refused.
  //
  // IT USED TO BE A HARD-CODED `'tenancy.tenant.approve'`. Adding a second caller without
  // parameterising it would have minted approve tickets for suspend calls, which the owner then
  // refuses — a 502 that reads to an operator as a permission problem.
  //
  // MUTATION PROOF: put the literal `'tenancy.tenant.approve'` back as `purpose` in
  // `mintOperatorAssertion` and both rows here go red.
  it.each([
    ['suspendTenant', 'tenancy.tenant.suspend'],
    ['reactivateTenant', 'tenancy.tenant.reactivate'],
  ] as const)(
    '%s mints an assertion bound to its own command and to platform.tenants.suspend',
    async (method, command) => {
      mockSend.mockReturnValue(of(ACCEPTED));

      await expect(
        new PlatformTenantsService()[method](
          TENANT_UUID,
          { idempotencyKey: 'stop-1', reason: 'subscription lapsed' },
          OPERATOR,
        ),
      ).resolves.toEqual(ACCEPTED);

      const [pattern, payload] = lastCall();
      expect(pattern).toEqual({ cmd: command });
      expect(payload.tenantId).toBe(PLATFORM_TENANT_ID);
      // The exact key set, so a later field cannot be smuggled onto the wire by a spread — and so
      // that `actorId` is provably NOT among them: who stopped a customer comes from the signed
      // claims, never from the payload.
      expect(Object.keys(payload).sort()).toEqual([
        'id',
        'idempotencyKey',
        'internalToken',
        'operatorAssertion',
        'reason',
        'tenantId',
      ]);

      const claims = decodeSegment(
        (payload.operatorAssertion as string).split('.')[1],
      );
      expect(claims).toMatchObject({
        purpose: command,
        permission: 'platform.tenants.suspend',
        tenantId: PLATFORM_TENANT_ID,
        targetTenantId: TENANT_UUID,
        requestedBy: { sub: 'operator-1', principalType: 'user' },
      });
    },
  );

  /**
   * THE CONFIRMATION HAS TO REACH THE WIRE, and this test exists because a mutation proved nothing
   * else checked that.
   *
   * A test on the CONTROLLER already asserts it hands the body to this service untouched — and that
   * is a different claim. `deleteTenant` builds the RPC payload field by field (deliberately: a
   * spread would put the caller back in charge of who is recorded), so the confirmation can be
   * dropped HERE, one layer below everything the controller spec can see.
   *
   * MEASURED, NOT REASONED: deleting the `confirmSlug` line from `PlatformTenantsService.deleteTenant`
   * left both gateway suites GREEN at 110/110. What that mutation ships is a confirmation that is
   * decorative — every deletion reaches the owner unconfirmed, so a live customer can never be
   * deleted at all, and if the owner's rule were ever relaxed to match, the token would be gone with
   * nothing noticing.
   *
   * MUTATION PROOF: remove `...(input.confirmSlug ? { confirmSlug: input.confirmSlug } : {})` from
   * `deleteTenant` and the key-set assertion goes red.
   */
  it('deleteTenant puts the confirmation on the wire, and no actor field with it', async () => {
    mockSend.mockReturnValue(of(ACCEPTED));

    await expect(
      new PlatformTenantsService().deleteTenant(
        TENANT_UUID,
        {
          idempotencyKey: 'remove-1',
          confirmSlug: 'kgf-studio',
          reason: 'customer closed their account',
        },
        OPERATOR,
      ),
    ).resolves.toEqual(ACCEPTED);

    const [pattern, payload] = lastCall();
    expect(pattern).toEqual({ cmd: 'tenancy.tenant.delete' });
    // The EXACT key set, which is what carries both halves: `confirmSlug` is present, and `actorId`
    // is provably absent — who ordered a customer's deletion comes from the signed claims.
    expect(Object.keys(payload).sort()).toEqual([
      'confirmSlug',
      'id',
      'idempotencyKey',
      'internalToken',
      'operatorAssertion',
      'reason',
      'tenantId',
    ]);
    expect(payload.confirmSlug).toBe('kgf-studio');

    // Bound to ITS OWN command and to the delete permission, so a suspend ticket cannot drive a
    // deletion even though both are operator writes on the same surface.
    const claims = decodeSegment(
      (payload.operatorAssertion as string).split('.')[1],
    );
    expect(claims).toMatchObject({
      purpose: 'tenancy.tenant.delete',
      permission: 'platform.tenants.delete',
      targetTenantId: TENANT_UUID,
      requestedBy: { sub: 'operator-1', principalType: 'user' },
    });
  });

  /**
   * A retry carries NO idempotency key and NO confirmation — the exact key set is how that stays
   * true. It opens no operation, so there is nothing for a key to deduplicate.
   *
   * MUTATION PROOF: add `idempotencyKey` to the retry payload, or bind the assertion to
   * `platform.tenants.delete` instead of `platform.operations.retry`, and this goes red.
   */
  /**
   * THE REASON HAS TO REACH THE WIRE, and this test exists because the retry route shipped with the
   * opposite: a `reason` bounded by the schema, declared on the wire type, bounded again at the
   * owner's door, and then dropped by the owner's service — with a comment claiming it "reaches the
   * record". The exact key set below is what stops the same defect arriving here, one layer down from
   * anything the controller spec can see.
   *
   * MUTATION PROOF: delete the `reason: input.reason` line from `acceptTenantVerification` and the
   * key-set assertion goes red. Bind the assertion to `platform.operations.retry` instead of
   * `platform.tenants.verify` and the claims assertion goes red.
   */
  it('acceptTenantVerification sends the reason, no key, and mints against platform.tenants.verify', async () => {
    mockSend.mockReturnValue(of(ACCEPTED));

    await expect(
      new PlatformTenantsService().acceptTenantVerification(
        TENANT_UUID,
        { reason: 'keycloak is unreachable and the realm was checked by hand' },
        OPERATOR,
      ),
    ).resolves.toEqual(ACCEPTED);

    const [pattern, payload] = lastCall();
    expect(pattern).toEqual({ cmd: 'tenancy.tenant.accept-verification' });
    // No `idempotencyKey`: it opens no operation. No `actorId`: who accepted a customer without a
    // check comes from the signed claims and never from a payload.
    expect(Object.keys(payload).sort()).toEqual([
      'id',
      'internalToken',
      'operatorAssertion',
      'reason',
      'tenantId',
    ]);
    expect(payload.reason).toBe(
      'keycloak is unreachable and the realm was checked by hand',
    );

    const claims = decodeSegment(
      (payload.operatorAssertion as string).split('.')[1],
    );
    expect(claims).toMatchObject({
      purpose: 'tenancy.tenant.accept-verification',
      // Its own key. An operator entitled to press "try again" is not thereby entitled to say "call
      // it verified", and a retry ticket must not drive an acceptance.
      permission: 'platform.tenants.verify',
      targetTenantId: TENANT_UUID,
      requestedBy: { sub: 'operator-1', principalType: 'user' },
    });
  });

  it('retryTenantOperation sends no key, and mints against platform.operations.retry', async () => {
    mockSend.mockReturnValue(of(ACCEPTED));

    await expect(
      new PlatformTenantsService().retryTenantOperation(
        TENANT_UUID,
        {},
        OPERATOR,
      ),
    ).resolves.toEqual(ACCEPTED);

    const [pattern, payload] = lastCall();
    expect(pattern).toEqual({ cmd: 'tenancy.tenant.retry' });
    expect(Object.keys(payload).sort()).toEqual([
      'id',
      'internalToken',
      'operatorAssertion',
      'tenantId',
    ]);

    const claims = decodeSegment(
      (payload.operatorAssertion as string).split('.')[1],
    );
    expect(claims).toMatchObject({
      purpose: 'tenancy.tenant.retry',
      // The catalogue's own key for re-driving an operation, under `platform.operations` rather than
      // `platform.tenants`. A retry that minted against the delete permission would demand a far
      // more consequential grant than re-running a converge needs.
      permission: 'platform.operations.retry',
      targetTenantId: TENANT_UUID,
    });
  });

  it('refuses a machine identity on both recovery routes too, without spending an RPC', async () => {
    // Same rule as the lifecycle pair below, and it has to be asserted separately because these two
    // are not routed through `lifecycleCommand`: a service client provisioned in the operator realm
    // would otherwise land in the audit row as the human who ordered a customer's deletion.
    const service = new PlatformTenantsService();

    await expect(
      service.deleteTenant(
        TENANT_UUID,
        { idempotencyKey: 'remove-1', confirmSlug: 'kgf-studio' },
        undefined,
      ),
    ).rejects.toThrow(UnauthorizedException);
    await expect(
      service.retryTenantOperation(
        TENANT_UUID,
        {},
        {
          ...OPERATOR,
          principalType: 'client',
        },
      ),
    ).rejects.toThrow();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('refuses a machine identity on both lifecycle directions, without spending an RPC', async () => {
    // Stopping a paying customer's service is at least as consequential as approving one, so the
    // same rule applies: `PlatformRealmGuard` proves the caller's REALM and says nothing about
    // whether the principal inside it is a person. A service client provisioned in the operator
    // realm would otherwise land in the audit row as the human who ordered a shutdown.
    const service = new PlatformTenantsService();
    const body = { idempotencyKey: 'stop-1' };

    await expect(
      service.suspendTenant(TENANT_UUID, body, undefined),
    ).rejects.toThrow(UnauthorizedException);
    await expect(
      service.reactivateTenant(TENANT_UUID, body, {
        ...OPERATOR,
        principalType: 'client',
      }),
    ).rejects.toThrow();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('refuses a suspension answered without an operation to follow', async () => {
    // RCA class 2 on the one route where it costs the most. A 202 whose body carries no operation
    // id is, on screen, indistinguishable from a suspension that never happened — the console has
    // nothing to poll and renders the customer as still running.
    mockSend.mockReturnValue(of({ tenantId: TENANT_UUID, state: 'PENDING' }));

    const error = (await new PlatformTenantsService()
      .suspendTenant(TENANT_UUID, { idempotencyKey: 'stop-1' }, OPERATOR)
      .catch((thrown: unknown) => thrown)) as HttpException;

    expect(error).toBeInstanceOf(BadGatewayException);
    expect(error.getStatus()).toBe(502);
  });

  it('binds the assertion to the tenant in the path, so a ticket cannot be replayed elsewhere', async () => {
    mockSend.mockReturnValue(of(APPROVED));
    const other = '9f8e7d6c-5b4a-4938-8271-6a5b4c3d2e1f';

    await new PlatformTenantsService().approveTenant(other, {
      ...OPERATOR,
      email: undefined,
      sid: undefined,
      jti: undefined,
    });

    const [, payload] = lastCall();
    const claims = decodeSegment(
      (payload.operatorAssertion as string).split('.')[1],
    );
    expect(claims.targetTenantId).toBe(other);
    expect(payload.id).toBe(other);
    // Absent optionals are omitted, not sent as undefined-shaped keys.
    expect(claims.requestedBy).toEqual({
      sub: 'operator-1',
      principalType: 'user',
    });
  });

  it('answers 502, not 403, when this gateway cannot mint an assertion at all', async () => {
    delete process.env.TENANCY_OPERATOR_ASSERTION_SECRET;

    const error = await new PlatformTenantsService()
      .approveTenant(TENANT_UUID, OPERATOR)
      .catch((thrown: unknown) => thrown);

    // The signing secret is deployment's, not the operator's. Answering 403 would tell an
    // operator who genuinely holds `platform.tenants.approve` that they are not permitted.
    expect(error).toBeInstanceOf(BadGatewayException);
    expect(error).not.toBeInstanceOf(ForbiddenException);
    // And nothing is sent: a half-formed approval never reaches the owner.
    expect(mockSend).not.toHaveBeenCalled();
    // The refusal names neither the env key nor a path — it crosses back to a browser.
    expect(
      JSON.stringify((error as HttpException).getResponse()),
    ).not.toContain('TENANCY_OPERATOR_ASSERTION');
  });

  it('refuses an "approved" answer that names no approver', async () => {
    // `approvedBy` is the only durable record that a human authorised this provision. A record
    // that comes back without one is not an approval, and rendering it as one would send a tenant
    // into provisioning with that record missing.
    const { approvedBy: _dropped, ...withoutApprover } = APPROVED;
    mockSend.mockReturnValue(of(withoutApprover));

    await expect(
      new PlatformTenantsService().approveTenant(TENANT_UUID, OPERATOR),
    ).rejects.toThrow(BadGatewayException);
  });

  /* -------------------------------------------------------------------------------------------
   * THE KID, AND WHY AN UNSET ONE IS THE DANGEROUS CASE.
   *
   * `issueInternalServiceJwt` falls back to `FORENSICS_SERVICE_JWT_ACTIVE_KID` when it is handed
   * no active kid. A tenancy deployment with a single secret and no kid is a PERMITTED
   * configuration, so the fallback is reachable in production: the gateway would stamp the
   * forensics kid onto a token signed with the tenancy secret, and `operator-assertion.ts:189`
   * filters the ring by that kid, finds nothing, and refuses. Every approval becomes a 502 that
   * reads like the operator's fault.
   * ---------------------------------------------------------------------------------------- */

  it('never stamps the forensics kid on a tenancy assertion when the tenancy kid is unset', async () => {
    process.env.FORENSICS_SERVICE_JWT_SECRET = 'forensics-secret';
    process.env.FORENSICS_SERVICE_JWT_ACTIVE_KID = 'forensics-2026-08';
    mockSend.mockReturnValue(of(APPROVED));

    await new PlatformTenantsService().approveTenant(TENANT_UUID, OPERATOR);

    const [, payload] = lastCall();
    const [header] = (payload.operatorAssertion as string).split('.');
    // No kid at all — which is exactly what a single-secret tenancy verifier holds, so the
    // unfiltered ring is tried and the signature verifies.
    expect(decodeSegment(header).kid).toBeUndefined();
  });

  it('uses the tenancy kid when the tenancy kid IS set, forensics or not', async () => {
    process.env.FORENSICS_SERVICE_JWT_ACTIVE_KID = 'forensics-2026-08';
    process.env.TENANCY_OPERATOR_ASSERTION_ACTIVE_KID = 'tenancy-2026-08';
    delete process.env.TENANCY_OPERATOR_ASSERTION_SECRET;
    process.env.TENANCY_OPERATOR_ASSERTION_SECRETS = `tenancy-2026-08=${ASSERTION_SECRET},tenancy-2026-09=next-secret`;
    mockSend.mockReturnValue(of(APPROVED));

    await new PlatformTenantsService().approveTenant(TENANT_UUID, OPERATOR);

    const [, payload] = lastCall();
    const [header, claims, signature] = (
      payload.operatorAssertion as string
    ).split('.');
    expect(decodeSegment(header).kid).toBe('tenancy-2026-08');
    // Signed with the secret that kid names, not merely labelled with it.
    expect(signature).toBe(
      createHmac('sha256', ASSERTION_SECRET)
        .update(`${header}.${claims}`)
        .digest('base64url'),
    );
  });

  /* -------------------------------------------------------------------------------------------
   * ONE RING GRAMMAR, NOT TWO.
   *
   * These four strings are the cross-parser table. `services/tenancy` refuses every one of them
   * outright (`operator-assertion.ts:387`, pinned on its own side by
   * `tenancy-command.controller.spec.ts`'s "the ring grammar is the same one the gateway signs
   * under"). The permissive gateway grammar used to ACCEPT all four, so a cell configured with any
   * of them deployed healthy, signed happily, and failed on the first approval an operator
   * attempted — the worst possible moment to discover a configuration error.
   * ---------------------------------------------------------------------------------------- */

  const REFUSED_RINGS: Array<[string, string]> = [
    ['a bare secret with no kid', 'bare-secret-with-no-kid'],
    ['an entry whose kid is empty', '=secret-with-empty-kid'],
    ['an empty entry beside a good one', 'old=first-secret,'],
    ['two secrets answering to one kid', 'dup=first-secret,dup=second-secret'],
  ];

  it.each(REFUSED_RINGS)(
    'refuses to mint under %s, the same ring the verifier refuses',
    async (_label, ring) => {
      delete process.env.TENANCY_OPERATOR_ASSERTION_SECRET;
      process.env.TENANCY_OPERATOR_ASSERTION_SECRETS = ring;

      const error = await new PlatformTenantsService()
        .approveTenant(TENANT_UUID, OPERATOR)
        .catch((thrown: unknown) => thrown);

      expect(error).toBeInstanceOf(BadGatewayException);
      expect(error).not.toBeInstanceOf(ForbiddenException);
      // Nothing reaches the owner: a token the verifier is guaranteed to refuse is not sent.
      expect(mockSend).not.toHaveBeenCalled();
      // And the refusal still names neither the env key nor the secret.
      expect(
        JSON.stringify((error as HttpException).getResponse()),
      ).not.toContain('TENANCY_OPERATOR_ASSERTION');
    },
  );

  it('mints under a well-formed ring — strict is not "refuse everything"', async () => {
    delete process.env.TENANCY_OPERATOR_ASSERTION_SECRET;
    process.env.TENANCY_OPERATOR_ASSERTION_SECRETS = `old=${ASSERTION_SECRET},new=next-secret`;
    mockSend.mockReturnValue(of(APPROVED));

    await new PlatformTenantsService().approveTenant(TENANT_UUID, OPERATOR);

    const [, payload] = lastCall();
    const [header, claims, signature] = (
      payload.operatorAssertion as string
    ).split('.');
    // No active kid configured, so the first entry signs — and it is a REAL entry, kid and all.
    expect(decodeSegment(header).kid).toBe('old');
    expect(signature).toBe(
      createHmac('sha256', ASSERTION_SECRET)
        .update(`${header}.${claims}`)
        .digest('base64url'),
    );
  });

  /* -------------------------------------------------------------------------------------------
   * THE LIFETIME CEILING IS THE VERIFIER'S, AND THIS SIDE HAS TO READ IT.
   *
   * `TENANCY_OPERATOR_ASSERTION_MAX_TTL_SEC` can only LOWER the verifier's 300-second ceiling
   * (`operator-assertion.ts:330`). A cell that tightens it to 60 would refuse every 120-second
   * assertion this gateway minted, and the refusal reaches the operator as a 502 about somebody
   * else's verifier rather than as the setting it is.
   * ---------------------------------------------------------------------------------------- */

  function mintedTtl(payload: Record<string, unknown>): number {
    const claims = decodeSegment(
      (payload.operatorAssertion as string).split('.')[1],
    );
    return (claims.exp as number) - (claims.iat as number);
  }

  it('mints no longer than the ceiling this cell configures its verifier with', async () => {
    process.env.TENANCY_OPERATOR_ASSERTION_MAX_TTL_SEC = '60';
    mockSend.mockReturnValue(of(APPROVED));

    await new PlatformTenantsService().approveTenant(TENANT_UUID, OPERATOR);

    expect(mintedTtl(lastCall()[1])).toBe(60);
  });

  it('does not let a raised ceiling lengthen the ticket — 120 is ours, 300 is the hard cap', async () => {
    process.env.TENANCY_OPERATOR_ASSERTION_MAX_TTL_SEC = '900';
    mockSend.mockReturnValue(of(APPROVED));

    await new PlatformTenantsService().approveTenant(TENANT_UUID, OPERATOR);

    expect(mintedTtl(lastCall()[1])).toBe(120);
  });

  it('refuses here when the configured ceiling is below what any signer can mint', async () => {
    // `issueInternalServiceJwt` floors the lifetime at 30 seconds, so a 10-second ceiling is an
    // unsatisfiable configuration. Refusing at the gateway spends no RPC and reports the fault
    // where it is known, instead of minting a token the owner is certain to reject.
    process.env.TENANCY_OPERATOR_ASSERTION_MAX_TTL_SEC = '10';

    const error = await new PlatformTenantsService()
      .approveTenant(TENANT_UUID, OPERATOR)
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(BadGatewayException);
    expect(mockSend).not.toHaveBeenCalled();
  });
});

/* =============================================================================================
 * WHAT THE OPERATOR'S BROWSER ACTUALLY RECEIVES.
 *
 * Everything above asserts the exception this service throws. That is not the same claim as what
 * goes on the wire: `ProblemDetailsFilter` is `@Catch()` and rewrites anything it does not
 * recognise into a flat 500, so a service-level assertion can be green while four distinct origin
 * failures reach the console as one indistinguishable answer. These run the real filter over the
 * real thrown error and read the real response.
 *
 * The rule being pinned is delivery/03 class 2: ABSENT, REFUSED and UNREACHABLE must still be
 * three different answers after the last layer has had its say.
 * ========================================================================================== */

describe('PlatformTenantsService — the wire result, through ProblemDetailsFilter', () => {
  const appI18n = {
    localeFromRequest: () => 'en',
    t: (key: string) => key,
    formatZodIssues: () => [],
    translateMessage: (message: unknown) =>
      typeof message === 'string' ? message : undefined,
    formatValidationErrors: () => [],
  } as unknown as AppI18nService;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
    process.env.PLATFORM_TENANTS_INTERNAL_RPC_TIMEOUT_MS = '60';
  });

  /** Runs the route for real, catches whatever it throws, and lets the global filter answer. */
  async function wireResult(
    upstream: unknown,
    { rejects = true }: { rejects?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    mockSend.mockReturnValue(
      rejects ? throwError(() => upstream) : (upstream as never),
    );
    const thrown = await new PlatformTenantsService()
      .listTenants()
      .catch((error: unknown) => error);

    const response = {
      status: jest.fn().mockReturnThis(),
      type: jest.fn().mockReturnThis(),
      json: jest.fn(),
      setHeader: jest.fn(),
    };
    const silence = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    new ProblemDetailsFilter(appI18n).catch(thrown, {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => ({ method: 'GET', url: '/api/platform/tenants' }),
      }),
    } as never);
    silence.mockRestore();

    return response.json.mock.calls[0][0] as Record<string, unknown>;
  }

  it('gives four distinct answers to four distinct origin failures', async () => {
    // ABSENT — the owner looked and there is nothing there.
    expect(
      await wireResult({ status: 404, statusCode: 404, message: 'no tenant' }),
    ).toMatchObject({ status: 404 });

    // UNSERVED — nothing answered the command at all. A deployment fault, and never a statement
    // about the thing asked for. Before this it was a bare 500, identical to the row below it.
    expect(
      await wireResult(
        'There is no matching message handler defined in the remote service.',
      ),
    ).toMatchObject({ status: 502 });

    // UNREACHABLE — the socket kept dying through the whole retry budget. Retryable, so 503.
    expect(
      await wireResult(
        Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
      ),
    ).toMatchObject({ status: 503 });

    // HUNG — accepted and never answered. The timeout path, already 504 and still 504.
    expect(await wireResult(NEVER, { rejects: false })).toMatchObject({
      status: 504,
    });
  });

  it('leaves a genuinely unexpected fault as the 500 it is', async () => {
    // The control. If everything became 502/503 the test above would prove nothing.
    const problem = await wireResult(new Error('something nobody predicted'));
    expect(problem.status).toBe(500);
    // And the message never crosses back to the browser.
    expect(JSON.stringify(problem)).not.toContain('nobody predicted');
  });

  it('never leaks the internal reason of a 5xx to the operator', async () => {
    for (const upstream of [
      'There is no matching message handler defined in the remote service.',
      Object.assign(new Error('read ECONNRESET 10.0.0.7:7015'), {
        code: 'ECONNRESET',
      }),
    ]) {
      const body = JSON.stringify(await wireResult(upstream));
      expect(body).not.toContain('message handler');
      expect(body).not.toContain('10.0.0.7');
    }
  });

  /**
   * THE OWNER'S STATED REFUSAL CODE HAS TO REACH THE BROWSER, and it was measured NOT reaching it.
   *
   * `deleteTenant`'s own docblock says a missing confirmation "comes back as the owner's 400 with its own
   * code, which is exactly what a console needs to raise the confirm prompt". It did not:
   * `throwRpcHttpException` rebuilds the exception from the message alone, so the body was
   * `{ message, error: 'Bad Request', statusCode: 400 }` and every one of the twelve `tenancy_*` codes was
   * dropped one hop short of the console. The operator console therefore had four sentences for twelve
   * refusals, and no way at all to tell "type the customer's name back" from "your reason is too long".
   *
   * Asserted THROUGH THE REAL FILTER, which is the only thing that proves the whole chain: the extractor
   * can be right while the filter's own `readCode` refuses the value, and that would be a green unit test
   * over a browser that still learns nothing.
   */
  it('carries the owner’s refusal code to the wire on 400, 404 and 409', async () => {
    for (const [status, code] of [
      [400, 'tenancy_deletion_confirmation_required'],
      [404, 'tenancy_operation_for_tenant_not_found'],
      [409, 'tenancy_verification_not_acceptable'],
    ] as const) {
      const problem = await wireResult({
        status,
        statusCode: status,
        message: {
          code,
          message: 'the owner’s own sentence',
          statusCode: status,
        },
      });
      expect(`${status}:${problem.status}:${problem.code}`).toBe(
        `${status}:${status}:${code}`,
      );
    }
  });

  it('carries the owner’s own sentence beside it, so the detail is not lost to the code', async () => {
    const problem = await wireResult({
      status: 409,
      statusCode: 409,
      message: {
        code: 'tenancy_lifecycle_operation_in_flight',
        message: 'a suspend is already in flight over this tenant',
        statusCode: 409,
      },
    });
    expect(problem.detail).toBe(
      'a suspend is already in flight over this tenant',
    );
  });

  it('states NO code on a 5xx, because a 5xx code can be a syscall value', async () => {
    // `ECONNRESET` is a fact about our infrastructure, not an owner-stated reason. The filter scrubs a
    // code off a server error for that reason, and this branch must not re-add one underneath it.
    for (const upstream of [
      Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
      'There is no matching message handler defined in the remote service.',
      new Error('something nobody predicted'),
    ]) {
      const problem = await wireResult(upstream);
      expect(`${problem.status}:${problem.code ?? 'none'}`).toBe(
        `${problem.status}:none`,
      );
    }
  });

  it('still answers 502 for a 401/403 the owner states, code or no code', async () => {
    // Tenancy authenticates the GATEWAY, not the operator. Relaying its 403 — or a code from it — would
    // tell an operator who does hold the permission that they do not, and the real fault is a missing
    // internal token on this side. That branch runs above the code relay and must keep winning.
    for (const status of [401, 403] as const) {
      const problem = await wireResult({
        status,
        statusCode: status,
        message: {
          code: 'tenancy_operator_assertion_invalid',
          statusCode: status,
        },
      });
      expect(`${status}:${problem.status}:${problem.code ?? 'none'}`).toBe(
        `${status}:502:none`,
      );
    }
  });
});
