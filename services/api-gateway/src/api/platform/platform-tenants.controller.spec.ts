import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import type { RequestUser } from '../../auth/types';
import { PlatformTenantsController } from './platform-tenants.controller';
import {
  PlatformOperationParamsSchema,
  PlatformTenantCreateSchema,
  PlatformTenantAcceptVerificationSchema,
  PlatformTenantDeleteSchema,
  PlatformTenantPurgeSchema,
  PlatformTenantLifecycleSchema,
  PlatformTenantParamsSchema,
  PlatformTenantRetrySchema,
} from './platform-tenants.dto';
import type { PlatformTenantsService } from './platform-tenants.service';

const OPERATOR: RequestUser = {
  sub: 'operator-1',
  principalType: 'user',
  tenantId: 'veyviz-operators',
  roles: [],
  permissions: [],
  raw: {},
};

const TENANT_UUID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('PlatformTenantsController', () => {
  const service = {
    listTenants: jest.fn(),
    createTenant: jest.fn(),
    getTenant: jest.fn(),
    approveTenant: jest.fn(),
    getOperation: jest.fn(),
    suspendTenant: jest.fn(),
    reactivateTenant: jest.fn(),
    retryTenantOperation: jest.fn(),
    deleteTenant: jest.fn(),
    acceptTenantVerification: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('gates the tenant inventory on platform.tenants.view', () => {
    const permissions = Reflect.getMetadata(
      PERMISSIONS_KEY,
      PlatformTenantsController.prototype.listTenants,
    );

    // Pinned to the exact key, not merely "some permission is required", so a rename that misses
    // this line cannot silently un-gate the route.
    //
    // What this permission does NOT do, because the claim was retracted and keeps being
    // re-learned: it is not what keeps a customer realm out. `platform.tenants.view` is **not**
    // seeded only in a `platform` IAM tenant — there is no seed anywhere, and
    // `CANONICAL_PERMISSION_CATALOG` is global, so any tenant can bind the key inside its own
    // realm. `PermissionsGuard` then resolves bindings in the AUTHENTICATED realm and finds it.
    // The realm is what keeps a customer session out, and `PlatformRealmGuard` is what enforces
    // it (`platform-realm.guard.ts`); this decorator is the second half, not the first.
    expect(permissions).toEqual(['platform.tenants.view']);
  });

  it('carries no role requirement, so platform access never rides on the customer admin role', () => {
    const handlerRoles = Reflect.getMetadata(
      ROLES_KEY,
      PlatformTenantsController.prototype.listTenants,
    );
    const classRoles = Reflect.getMetadata(
      ROLES_KEY,
      PlatformTenantsController,
    );

    expect(handlerRoles).toBeUndefined();
    expect(classRoles).toBeUndefined();
  });

  it('returns the inventory the service produced, unaltered', async () => {
    const inventory = {
      items: [{ id: 'tenant-1', slug: 'kgf-studio' }],
    };
    service.listTenants.mockResolvedValue(inventory);
    const controller = new PlatformTenantsController(
      service as unknown as PlatformTenantsService,
    );

    await expect(controller.listTenants()).resolves.toBe(inventory);
    expect(service.listTenants).toHaveBeenCalledWith();
  });

  /* ---------------------------------------------------------------------------------------
   * The write surface. Until these existed, `tenancy.tenant.create` / `.get` / `.approve` were
   * fully built, fully tested and completely unreachable: the gateway exposed one route into the
   * whole platform surface and it was a list. These tests pin the reach, not the behaviour —
   * every decision they gate on belongs to `services/tenancy`.
   * ------------------------------------------------------------------------------------- */

  function controller() {
    return new PlatformTenantsController(
      service as unknown as PlatformTenantsService,
    );
  }

  it.each([
    ['createTenant', 'tenants', RequestMethod.POST, 'platform.tenants.create'],
    ['getTenant', 'tenants/:id', RequestMethod.GET, 'platform.tenants.view'],
    [
      'approveTenant',
      'tenants/:id/approve',
      RequestMethod.POST,
      'platform.tenants.approve',
    ],
    [
      'getOperation',
      'operations/:operationId',
      RequestMethod.GET,
      'platform.tenants.view',
    ],
    // Pack 06 WI-3, register item T2-2. BOTH on `platform.tenants.suspend`, which is the whole of
    // the permission decision and is asserted here rather than argued: the canonical catalogue has
    // no `reactivate` action, so a key of its own would gate this route on something nothing seeds
    // and reactivate would be refused for every operator on every cell.
    [
      'suspendTenant',
      'tenants/:id/suspend',
      RequestMethod.POST,
      'platform.tenants.suspend',
    ],
    [
      'reactivateTenant',
      'tenants/:id/reactivate',
      RequestMethod.POST,
      'platform.tenants.suspend',
    ],
    // The two RECOVERY routes, and TWO DIFFERENT KEYS rather than one, which is the opposite call
    // from the pair above and right for the same reason that one is right. Suspend and reactivate
    // share a key because they are inverses: an operator who can stop a customer can start them
    // again, so holding one without the other buys an attacker nothing. Deletion has no inverse, and
    // re-running a converge costs a customer nothing — so `platform.operations.retry` (the
    // catalogue's own key for exactly this, enforced nowhere before now) and
    // `platform.tenants.delete` (in the catalogue since pack 05, gating no route before now) are
    // asserted separately. Both are granted to the operator in the same commit that adds these
    // routes; `operator-realm-bootstrap.service.spec.ts` asserts set equality against what this
    // module registers, so an enforced key with no grant and a granted key with no route are both
    // red there.
    [
      'retryTenantOperation',
      'tenants/:id/retry',
      RequestMethod.POST,
      'platform.operations.retry',
    ],
    // POST, NOT DELETE, and the path says `delete` rather than being the verb. The request carries a
    // body — an idempotency key, a reason, and the confirmation token — and a `DELETE` with a
    // required body is a shape proxies and fetch wrappers are entitled to drop.
    [
      'deleteTenant',
      'tenants/:id/delete',
      RequestMethod.POST,
      'platform.tenants.delete',
    ],
    // THE THIRD RECOVERY ROUTE, and the third key. `platform.tenants.verify` is new in the catalogue
    // and gates exactly this: accepting a customer whose verification could not be completed. Not
    // `platform.operations.retry`, because asking the machine to check again and recording the answer
    // it could not give are not the same power.
    [
      'acceptTenantVerification',
      'tenants/:id/accept-verification',
      RequestMethod.POST,
      'platform.tenants.verify',
    ],
  ])(
    '%s is reachable at the contracted path and gated on exactly one permission',
    (handler, path, method, permission) => {
      const target = (
        PlatformTenantsController.prototype as unknown as Record<
          string,
          () => unknown
        >
      )[handler];

      // The path and the verb are asserted, not merely the decorator's existence. "No HTTP route
      // creates a tenant" was true for two days with the command handler already written and
      // tested — a permission pinned on a handler nobody can reach proves nothing.
      expect(Reflect.getMetadata(PATH_METADATA, target)).toBe(path);
      expect(Reflect.getMetadata(METHOD_METADATA, target)).toBe(method);
      expect(Reflect.getMetadata(PERMISSIONS_KEY, target)).toEqual([
        permission,
      ]);
      // Same reason as the list route: a role check would additionally demand the customer-realm
      // `admin` role, which every customer admin holds and no platform operator needs.
      expect(Reflect.getMetadata(ROLES_KEY, target)).toBeUndefined();
    },
  );

  it('answers create with 202, because the owner has not provisioned anything yet', () => {
    // 201 would say the tenant exists and is finished. `tenancy.tenant.create` returns an
    // operation id precisely because it does not.
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        PlatformTenantsController.prototype.createTenant,
      ),
    ).toBe(202);
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        PlatformTenantsController.prototype.approveTenant,
      ),
    ).toBe(200);
  });

  // 202, LIKE CREATE AND UNLIKE APPROVE, and the difference is the product's rather than a
  // convention's. Approve writes a field and has already happened when it answers; these two enqueue
  // an operation and the customer is cut off seconds later, when the engine drives it. A 200 here
  // would tell an operator the customer was stopped at a moment when they demonstrably were not.
  //
  // MUTATION PROOF: change either route to `HttpStatus.OK` and this goes red.
  it('answers suspend and reactivate with 202, because the customer is not stopped yet', () => {
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        PlatformTenantsController.prototype.suspendTenant,
      ),
    ).toBe(202);
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        PlatformTenantsController.prototype.reactivateTenant,
      ),
    ).toBe(202);
  });

  // The recovery pair, on the same rule. A retry re-arms a row and a delete enqueues an operation;
  // in both cases the WORK happens when the engine next polls. A 200 on retry would tell an operator
  // the customer was fixed at the moment they were merely queued — which is the one thing a recovery
  // screen must not get wrong, because it is the screen somebody stares at while nothing happens.
  //
  // MUTATION PROOF: change either route to `HttpStatus.OK` and this goes red.
  it('answers retry and delete with 202, because the engine has not run yet', () => {
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        PlatformTenantsController.prototype.retryTenantOperation,
      ),
    ).toBe(202);
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        PlatformTenantsController.prototype.deleteTenant,
      ),
    ).toBe(202);
    // And the acceptance, for the sharpest version of the same reason: the acceptance write has
    // happened, the customer has not gone live. `activate` still has to run and still refuses a
    // customer with no live invitation, so a 200 here would report an outcome nobody has decided.
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        PlatformTenantsController.prototype.acceptTenantVerification,
      ),
    ).toBe(202);
  });

  // The operator comes from the verified session and the body carries only the reason. A body field
  // naming the actor is refused by `.strict()` one layer down; the load-bearing half here is that the
  // controller never reads one, and that the reason reaches the service rather than being dropped —
  // which is the exact defect the retry route shipped with.
  it('hands the acceptance the verified session and the reason, never an actor field', async () => {
    service.acceptTenantVerification.mockResolvedValue({ operationId: 'op-6' });
    const body = {
      reason: 'keycloak is unreachable and the realm was checked by hand',
    };
    const req = { user: OPERATOR } as never;

    await controller().acceptTenantVerification({ id: TENANT_UUID }, body, req);

    expect(service.acceptTenantVerification).toHaveBeenCalledWith(
      TENANT_UUID,
      body,
      OPERATOR,
    );
  });

  /**
   * THE CONFIRMATION IS RELAYED, NOT VALIDATED HERE, and this test is what pins that the controller
   * does not quietly acquire an opinion about it.
   *
   * The rule is "does this equal the tenant's own slug", and this service does not know the tenant's
   * slug — checking it here would mean fetching the aggregate and then holding a second copy of a
   * rule the owner already enforces, able to disagree with it. So the body goes through whole and the
   * owner's 400 comes back.
   *
   * MUTATION PROOF: make the controller drop `confirmSlug` before calling the service — spread only
   * `{ idempotencyKey, reason }` — and this goes red. That mutation is exactly how a confirmation
   * becomes decorative: every delete would reach the owner unconfirmed and be refused, or worse, be
   * accepted if the owner's rule were ever relaxed to match.
   */
  it('relays the deletion confirmation to the service untouched', async () => {
    service.deleteTenant.mockResolvedValue({ operationId: 'op-4' });
    const body = {
      idempotencyKey: 'remove-1',
      confirmSlug: 'acme-corp',
      reason: 'customer closed their account',
    };
    const req = { user: OPERATOR } as never;

    await controller().deleteTenant({ id: TENANT_UUID }, body, req);

    expect(service.deleteTenant).toHaveBeenCalledWith(
      TENANT_UUID,
      body,
      OPERATOR,
    );
  });

  // A retry body carries NO idempotency key, because a retry opens no operation — it re-arms the one
  // already on the tenant. `{}` is therefore a valid body, and the operator still comes from the
  // verified session and from nowhere else.
  it('hands retry the verified session and an empty body, never an actor field', async () => {
    service.retryTenantOperation.mockResolvedValue({ operationId: 'op-5' });
    const req = { user: OPERATOR } as never;

    await controller().retryTenantOperation({ id: TENANT_UUID }, {}, req);

    expect(service.retryTenantOperation).toHaveBeenCalledWith(
      TENANT_UUID,
      {},
      OPERATOR,
    );
  });

  // The operator comes from the verified session and the body carries only the two values the caller
  // owns. A body field naming the actor would be refused by `.strict()` one layer down; this is the
  // load-bearing half, which is that the controller never reads one.
  it('hands suspend and reactivate the verified session, the id, and nothing else', async () => {
    service.suspendTenant.mockResolvedValue({ operationId: 'op-2' });
    service.reactivateTenant.mockResolvedValue({ operationId: 'op-3' });
    const body = { idempotencyKey: 'stop-1', reason: 'subscription lapsed' };
    const req = { user: OPERATOR } as never;

    await controller().suspendTenant({ id: TENANT_UUID }, body, req);
    await controller().reactivateTenant({ id: TENANT_UUID }, body, req);

    expect(service.suspendTenant).toHaveBeenCalledWith(
      TENANT_UUID,
      body,
      OPERATOR,
    );
    expect(service.reactivateTenant).toHaveBeenCalledWith(
      TENANT_UUID,
      body,
      OPERATOR,
    );
  });

  it('hands the verified session to the service, never a body field', async () => {
    service.createTenant.mockResolvedValue({ operationId: 'op-1' });
    service.approveTenant.mockResolvedValue({ id: TENANT_UUID });
    const body = {
      slug: 'kgf-studio',
      displayName: 'KGF Studio',
      planId: 'premium',
      adminEmail: 'owner@kgf-studio.example',
      idempotencyKey: 'key-1',
    };
    const req = { user: OPERATOR } as never;

    await controller().createTenant(body, req);
    await controller().approveTenant({ id: TENANT_UUID }, req);

    expect(service.createTenant).toHaveBeenCalledWith(body, OPERATOR);
    expect(service.approveTenant).toHaveBeenCalledWith(TENANT_UUID, OPERATOR);
  });

  it('passes the validated id and operationId straight through', async () => {
    service.getTenant.mockResolvedValue({ id: TENANT_UUID });
    service.getOperation.mockResolvedValue({ operationId: 'op-1' });

    await controller().getTenant({ id: TENANT_UUID });
    await controller().getOperation({ operationId: 'op-1' });

    expect(service.getTenant).toHaveBeenCalledWith(TENANT_UUID);
    expect(service.getOperation).toHaveBeenCalledWith('op-1');
  });
});

