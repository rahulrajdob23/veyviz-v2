// apps/mobile/tests/render/v2/state-use-resource-stale.render.test.tsx
//
// A single failed refresh used to wipe the list the owner was reading and put
// an error page in its place - watch a live list long enough and one bad poll
// took it away. The last good rows now stay up, marked as possibly out of date,
// which is also the first time anything in the app can reach that honest
// "showing saved information" state at all: the state machine had it, no loader
// ever set it. The exceptions matter as much as the rule, so they are proved
// here too - an ended session and a different question both still take the
// screen rather than leaving old rows sitting under a soft banner.
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Pressable, Text } from 'react-native';

// Connectivity is already mocked as connected for every suite in jest.setup.ts;
// none of these cases is about being offline, so there is nothing to override.
import { useResource, type LoaderResult } from '../../../src/redesign-v2/state/useResource';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

type Rows = LoaderResult<string[]>;

// Each call returns the next planned outcome and then sticks on the last one,
// so a test can say "this load works, the refresh after it does not".
function sequence(...results: Rows[]) {
  let index = 0;
  return async () => results[Math.min(index++, results.length - 1)];
}

function deferred() {
  let resolve!: (result: Rows) => void;
  const promise = new Promise<Rows>((settle) => {
    resolve = settle;
  });
  return { loader: jest.fn((_signal: AbortSignal) => promise), resolve };
}

const CAMERAS: Rows = { ok: true, data: ['Front gate', 'Reception'] };

function failure(code: string, status: number, retryable: boolean): Rows {
  return { ok: false, error: { code, message: 'failed', retryable, status } };
}

// `resourceKey`, not `key`: React would eat a prop of that name. It is what a
// paging caller uses to say "this is still the same question, just another
// page of it".
function Probe({
  loader,
  resourceKey,
  extending,
}: {
  loader: (signal: AbortSignal) => Promise<Rows>;
  resourceKey?: string;
  extending?: boolean;
}) {
  const state = useResource(loader, { key: resourceKey, extending });
  return (
    <>
      <Text>{state.status}</Text>
      <Text>{state.moreFailed ? 'more-failed' : 'more-ok'}</Text>
      <Text>{state.data ? state.data.join(', ') : 'no rows'}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Refresh" onPress={state.reload}>
        <Text>refresh</Text>
      </Pressable>
    </>
  );
}

describe('useResource when a refresh fails', () => {
  it('keeps the list the owner is reading and says it may be out of date', async () => {
    const view = render(<Probe loader={sequence(CAMERAS, failure('upstream', 500, true))} />);
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());
    expect(view.getByText('Front gate, Reception')).toBeTruthy();

    fireEvent.press(view.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => expect(view.getByText('stale')).toBeTruthy());
    expect(view.getByText('Front gate, Reception')).toBeTruthy();
  });

  it('still hands the screen over when the session has ended', async () => {
    // Quietly keeping old rows here would hide the only prompt that offers a
    // way back to sign-in, and the owner would sit on data that can no longer
    // refresh with nothing telling them why.
    const view = render(<Probe loader={sequence(CAMERAS, failure('unauthorized', 401, false))} />);
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());

    fireEvent.press(view.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => expect(view.getByText('reauthenticate')).toBeTruthy());
    expect(view.getByText('no rows')).toBeTruthy();
  });

  it('does not leave the answers to one question up when a different one fails', async () => {
    const view = render(<Probe loader={sequence(CAMERAS)} />);
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());
    expect(view.getByText('Front gate, Reception')).toBeTruthy();

    // A new search term or a different site is a different request; its failure
    // must read as a failure, not as stale answers to the question before it.
    const pending = deferred();
    view.rerender(<Probe loader={pending.loader} />);

    expect(view.getByText('loading')).toBeTruthy();
    expect(view.getByText('no rows')).toBeTruthy();
    expect(view.queryByText('Front gate, Reception')).toBeNull();

    await act(async () => pending.resolve(failure('upstream', 500, true)));

    await waitFor(() => expect(view.getByText('error')).toBeTruthy());
    expect(view.getByText('no rows')).toBeTruthy();
  });

  it('keeps the same question rows during a pending refresh', async () => {
    const pending = deferred();
    let calls = 0;
    const loader = (signal: AbortSignal) =>
      ++calls === 1 ? Promise.resolve(CAMERAS) : pending.loader(signal);
    const view = render(<Probe loader={loader} />);
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());

    fireEvent.press(view.getByRole('button', { name: 'Refresh' }));

    expect(view.getByText('ready')).toBeTruthy();
    expect(view.getByText('Front gate, Reception')).toBeTruthy();
    await act(async () => pending.resolve(CAMERAS));
  });
});

