import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  APPROVAL_NOTICE_MESSAGE_KEYS,
  APPROVAL_NOTICE_STATUSES,
  INVITATION_OUTCOMES,
  INVITATION_OUTCOME_MESSAGE_KEYS,
  NO_ACTION_REASON_KEYS,
  PLATFORM_AREA_PREFIX,
  TENANT_LIFECYCLE_STATES,
  approvalBlocksButton,
  confineOperatorSession,
  hydrateApprovalNotices,
  invitationOutcome,
  isPlatformAreaPath,
  noActionReasonKey,
  platformTenantSummarySchema,
  type PlatformOperationSummary,
} from '@/lib/platform/operator-portal';
import { PLATFORM_MESSAGES } from '@/i18n/messages/platform';

/**
 * The operator console as an OPERATOR'S console, and as a console that says what it is doing.
 *
 * Four owner reports are under test here, and each one is a sentence he wrote:
 *
 *  - "its operator console not product users so clicking the logo icon shouldnt show the dashboard
 *    tab and access denied"  ->  `confineOperatorSession` plus the two source fences below.
 *  - "post clicking approve the button still remains for some time and then changes"  ->
 *    `approvalBlocksButton` and the awaited re-read.
 *  - "no intimation that the mail to customer has been sent"  ->  `invitationOutcome`.
 *  - "users should have proper intimation and information on each step"  ->  `noActionReasonKey`,
 *    and the detail screen reading a route that exists.
 *
 * SOURCE-READ WHERE IT HAS TO BE. `jest.config.js` matches `*.spec.ts` only and this package has no
 * jsdom, so a `.tsx` cannot be imported here — `app-shell.spec.ts` and `page.spec.ts` read their
 * subjects as text for the same reason. Every fence asserted that way is located from something the
 * screen RENDERS or IMPORTS rather than from a variable name, so renaming a local cannot make a fence
 * invisible.
 */

const WEB_ROOT = path.join(__dirname, '..', '..');
const read = (...segments: string[]) => readFileSync(path.join(WEB_ROOT, ...segments), 'utf8');

const OPERATOR_REALM = 'veyviz-operators';
const configured = { PLATFORM_OPERATOR_REALM: OPERATOR_REALM };

