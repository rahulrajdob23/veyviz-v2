import { type MobileApiResult, UNCONFIGURED_API_BASE_URL } from './mobileApiClient';
import type { NativeSecureStorage } from './mobileSessionRuntime';

// KNOWN HOLES - READ BEFORE TRUSTING ANYTHING BELOW. Recorded 2026-08-02 by an adversarial
// review, unfixed, and deliberately left named rather than quietly carried.
//
// 1. heldSessionExists() CANNOT SEE THE FINGERPRINT-SEALED SESSION ON A REAL PHONE. It calls
//    secureStorage.getItemAsync(key) with no options, so it reads expo-secure-store's default
//    keychainService. The sealed session is written through protectedStorage with
//    keychainService: 'veyviz.mobile.v2.biometric' (protectedStorage.ts:3), and expo-secure-store
//    namespaces by that value on BOTH platforms (Android SecureStoreModule.kt createKeychainAwareKey
//    builds "-\"; iOS uses it as the kSecAttrService). So on a device the
//    first-run check finds nothing and seeds silently. The fix is to ask with the same options the
//    sealed entry was written with - it needs a device to prove, not a fixture.
//
// 2. THE TESTS FOR HOLE 1 ARE GREEN FOR A REASON THE PLATFORM DOES NOT PRODUCE. The fixture's
//    createSecureStorage (mobileServerEndpoints.contract.test.mjs) drops the options argument, so
//    keychainService namespacing does not exist inside the test and the sealed entry lands under the
//    bare key heldSessionExists happens to ask for. Do not read those two tests as device evidence.
//    Same class as the standing repo rule: verify against the wire, never against a fixture.
//
// 3. NOTHING IN THE APP CALLS THIS MODULE. loadMobileServerEndpoints / saveMobileServer /
//    selectMobileServer / forgetMobileServer have zero callers outside this module's own test, so
//    every guarantee stated below is a guarantee about code that does not run yet. A screen to add
//    a box, pick a server and forget one is what makes any of it real.
//
// 4. The queued-intent purge registered in RedesignV2App.tsx is FAIL-OPEN: purgeAllAuthorities()
//    swallows its own failure and returns false rather than throwing, and the allSettled result is
//    discarded, so a refused delete leaves queued acknowledgements on the phone and the switch still
//    completes. The comment beside it claims it is part of the fail-closed path. It is not.


export type MobileServerKind = 'cloud' | 'onprem';

export type MobileServerEndpoint = {
  id: string;
  name: string;
  baseUrl: string;
  kind: MobileServerKind;
};

export type MobileServerEndpointState = {
  servers: MobileServerEndpoint[];
  selectedId: string | null;
};

const SERVERS_KEY = 'veyviz.mobile.servers.v1';
// The two places a session issued by a server lives on this phone. Named here rather than
// imported because mobileSessionRuntime and biometricStore both import THIS module to
// register their clears, so importing their constants back would close a cycle. The
// contract test writes both keys through those two real modules, so a rename there fails
// here rather than silently making the check below see nothing.
const HELD_SESSION_KEYS = ['veyviz.mobile.session.v1', 'veyviz.mobile.v2.biometric-session'];
// Not an address, and deliberately not one an address could ever produce: an entry's id
// defaults to its normalized origin, which always carries '://', so no box a customer
// types in can land on this id and be rewritten by seedFromBuild as if it were ours.
// That is a statement about addresses, which is what customers type - not about ids.
// saveMobileServer also takes an explicit id, and passing this one is how the seeded cloud
// entry gets edited rather than duplicated: deliberate, and the only way to collide at all.
const SEEDED_CLOUD_ID = 'veyviz-cloud';
const SEEDED_CLOUD_NAME = 'Veyviz Cloud';
const MAX_SERVERS = 16;
const MAX_NAME_LENGTH = 64;