describe('platform tenant lifecycle request schema', () => {
  const valid = { idempotencyKey: 'stop-1' };

  it('requires an idempotency key and never defaults one', () => {
    // A gateway-minted key would be fresh on every attempt, so the operator's browser resending
    // after a timeout would open a SECOND suspension — the guarantee present in the type and absent
    // in fact. The one decision only the caller can make is "is this the same request as last
    // time", so it is asked of the caller.
    //
    // MUTATION PROOF: give `idempotencyKey` a `.default(...)` or make it `.optional()` and the
    // first two assertions go red.
    expect(PlatformTenantLifecycleSchema.safeParse({}).success).toBe(false);
    expect(
      PlatformTenantLifecycleSchema.safeParse({ idempotencyKey: '   ' })
        .success,
    ).toBe(false);
    expect(
      PlatformTenantLifecycleSchema.safeParse({
        idempotencyKey: 'x'.repeat(201),
      }).success,
    ).toBe(false);
  });

  it('refuses a body that names its own actor', () => {
    // `actorId` becomes the operation's audit row — the only durable record of who ordered a paying
    // customer's service stopped. Refused loudly rather than stripped, same rule and same reason as
    // the create schema: a caller that believed it set the actor and was silently overridden is the
    // RCA class 2 shape this repo keeps paying for.
    expect(
      PlatformTenantLifecycleSchema.safeParse({
        ...valid,
        actorId: 'somebody-else',
      }).success,
    ).toBe(false);
    expect(
      Object.keys(PlatformTenantLifecycleSchema.parse(valid)),
    ).not.toContain('actorId');
  });

  it('accepts an optional operator reason and bounds it', () => {
    expect(
      PlatformTenantLifecycleSchema.parse({
        ...valid,
        reason: '  subscription lapsed  ',
      }).reason,
    ).toBe('subscription lapsed');
    expect(
      PlatformTenantLifecycleSchema.safeParse({
        ...valid,
        reason: 'x'.repeat(1001),
      }).success,
    ).toBe(false);
  });

  /**
   * THE SUSPEND SCHEMA MUST NOT ACCEPT A CONFIRMATION, and that is why the delete schema is written
   * out separately instead of extending this one.
   *
   * A caller that sent `confirmSlug` to `suspend` believed it was confirming something. `.strict()`
   * makes that a 400 — but only while this schema has no such key, which is exactly what extending
   * would have quietly taken away.
   *
   * MUTATION PROOF: add `confirmSlug: z.string().optional()` to `PlatformTenantLifecycleSchema`, or
   * rewrite `PlatformTenantDeleteSchema` as `PlatformTenantLifecycleSchema.extend({ confirmSlug })`,
   * and this goes red.
   */
  it('refuses a confirmation on a suspend, which is not a route that confirms anything', () => {
    expect(
      PlatformTenantLifecycleSchema.safeParse({
        ...valid,
        confirmSlug: 'acme-corp',
      }).success,
    ).toBe(false);
  });
});