describe('a staff session never arrives on a customer screen', () => {
  it('sends an operator asking for a customer route to the console instead', () => {
    // The owner's own journey: the logo pointed at `/`, the dashboard refused them.
    expect(confineOperatorSession(OPERATOR_REALM, '/', configured)).toBe(PLATFORM_AREA_PREFIX);
    expect(confineOperatorSession(OPERATOR_REALM, '/alerts', configured)).toBe(
      PLATFORM_AREA_PREFIX,
    );
    expect(confineOperatorSession(OPERATOR_REALM, '/live', configured)).toBe(PLATFORM_AREA_PREFIX);
  });

  it('leaves an operator alone anywhere inside the console', () => {
    expect(confineOperatorSession(OPERATOR_REALM, '/platform', configured)).toBeNull();
    expect(confineOperatorSession(OPERATOR_REALM, '/platform/tenants/abc', configured)).toBeNull();
  });

  it('never touches a customer session, whatever it asks for', () => {
    // The confinement is one-directional. A customer being redirected anywhere by this function would
    // be an outage, so it is asserted rather than assumed.
    for (const pathname of ['/', '/alerts', '/platform', '/platform/tenants/abc']) {
      expect(confineOperatorSession('kgf-studio', pathname, configured)).toBeNull();
      expect(confineOperatorSession(null, pathname, configured)).toBeNull();
      expect(confineOperatorSession(undefined, pathname, configured)).toBeNull();
    }
  });

  it('does nothing at all when the operator realm is unconfigured or unreadable', () => {
    // THE FAILURE DIRECTION, PINNED. This runs in middleware, in front of every route in the product.
    // A cell that has not set the key, or a runtime that cannot read it, must lose the redirect — never
    // strand a customer. Both spellings of "not configured" are covered because an env read that comes
    // back empty and one that comes back absent are different values and the same situation.
    expect(confineOperatorSession(OPERATOR_REALM, '/alerts', {})).toBeNull();
    expect(
      confineOperatorSession(OPERATOR_REALM, '/alerts', { PLATFORM_OPERATOR_REALM: '' }),
    ).toBeNull();
    expect(
      confineOperatorSession(OPERATOR_REALM, '/alerts', { PLATFORM_OPERATOR_REALM: '   ' }),
    ).toBeNull();
  });

  it('does not read a product route whose name merely starts with the console’s as console territory', () => {
    // `startsWith('/platform')` alone would call `/platformer` console territory and leave a staff
    // session sitting on a product screen — the exact thing this function exists to prevent.
    expect(isPlatformAreaPath('/platformer')).toBe(false);
    expect(isPlatformAreaPath('/platform-admin')).toBe(false);
    expect(isPlatformAreaPath('/platform')).toBe(true);
    expect(isPlatformAreaPath('/platform/tenants/x')).toBe(true);
    expect(isPlatformAreaPath('')).toBe(false);
    expect(isPlatformAreaPath(null)).toBe(false);
    expect(confineOperatorSession(OPERATOR_REALM, '/platformer', configured)).toBe(
      PLATFORM_AREA_PREFIX,
    );
  });

  /**
   * THE MIDDLEWARE WIRING IS TESTED IN `middleware.spec.ts`, BEHAVIOURALLY, AND THAT IS A CORRECTION.
   *
   * Three source-text fences used to live here: that `confineOperatorSession(` appears in
   * `middleware.ts`, that its argument is not `resolveTenant`, and that the call sits below the
   * session checks by source position. All three still matched with the two lines that actually
   * redirect deleted — and none of them could see that `config.matcher` matches `/web-api`, which is
   * how a fix for one navigation complaint broke every screen in the console with a green suite.
   *
   * They are gone rather than supplemented. A fence that cannot fail is not a weaker test than a
   * behavioural one, it is a claim that the behaviour is covered when it is not, and keeping it beside
   * the real cases would preserve exactly that impression. What replaced them, in `middleware.spec.ts`:
   * a staff session on four product pages is redirected; the console's own `/web-api` reads AND writes
   * pass through; an unconfigured realm redirects nobody; a cookie and a header cannot confine a
   * customer or release an operator; and a broken staff token still goes to sign-in.
   */

  it('keeps the Edge middleware bundle out of zod, and keeps one notion of an operator', () => {
    const middleware = read('middleware.ts');
    const realm = read('lib', 'platform', 'operator-realm.ts');

    // `operator-portal.ts` imports `zod` and declares twenty schemas. Middleware runs in front of
    // EVERY request in the product, and nothing else in its graph reaches `zod` — so the import has to
    // come from the module that has no imports at all.
    expect(middleware).toContain("from '@/lib/platform/operator-realm'");
    expect(middleware).not.toContain("from '@/lib/platform/operator-portal'");
    expect(realm).not.toMatch(/^\s*import\s/mu);

    // AND STILL ONE NOTION OF AN OPERATOR. The split would otherwise be an invitation to a second
    // realm predicate that can disagree with the first, which is what `app-shell.spec.ts` names as this
    // repository's recurring defect. The portal re-exports rather than re-implements.
    expect(read('lib', 'platform', 'operator-portal.ts')).toMatch(
      /export \{[^}]*isPlatformOperatorTenant[^}]*\} from '@\/lib\/platform\/operator-realm'/u,
    );
    expect(read('lib', 'platform', 'operator-portal.ts')).not.toMatch(
      /export function isPlatformOperatorTenant/u,
    );
  });

  it('gives a staff session the operator shell instead of the product one', () => {
    const source = read('components', 'layout', 'app-shell.tsx');

    // Located from what it RENDERS. `app-shell.spec.ts` forbids re-deriving who an operator is, so the
    // condition has to be the provider's own predicate.
    const rendered = source.indexOf('<OperatorShell>');
    expect(rendered).toBeGreaterThan(-1);
    const guard = source.lastIndexOf('if (operatorSession)', rendered);
    expect(guard).toBeGreaterThan(-1);

    // ABOVE the product chrome, or it would never be reached. The sidebar is the thing whose logo
    // caused the report, so that is the landmark.
    expect(guard).toBeLessThan(source.indexOf('<Sidebar expanded={expanded} />'));
  });

  it('builds the operator shell out of no product chrome at all', () => {
    const source = read('components', 'layout', 'operator-shell.tsx');

    // The point of a separate shell rather than a branch: there is no product destination in here to
    // leak. Asserted on IMPORTS and on the nav constant, because that is what a leak would look like.
    for (const productChrome of [
      'components/layout/sidebar',
      'components/layout/top-bar',
      'components/layout/context-panel',
      'lib/menu-config',
      'use-effective-access',
    ]) {
      expect(source).not.toContain(productChrome);
    }

    // The logo goes to the console, never to `/`. `href={'/' as Route}` is the sidebar's spelling and
    // is precisely what must not appear here.
    expect(source).not.toMatch(/href=\{'\/' as Route\}/u);
    expect(source).toContain('href={PLATFORM_AREA_PREFIX as Route}');
  });
});