let state: MobileServerEndpointState = { servers: [], selectedId: null };
// Set when a first-run seed was refused by a session holder. Every other refusal keeps the
// phone on the address it was already on; that one cannot, because on a first run the
// address being left was never written down anywhere. Holding nothing is the only honest
// answer left, so the resolver stops offering the build address - see below.
let seedRefused = false;
const sessionClears = new Set<() => unknown>();

/**
 * The one place the app decides which server it is talking to. Every create*FromEnv
 * factory calls this instead of reading process.env, and every one of them - the API
 * client included - reads it again on each request rather than capturing it, so
 * selecting a different server repoints live video, recordings, alerts and evidence
 * together rather than one at a time.
 *
 * What selecting a different server does NOT do is carry a sign-in across. It cannot:
 * a token minted by one server means nothing to another. commit() below signs the phone
 * out first, so the new server is reached by signing in to it.
 *
 * babel-preset-expo inlines EXPO_PUBLIC_* as literals at bundle time, so the build-time
 * address can only ever be a seed - the running choice lives here.
 */
export function resolveMobileApiBaseUrl(override?: string) {
  return (
    trimmed(override) ??
    selectedMobileServer()?.baseUrl ??
    // Same normalization seedFromBuild applies. Read as a bare trimmed string this
    // answered with a build address that could never become a selectable entry, so a
    // phone that had been pointed at a box had no way back to the cloud.
    // Withheld after a refused first-run seed: the phone still holds a session another
    // server issued, and answering with the build address would be the one pairing this
    // module exists to prevent - the new host carrying the old server's token.
    (seedRefused ? undefined : normalizeBaseUrl(process.env.EXPO_PUBLIC_API_BASE_URL)) ??
    UNCONFIGURED_API_BASE_URL
  );
}

export function selectedMobileServer(): MobileServerEndpoint | null {
  return state.servers.find((server) => server.id === state.selectedId) ?? null;
}

export function mobileServerEndpoints(): MobileServerEndpointState {
  return { servers: state.servers.map((server) => ({ ...server })), selectedId: state.selectedId };
}

/**
 * Called once at launch, before anything builds a client. Until it resolves the
 * resolver answers with the build-time address, which is exactly what shipped
 * installs already use - so an install that never adds a server sees no change.
 *
 * Call it AFTER the session holders exist, not before. It can move the phone to a
 * different address on its own - the seeded-entry rewrite below, and the first-run seed on
 * a handset that is already signed in - and it can return MOBILE_SERVER_SWITCH_BLOCKED like
 * any other switch. Called before anything has registered, that move would carry the old
 * server's session across with nobody to stop it.
 *
 * ponytail: nothing in the app calls this yet, so today the resolver only ever answers with
 * the build-time fallback and none of this runs on a real phone. Wiring it at launch, above
 * the sign-in screen, is the remaining step.
 */