describe('platform tenant delete request schema', () => {
  const valid = { idempotencyKey: 'remove-1' };

  /**
   * `confirmSlug` IS OPTIONAL HERE AND CONDITIONALLY REQUIRED BY THE OWNER, and this test pins that
   * the gateway declines to guess.
   *
   * Whether the token is required depends on the tenant's CURRENT lifecycle state, which this schema
   * has never read. A `.refine()` here could only guess — and either guess is a real defect: demand
   * it always, and a customer whose provisioning never finished cannot be cleared without an operator
   * typing a slug for a tenant that was never servable; demand it never, and a live customer is
   * marked for deletion by a body that confirmed nothing.
   *
   * MUTATION PROOF: make `confirmSlug` required and the first assertion goes red.
   */
  it('accepts a body with no confirmation, leaving the rule to the owner', () => {
    expect(PlatformTenantDeleteSchema.safeParse(valid).success).toBe(true);
    expect(
      PlatformTenantDeleteSchema.parse({
        ...valid,
        confirmSlug: '  acme-corp  ',
      }).confirmSlug,
    ).toBe('acme-corp');
  });

  it('refuses a blank confirmation rather than passing it on as supplied', () => {
    // A blank token is no token, and it must not reach the owner looking like one. Trimmed to empty
    // then `.min(1)`, so `'   '` is a 400 here rather than a `confirmSlug: ''` the owner has to
    // interpret.
    expect(
      PlatformTenantDeleteSchema.safeParse({ ...valid, confirmSlug: '   ' })
        .success,
    ).toBe(false);
    expect(
      PlatformTenantDeleteSchema.safeParse({
        ...valid,
        confirmSlug: 'x'.repeat(64),
      }).success,
    ).toBe(false);
  });

  it('requires an idempotency key and refuses a body that names its own actor', () => {
    expect(PlatformTenantDeleteSchema.safeParse({}).success).toBe(false);
    expect(
      PlatformTenantDeleteSchema.safeParse({
        ...valid,
        actorId: 'somebody-else',
      }).success,
    ).toBe(false);
  });
});

