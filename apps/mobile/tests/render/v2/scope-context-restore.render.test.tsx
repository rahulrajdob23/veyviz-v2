// apps/mobile/tests/render/v2/scope-context-restore.render.test.tsx
//
// ScopeContext restores a saved site scope from the phone on launch. This
// file is the restore path's only coverage - none existed before. It proves
// the restored NAME always comes from the server's current site list rather
// than what was written to storage (a rename on the web console must not
// freeze on the phone); that a saved site the owner genuinely no longer has
// falls back to "All sites" AND says so, rather than looking like a choice
// they made; that a site list which failed, was truncated, or had unnameable
// sites dropped from it is NOT treated as proof the owner lost their site;
// that the saved site is already in force on the first frame, so no screen
// ever paints the whole business's figures first; and that a tap made while
// a storage read is still in flight is not undone by that slower answer.
import React from 'react';
import { Pressable, Text } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';

jest.mock('expo-secure-store', () => ({
  __esModule: true,
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
}));

import * as SecureStore from 'expo-secure-store';
import { ScopeSelector } from '../../../src/redesign-v2/design-system/components';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import {
  primeStoredScope,
  ScopeProvider,
  scopeLabel,
  useScope,
} from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

const getItemAsync = SecureStore.getItemAsync as jest.Mock;

const sites = [
  { id: 'site-1', name: 'Warehouse' },
  { id: 'site-2', name: 'Showroom' },
];

function Probe() {
  const { scope, setScope, scopeNotice, scopeReady } = useScope();
  return (
    <>
      <Text testID="label">{scopeLabel(scope)}</Text>
      <Text testID="notice">{scopeNotice ?? ''}</Text>
      <Text testID="scope-ready">{scopeReady ? 'ready' : 'unready'}</Text>
      <Pressable
        testID="pick-showroom"
        onPress={() => setScope({ kind: 'site', siteId: 'site-2', siteName: 'Showroom' })}
      >
        <Text>pick</Text>
      </Pressable>
    </>
  );
}

function wrap(
  options: {
    sites?: Array<{ id: string; name: string }>;
    sitesComplete?: boolean;
    workspaceId?: string | null;
  } = {},
) {
  return render(
    <ServicesProvider
      value={
        {
          sites: options.sites ?? sites,
          activeWorkspaceId: options.workspaceId ?? null,
        } as never
      }
    >
      <ScopeProvider sitesComplete={options.sitesComplete ?? true}>
        <Probe />
      </ScopeProvider>
    </ServicesProvider>,
  );
}

beforeEach(() => {
  getItemAsync.mockReset();
});

