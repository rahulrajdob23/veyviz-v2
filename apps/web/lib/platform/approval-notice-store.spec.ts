/**
 * WHETHER "THE PENDING STATE SURVIVES A PAGE REFRESH" IS ACTUALLY TRUE.
 *
 * The owner asked for that in his own words, and it was shipped with NO TEST OF ANY KIND: nothing in the
 * repository referenced `approval-notice-store`. Only the pure `hydrateApprovalNotices` next door was
 * covered, so removing the one `setItem` call would have deleted the durability outright while every
 * suite stayed green — the reviewer's own named mutation, and it is the shape this repository keeps
 * paying for.
 *
 * DRIVEN THROUGH THE REAL FUNCTIONS AGAINST A FAKE `sessionStorage`. A fake rather than a mock of the
 * module: the whole subject is what crosses the storage boundary, and a mocked store would be asserting
 * that this file calls a function rather than that a reload finds the notice. `testEnvironment` is `node`
 * here, so there is no `window` at all until one is installed — which is also how the no-store case gets
 * measured honestly rather than being assumed unreachable.
 */

import {
  clearApprovalNotices,
  forgetApprovalNotice,
  readApprovalNotices,
  recordApprovalNotice,
} from '@/lib/platform/approval-notice-store';

const STORAGE_KEY = 'veyviz.platform.approval-notices';

/** The smallest thing that behaves like `sessionStorage` for the four methods this file touches. */
function fakeStorage() {
  const entries = new Map<string, string>();
  return {
    entries,
    api: {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => {
        entries.set(key, value);
      },
      removeItem: (key: string) => {
        entries.delete(key);
      },
      clear: () => entries.clear(),
      key: (index: number) => [...entries.keys()][index] ?? null,
      get length() {
        return entries.size;
      },
    } as Storage,
  };
}

/** Installs a `window` whose `sessionStorage` is whatever the caller wants — including a thrower. */
function installWindow(sessionStorage: Storage | (() => never) | null) {
  const host = globalThis as { window?: unknown };
  if (sessionStorage === null) {
    delete host.window;
    return;
  }
  host.window =
    typeof sessionStorage === 'function'
      ? Object.defineProperty({}, 'sessionStorage', {
          get: sessionStorage,
          configurable: true,
        })
      : { sessionStorage };
}

afterEach(() => {
  installWindow(null);
});