/**
 * THE PURGE BODY, AND THE ONE RULE THIS LAYER ENFORCES INSTEAD OF RELAYING.
 *
 * Delete's schema deliberately declines to decide whether a confirmation is needed, because the answer
 * depends on the tenant's state and this schema has never read a tenant. Purge inverts that for a
 * reason rather than by preference: there is no lifecycle state in which destroying every owner
 * service's data for a customer is harmless, so nothing has to be READ to know the token is required —
 * which is the exact condition delete's own note names as what would be needed before this side could
 * enforce it.
 */
describe('platform tenant purge request schema', () => {
  const valid = {
    idempotencyKey: 'purge-1',
    confirmSlug: 'acme-corp',
    reason: 'customer closed their account',
  };

  /**
   * MUTATION PROOF: make `confirmSlug` `.optional()` on `PlatformTenantPurgeSchema` and the first
   * assertion goes red, while every delete assertion above stays green — which is what proves the two
   * schemas are genuinely separate rather than one wearing two names.
   */
  it('refuses a purge that confirms nothing, unlike a delete', () => {
    expect(
      PlatformTenantPurgeSchema.safeParse({
        idempotencyKey: valid.idempotencyKey,
        reason: valid.reason,
      }).success,
    ).toBe(false);
    // Blank and whitespace are no token either, and must not reach the owner looking like one.
    expect(
      PlatformTenantPurgeSchema.safeParse({ ...valid, confirmSlug: '   ' })
        .success,
    ).toBe(false);
    // The control: the same body WITH a confirmation is accepted, and the token arrives trimmed.
    expect(
      PlatformTenantPurgeSchema.parse({
        ...valid,
        confirmSlug: '  acme-corp  ',
      }).confirmSlug,
    ).toBe('acme-corp');
  });

  /**
   * MUTATION PROOF: make `reason` `.optional()` and the first assertion goes red. An act this
   * destructive is not its own record — "the operator pressed the button" is the only answer an
   * optional field can leave behind, and it is not an answer to why a customer's data was destroyed.
   */
  it('refuses a purge with no reason, and one that names its own actor', () => {
    expect(
      PlatformTenantPurgeSchema.safeParse({
        idempotencyKey: valid.idempotencyKey,
        confirmSlug: valid.confirmSlug,
      }).success,
    ).toBe(false);
    expect(PlatformTenantPurgeSchema.safeParse({}).success).toBe(false);
    // `.strict()`: the actor comes from the verified session, and a body that named one believed it
    // could choose who is on the audit row.
    expect(
      PlatformTenantPurgeSchema.safeParse({
        ...valid,
        actorId: 'somebody-else',
      }).success,
    ).toBe(false);
    // The same bounds every string on this surface carries, because they all reach a comparison one
    // service out.
    expect(
      PlatformTenantPurgeSchema.safeParse({
        ...valid,
        reason: 'x'.repeat(1001),
      }).success,
    ).toBe(false);
    expect(
      PlatformTenantPurgeSchema.safeParse({
        ...valid,
        confirmSlug: 'x'.repeat(64),
      }).success,
    ).toBe(false);
  });

  /**
   * THE DELETE SCHEMA MUST NOT INHERIT PURGE'S REQUIREMENT, which is the other half of writing them
   * apart. A delete body with no confirmation is legitimate — the owner decides — and if these two were
   * one schema, tightening the purge would have silently demanded a typed name for a customer whose
   * provisioning never finished.
   */
  it('leaves the delete schema exactly as permissive as it was', () => {
    expect(
      PlatformTenantDeleteSchema.safeParse({ idempotencyKey: 'remove-1' })
        .success,
    ).toBe(true);
  });
});