describe('what the console says about an approval it sent', () => {
  it('withholds the Approve button once the owner has answered, and while the request is out', () => {
    // The owner's "the button still remains for some time and then changes": the row it was read from
    // is stale by exactly the transition that matters, so the offer has to be withdrawn on the answer
    // rather than on the re-read.
    expect(approvalBlocksButton({ status: 'approved', at: '2026-08-17T00:00:00.000Z' })).toBe(true);
    expect(approvalBlocksButton({ status: 'submitting', at: '2026-08-17T00:00:00.000Z' })).toBe(
      true,
    );
    // An unknown outcome must NOT withhold it: pressing again is the operator's way out, and the copy
    // says approving twice is safe because `approvedBy` is written once.
    expect(approvalBlocksButton({ status: 'interrupted', at: '2026-08-17T00:00:00.000Z' })).toBe(
      false,
    );
    expect(approvalBlocksButton(undefined)).toBe(false);
  });

  it('turns a reload during an approval into "outcome unknown", never back into a spinner', () => {
    const stored = JSON.stringify({
      'tenant-a': { status: 'submitting', at: '2026-08-17T04:00:00.000Z' },
      'tenant-b': { status: 'approved', at: '2026-08-17T04:01:00.000Z' },
      'tenant-c': { status: 'interrupted', at: '2026-08-17T04:02:00.000Z' },
    });

    const hydrated = hydrateApprovalNotices(stored);

    // THE LINE THIS WHOLE TYPE EXISTS FOR. A restored `submitting` is a spinner for a request whose
    // tab is gone and whose answer nobody will ever receive.
    expect(hydrated['tenant-a']).toEqual({
      status: 'interrupted',
      at: '2026-08-17T04:00:00.000Z',
    });
    expect(hydrated['tenant-b']?.status).toBe('approved');
    expect(hydrated['tenant-c']?.status).toBe('interrupted');
  });

  it('narrates nothing from a store it could not read', () => {
    // Losing a notice degrades to "the row shows the customer's real state", which is always safe.
    // Inventing one narrates an approval that may never have happened.
    expect(hydrateApprovalNotices(null)).toEqual({});
    expect(hydrateApprovalNotices('')).toEqual({});
    expect(hydrateApprovalNotices('not json at all')).toEqual({});
    expect(hydrateApprovalNotices('[]')).toEqual({});
    expect(hydrateApprovalNotices('{"t":{"status":"pending","at":"x"}}')).toEqual({});
    expect(hydrateApprovalNotices('{"t":{"status":"approved"}}')).toEqual({});
    expect(hydrateApprovalNotices('{"t":{"status":"approved","at":"  "}}')).toEqual({});
  });

  it('cannot hand back a prototype method as a notice', () => {
    // A tenant id is any bounded non-blank string, so `toString` is a legal id. `ownEntry` guards the
    // component's own state; this guards what comes out of the store.
    const hydrated = hydrateApprovalNotices('{"toString":{"status":"approved","at":"now"}}');
    expect(hydrated['toString']).toEqual({ status: 'approved', at: 'now' });
    expect(typeof hydrated['constructor']).toBe('undefined');
  });

  it('has a sentence for every notice status, in both locales', () => {
    expect(Object.keys(APPROVAL_NOTICE_MESSAGE_KEYS).sort()).toEqual(
      [...APPROVAL_NOTICE_STATUSES].sort(),
    );
    for (const locale of ['en', 'ar'] as const) {
      for (const key of Object.values(APPROVAL_NOTICE_MESSAGE_KEYS)) {
        expect(`${locale}.approve.${key}`).toBe(
          `${locale}.approve.${
            typeof (PLATFORM_MESSAGES[locale].platform.approve as Record<string, unknown>)[key] ===
            'string'
              ? key
              : 'MISSING'
          }`,
        );
      }
    }
  });

  it('does not claim the invitation email at the moment of approval', () => {
    // THE LIE THIS AVOIDS. Approving stamps who authorised the customer; the email leaves several
    // steps later and can fail there. The success sentence therefore points at the invitation line on
    // the customer's page rather than asserting the send.
    const approved = PLATFORM_MESSAGES.en.platform.approve.noticeApproved;
    expect(approved).toContain('sent as one of the setup steps');
    expect(approved).not.toMatch(/\bhas been sent\b/u);
  });
});