describe('an approval this operator sent survives the reload', () => {
  it('writes the notice, and a fresh read finds it', () => {
    const store = fakeStorage();
    installWindow(store.api);

    const returned = recordApprovalNotice('tenant-a', 'submitting');

    // BOTH HALVES, and the second is the one the owner asked for. The returned value is what the screen
    // paints in this tab; the stored value is what a reload has to find. A `setItem` deleted from the
    // implementation leaves the first correct and the second empty, which is precisely why asserting the
    // return alone would not have caught it.
    expect(returned['tenant-a']?.status).toBe('submitting');
    expect(store.entries.has(STORAGE_KEY)).toBe(true);

    // A RELOAD, simulated the only way it can be here: throw away everything but the store and read.
    expect(readApprovalNotices()['tenant-a']?.status).toBe('interrupted');
  });

  it('turns a reload during an approval into "outcome unknown", never back into a spinner', () => {
    const store = fakeStorage();
    installWindow(store.api);

    recordApprovalNotice('mid-flight', 'submitting');
    recordApprovalNotice('answered', 'approved');

    const afterReload = readApprovalNotices();
    // THE LINE THE WHOLE TYPE EXISTS FOR. A restored `submitting` would be a spinner for a request whose
    // tab is gone and whose answer nobody will ever receive.
    expect(afterReload['mid-flight']?.status).toBe('interrupted');
    expect(afterReload['answered']?.status).toBe('approved');
  });

  it('records a real timestamp, so a notice can be told from a blank', () => {
    const store = fakeStorage();
    installWindow(store.api);

    const before = Date.now();
    recordApprovalNotice('tenant-a', 'approved');
    const stored = JSON.parse(store.entries.get(STORAGE_KEY) ?? '{}');
    const at = Date.parse(stored['tenant-a'].at);

    // `hydrateApprovalNotices` DROPS an entry whose `at` is absent or blank, so a written notice with a
    // bad timestamp is a notice that silently does not survive the reload.
    expect(Number.isNaN(at)).toBe(false);
    expect(at).toBeGreaterThanOrEqual(before - 1000);
  });

  it('keeps another tab’s notices when it records its own', () => {
    const store = fakeStorage();
    installWindow(store.api);
    // What a second tab left behind.
    store.entries.set(
      STORAGE_KEY,
      JSON.stringify({ 'other-tab': { status: 'approved', at: '2026-08-17T04:00:00.000Z' } }),
    );

    recordApprovalNotice('this-tab', 'approved');

    const merged = readApprovalNotices();
    expect(Object.keys(merged).sort()).toEqual(['other-tab', 'this-tab']);
  });

  it('drops one customer’s notice on a definitive answer, and leaves the rest', () => {
    const store = fakeStorage();
    installWindow(store.api);
    recordApprovalNotice('refused-one', 'submitting');
    recordApprovalNotice('other', 'approved');

    forgetApprovalNotice('refused-one');

    // DURABLY dropped, not merely dropped from the returned copy: a `submitting` left in the store would
    // withhold the Approve button for the rest of the tab's life on a customer nobody approved.
    const afterReload = readApprovalNotices();
    expect(afterReload['refused-one']).toBeUndefined();
    expect(afterReload['other']?.status).toBe('approved');
  });

  it('clears the whole set durably', () => {
    const store = fakeStorage();
    installWindow(store.api);
    recordApprovalNotice('tenant-a', 'approved');

    expect(clearApprovalNotices()).toEqual({});
    expect(store.entries.has(STORAGE_KEY)).toBe(false);
    expect(readApprovalNotices()).toEqual({});
  });
});

describe('a store that cannot be used at all', () => {
  it('loses the durability and never the screen — a getter that throws', () => {
    // THE PATH THE FILE'S OWN DOCBLOCK CLAIMS TO HANDLE and nothing exercised. Private-mode browsers
    // throw on the `sessionStorage` GETTER rather than on its methods, so the access itself is guarded.
    // An unhandled throw here would be an exception on a console an operator is mid-task in.
    installWindow(() => {
      throw new Error('access denied');
    });

    expect(readApprovalNotices()).toEqual({});
    // The notice is still returned, so this tab still says what happened for as long as the page lives.
    expect(recordApprovalNotice('tenant-a', 'approved')['tenant-a']?.status).toBe('approved');
    expect(forgetApprovalNotice('tenant-a')).toEqual({});
    expect(clearApprovalNotices()).toEqual({});
  });

  it('does the same when there is no window at all — the server pass', () => {
    installWindow(null);

    expect(readApprovalNotices()).toEqual({});
    expect(recordApprovalNotice('tenant-a', 'submitting')['tenant-a']?.status).toBe('submitting');
  });

  it('survives a store that refuses the write, which is what a full quota looks like', () => {
    const store = fakeStorage();
    installWindow({
      ...store.api,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    } as Storage);

    expect(recordApprovalNotice('tenant-a', 'approved')['tenant-a']?.status).toBe('approved');
    expect(store.entries.has(STORAGE_KEY)).toBe(false);
  });

  it('narrates nothing from a store holding something it cannot read', () => {
    const store = fakeStorage();
    installWindow(store.api);
    store.entries.set(STORAGE_KEY, 'not json at all');

    // Losing a notice degrades to "the row shows the customer's real state", which is always safe.
    // Inventing one narrates an approval that may never have happened.
    expect(readApprovalNotices()).toEqual({});
  });
});
