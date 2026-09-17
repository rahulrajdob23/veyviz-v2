/**
 * Where the console remembers the approvals it sent, so a reload does not forget them.
 *
 * Browser-only, like `operator-client.ts` next door and for the same reason: `operator-portal.ts` is
 * imported by the server route handlers, so it stays pure and `operator-portal.spec.ts` walks the
 * require graph to keep it that way. The state machine lives there; only the storage lives here.
 *
 * `sessionStorage` RATHER THAN `localStorage`, deliberately. A notice is about what this operator did
 * in this sitting; it must not outlive the tab and reappear next week as news. It also must not leak
 * across a sign-out into another operator's session on a shared machine, and session storage is
 * cleared with the tab rather than persisted to disk.
 *
 * NO TENANT BUSINESS DATA IS WRITTEN — a tenant id, a status word and a timestamp. Nothing here is a
 * name, an address or a credential.
 */

import {
  hydrateApprovalNotices,
  type ApprovalNotice,
  type ApprovalNotices,
  type ApprovalNoticeStatus,
} from '@/lib/platform/operator-portal';

const STORAGE_KEY = 'veyviz.platform.approval-notices';

/**
 * The staff screen's own slot, and it is a SEPARATE key rather than a shared record.
 *
 * Both stores hold `{status, at}` against a string, so one record would have worked mechanically —
 * and would have mixed customer ids with email addresses in one namespace, where a collision is
 * silent and shows one operator's invitation as another customer's approval. The machinery is
 * shared; the namespace is not.
 */
const STAFF_STORAGE_KEY = 'veyviz.platform.staff-notices';

/**
 * `null` when there is no usable store at all.
 *
 * Private-mode browsers throw on the `sessionStorage` GETTER rather than on its methods, so the access
 * itself is guarded. Losing the store degrades to "notices last as long as the page does", which is the
 * behaviour before this file existed — never to a thrown error on a console an operator is mid-task in.
 */
function store(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readApprovalNotices(key: string = STORAGE_KEY): ApprovalNotices {
  try {
    return hydrateApprovalNotices(store()?.getItem(key) ?? null);
  } catch {
    return {};
  }
}

/* ------------------------------------------------------------------------------------------- *
 * The staff screen's four, bound to its own key. Named functions rather than a store object so
 * every call site reads as what it does, and so the key is spelled once.
 * ------------------------------------------------------------------------------------------- */

export const readStaffNotices = () => readApprovalNotices(STAFF_STORAGE_KEY);
export const recordStaffNotice = (email: string, status: ApprovalNoticeStatus) =>
  recordApprovalNotice(email, status, STAFF_STORAGE_KEY);
export const forgetStaffNotice = (email: string) => forgetApprovalNotice(email, STAFF_STORAGE_KEY);

/**
 * Records one notice and hands back the whole set, so the caller's state and the store cannot diverge.
 *
 * It re-reads before writing rather than writing the caller's copy: two tabs share one store, and a
 * blind overwrite would drop the other tab's notices. Re-reading is not a lock — a genuine interleave
 * can still lose one write — and that is accepted rather than solved, because the cost is one notice
 * missing from one tab's screen and the customer's real state is on the row either way.
 *
 * ponytail: last-write-wins across tabs. A `storage` event listener would keep two tabs in step; add
 * it if an operator ever works two windows on the same customer.
 */
export function recordApprovalNotice(
  tenantId: string,
  status: ApprovalNoticeStatus,
  key: string = STORAGE_KEY,
): ApprovalNotices {
  const notice: ApprovalNotice = { status, at: new Date().toISOString() };
  const next: ApprovalNotices = { ...readApprovalNotices(key), [tenantId]: notice };
  try {
    store()?.setItem(key, JSON.stringify(next));
  } catch {
    // A full or refused store loses the durability, not the notice: `next` is still returned and the
    // screen still says what happened for as long as this page lives.
  }
  return next;
}

/**
 * Drops one customer's notice — for when the owner ANSWERED and the answer is the whole story.
 *
 * Needed rather than tidy. A refusal, a 400 or a 409 is a definitive answer, so leaving the notice
 * behind would put "an approval was sent and its outcome is unknown" next to a refusal that states the
 * outcome exactly, and leaving it as `submitting` would withhold the Approve button for the rest of the
 * tab's life on a customer nobody approved.
 */
export function forgetApprovalNotice(tenantId: string, key: string = STORAGE_KEY): ApprovalNotices {
  const next = readApprovalNotices(key);
  delete next[tenantId];
  try {
    store()?.setItem(key, JSON.stringify(next));
  } catch {
    // The screen still drops it; only the durability is lost.
  }
  return next;
}

export function clearApprovalNotices(): ApprovalNotices {
  try {
    store()?.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to recover: the caller is about to render an empty set either way.
  }
  return {};
}
