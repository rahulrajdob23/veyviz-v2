import { PLATFORM_MESSAGES } from '@/i18n/messages/platform';
import {
  PLATFORM_STAFF_PATH,
  PLATFORM_STAFF_STATES,
  STAFF_NOTICE_MESSAGE_KEYS,
  STAFF_STATE_HELP_KEYS,
  STAFF_STATE_MESSAGE_KEYS,
  activeNavHref,
  platformOperatorInviteSchema,
  platformOperatorInvitedSchema,
  platformStaffListSchema,
  staffCanBeResent,
  staffInviteFailureCopy,
  staffMemberFromRow,
  type PlatformStaffRow,
} from '@/lib/platform/operator-portal';

/**
 * The Staff screen's whole decision surface.
 *
 * IT IS ALL HERE BECAUSE NONE OF IT CAN BE TESTED WHERE IT IS RENDERED: `jest.config.cjs` matches
 * `**\/*.spec.ts` under `testEnvironment: 'node'` with `jsx: 'preserve'`, so this package cannot
 * load a `.tsx` at all. `staff-workspace.tsx` therefore takes no decision of its own, and every
 * rule it obeys is pinned below.
 */

const accepted = (overrides: Partial<Extract<PlatformStaffRow, { success: true }>> = {}) =>
  ({
    success: true,
    email: 'colleague@veyviz.com',
    status: 'accepted',
    sentAt: '2026-08-18T09:00:00.000Z',
    expiresAt: '2026-08-19T09:00:00.000Z',
    linkMailed: true,
    adminBindingPending: false,
    ...overrides,
  }) as PlatformStaffRow;

describe('a staff row is reduced to one state, and never to a flattering one', () => {
  it('reports a colleague who accepted and holds a binding as working', () => {
    expect(staffMemberFromRow(accepted()).state).toBe('active');
  });

  /**
   * THE ROW THIS SCREEN WAS WORTH BUILDING FOR. `status: 'accepted'` alone says a human set a
   * password; it says nothing about whether they can press anything. Reporting this as `active`
   * would name somebody as staff who is refused on every route they try.
   */
  it('separates a colleague who signed in but holds no permissions yet', () => {
    expect(staffMemberFromRow(accepted({ adminBindingPending: true })).state).toBe(
      'awaitingAccess',
    );
  });

  it('separates a link that is in an inbox from one that never left', () => {
    expect(staffMemberFromRow(accepted({ status: 'pending', linkMailed: true })).state).toBe(
      'invited',
    );
    expect(staffMemberFromRow(accepted({ status: 'pending', linkMailed: false })).state).toBe(
      'notSent',
    );
  });

  it('reads an in-flight revocation as stopped, because there is no other action to offer', () => {
    expect(staffMemberFromRow(accepted({ status: 'revoked' })).state).toBe('stopped');
    expect(staffMemberFromRow(accepted({ status: 'revoking' })).state).toBe('stopped');
  });

  /**
   * A STATUS THIS BUILD HAS NEVER HEARD OF IS `unreadable`, NEVER `active`. A screen that fell
   * through to "working" would report a colleague as staff on the strength of a word it could not
   * read — the console's rule zero, in the one place a default would be invisible.
   */
  it('maps a status it does not know to unreadable, and marks the row degraded', () => {
    const member = staffMemberFromRow(accepted({ status: 'archived' }));

    expect(member.state).toBe('unreadable');
    expect(member.degraded).toBe(true);
  });

  it('keeps a converge that could not be made as unreadable, carrying its reason', () => {
    const member = staffMemberFromRow({
      success: false,
      degraded: true,
      reason: 'keycloak_unreachable',
      email: 'colleague@veyviz.com',
    });

    expect(member).toEqual({
      email: 'colleague@veyviz.com',
      state: 'unreadable',
      degraded: true,
      reason: 'keycloak_unreachable',
    });
  });

  /** `degraded` travels ALONGSIDE the state, so a warning never costs the answer beside it. */
  it('keeps a degraded but converged row on its real state', () => {
    const member = staffMemberFromRow(accepted({ degraded: true, reason: 'binding_orphaned' }));

    expect(member.state).toBe('active');
    expect(member.degraded).toBe(true);
    expect(member.reason).toBe('binding_orphaned');
  });

  it('omits the inviter rather than rendering an empty person', () => {
    // A NAME, never a subject: the gateway resolves `invitedBy` through
    // `iam.users.display-name.resolve` and drops the field when it cannot, so nothing reaching this
    // function is ever an identifier. The fixture says so rather than leaving a reader to assume.
    expect(staffMemberFromRow(accepted()).invitedBy).toBeUndefined();
    expect(staffMemberFromRow(accepted({ invitedBy: 'first.operator@veyviz.com' })).invitedBy).toBe(
      'first.operator@veyviz.com',
    );
  });
});