describe('v2 ScopeContext restore', () => {
  it('keeps protected scope unready until the current authenticated saved choice resolves and resets on session turnover', async () => {
    let first!: (value:string|null)=>void, second!: (value:string|null)=>void;
    getItemAsync.mockImplementationOnce(()=>new Promise(resolve=>{first=resolve;})).mockImplementationOnce(()=>new Promise(resolve=>{second=resolve;}));
    const current={sites,activeWorkspaceId:'ws-ready',session:{accessToken:'test-token',tenantId:'ws-ready',principalId:'user-ready',sessionId:'session-one'}};
    const screen=()=> <ServicesProvider value={current as never}><ScopeProvider><Probe /></ScopeProvider></ServicesProvider>;
    const view=render(screen()); expect(view.getByTestId('scope-ready').props.children).toBe('unready');
    await act(async()=>{first(null);}); expect(view.getByTestId('scope-ready').props.children).toBe('ready');
    current.session.sessionId='session-two'; view.rerender(screen()); expect(view.getByTestId('scope-ready').props.children).toBe('unready');
    await act(async()=>{second(null);}); expect(view.getByTestId('scope-ready').props.children).toBe('ready');
  });

  it('keeps a failed storage read unready but accepts an explicit currently known site selection', async () => {
    getItemAsync.mockRejectedValueOnce(new Error('unavailable'));
    const current={sites,activeWorkspaceId:'ws-failed',session:{accessToken:'test-token',tenantId:'ws-failed',principalId:'user-failed',sessionId:'session-failed'}};
    const view=render(<ServicesProvider value={current as never}><ScopeProvider><Probe /></ScopeProvider></ServicesProvider>);
    await act(async()=>{}); expect(view.getByTestId('scope-ready').props.children).toBe('unready');
    fireEvent.press(view.getByTestId('pick-showroom')); expect(view.getByTestId('scope-ready').props.children).toBe('ready');
  });

  it('does not treat automatic fallback from a missing saved site as verified all-sites authority', async () => {
    getItemAsync.mockResolvedValueOnce(JSON.stringify({kind:'site',siteId:'removed',siteName:'Old'}));
    const current={sites,activeWorkspaceId:'ws-removed',session:{accessToken:'test-token',tenantId:'ws-removed',principalId:'user-removed',sessionId:'session-removed'}};
    const view=render(<ServicesProvider value={current as never}><ScopeProvider><Probe /></ScopeProvider></ServicesProvider>);
    await act(async()=>{}); expect(view.getByTestId('label').props.children).toBe('All sites'); expect(view.getByTestId('scope-ready').props.children).toBe('unready');
  });
  it('takes the restored site name from the live server list, not the name saved on the phone', async () => {
    getItemAsync.mockResolvedValueOnce(
      JSON.stringify({ kind: 'site', siteId: 'site-1', siteName: 'Warehouse (old name)' }),
    );
    const view = wrap();
    await act(async () => {});
    expect(view.getByTestId('label').props.children).toBe('Warehouse');
    expect(view.getByTestId('notice').props.children).toBe('');
  });

  it("says why it widened when the saved site is really gone from the owner's list", async () => {
    getItemAsync.mockResolvedValueOnce(
      JSON.stringify({ kind: 'site', siteId: 'site-99', siteName: 'Gone' }),
    );
    const view = wrap();
    await act(async () => {});
    expect(view.getByTestId('label').props.children).toBe('All sites');
    // Without the sentence, "All sites" is indistinguishable from the owner
    // having chosen it - the app changed what every screen shows and said
    // nothing about it.
    expect(view.getByTestId('notice').props.children).toBe(
      'The site you were viewing is no longer on your list, so this is showing all sites.',
    );
  });

  it('keeps the saved site when the site list did not arrive in full', async () => {
    getItemAsync.mockResolvedValueOnce(
      JSON.stringify({ kind: 'site', siteId: 'site-1', siteName: 'Warehouse' }),
    );
    // A dropped request becomes an empty list, an unnameable site is filtered
    // out, and the server sends at most a hundred. Any of the three used to
    // make the app conclude the owner had lost their site and silently widen
    // every screen to the whole business - on an ordinary network blip.
    const view = wrap({ sites: [], sitesComplete: false });
    await act(async () => {});
    expect(view.getByTestId('label').props.children).toBe('Warehouse');
    expect(view.getByTestId('notice').props.children).toBe(
      'We could not check your full list of sites, so this is still the site you were viewing.',
    );
  });

  it('keeps the saved site when the list is short and no name was ever saved beside it', async () => {
    // Written by an older version of the app, or a write that only half
    // finished. The id is enough to keep filtering by; the name is not, and
    // being unable to name a place is a reason to say so, not a reason to
    // quietly show the owner every site they have.
    getItemAsync.mockResolvedValueOnce(JSON.stringify({ kind: 'site', siteId: 'site-1' }));
    const view = wrap({ sites: [], sitesComplete: false });
    await act(async () => {});
    expect(view.getByTestId('label').props.children).toBe('Your saved site');
    expect(view.getByTestId('notice').props.children).toBe(
      'We could not check your full list of sites, so this is still the site you were viewing. Its name is not available right now.',
    );
  });

  it('shows the saved site on the very first frame once the launch read has primed it', async () => {
    getItemAsync.mockResolvedValue(
      JSON.stringify({ kind: 'site', siteId: 'site-1', siteName: 'Warehouse' }),
    );
    // Its own business, so nothing this test primes can leak into the others.
    await primeStoredScope('ws-primed');
    const view = wrap({ workspaceId: 'ws-primed' });
    // Deliberately no act() flush: this is the frame the owner actually sees.
    // Before the launch read moved ahead of mount, it read "All sites" here and
    // every screen behind it painted the whole business's figures.
    expect(view.getByTestId('label').props.children).toBe('Warehouse');
  });

  it('updates an already primed launch snapshot when the owner changes sites', async () => {
    getItemAsync.mockResolvedValue(JSON.stringify({ kind: 'site', siteId: 'site-1', siteName: 'Warehouse' }));
    await primeStoredScope('ws-current-choice');
    const first = wrap({ workspaceId: 'ws-current-choice' });
    fireEvent.press(first.getByTestId('pick-showroom'));
    first.unmount();
    const reopened = wrap({ workspaceId: 'ws-current-choice' });
    expect(reopened.getByTestId('label').props.children).toBe('Showroom');
  });

  it('gives up on a launch read that never answers, rather than holding the app on it', async () => {
    jest.useFakeTimers();
    try {
      // A keystore that accepts the read and never comes back. The launch waits
      // on this alongside the account and site requests, so without a limit the
      // owner would be left on the loading skeleton for good.
      getItemAsync.mockImplementationOnce(() => new Promise<string | null>(() => undefined));
      let finished = false;
      const priming = primeStoredScope('ws-hung').then(() => {
        finished = true;
      });
      await jest.advanceTimersByTimeAsync(2000);
      await priming;
      expect(finished).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('falls back to all sites when the saved value is not valid JSON', async () => {
    getItemAsync.mockResolvedValueOnce('{not json');
    const view = wrap();
    await act(async () => {});
    expect(view.getByTestId('label').props.children).toBe('All sites');
  });

  it('keeps a choice made mid-read, even once the slower read for this launch answers', async () => {
    let resolveRead: (value: string | null) => void = () => undefined;
    getItemAsync.mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          resolveRead = resolve;
        }),
    );
    const view = wrap();
    fireEvent.press(view.getByTestId('pick-showroom'));

    // The read this launch started with finally answers, naming a different
    // site - it must lose to the choice the owner already made.
    await act(async () => {
      resolveRead(JSON.stringify({ kind: 'site', siteId: 'site-1', siteName: 'Warehouse' }));
    });
    expect(view.getByTestId('label').props.children).toBe('Showroom');
  });
});

