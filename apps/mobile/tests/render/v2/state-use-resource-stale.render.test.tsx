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
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Pressable, Text } from 'react-native';

// Connectivity is already mocked as connected for every suite in jest.setup.ts;
// none of these cases is about being offline, so there is nothing to override.
import { useResource, type LoaderResult } from '../../../src/redesign-v2/state/useResource';

type Rows = LoaderResult<string[]>;

// Each call returns the next planned outcome and then sticks on the last one,
// so a test can say "this load works, the refresh after it does not".
function sequence(...results: Rows[]) {
  let index = 0;
  return async () => results[Math.min(index++, results.length - 1)];
}

const CAMERAS: Rows = { ok: true, data: ['Front gate', 'Reception'] };

function failure(code: string, status: number, retryable: boolean): Rows {
  return { ok: false, error: { code, message: 'failed', retryable, status } };
}

function Probe({ loader }: { loader: (signal: AbortSignal) => Promise<Rows> }) {
  const state = useResource(loader);
  return (
    <>
      <Text>{state.status}</Text>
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
    view.rerender(<Probe loader={sequence(failure('upstream', 500, true))} />);

    await waitFor(() => expect(view.getByText('error')).toBeTruthy());
    expect(view.getByText('no rows')).toBeTruthy();
  });
});