export async function loadMobileServerEndpoints(
  secureStorage: NativeSecureStorage,
): Promise<MobileApiResult<MobileServerEndpointState>> {
  let stored: string | null = null;
  try {
    stored = await secureStorage.getItemAsync(SERVERS_KEY);
  } catch (error) {
    return endpointFailure(
      'MOBILE_SERVER_STORAGE_UNAVAILABLE',
      errorMessage(error, 'The saved Veyviz servers could not be read on this phone.'),
      true,
    );
  }

  const parsed = parseState(stored);
  const seeded = seedFromBuild(parsed);
  if (!parsed || parsed.servers.length === 0) {
    if (!seeded.changed) {
      state = seeded.state;
      return ok();
    }
    // Usually there is nothing to clear here: the resolver was already answering with this
    // same build address through the fallback in resolveMobileApiBaseUrl, so seeding only
    // makes that address selectable and the phone moves nowhere.
    //
    // The exception is the one upgrade that matters. On every handset already in the field
    // this key has never been written, so a build that repoints the cloud host takes THIS
    // branch, not the rewrite below - and a phone signed in on the old host keeps both
    // copies of its session while the resolver starts answering with the new address. The
    // protection was reaching only the second and later launches of a build, which is never
    // the launch that carries the host change.
    //
    // Asking storage costs a genuinely fresh install two reads that answer null, and then
    // the old fast path: no sign-out, and no keystore delete that could refuse. Running the
    // holders unconditionally instead would let one stale keystore key block a brand-new
    // owner's first launch, which is a real phone paying for a case it is not in.
    if (!(await heldSessionExists(secureStorage))) {
      state = seeded.state;
      return persist(secureStorage);
    }
    // `state` is deliberately left empty, unlike the branch below: that is what makes
    // commit() see a change and run every holder before the new address becomes visible.
    // What no holder can do on this path is revoke against the old server - its address was
    // never written down here, so there is nothing to send a revoke to. Both local copies
    // are destroyed and the record on the old server is left to expire on its own.
    const cleared = await commit(secureStorage, seeded.state);
    seedRefused = !cleared.ok;
    return cleared;
  }
  // seedFromBuild rewrites the seeded entry's address, and when that entry is the selected
  // one the phone is moved to a different server without anybody choosing to - an app
  // update that repoints the cloud host does exactly that. It is a switch, so it goes
  // through commit() like every other one and the old host's session is destroyed before
  // the new address is visible. Assigning `parsed` first is what makes commit()'s
  // comparison honest: the address being left is the one this phone had stored, not the
  // empty module default, which would read as a change on every single launch.
  state = parsed;
  return seeded.changed ? commit(secureStorage, seeded.state) : ok();
}

/**
 * Adds a server, or updates one already on the phone. Two saves of the same address -
 * same scheme, host and port - are the same entry, so re-entering a box address corrects
 * its name instead of duplicating it.
 */
export async function saveMobileServer(
  secureStorage: NativeSecureStorage,
  input: { id?: string; name: string; baseUrl: string; kind: MobileServerKind },
): Promise<MobileApiResult<MobileServerEndpointState>> {
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  if (!baseUrl) {
    return endpointFailure(
      'MOBILE_SERVER_ADDRESS_INVALID',
      'A Veyviz server address must be an https:// address with no username or password in it.',
    );
  }
  const name = trimmed(input.name)?.slice(0, MAX_NAME_LENGTH);
  if (!name) {
    return endpointFailure(
      'MOBILE_SERVER_NAME_REQUIRED',
      'A Veyviz server needs a name so it can be told apart from the others.',
    );
  }
  if (input.kind !== 'cloud' && input.kind !== 'onprem') {
    return endpointFailure(
      'MOBILE_SERVER_KIND_INVALID',
      'A Veyviz server is either a cloud server or an on-premises box.',
    );
  }

  // The normalized address is the id. This used to slugify the host, and a slug is not an
  // identity: box.veyviz.invalid and box-veyviz.invalid both came out as
  // 'box-veyviz-invalid', as did one host on two different ports, so saving the second
  // silently overwrote the first and pointed its name at somebody else's server. An origin
  // is already unique per scheme, host and port, so two entries collide only when they are
  // the same server - which is the merge this function wants.
  const id = trimmed(input.id) ?? baseUrl;
  const entry: MobileServerEndpoint = { id, name, baseUrl, kind: input.kind };
  const known = state.servers.some((server) => server.id === id);
  if (!known && state.servers.length >= MAX_SERVERS) {
    return endpointFailure(
      'MOBILE_SERVER_LIMIT_REACHED',
      'This phone already holds the most Veyviz servers it can keep.',
    );
  }

  return commit(secureStorage, {
    servers: known
      ? state.servers.map((server) => (server.id === id ? entry : server))
      : [...state.servers, entry],
    selectedId: state.selectedId ?? id,
  });
}

export async function selectMobileServer(
  secureStorage: NativeSecureStorage,
  serverId: string,
): Promise<MobileApiResult<MobileServerEndpointState>> {
  const target = state.servers.find((server) => server.id === trimmed(serverId));
  if (!target) {
    return endpointFailure('MOBILE_SERVER_UNKNOWN', 'That Veyviz server is not on this phone.');
  }
  if (state.selectedId === target.id) return ok();
  return commit(secureStorage, { ...state, selectedId: target.id });
}