describe('the resend offer', () => {
  it('is withheld from a working colleague and from a stopped invitation', () => {
    expect(staffCanBeResent('active')).toBe(false);
    expect(staffCanBeResent('stopped')).toBe(false);
  });

  /**
   * OFFERED ON `unreadable`, deliberately: refusing the one available action on a row the console
   * cannot describe leaves the operator stuck. The owner refuses it if it is wrong.
   */
  it('is offered on every state the console can still act on, including unreadable', () => {
    for (const state of [
      'awaitingAccess',
      'invited',
      'notSent',
      'expired',
      'unreadable',
    ] as const) {
      expect(staffCanBeResent(state)).toBe(true);
    }
  });
});

describe('every state has a sentence, in both locales', () => {
  it('names a message key and a help key for each of the seven, and no extras', () => {
    expect(Object.keys(STAFF_STATE_MESSAGE_KEYS).sort()).toEqual([...PLATFORM_STAFF_STATES].sort());
    expect(Object.keys(STAFF_STATE_HELP_KEYS).sort()).toEqual([...PLATFORM_STAFF_STATES].sort());
  });

  /**
   * THE KEYS ARE LOOKED UP THROUGH A VARIABLE, so nothing else can catch a state whose copy was
   * never written — it renders as the key itself, in production, in both languages.
   */
  it('resolves every key against the real catalogue in English and Arabic', () => {
    const keys = [
      ...Object.values(STAFF_STATE_MESSAGE_KEYS),
      ...Object.values(STAFF_STATE_HELP_KEYS),
      ...Object.values(STAFF_NOTICE_MESSAGE_KEYS),
      'refusedWrite',
      'inviteRejected',
      'inviteRejectedNoDetail',
      'inviteConflict',
      'inviteConflictNoDetail',
      'inviteUnavailable',
      'resendReplaces',
      'consequence',
    ];

    for (const locale of ['en', 'ar'] as const) {
      const staff = PLATFORM_MESSAGES[locale].platform.staff as Record<string, unknown>;
      for (const key of keys) {
        expect(typeof staff[key]).toBe('string');
      }
    }
  });
});

describe('a failed invite always produces a sentence', () => {
  it('names the missing permission on a refusal, and on the hidden case too', () => {
    expect(staffInviteFailureCopy({ status: 'refused' })).toEqual({ key: 'refusedWrite' });
    expect(staffInviteFailureCopy({ status: 'hidden' })).toEqual({ key: 'refusedWrite' });
  });

  it('relays the owner’s own reason when it sent one, and stays silent about it when not', () => {
    expect(staffInviteFailureCopy({ status: 'conflict', detail: 'already accepted' })).toEqual({
      key: 'inviteConflict',
      detail: 'already accepted',
    });
    expect(staffInviteFailureCopy({ status: 'conflict' })).toEqual({
      key: 'inviteConflictNoDetail',
    });
    expect(staffInviteFailureCopy({ status: 'rejected', detail: 'bad address' })).toEqual({
      key: 'inviteRejected',
      detail: 'bad address',
    });
    expect(staffInviteFailureCopy({ status: 'rejected' })).toEqual({
      key: 'inviteRejectedNoDetail',
    });
  });

  /** UNKNOWN, NOT FAILED — an outcome nobody here can know must not be reported as a failure. */
  it('says the outcome is unknown when no answer arrived', () => {
    expect(staffInviteFailureCopy({ status: 'unavailable' })).toEqual({
      key: 'inviteUnavailable',
    });
  });
});

