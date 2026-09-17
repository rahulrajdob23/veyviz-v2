/**
 * Where the console remembers a module edit an operator started and has not saved.
 *
 * Browser-only, exactly like `approval-notice-store.ts` next door and for the same reason: the state
 * machine lives in the pure module (`plan-features.ts`, which the server route handlers import), and
 * only the storage lives here.
 *
 * `sessionStorage`, for the reasons that file already states: an unsaved edit is about what this
 * operator is doing in this sitting, it must not outlive the tab, and it must not survive a sign-out
 * into somebody else's session on a shared machine.
 *
 * WHAT IS WRITTEN: a customer's aggregate id, a list of capability-pack ids, a revision number and a
 * timestamp. No name, no address, no price, no credential.
 */

import {
  hydrateComposeDrafts,
  type ComposeDraft,
  type ComposeDrafts,
} from '@/lib/platform/plan-features';

const STORAGE_KEY = 'veyviz.platform.module-drafts';

/** `null` when there is no usable store — private-mode browsers throw on the getter itself. */
function store(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readComposeDrafts(): ComposeDrafts {
  try {
    return hydrateComposeDrafts(store()?.getItem(STORAGE_KEY) ?? null);
  } catch {
    return {};
  }
}

/**
 * Records one customer's unsaved edit and hands back the whole set, so the caller's state and the
 * store cannot diverge.
 *
 * Re-reads before writing rather than writing the caller's copy: two tabs share one store.
 *
 * ponytail: last-write-wins across tabs, same as the approval notices. A `storage` listener would
 * keep two tabs in step; add it if an operator ever works two windows on one customer.
 */
export function recordComposeDraft(
  tenantId: string,
  draft: Omit<ComposeDraft, 'at'>,
): ComposeDrafts {
  const next: ComposeDrafts = {
    ...readComposeDrafts(),
    [tenantId]: { ...draft, at: new Date().toISOString() },
  };
  try {
    store()?.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // A full or refused store loses the durability across a reload, never the edit on screen.
  }
  return next;
}

/**
 * Drops one customer's draft — on a successful save, and on an explicit discard.
 *
 * Needed rather than tidy: a draft left behind after a save is an edit that has already happened,
 * and restoring it would show the operator unsaved changes that are in fact saved.
 */
export function forgetComposeDraft(tenantId: string): ComposeDrafts {
  const next = readComposeDrafts();
  delete next[tenantId];
  try {
    store()?.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // The screen still drops it; only the durability is lost.
  }
  return next;
}