describe('platform tenant retry request schema', () => {
  /**
   * NO IDEMPOTENCY KEY, and it is the only write on this surface without one.
   *
   * A retry opens no operation — it re-arms the one already on the tenant, under a compare-and-set on
   * its failed state — so there is no second document a key could deduplicate, and requiring one
   * would be asking the caller for a promise nothing checks.
   *
   * MUTATION PROOF: add `idempotencyKey: z.string().min(1)` to `PlatformTenantRetrySchema` and the
   * first assertion goes red.
   */
  it('accepts an empty body, because a retry deduplicates on state rather than on a key', () => {
    expect(PlatformTenantRetrySchema.safeParse({}).success).toBe(true);
    expect(
      PlatformTenantRetrySchema.parse({ reason: '  try again  ' }).reason,
    ).toBe('try again');
  });

  it('still refuses an unrecognised key, so a caller cannot believe it named an operation', () => {
    // `.strict()` is what stops a caller supplying `operationId` and believing it chose which
    // operation was retried. The owner always retries the tenant's NEWEST — see
    // `TenancyTenantRetryRequest` for why letting a caller name an older one would put two operations
    // on one tenant's lifecycle.
    expect(
      PlatformTenantRetrySchema.safeParse({ operationId: 'op-1' }).success,
    ).toBe(false);
    expect(
      PlatformTenantRetrySchema.safeParse({ actorId: 'somebody-else' }).success,
    ).toBe(false);
  });
});