describe('the staff list schema is the second boundary on the read', () => {
  it('drops the Keycloak user id rather than relaying it to a browser', () => {
    const parsed = platformStaffListSchema.parse({
      items: [{ ...(accepted() as object), userId: 'kc-uuid-1' }],
      truncated: false,
    });

    expect(parsed.items[0]).not.toHaveProperty('userId');
  });

  /**
   * REQUIRED, NOT OPTIONAL-WITH-A-DEFAULT. A gateway that stopped sending `truncated` would
   * otherwise report a clipped list as complete — false completeness arriving through a schema.
   */
  it('refuses a list that does not say whether it was clipped', () => {
    expect(platformStaffListSchema.safeParse({ items: [] }).success).toBe(false);
  });

  it('refuses a row that claims neither success nor failure', () => {
    expect(
      platformStaffListSchema.safeParse({
        items: [{ email: 'x@veyviz.com' }],
        truncated: false,
      }).success,
    ).toBe(false);
  });
});

describe('the invite request and its answer', () => {
  /**
   * `.strict()` IS THE LOUD HALF. The gateway pins the realm and the role regardless — that is what
   * is load-bearing — but a caller that believed it set one and was quietly overridden is the
   * defect class this repo keeps paying for.
   */
  it('refuses a body that tries to name the realm, the tenant or the role', () => {
    for (const extra of [{ tenantId: 'kgf' }, { realm: 'kgf' }, { role: 'admin' }]) {
      expect(
        platformOperatorInviteSchema.safeParse({ email: 'c@veyviz.com', ...extra }).success,
      ).toBe(false);
    }
    expect(platformOperatorInviteSchema.safeParse({ email: 'c@veyviz.com' }).success).toBe(true);
  });

  /** The expiry is the one fact the operator did not already know, so an answer without it is not one. */
  it('refuses an acceptance with no expiry rather than inventing a deadline', () => {
    expect(platformOperatorInvitedSchema.safeParse({ email: 'c@veyviz.com' }).success).toBe(false);
    expect(
      platformOperatorInvitedSchema.safeParse({
        email: 'c@veyviz.com',
        expiresAt: '2026-08-19T09:00:00.000Z',
      }).success,
    ).toBe(true);
  });
});

describe('the console highlights exactly one navigation entry', () => {
  const nav = ['/platform', PLATFORM_STAFF_PATH];

  /**
   * THE DEFECT A SECOND ENTRY WAS ALWAYS GOING TO EXPOSE. Every console path sits under `/platform`,
   * so a per-entry "am I in this area" test lights both tabs and announces `aria-current="page"`
   * twice. Longest-match makes it exactly one.
   */
  it('gives the staff screen to Staff and not also to Customers', () => {
    expect(activeNavHref('/platform/staff', nav)).toBe(PLATFORM_STAFF_PATH);
  });

  it('gives the console root and the customer detail screens to Customers', () => {
    expect(activeNavHref('/platform', nav)).toBe('/platform');
    expect(activeNavHref('/platform/tenants/tnt-1', nav)).toBe('/platform');
  });

  /** Exact, or followed by `/` — never `startsWith` alone, or `/platform/staffing` would match. */
  it('does not highlight a longer name that merely starts the same way', () => {
    expect(activeNavHref('/platform/staffing', nav)).toBe('/platform');
    expect(activeNavHref('/platformer', nav)).toBeNull();
  });

  it('highlights nothing outside the console', () => {
    expect(activeNavHref('/dashboard', nav)).toBeNull();
    expect(activeNavHref(null, nav)).toBeNull();
  });
});