// Every paged screen rebuilds its loader when it asks for page two, so the
// loader-identity rule above read "Show older" as a different question and
// took the whole list away on a failed older page. A caller that pages names
// its question instead.
describe('useResource when a further page fails', () => {
  it('keeps the rows already loaded, and does not call them out of date', async () => {
    const view = render(<Probe loader={sequence(CAMERAS)} resourceKey="front-gate" />);
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());

    // Same question, next page - the loader is rebuilt, exactly as useAlerts
    // and useRecordings rebuild theirs when the owner presses "Show older".
    view.rerender(
      <Probe
        extending
        loader={sequence(failure('upstream', 500, true))}
        resourceKey="front-gate"
      />,
    );

    await waitFor(() => expect(view.getByText('more-failed')).toBeTruthy());
    expect(view.getByText('Front gate, Reception')).toBeTruthy();
    // Not 'stale': nothing on screen went out of date. The rows are exactly as
    // fresh as they were, and the page the owner asked for is what is missing.
    expect(view.getByText('ready')).toBeTruthy();

    const pending = deferred();
    view.rerender(<Probe loader={pending.loader} resourceKey="reception" />);

    expect(view.getByText('loading')).toBeTruthy();
    expect(view.getByText('no rows')).toBeTruthy();
    expect(view.getByText('more-ok')).toBeTruthy();
    await act(async () => pending.resolve({ ok: true, data: ['Reception only'] }));
    await waitFor(() => expect(view.getByText('Reception only')).toBeTruthy());
  });

  it('still shows the failure when the question itself changed', async () => {
    const view = render(<Probe loader={sequence(CAMERAS)} resourceKey="front-gate" />);
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());

    // A different site, camera or search term. Leaving the old rows up here
    // would answer the new question with the old question's answer.
    const pending = deferred();
    view.rerender(<Probe extending loader={pending.loader} resourceKey="reception" />);

    expect(view.getByText('loading')).toBeTruthy();
    expect(view.getByText('no rows')).toBeTruthy();
    await act(async () => pending.resolve(failure('upstream', 500, true)));

    await waitFor(() => expect(view.getByText('error')).toBeTruthy());
    expect(view.getByText('no rows')).toBeTruthy();
    expect(view.getByText('more-ok')).toBeTruthy();
  });

  it('ignores a late cancelled response after the next question has loaded', async () => {
    const view = render(<Probe loader={sequence(CAMERAS)} resourceKey="front-gate" />);
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());

    const oldPage = deferred();
    view.rerender(<Probe extending loader={oldPage.loader} resourceKey="front-gate" />);
    expect(view.getByText('Front gate, Reception')).toBeTruthy();

    const nextSite = deferred();
    view.rerender(<Probe loader={nextSite.loader} resourceKey="reception" />);
    expect(view.getByText('no rows')).toBeTruthy();
    expect(oldPage.loader.mock.calls[0][0].aborted).toBe(true);

    await act(async () => nextSite.resolve({ ok: true, data: ['Reception only'] }));
    await waitFor(() => expect(view.getByText('Reception only')).toBeTruthy());
    await act(async () => oldPage.resolve(CAMERAS));

    expect(view.getByText('Reception only')).toBeTruthy();
    expect(view.queryByText('Front gate, Reception')).toBeNull();
  });
});

// Switching business leaves this whole screen tree mounted, so the question a
// paged screen names - the site, the filters - can be word-for-word the same on
// both sides of the switch. "All businesses" is exactly that case. Sameness
// judged on those words alone would answer the business just switched to with
// the rows belonging to the one before it.
describe('useResource when the business changes underneath it', () => {
  function inBusiness(tenantId: string, loader: (signal: AbortSignal) => Promise<Rows>) {
    return (
      <ServicesProvider value={{ activeWorkspaceId: tenantId } as never}>
        <Probe extending loader={loader} resourceKey="all-sites" />
      </ServicesProvider>
    );
  }

  it('never leaves one business rows up when the next one fails to load', async () => {
    const view = render(inBusiness('kgf-studio', sequence(CAMERAS)));
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());
    expect(view.getByText('Front gate, Reception')).toBeTruthy();

    const pending = deferred();
    view.rerender(inBusiness('mehta-group', pending.loader));

    expect(view.getByText('loading')).toBeTruthy();
    expect(view.getByText('no rows')).toBeTruthy();
    expect(view.queryByText('Front gate, Reception')).toBeNull();
    await act(async () => pending.resolve(failure('upstream', 500, true)));

    await waitFor(() => expect(view.getByText('error')).toBeTruthy());
    expect(view.getByText('no rows')).toBeTruthy();
    expect(view.queryByText('Front gate, Reception')).toBeNull();
  });
});