describe('platform tenant request schemas', () => {
  const validCreate = {
    slug: 'kgf-studio',
    displayName: 'KGF Studio',
    planId: 'premium',
    adminEmail: 'owner@kgf-studio.example',
    idempotencyKey: 'key-1',
  };

  it('requires the first administrator, and never invents one', () => {
    // A tenant nobody can sign in to is not a delivered tenant, and IAM cannot invent an address
    // (`delivery/contract-requests/l2-5.md` request 1). REQUIRED rather than optional was checked
    // rather than assumed: at the time this landed the only callers of this route in the
    // repository were its own specs — the web BFF implements GET on `/web-api/platform/tenants`
    // and nothing else — so nothing in the product was broken by requiring it.
    //
    // MUTATION PROOF: mark `adminEmail` `.optional()` and the first two assertions go red.
    const { adminEmail: _dropped, ...withoutAdmin } = validCreate;
    expect(PlatformTenantCreateSchema.safeParse(withoutAdmin).success).toBe(
      false,
    );
    expect(
      PlatformTenantCreateSchema.safeParse({ ...validCreate, adminEmail: '' })
        .success,
    ).toBe(false);
    // Trimmed but NOT lowercased. `services/tenancy` owns the grammar and normalises before it
    // stores; a gateway that folded the case too would be a second normaliser that can disagree.
    expect(
      PlatformTenantCreateSchema.parse({
        ...validCreate,
        adminEmail: '  Owner@KGF-Studio.example  ',
      }).adminEmail,
    ).toBe('Owner@KGF-Studio.example');
  });

  it('takes the two contact fields, and takes a create without them', () => {
    // OPTIONAL, and that is the compatibility claim: tenancy has never stored a phone number or a
    // postal address, so every create the console sends today omits both. `validCreate` has
    // neither, and it must still parse.
    //
    // MUTATION PROOF: drop `.optional()` from either field and the first assertion goes red.
    expect(PlatformTenantCreateSchema.safeParse(validCreate).success).toBe(
      true,
    );

    const accepted = PlatformTenantCreateSchema.parse({
      ...validCreate,
      contactPhone: '  +91 98765 43210  ',
      businessAddress: '  12 MG Road, Bengaluru 560001  ',
    });
    expect(accepted.contactPhone).toBe('+91 98765 43210');
    expect(accepted.businessAddress).toBe('12 MG Road, Bengaluru 560001');

    // Bounded here, shape-checked by the owner. 33 characters of phone and 501 of address are
    // refused before the round trip; `(044) 2345 6789` is a real number this must NOT refuse,
    // because a second grammar at this layer could only ever disagree with tenancy's.
    //
    // MUTATION PROOF: raise either `.max()` and the two refusals go red; add an E.164 `.regex()`
    // and the bracketed number goes red.
    expect(
      PlatformTenantCreateSchema.safeParse({
        ...validCreate,
        contactPhone: `+${'1'.repeat(32)}`,
      }).success,
    ).toBe(false);
    expect(
      PlatformTenantCreateSchema.safeParse({
        ...validCreate,
        businessAddress: 'a'.repeat(501),
      }).success,
    ).toBe(false);
    expect(
      PlatformTenantCreateSchema.safeParse({
        ...validCreate,
        contactPhone: '(044) 2345 6789',
      }).success,
    ).toBe(true);
  });

  it('refuses a body that names its own actor', () => {
    // `actorId` becomes `TenancyTenantRecord.createdBy` — the durable record of who asked for
    // this tenant. A caller-chosen one is the same defect `tenancy.tenant.approve` had surgery to
    // remove from `approvedBy`. Refused loudly rather than stripped: a caller that believed it
    // set the creator and was silently overridden is RCA class 2.
    const refused = PlatformTenantCreateSchema.safeParse({
      ...validCreate,
      actorId: 'somebody-else',
    });

    expect(refused.success).toBe(false);
    // And the accepted shape carries no actorId at all, so nothing downstream can read one.
    const accepted = PlatformTenantCreateSchema.parse(validCreate);
    expect(Object.keys(accepted)).not.toContain('actorId');
  });

  it('refuses a body that names its own tenant scope', () => {
    // `PlatformCommandGuard` pins this to the platform literal on the owner's side. Accepting one
    // here could only ever produce a 502 the operator cannot act on.
    expect(
      PlatformTenantCreateSchema.safeParse({
        ...validCreate,
        tenantId: 'kgf-studio',
      }).success,
    ).toBe(false);
  });

  it('requires an idempotency key and never defaults one', () => {
    const { idempotencyKey: _dropped, ...withoutKey } = validCreate;

    expect(PlatformTenantCreateSchema.safeParse(withoutKey).success).toBe(
      false,
    );
    expect(
      PlatformTenantCreateSchema.safeParse({
        ...validCreate,
        idempotencyKey: '',
      }).success,
    ).toBe(false);
    // A minted-here key would be fresh on every retry, so the retry idempotency exists to make
    // safe would mint a second tenant. The client is the only party that knows whether this is
    // the same request as last time.
    expect(PlatformTenantCreateSchema.parse(validCreate).idempotencyKey).toBe(
      'key-1',
    );
  });

  it('refuses any tenant id outside the canonical grammar, before an RPC is spent on it', () => {
    // Grammar restated from `services/tenancy/src/models/tenant.model.ts` TENANT_ID_PATTERN.
    expect(
      PlatformTenantParamsSchema.safeParse({
        id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
      }).success,
    ).toBe(true);

    for (const bad of [
      '3F2504E0-4F89-41D3-9A0C-0305E82C3301', // uppercase: a second spelling of one tenant
      'kgf-studio',
      '',
      '3f2504e0-4f89-01d3-9a0c-0305e82c3301', // version nibble 0
      '3f2504e0-4f89-41d3-ca0c-0305e82c3301', // variant nibble c
      '../../etc/passwd',
    ]) {
      expect(PlatformTenantParamsSchema.safeParse({ id: bad }).success).toBe(
        false,
      );
    }
  });

  it('bounds an operation id without inventing a grammar for it', () => {
    expect(
      PlatformOperationParamsSchema.safeParse({ operationId: 'op-1' }).success,
    ).toBe(true);
    expect(
      PlatformOperationParamsSchema.safeParse({ operationId: '' }).success,
    ).toBe(false);
    expect(
      PlatformOperationParamsSchema.safeParse({
        operationId: 'x'.repeat(201),
      }).success,
    ).toBe(false);
  });
});

