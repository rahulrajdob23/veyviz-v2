import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  RequestMethod,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import type { RequestUser } from '../../auth/types';
import { isPlatformRoutePath } from './platform-realm.guard';
import { PlatformOperatorsController } from './platform-operators.controller';
import { PlatformOperatorInviteSchema } from './platform-operators.dto';
import { PlatformOperatorsService } from './platform-operators.service';
import type { IamService } from '../iam/iam.service';

const OPERATOR: RequestUser = {
  sub: 'operator-1',
  principalType: 'user',
  tenantId: 'veyviz-operators',
  roles: [],
  permissions: [],
  raw: {},
};

const OPERATOR_REALM = 'veyviz-operators';
const COLLEAGUE = 'second.operator@veyviz.com';

/** One successful `iam.users.invite` reply, in the shape `InvitationView` really answers with. */
const invited = {
  success: true,
  tenantId: OPERATOR_REALM,
  email: COLLEAGUE,
  role: 'admin',
  status: 'pending',
  expiresAt: '2026-08-19T12:00:00.000Z',
  sentAt: '2026-08-18T12:00:00.000Z',
  resendCount: 0,
  // Present on purpose: both are real fields of the owner's reply and neither may reach a browser.
  userId: 'kc-user-2',
  invitedBy: 'operator-1',
  adminBindingPending: false,
  linkMailed: true,
};

function buildService(iam: Partial<IamService> = {}) {
  const stub = {
    listTenantInvitations: jest.fn(async () => ({
      items: [],
      truncated: false,
    })),
    inviteTenantUser: jest.fn(async () => invited),
    // Default UNRESOLVED, deliberately: the branch that must never leak the subject is the one that
    // runs when nothing is stubbed, so a test that forgets to arrange a name still exercises it.
    resolveUserDisplayName: jest.fn(async () => undefined),
    ...iam,
  };
  return {
    stub,
    service: new PlatformOperatorsService(stub as unknown as IamService),
  };
}

describe('PlatformOperatorsController', () => {
  const service = { listOperators: jest.fn(), inviteOperator: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('gates the staff list on platform.operators.view, not on the tenant read key', () => {
    // Pinned to the exact key rather than "some permission is required": a rename that misses this
    // line cannot silently un-gate it, and riding `platform.tenants.view` would make "may read the
    // customer inventory" quietly start meaning "may read the staff list" on every cell.
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        PlatformOperatorsController.prototype.listOperators,
      ),
    ).toEqual(['platform.operators.view']);
  });

  it('gates the invite on its OWN key, separate from the read', () => {
    // `invite` mints a principal who will hold every key in the platform block, including
    // `tenants.delete` and this key itself. Being entitled to see who is on staff is not being
    // entitled to add to it, and a shared key could never be un-shared once roles compose from it.
    const invite = Reflect.getMetadata(
      PERMISSIONS_KEY,
      PlatformOperatorsController.prototype.inviteOperator,
    );
    const view = Reflect.getMetadata(
      PERMISSIONS_KEY,
      PlatformOperatorsController.prototype.listOperators,
    );

    expect(invite).toEqual(['platform.operators.invite']);
    expect(invite).not.toEqual(view);
  });

  it('carries no role requirement, so staff access never rides on the customer admin role', () => {
    expect(
      Reflect.getMetadata(
        ROLES_KEY,
        PlatformOperatorsController.prototype.inviteOperator,
      ),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata(ROLES_KEY, PlatformOperatorsController),
    ).toBeUndefined();
  });

  it('mounts both routes INSIDE the platform fence', () => {
    // THE LOAD-BEARING ONE. `PlatformRealmGuard` decides on the path, not per route, so a
    // controller prefixed anything but `api/platform` would be outside the fence entirely — the
    // operator's own session would be refused there by the inverse fence, and a customer session
    // would meet only the permission check, which a customer realm can satisfy by binding the key
    // inside its own tenant. `isPlatformRoutePath` is the guard's own function, so this cannot
    // agree with a second copy of the rule.
    const prefix = Reflect.getMetadata(
      PATH_METADATA,
      PlatformOperatorsController,
    );
    for (const handler of [
      PlatformOperatorsController.prototype.listOperators,
      PlatformOperatorsController.prototype.inviteOperator,
    ]) {
      const path = Reflect.getMetadata(PATH_METADATA, handler);
      expect(isPlatformRoutePath(`/${prefix}/${path}`)).toBe(true);
    }
  });

  it('answers the invite 202, never 201', () => {
    // A 201 would tell an operator their colleague exists. What has happened is that a link was
    // mailed; nobody holds any permission until the human redeems it and a read converges the
    // binding. Same contract as create and the lifecycle pair.
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        PlatformOperatorsController.prototype.inviteOperator,
      ),
    ).toBe(202);
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        PlatformOperatorsController.prototype.inviteOperator,
      ),
    ).toBe(RequestMethod.POST);
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        PlatformOperatorsController.prototype.listOperators,
      ),
    ).toBe(RequestMethod.GET);
  });

  it('hands the verified session to the service rather than anything off the body', async () => {
    const controller = new PlatformOperatorsController(
      service as unknown as PlatformOperatorsService,
    );

    await controller.inviteOperator({ email: COLLEAGUE }, {
      user: OPERATOR,
    } as never);

    expect(service.inviteOperator).toHaveBeenCalledWith(
      { email: COLLEAGUE },
      OPERATOR,
    );
  });
});