describe('whether the invitation email has gone', () => {
  const operation = (
    step: Partial<PlatformOperationSummary['stepResults'][number]> | null,
  ): PlatformOperationSummary => ({
    operationId: 'op-1',
    state: 'RUNNING',
    stepResults: [
      { step: 'validate-intent', state: 'SUCCEEDED' },
      ...(step ? [{ step: 'dispatch-invitation', state: 'SUCCEEDED', ...step }] : []),
    ],
  });

  it('says sent only when the owner recorded a dispatch', () => {
    expect(invitationOutcome(operation({ detailSafe: 'invitation_dispatched' }))).toBe('sent');
  });

  it('separates "nothing was mailed" from "sent"', () => {
    // `invitation_already_accepted` means NO EMAIL WENT. An operator told "sent" would go looking for
    // a message that was never dispatched.
    expect(invitationOutcome(operation({ detailSafe: 'invitation_already_accepted' }))).toBe(
      'alreadyAccepted',
    );
  });

  it('reports a failed send as failed, and an unfinished one as still going', () => {
    expect(invitationOutcome(operation({ state: 'FAILED' }))).toBe('failed');
    expect(invitationOutcome(operation({ state: 'RUNNING' }))).toBe('sending');
  });

  it('says "not yet" when the step has not run, and never confuses that with sent', () => {
    expect(invitationOutcome(operation(null))).toBe('notYet');
    expect(invitationOutcome(undefined)).toBe('notYet');
  });

  it('has a sentence for every outcome, in both locales', () => {
    expect(Object.keys(INVITATION_OUTCOME_MESSAGE_KEYS).sort()).toEqual(
      [...INVITATION_OUTCOMES].sort(),
    );
    for (const locale of ['en', 'ar'] as const) {
      for (const key of Object.values(INVITATION_OUTCOME_MESSAGE_KEYS)) {
        expect(`${locale}.detail.${key}`).toBe(
          `${locale}.detail.${
            typeof (PLATFORM_MESSAGES[locale].platform.detail as Record<string, unknown>)[key] ===
            'string'
              ? key
              : 'MISSING'
          }`,
        );
      }
    }
  });

  it('is rendered from the setup record on the customer’s own page', () => {
    /**
     * STILL FROM THE STEP THAT SENDS IT, one hop further along: the sentence now goes through
     * `invitationMessageKey`, which picks the address-naming variant when the record carries an
     * administrator email and the unnamed one when it does not. `invitationOutcome` is still what
     * decides WHETHER anything was sent, which is the claim this test exists to protect —
     * approving does not mail anybody, `dispatch-invitation` does, several steps later.
     */
    const source = read('components', 'platform', 'tenant-detail-workspace.tsx');
    expect(source).toContain('invitationMessageKey(');
    expect(source).toContain('invitationOutcome(operation.data)');
    // Never claimed at the moment of approval, where it would not yet be true.
    expect(`claimed at approve=${source.includes("approveCopy('invitationSent')")}`).toBe(
      'claimed at approve=false',
    );
  });
});