describe('platform tenant accept-verification request schema', () => {
  /**
   * THE ONLY REQUIRED FREE-TEXT FIELD ON THIS SURFACE, and the asymmetry is the decision rather than
   * an oversight. Every other write here treats a reason as optional because the act is its own
   * record. This one records a customer as good on a person's word instead of on a machine check, so
   * the person's word IS the record and `{}` must be a 400.
   *
   * MUTATION PROOF: make `reason` `.optional()` and the first assertion goes red.
   */
  it('requires a reason, because this is the one write decided by a person', () => {
    expect(PlatformTenantAcceptVerificationSchema.safeParse({}).success).toBe(
      false,
    );
    expect(
      PlatformTenantAcceptVerificationSchema.safeParse({ reason: '   ' })
        .success,
    ).toBe(false);
    expect(
      PlatformTenantAcceptVerificationSchema.parse({
        reason: '  checked by hand  ',
      }).reason,
    ).toBe('checked by hand');
  });

  /**
   * NO IDEMPOTENCY KEY, and a body that sends one is a 400 rather than a silently ignored field.
   *
   * An acceptance opens no operation — it settles the one already on the tenant, under a
   * compare-and-set on the parked state — so a key here would be a promise nothing checks. This is
   * the same call the retry route makes, and the two are stated together in the route contract so a
   * console is never left guessing which writes take a token.
   *
   * MUTATION PROOF: drop `.strict()` and both of these go red.
   */
  it('refuses an idempotency key and any other field the caller invents', () => {
    expect(
      PlatformTenantAcceptVerificationSchema.safeParse({
        reason: 'checked by hand',
        idempotencyKey: 'accept-1',
      }).success,
    ).toBe(false);
    expect(
      PlatformTenantAcceptVerificationSchema.safeParse({
        reason: 'checked by hand',
        actorId: 'somebody-else',
      }).success,
    ).toBe(false);
  });

  it('bounds the reason at the door, like every other caller string on this surface', () => {
    expect(
      PlatformTenantAcceptVerificationSchema.safeParse({
        reason: 'x'.repeat(1001),
      }).success,
    ).toBe(false);
    expect(
      PlatformTenantAcceptVerificationSchema.safeParse({
        reason: 'x'.repeat(1000),
      }).success,
    ).toBe(true);
  });
});