/**
 * Removes a server from the phone. Without this the list could only grow, so a phone that
 * reached MAX_SERVERS could never take another box, and a box the owner no longer has kept
 * its address on the handset. Forgetting the selected server is a switch like any other and
 * goes through commit, so the session it issued is destroyed the same way.
 */
export async function forgetMobileServer(
  secureStorage: NativeSecureStorage,
  serverId: string,
): Promise<MobileApiResult<MobileServerEndpointState>> {
  const id = trimmed(serverId);
  if (!state.servers.some((server) => server.id === id)) {
    return endpointFailure('MOBILE_SERVER_UNKNOWN', 'That Veyviz server is not on this phone.');
  }
  const servers = state.servers.filter((server) => server.id !== id);
  return commit(secureStorage, {
    servers,
    selectedId: state.selectedId === id ? (servers[0]?.id ?? null) : state.selectedId,
  });
}

/**
 * Registers a holder of signed-in state to be dropped whenever the selected server
 * changes. Returns the function that unregisters it.
 */
export function registerMobileServerSessionClear(clear: () => unknown) {
  sessionClears.add(clear);
  return () => {
    sessionClears.delete(clear);
  };
}

/**
 * A session belongs to the server that issued it. Every registered holder is dropped and
 * awaited BEFORE the new address becomes visible to resolveMobileApiBaseUrl - the stored
 * session, the fingerprint-sealed copy under its own key, and the signed-in state held in
 * memory - so an access or refresh token minted by one server can never be presented to
 * another. If any holder refuses, the address does not change: fail closed.
 */
async function commit(
  secureStorage: NativeSecureStorage,
  next: MobileServerEndpointState,
): Promise<MobileApiResult<MobileServerEndpointState>> {
  if (selectedBaseUrlOf(next) !== selectedBaseUrlOf(state)) {
    // One holder at a time, in the order they registered, and never Promise.all or
    // Promise.allSettled. These holders are not independent: the sign-out inside one of
    // them deletes the same two fingerprint keys another one is deleting in the opposite
    // order, so run concurrently, which of them won - and therefore what a refusal left
    // behind on the phone - changed from run to run and could not be described honestly in
    // any comment. A refusal still does not skip the rest: every holder runs, and only then
    // is the outcome read, because a holder that has already destroyed its state has done
    // so whatever the answer turns out to be.
    const refusals: unknown[] = [];
    for (const clear of Array.from(sessionClears)) {
      try {
        await clear();
      } catch (error) {
        refusals.push(error);
      }
    }
    if (refusals.length > 0) {
      // Says only what is certainly true. The holders that did clear are already gone, so
      // claiming nothing happened would be false; the address is the part that is certain,
      // and telling the owner to sign in again covers the part that is not.
      return endpointFailure(
        'MOBILE_SERVER_SWITCH_BLOCKED',
        `${errorMessage(refusals[0], 'The signed-in session could not be cleared.')} This phone stayed on its current server - sign in again before retrying the change.`,
        true,
      );
    }
  }
  state = next;
  return persist(secureStorage);
}

async function persist(
  secureStorage: NativeSecureStorage,
): Promise<MobileApiResult<MobileServerEndpointState>> {
  try {
    if (state.servers.length === 0) {
      await secureStorage.deleteItemAsync(SERVERS_KEY);
    } else {
      await secureStorage.setItemAsync(SERVERS_KEY, JSON.stringify({ version: 1, ...state }));
    }
  } catch (error) {
    // The choice stands in memory and the old session is already gone. Putting the old
    // server back would leave the app pointed at a server it can no longer sign in to,
    // so report instead, and the caller can say the choice will not survive a restart.
    return endpointFailure(
      'MOBILE_SERVER_NOT_SAVED',
      errorMessage(error, 'The Veyviz server choice could not be saved on this phone.'),
      true,
    );
  }
  return ok();
}

