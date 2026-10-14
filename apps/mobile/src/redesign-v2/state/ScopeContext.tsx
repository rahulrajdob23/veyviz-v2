import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { createBiometricFlagStorage } from '../auth/protectedStorage';
import { useOptionalServices } from './ServicesContext';

export type Scope = { kind: 'all-sites' } | { kind: 'site'; siteId: string; siteName: string };

export const ALL_SITES: Scope = { kind: 'all-sites' };

// Same namespace as the other on-device preferences (theme, unlock delay).
const SCOPE_KEY = 'veyviz.mobile.v2.scope';

// The id is what identifies the saved choice. The name saved beside it is kept
// only as a fallback for the one case below where the server's list cannot
// answer at all - a site can be renamed on the web console at any point after
// it was saved, so `scope` always prefers the name the server is using now.
type RawScope = { kind: 'all-sites' } | { kind: 'site'; siteId: string; lastKnownName?: string };
const RAW_ALL_SITES: RawScope = { kind: 'all-sites' };

// Shown in place of a site's name only while the app is holding the owner's
// saved filter and cannot yet name the place - see the reconciliation below.
const UNNAMED_SAVED_SITE = 'Your saved site';

type ScopeValue = {
  scope: Scope;
  setScope: (next: Scope) => void;
  // Plain words for why the app is showing something other than what the owner
  // last chose, or null when what is on screen is their own choice. A scope the
  // app changed by itself used to be indistinguishable from one they picked.
  scopeNotice: string | null;
};

const ScopeContext = createContext<ScopeValue>({
  scope: ALL_SITES,
  setScope: () => undefined,
  scopeNotice: null,
});

// Scope preferences belong to the verified actor and workspace; another login cannot inherit them.
function storageKeyFor(workspaceId: string | null, principalId: string | null = null): string {
  return `${SCOPE_KEY}.${workspaceId ?? 'default'}${principalId ? `.${principalId}` : ''}`;
}

// Anything read back out of storage is untrusted: a half-written or older value
// must fall back to all sites rather than restore a filter that cannot be named.
function storedScope(raw: string | null): RawScope | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const candidate = parsed as { kind?: unknown; siteId?: unknown; siteName?: unknown };
    if (candidate.kind === 'all-sites') return RAW_ALL_SITES;
    if (candidate.kind !== 'site' || typeof candidate.siteId !== 'string') return null;
    return {
      kind: 'site',
      siteId: candidate.siteId,
      lastKnownName:
        typeof candidate.siteName === 'string' && candidate.siteName.trim()
          ? candidate.siteName.trim()
          : undefined,
    };
  } catch {
    return null;
  }
}

// The saved choice used to be read only once this provider had already mounted
// and painted, so every cold launch showed the whole business's numbers for a
// moment before snapping to the one site the owner had chosen - wrong figures on
// screen, not a cosmetic wobble. RedesignV2App now does this read alongside the
// account and site-list requests, behind the loading skeleton the owner is
// already waiting on, so the saved site is known before any screen renders.
const primed = new Map<string, RawScope>();

// The launch waits on this read alongside the account and site-list requests,
// and those give up on their own. A keystore read has no such limit: on a phone
// where it simply never answers, the owner would sit on the loading skeleton for
// good. Past this point the provider's own read after mount is the better bet -
// the worst that costs is the moment of whole-business figures this read exists
// to avoid, which is a great deal better than an app that never opens.
const PRIME_READ_LIMIT_MS = 2000;

export async function primeStoredScope(workspaceId: string | null, principalId: string | null = null): Promise<void> {
  const key = storageKeyFor(workspaceId, principalId);
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      createBiometricFlagStorage().getItemAsync(key),
      new Promise<string | null>((_resolve, reject) => {
        giveUp = setTimeout(
          () => reject(new Error('scope read took too long')),
          PRIME_READ_LIMIT_MS,
        );
      }),
    ]);
    primed.set(key, storedScope(value) ?? RAW_ALL_SITES);
  } catch {
    // No keystore on this device, the read failed, or it took too long. Leaving
    // the key unprimed lets the provider fall back to reading it itself after
    // mount.
  } finally {
    if (giveUp) clearTimeout(giveUp);
  }
}