describe('why no action is offered', () => {
  it('names a cause for every lifecycle state that offers no button', () => {
    /**
     * PINNED TO THE CONTRACT'S OWN LIST, not to the map. A state added upstream would otherwise fall
     * through to the unrecognised sentence silently, which is the shape of the defect this replaces:
     * one sentence standing in for several different next moves.
     *
     * The four states that DO offer a button are excluded by name — `PENDING_APPROVAL` offers approve,
     * `ACTIVE` suspend, `SUSPENDED` reactivate, `PROVISIONING_FAILED` retry and withdraw — so the
     * `noActions` branch is unreachable for them.
     */
    const offersAButton = new Set([
      'PENDING_APPROVAL',
      'ACTIVE',
      'SUSPENDED',
      'PROVISIONING_FAILED',
    ]);
    const uncovered = TENANT_LIFECYCLE_STATES.filter(
      (state) => !offersAButton.has(state) && !NO_ACTION_REASON_KEYS.has(state),
    );
    expect(uncovered).toEqual([]);
  });

  it('reads the whole map rather than looping over nothing', () => {
    // A `Map` that had become empty would make the loop above vacuous, and vacuous is green.
    expect(NO_ACTION_REASON_KEYS.size).toBeGreaterThan(0);
  });

  it('distinguishes waiting from deleting from unrecognised', () => {
    // Three different next moves. Collapsing any two of them back together is the defect.
    expect(noActionReasonKey('PROVISIONING')).toBe('noActionUnderway');
    expect(noActionReasonKey('SUSPENDING')).toBe('noActionMoving');
    expect(noActionReasonKey('FROZEN')).toBe('noActionDeleting');
    expect(noActionReasonKey('DELETED')).toBe('noActionDeleted');
    expect(noActionReasonKey('SOMETHING_L1_ADDED_LATER')).toBe('noActionUnrecognised');
    // `toString` is a legal upstream string, and a plain object would hand back a function here.
    expect(noActionReasonKey('toString')).toBe('noActionUnrecognised');
  });

  it('has a sentence for every reason, in both locales', () => {
    const keys = [...new Set([...NO_ACTION_REASON_KEYS.values(), 'noActionUnrecognised'])];
    expect(keys.length).toBeGreaterThan(1);
    for (const locale of ['en', 'ar'] as const) {
      for (const key of keys) {
        expect(`${locale}.detail.${key}`).toBe(
          `${locale}.detail.${
            typeof (PLATFORM_MESSAGES[locale].platform.detail as Record<string, unknown>)[key] ===
            'string'
              ? key
              : 'MISSING'
          }`,
        );
      }
    }
  });
});