async function heldSessionExists(secureStorage: NativeSecureStorage) {
  for (const key of HELD_SESSION_KEYS) {
    try {
      if (await secureStorage.getItemAsync(key)) return true;
    } catch {
      // A key that will not read may still be holding a session. Being wrong the safe way
      // costs a sign-out on a phone that had nothing to sign out of.
      return true;
    }
  }
  return false;
}

function seedFromBuild(parsed: MobileServerEndpointState | null) {
  const buildUrl = normalizeBaseUrl(process.env.EXPO_PUBLIC_API_BASE_URL);
  if (!parsed || parsed.servers.length === 0) {
    if (!buildUrl) return { state: { servers: [], selectedId: null }, changed: false };
    return {
      state: {
        servers: [
          {
            id: SEEDED_CLOUD_ID,
            name: SEEDED_CLOUD_NAME,
            baseUrl: buildUrl,
            kind: 'cloud' as const,
          },
        ],
        selectedId: SEEDED_CLOUD_ID,
      },
      changed: true,
    };
  }

  // The build stays the authority for the seeded cloud entry, so an app update that
  // repoints the cloud host is not stranded on the address an older install saved.
  // It corrects that one address; it does not change which server is selected.
  const seeded = parsed.servers.find((server) => server.id === SEEDED_CLOUD_ID);
  if (!buildUrl || !seeded || seeded.baseUrl === buildUrl) return { state: parsed, changed: false };
  return {
    state: {
      ...parsed,
      servers: parsed.servers.map((server) =>
        server.id === SEEDED_CLOUD_ID ? { ...server, baseUrl: buildUrl } : server,
      ),
    },
    changed: true,
  };
}

function parseState(stored: string | null): MobileServerEndpointState | null {
  if (!stored) return null;
  try {
    const parsed = JSON.parse(stored) as { servers?: unknown; selectedId?: unknown };
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.servers)) return null;
    const servers: MobileServerEndpoint[] = [];
    for (const candidate of parsed.servers.slice(0, MAX_SERVERS)) {
      const server = readServer(candidate);
      if (server && !servers.some((known) => known.id === server.id)) servers.push(server);
    }
    const selectedId = servers.some((server) => server.id === parsed.selectedId)
      ? String(parsed.selectedId)
      : (servers[0]?.id ?? null);
    return { servers, selectedId };
  } catch {
    return null;
  }
}

function readServer(candidate: unknown): MobileServerEndpoint | null {
  if (!candidate || typeof candidate !== 'object') return null;
  const { id, name, baseUrl, kind } = candidate as Record<string, unknown>;
  const url = normalizeBaseUrl(typeof baseUrl === 'string' ? baseUrl : undefined);
  const label = typeof name === 'string' ? trimmed(name) : undefined;
  const key = typeof id === 'string' ? trimmed(id) : undefined;
  if (!url || !label || !key || (kind !== 'cloud' && kind !== 'onprem')) return null;
  return { id: key, name: label, baseUrl: url, kind };
}

// Same rule the API client, WHEP runtime and every media runtime apply to a base URL:
// https only, no credentials, origin only. Accepting http here would only produce a
// saved server that is refused later by six other files and the Android manifest.
// ponytail: a box on a plain-http LAN address needs a deliberate scoped exception
// here plus a network-security-config entry - a product decision, not a patch.
function normalizeBaseUrl(value: string | undefined) {
  const text = trimmed(value);
  if (!text) return undefined;
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

function selectedBaseUrlOf(value: MobileServerEndpointState) {
  return value.servers.find((server) => server.id === value.selectedId)?.baseUrl;
}

function trimmed(value: string | undefined) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}

function ok(): MobileApiResult<MobileServerEndpointState> {
  return { ok: true, data: mobileServerEndpoints(), meta: {} };
}

function endpointFailure(
  code: string,
  message: string,
  retryable = false,
): MobileApiResult<MobileServerEndpointState> {
  return { ok: false, error: { code, message, retryable }, meta: {} };
}