export function ScopeProvider({
  children,
  sitesComplete = true,
}: {
  children: React.ReactNode;
  // Whether the site list in services is the owner's whole list. False when the
  // request for it failed, when sites had to be dropped for having no readable
  // name, or when the server's own hundred-site cap may have truncated it.
  // Defaults to true because that is the ordinary case; RedesignV2App is the
  // only caller that can actually tell, and it always passes the real answer.
  sitesComplete?: boolean;
}) {
  const services = useOptionalServices();
  const sites = services?.sites ?? [];
  const storageKey = storageKeyFor(services?.activeWorkspaceId ?? null, services?.session?.principalId?.trim() || null);
  const [stored, setStored] = useState(() => ({ storageKey, raw: primed.get(storageKey) ?? RAW_ALL_SITES }));
  // Never render another actor/workspace's held scope while the new storage read is pending.
  const raw = stored.storageKey === storageKey ? stored.raw : primed.get(storageKey) ?? RAW_ALL_SITES;
  // A tap on the scope selector in the instant after launch must win over a
  // storage read already in flight for that same launch - without this, the
  // read resolves a moment later and silently overwrites the choice the
  // owner just made with whatever (or nothing) was saved last time.
  const chosenRef = useRef({ storageKey, chosen: false });

  // The choice used to be forgotten on every relaunch, so the owner re-picked
  // their site each time the app opened. Device-local only - the server has no
  // mobile scope preference to read yet, so this does not follow them to
  // another phone. Storage being unavailable simply leaves the default.
  useEffect(() => {
    // Child mount effects may already have supplied an explicit choice for this identity.
    if (chosenRef.current.storageKey !== storageKey) chosenRef.current = { storageKey, chosen: false };
    if (primed.has(storageKey)) {
      if (!chosenRef.current.chosen) setStored({ storageKey, raw: primed.get(storageKey)! });
      return undefined;
    }
    let cancelled = false;
    void createBiometricFlagStorage()
      .getItemAsync(storageKey)
      .then((value) => {
        if (cancelled || chosenRef.current.storageKey !== storageKey || chosenRef.current.chosen) return;
        setStored({ storageKey, raw: storedScope(value) ?? RAW_ALL_SITES });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [storageKey]);

  const setScope = useCallback(
    (next: Scope) => {
      chosenRef.current = { storageKey, chosen: true };
      const chosen: RawScope =
        next.kind === 'site'
          ? { kind: 'site', siteId: next.siteId, lastKnownName: next.siteName }
          : RAW_ALL_SITES;
      setStored({ storageKey, raw: chosen });
      // Update an existing launch snapshot; an ordinary choice must not bypass the next storage read.
      if (primed.has(storageKey)) primed.set(storageKey, chosen);
      // The switch the owner just made must not wait on, or be undone by, a
      // storage write that a device without a keystore will reject outright.
      void createBiometricFlagStorage()
        .setItemAsync(storageKey, JSON.stringify(next))
        .catch(() => undefined);
    },
    [storageKey],
  );

  // Deciding the owner has lost a site is a serious call: it widens every screen
  // from one site to the whole business, so the figures on Home, Alerts and
  // Insights all change. It may only be made from a site list we know is whole.
  // An absence we cannot tell apart from a failed or truncated list is not
  // evidence of anything, so in that case the saved site stays in force.
  const { scope, scopeNotice } = useMemo<{ scope: Scope; scopeNotice: string | null }>(() => {
    if (raw.kind === 'all-sites') return { scope: ALL_SITES, scopeNotice: null };
    const match = sites.find((site) => site.id === raw.siteId);
    if (match) {
      return { scope: { kind: 'site', siteId: match.id, siteName: match.name }, scopeNotice: null };
    }
    if (sitesComplete) {
      return {
        scope: ALL_SITES,
        scopeNotice:
          'The site you were viewing is no longer on your list, so this is showing all sites.',
      };
    }
    // Not being able to put a name to the saved site is a reason to say so, not
    // a reason to widen every screen to the whole business. Widening is the one
    // thing this branch exists to avoid, and it would be no better done quietly
    // for want of a word than done in error. So the filter stays on, and the
    // phrase below stands in for the name until the list arrives and supplies
    // the real one - it is a description of the situation, never an identifier
    // and never a guess at what the place is called.
    return {
      scope: {
        kind: 'site',
        siteId: raw.siteId,
        siteName: raw.lastKnownName ?? UNNAMED_SAVED_SITE,
      },
      // Said plainly and without overclaiming: exactly a hundred sites may be
      // the whole list or the first hundred of more, and a site dropped for
      // having no readable name arrived on a list that loaded perfectly well.
      // "Did not load fully" asserted more than the app can actually tell.
      scopeNotice: raw.lastKnownName
        ? 'We could not check your full list of sites, so this is still the site you were viewing.'
        : 'We could not check your full list of sites, so this is still the site you were viewing. Its name is not available right now.',
    };
  }, [raw, sites, sitesComplete]);

  const value = useMemo(() => ({ scope, setScope, scopeNotice }), [scope, setScope, scopeNotice]);
  return <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>;
}

export function useScope() {
  return useContext(ScopeContext);
}

// Scope labels are always human names. Never render a tenant or site identifier.
export function scopeLabel(scope: Scope, allSitesLabel = 'All sites'): string {
  return scope.kind === 'all-sites' ? allSitesLabel : scope.siteName;
}