describe('v2 ScopeSelector tells the owner when the app changed the scope', () => {
  it('reads the reason out on the header and in the sheet', async () => {
    getItemAsync.mockResolvedValueOnce(
      JSON.stringify({ kind: 'site', siteId: 'site-99', siteName: 'Gone' }),
    );
    const view = render(
      <ThemeProvider scheme="light">
        <ServicesProvider value={{ sites, activeWorkspaceId: null } as never}>
          <ScopeProvider sitesComplete>
            <ScopeSelector />
          </ScopeProvider>
        </ServicesProvider>
      </ThemeProvider>,
    );
    await act(async () => {});

    const reason =
      'The site you were viewing is no longer on your list, so this is showing all sites.';
    // The header used to read only "Currently All sites", which is what it also
    // says when the owner picked all sites themselves.
    expect(view.getByLabelText(`Change scope. Currently \u2068All sites\u2069. ${reason}`)).toBeTruthy();
    expect(view.getByTestId('scope-notice-mark')).toBeTruthy();

    fireEvent.press(view.getByLabelText(`Change scope. Currently \u2068All sites\u2069. ${reason}`));
    expect(view.getByTestId('scope-notice').props.children).toBe(reason);
  });

  it('marks the site being held even though it is not on the list the sheet can show', async () => {
    getItemAsync.mockResolvedValueOnce(
      JSON.stringify({ kind: 'site', siteId: 'site-9', siteName: 'Loading Bay' }),
    );
    const view = render(
      <ThemeProvider scheme="light">
        <ServicesProvider value={{ sites, activeWorkspaceId: null } as never}>
          <ScopeProvider sitesComplete={false}>
            <ScopeSelector />
          </ScopeProvider>
        </ServicesProvider>
      </ThemeProvider>,
    );
    await act(async () => {});

    fireEvent.press(view.getByLabelText(/^Change scope\. Currently \u2068Loading Bay\u2069\./));
    // The owner opens this sheet to confirm what they are looking at. The site
    // in force is one the list cannot account for, so without a row of its own
    // there was no mark anywhere in the sheet - not on a site, not on "All
    // sites" - and the question they opened it to answer went unanswered.
    expect(view.getByLabelText('Loading Bay').props.accessibilityState.selected).toBe(true);
    expect(view.getAllByTestId('scope-current-check')).toHaveLength(1);
  });
});