describe('the invite body admits an address and nothing else', () => {
  it('accepts a bare email', () => {
    expect(
      PlatformOperatorInviteSchema.safeParse({ email: COLLEAGUE }).success,
    ).toBe(true);
  });

  it.each(['tenantId', 'realm', 'role', 'actorId', 'permissions'])(
    'refuses a body naming %s',
    (field) => {
      // `.strict()` is what makes these refusals enforceable. Each is a decision the server takes:
      // which realm the account lands in, what the invitee will be able to do, and who is recorded
      // as having invited. A caller that believed it set one and was quietly overridden is the
      // defect class this repo keeps paying for, so it is refused loudly rather than ignored.
      expect(
        PlatformOperatorInviteSchema.safeParse({
          email: COLLEAGUE,
          [field]: 'anything',
        }).success,
      ).toBe(false);
    },
  );

  it('refuses a blank or over-long address before a round trip is spent on it', () => {
    expect(
      PlatformOperatorInviteSchema.safeParse({ email: '  ' }).success,
    ).toBe(false);
    expect(
      PlatformOperatorInviteSchema.safeParse({
        email: `${'a'.repeat(250)}@x.example`,
      }).success,
    ).toBe(false);
  });
});

describe('PlatformOperatorsService pins the realm and the role', () => {
  const previousRealm = process.env.PLATFORM_OPERATOR_REALM;

  beforeEach(() => {
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
  });

  afterAll(() => {
    if (previousRealm === undefined) delete process.env.PLATFORM_OPERATOR_REALM;
    else process.env.PLATFORM_OPERATOR_REALM = previousRealm;
  });

  it('invites into the configured operator realm — the one field a caller must never steer', async () => {
    // THE FINDING THIS TEST EXISTS FOR. `TenantInvitationService.invite` creates a Keycloak account
    // in whatever realm it is handed and binds `admin` there through `TENANT_BOOTSTRAP_ROLE_IDS`,
    // so a caller-supplied realm would mint an administrator inside a CUSTOMER's tenant holding
    // that customer's own `prod.admin`. The realm comes from the same reader `PlatformRealmGuard`
    // uses, so it cannot drift from the realm the caller had to be signed in to to get here.
    const { service, stub } = buildService();

    await service.inviteOperator({ email: COLLEAGUE }, OPERATOR);

    expect(stub.inviteTenantUser).toHaveBeenCalledWith(
      OPERATOR_REALM,
      expect.anything(),
      'operator-1',
    );
  });

  it('pins the realm role to admin, with no privilege parameter anywhere on the path', async () => {
    // `admin` is the only key of `TENANT_BOOTSTRAP_ROLE_IDS` that maps to `prod.admin`, the role
    // carrying `OPERATOR_PERMISSION_IDS`. A realm role outside that map grants NOTHING and only
    // says so in a log line, so a typo here mints an operator who can sign in and do nothing.
    const { service, stub } = buildService();

    await service.inviteOperator({ email: COLLEAGUE }, OPERATOR);

    expect(stub.inviteTenantUser).toHaveBeenCalledWith(
      OPERATOR_REALM,
      { email: COLLEAGUE, role: 'admin' },
      'operator-1',
    );
  });

  it('records the acting operator as the inviter, taken from the session', async () => {
    const { service, stub } = buildService();

    await service.inviteOperator(
      { email: COLLEAGUE },
      { ...OPERATOR, sub: 'operator-9' },
    );

    expect(stub.inviteTenantUser).toHaveBeenCalledWith(
      OPERATOR_REALM,
      expect.anything(),
      'operator-9',
    );
  });

  it('never lets the Keycloak user id or the inviter reach the caller', async () => {
    // Field by field, never a spread: the owner's reply carries both, and a spread is how they
    // would arrive in a browser the day a field is added upstream.
    const { service } = buildService();

    const answer = await service.inviteOperator({ email: COLLEAGUE }, OPERATOR);

    expect(answer).toEqual({ email: COLLEAGUE, expiresAt: invited.expiresAt });
  });

  it('refuses a non-human principal, so a service client cannot mint an operator', async () => {
    const { service } = buildService();

    await expect(
      service.inviteOperator(
        { email: COLLEAGUE },
        {
          ...OPERATOR,
          principalType: 'client',
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses when no identity reached it at all', async () => {
    const { service } = buildService();

    await expect(
      service.inviteOperator({ email: COLLEAGUE }, undefined),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refuses rather than defaulting when the realm is unconfigured', async () => {
    // A default here would name a realm `PlatformRealmGuard` does not admit, so the invitation
    // would be mailed to somebody who can never sign in with it. 503 says the deployment is
    // incomplete, which is true and is fixed by a deploy rather than by a retry.
    delete process.env.PLATFORM_OPERATOR_REALM;
    const { service, stub } = buildService();

    await expect(
      service.inviteOperator({ email: COLLEAGUE }, OPERATOR),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(service.listOperators()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(stub.inviteTenantUser).not.toHaveBeenCalled();
  });

  it('relays the owner’s refusal reason at 409 rather than flattening it', async () => {
    // `invite` answers a closed operator-safe vocabulary — already accepted, revoked, send cap,
    // an account it does not own — and each is something a human can act on differently. Collapsing
    // them into one status is what leaves a console with four sentences for fourteen answers.
    const { service } = buildService({
      inviteTenantUser: jest.fn(async () => ({
        success: false,
        degraded: false,
        reason: 'invitation_already_accepted',
      })),
    } as never);

    await expect(
      service.inviteOperator({ email: COLLEAGUE }, OPERATOR),
    ).rejects.toMatchObject({
      constructor: ConflictException,
      message: 'invitation_already_accepted',
    });
  });

  it('treats a refusal with no reason as a fault, never as a made-up one', async () => {
    const { service } = buildService({
      inviteTenantUser: jest.fn(async () => ({ success: false })),
    } as never);

    await expect(
      service.inviteOperator({ email: COLLEAGUE }, OPERATOR),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('treats a success with no expiry as a fault, rather than a link with no deadline', async () => {
    // The expiry is the only thing this answer tells an operator that they did not already know.
    // Defaulting it would invent a deadline; omitting it would leave the screen silent about the
    // one fact that expires.
    const { service } = buildService({
      inviteTenantUser: jest.fn(async () => ({
        success: true,
        email: COLLEAGUE,
      })),
    } as never);

    await expect(
      service.inviteOperator({ email: COLLEAGUE }, OPERATOR),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('reads the staff list from the configured realm and relays truncation', async () => {
    const { service, stub } = buildService({
      listTenantInvitations: jest.fn(async () => ({
        items: [{ email: COLLEAGUE }],
        truncated: true,
      })),
    } as never);

    await expect(service.listOperators()).resolves.toEqual({
      items: [{ email: COLLEAGUE }],
      truncated: true,
    });
    expect(stub.listTenantInvitations).toHaveBeenCalledWith(OPERATOR_REALM);
  });

  it('refuses a malformed list rather than answering an empty staff list', async () => {
    // RCA class 2. "Nobody else has been invited" and "the read did not work" are different
    // sentences and the console renders them differently, so the distinction has to survive here.
    for (const reply of [undefined, null, {}, { items: 'nope' }, []]) {
      const { service } = buildService({
        listTenantInvitations: jest.fn(async () => reply),
      } as never);
      await expect(service.listOperators()).rejects.toBeInstanceOf(
        BadGatewayException,
      );
    }
  });

  it('refuses a realm of whitespace, rather than reading a realm named "  "', async () => {
    // PINS THE TRIMMING READER. `readPlatformOperatorRealm` answers `undefined` for a blank value,
    // so a whitespace key is an unconfigured one and 503 is the same answer an absent key gets. A
    // raw `process.env.PLATFORM_OPERATOR_REALM` read here would pass the string through instead, and
    // the invitation would be minted in a realm no one can sign in to.
    process.env.PLATFORM_OPERATOR_REALM = '  ';
    const { service, stub } = buildService();

    await expect(service.listOperators()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(
      service.inviteOperator({ email: COLLEAGUE }, OPERATOR),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(stub.listTenantInvitations).not.toHaveBeenCalled();
    expect(stub.inviteTenantUser).not.toHaveBeenCalled();
  });
});

/**
 * THE INVITER IS A PERSON ON THE SCREEN, NEVER A SUBJECT.
 *
 * `invitedBy` is stored as a Keycloak subject and the standing constraint is that no internal
 * identifier is ever rendered. The console cannot resolve it itself — `PlatformRealmGuard`'s inverse
 * fence refuses an operator session everywhere outside `/api/platform`, so `/api/iam/**` is a 403 for
 * the only audience this screen has — which is why the replacement happens here.
 */
describe('PlatformOperatorsService names the inviter', () => {
  const previousRealm = process.env.PLATFORM_OPERATOR_REALM;

  const row = (invitedBy?: string) => ({
    email: COLLEAGUE,
    status: 'pending',
    ...(invitedBy ? { invitedBy } : {}),
  });

  const listing = (...items: unknown[]) => ({
    listTenantInvitations: jest.fn(async () => ({ items, truncated: false })),
  });

  beforeEach(() => {
    process.env.PLATFORM_OPERATOR_REALM = OPERATOR_REALM;
  });

  afterAll(() => {
    if (previousRealm === undefined) delete process.env.PLATFORM_OPERATOR_REALM;
    else process.env.PLATFORM_OPERATOR_REALM = previousRealm;
  });

  it('replaces the subject with the resolved name, asking the operator realm about it', async () => {
    const { service, stub } = buildService({
      ...listing(row('kc-subject-1')),
      resolveUserDisplayName: jest.fn(async () => 'first.operator@veyviz.com'),
    } as never);

    const { items } = await service.listOperators();

    expect(items).toEqual([
      {
        email: COLLEAGUE,
        status: 'pending',
        invitedBy: 'first.operator@veyviz.com',
      },
    ]);
    expect(stub.resolveUserDisplayName).toHaveBeenCalledWith(
      OPERATOR_REALM,
      'kc-subject-1',
    );
  });

  it.each([
    ['the name cannot be resolved', jest.fn(async () => undefined)],
    ['the resolve answers a blank', jest.fn(async () => '   ')],
    [
      'the lookup itself rejects',
      jest.fn(async () => {
        throw new Error('iam unreachable');
      }),
    ],
  ])(
    'drops the field when %s, and never falls back to the subject',
    async (_case, resolve) => {
      // THE MUTATION THIS PINS. Returning the subject on the unresolved branch would leak the exact
      // identifier this whole path exists to keep out — and it would leak it precisely when something
      // is already wrong. The console renders `invitedByUnknown` for an absent field, so dropping it
      // is both the safe answer and the honest one.
      const { service } = buildService({
        ...listing(row('kc-subject-1')),
        resolveUserDisplayName: resolve,
      } as never);

      const { items } = await service.listOperators();

      expect(items).toEqual([{ email: COLLEAGUE, status: 'pending' }]);
      expect(JSON.stringify(items)).not.toContain('kc-subject-1');
    },
  );

  it('leaves a row that never carried an inviter untouched, and spends no lookup on it', async () => {
    // The bootstrap Job invites the first operator with no human in the request, so an absent
    // `invitedBy` is a real answer rather than a gap.
    const { service, stub } = buildService(listing(row()) as never);

    await expect(service.listOperators()).resolves.toEqual({
      items: [{ email: COLLEAGUE, status: 'pending' }],
      truncated: false,
    });
    expect(stub.resolveUserDisplayName).not.toHaveBeenCalled();
  });

  it('asks once per person, not once per row', async () => {
    const { service, stub } = buildService({
      ...listing(row('kc-subject-1'), row('kc-subject-1'), row('kc-subject-2')),
      resolveUserDisplayName: jest.fn(
        async (_realm: string, sub: string) => `name-of-${sub}`,
      ),
    } as never);

    const { items } = await service.listOperators();

    expect(items).toEqual([
      {
        email: COLLEAGUE,
        status: 'pending',
        invitedBy: 'name-of-kc-subject-1',
      },
      {
        email: COLLEAGUE,
        status: 'pending',
        invitedBy: 'name-of-kc-subject-1',
      },
      {
        email: COLLEAGUE,
        status: 'pending',
        invitedBy: 'name-of-kc-subject-2',
      },
    ]);
    expect(stub.resolveUserDisplayName).toHaveBeenCalledTimes(2);
  });

  it('resolves one row without letting another row’s failure take the list down', async () => {
    const { service } = buildService({
      ...listing(row('kc-subject-1'), row('kc-subject-2')),
      resolveUserDisplayName: jest.fn(async (_realm: string, sub: string) => {
        if (sub === 'kc-subject-2') throw new Error('iam unreachable');
        return 'first.operator@veyviz.com';
      }),
    } as never);

    const { items } = await service.listOperators();

    expect(items).toEqual([
      {
        email: COLLEAGUE,
        status: 'pending',
        invitedBy: 'first.operator@veyviz.com',
      },
      { email: COLLEAGUE, status: 'pending' },
    ]);
  });
});