describe('every customer’s setup is readable, not only the ones created in this tab', () => {
  const row = {
    id: 'tenant-1',
    slug: 'manga',
    displayName: 'Manga',
    lifecycleState: 'VERIFYING',
    planId: 'starter',
    planRevision: 1,
    entitlementRevision: 1,
    dataRegion: 'asia-south1',
    isolationTier: 'shared',
    desiredConfigurationRevision: 15,
    observedConfigurationRevision: 0,
  };

  it('carries the operation id the owner already puts on the tenant record', () => {
    const parsed = platformTenantSummarySchema.safeParse({ ...row, currentOperationId: 'op-7' });
    expect(parsed.success && parsed.data.currentOperationId).toBe('op-7');
  });

  it('still accepts a customer that has no setup record', () => {
    // Absent has a defined meaning in the contract — a row added to the cell directly — and it must not
    // fail the parse, which would turn a real answer into "the read failed".
    const parsed = platformTenantSummarySchema.safeParse(row);
    expect(parsed.success && parsed.data.currentOperationId).toBeUndefined();
  });

  it('refuses a blank operation id rather than following it', () => {
    expect(platformTenantSummarySchema.safeParse({ ...row, currentOperationId: '' }).success).toBe(
      false,
    );
  });

  it('reads the setup record through the route that exists, and follows every row', () => {
    const detail = read('components', 'platform', 'tenant-detail-workspace.tsx');
    // `GET /api/platform/tenants/:id/operations` has never existed on any gateway, so the screen said
    // "their setup record could not be read" about every customer. `readOperation` +
    // `currentOperationId` are both merged contracts.
    expect(detail).toContain('readOperation');
    expect(detail).not.toContain('readTenantOperations');
    expect(detail).toContain('nextTenant.data.currentOperationId');

    const inventory = read('components', 'platform', 'tenant-inventory-workspace.tsx');
    expect(inventory).toContain('tenant.currentOperationId');
    // The sentence that said only this session's own creates are followed is gone, in both directions:
    // the key is deleted from the catalog too, so it cannot be rendered by anything.
    expect(inventory).not.toContain('progressNotFollowed');
    expect(JSON.stringify(PLATFORM_MESSAGES)).not.toContain('progressNotFollowed');
  });

  it('never re-offers Approve on a customer this operator has just approved', () => {
    /**
     * THE OWNER'S REPORT — "post clicking approve the button still remains for some time and then
     * changes" — and the guarantee is now STRUCTURAL rather than a keyword.
     *
     * It used to be pinned as `await load()` inside the list's own approve handler: hold the pending
     * flag until the fresh read lands, because `void load()` cleared it in the same tick and the
     * button snapped back over a row still holding the pre-approval state.
     *
     * Approve is a dialog now, and the note is written by the dialog BEFORE the request leaves and
     * moved to `approved` the moment the owner answers 200 — so `canApproveTenant` withholds the
     * button from that instant, whether or not any caller awaited anything. That is strictly stronger:
     * the old rule depended on one call site remembering a keyword.
     *
     * Both halves are pinned, because writing the note after the request would lose `interrupted`.
     */
    const dialog = read('components', 'platform', 'tenant-lifecycle-action-dialog.tsx');
    const submitting = dialog.indexOf("recordApprovalNotice(tenantId, 'submitting')");
    const sent = dialog.indexOf('await approveTenant(tenantId)');
    const approved = dialog.indexOf("recordApprovalNotice(tenantId, 'approved')");
    expect(`submitting recorded=${submitting > -1}`).toBe('submitting recorded=true');
    expect(`request sent=${sent > -1}`).toBe('request sent=true');
    expect(`approved recorded=${approved > -1}`).toBe('approved recorded=true');
    // The pending note is written BEFORE the request, and the approved note after the answer.
    expect(`pending precedes the request=${submitting < sent}`).toBe(
      'pending precedes the request=true',
    );
    expect(`approved follows the answer=${approved > sent}`).toBe(
      'approved follows the answer=true',
    );

    // And the list no longer owns an approve path at all, so the two cannot disagree.
    const inventory = read('components', 'platform', 'tenant-inventory-workspace.tsx');
    expect(`list still approves=${inventory.includes('approveTenant(')}`).toBe(
      'list still approves=false',
    );
  });
});
