// apps/mobile/tests/render/v2/app-error-boundary.render.test.tsx
import React from 'react';
import { AccessibilityInfo, StyleSheet, Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { AppErrorBoundary } from '../../../App';
import { changeAppLanguage } from '../../../src/redesign-v2/i18n/instance';

// A phone with both a notch and a gesture bar. The recovery screen is drawn
// above the app's SafeAreaProvider - deliberately, so it can still appear when
// the crash happened while that provider's own subtree was being built - so it
// reads what the phone reported at launch instead. Without a phone here to
// report anything the numbers would all be zero and the test would prove
// nothing. The factory repeats the literals because jest hoists it above this
// file's own declarations.
const LAUNCH_INSETS = { top: 47, bottom: 34, left: 0, right: 0 };
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  initialWindowMetrics: {
    frame: { x: 0, y: 0, width: 390, height: 844 },
    insets: { top: 47, bottom: 34, left: 0, right: 0 },
  },
}));

// React logs every caught error itself; that noise is expected here and would
// otherwise drown the run.
beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

function Boom({ broken }: { broken: boolean }): React.ReactElement {
  if (broken) {
    // Shaped like a real crash: the message names a camera. It must never reach
    // the screen.
    throw new Error('Cannot read properties of undefined (reading "cam-03")');
  }
  return <Text>Home</Text>;
}

describe('app error boundary', () => {
  it('shows Arabic recovery even when the language provider itself is outside the failed subtree', async () => {
    await changeAppLanguage('ar', 'ar');
    const view = render(<AppErrorBoundary><Boom broken /></AppErrorBoundary>);
    expect(view.getByText('حدث خطأ')).toBeTruthy();
    expect(view.getByText('حاول مرة أخرى')).toBeTruthy();
    expect(view.queryByText(/cam-03/)).toBeNull();
  });
  it('leaves a working app alone', () => {
    const view = render(
      <AppErrorBoundary>
        <Boom broken={false} />
      </AppErrorBoundary>,
    );
    expect(view.getByText('Home')).toBeTruthy();
  });

  it('replaces a crash with a plain-English recovery screen instead of a blank phone', () => {
    const view = render(
      <AppErrorBoundary>
        <Boom broken />
      </AppErrorBoundary>,
    );
    expect(view.getByText('Something went wrong')).toBeTruthy();
    expect(view.getByText('Try again')).toBeTruthy();
  });

  it('shows no exception text, no stack and no identifier', () => {
    const view = render(
      <AppErrorBoundary>
        <Boom broken />
      </AppErrorBoundary>,
    );
    expect(view.queryByText(/cam-03/)).toBeNull();
    expect(view.queryByText(/undefined/)).toBeNull();
    expect(view.queryByText(/Error/)).toBeNull();
  });

  // A screen reader said nothing when the app collapsed into this - the owner
  // heard silence and had no way to know the screen had changed under them.
  it('tells a screen reader the app has fallen back to the recovery screen', () => {
    const view = render(
      <AppErrorBoundary>
        <Boom broken />
      </AppErrorBoundary>,
    );
    const title = view.getByText('Something went wrong');
    expect(title.props.accessibilityLiveRegion).toBe('assertive');
    expect(title.props.accessibilityRole).toBe('alert');
  });

  // At a large phone text setting the title and body filled the screen on their
  // own and the only way out - the button - sat below the bottom of it, on a
  // view that could not be dragged.
  it('lets the owner scroll to Try again when the text is too big to fit', () => {
    const view = render(
      <AppErrorBoundary>
        <Boom broken />
      </AppErrorBoundary>,
    );
    const scroller = view.getByTestId('app-recovery');
    const content = StyleSheet.flatten(scroller.props.contentContainerStyle);
    // flexGrow, not flex: it fills the screen when the text is small and grows
    // past it - carrying the button into reach - when the text is large.
    expect(content.flexGrow).toBe(1);
    expect(content.flex).toBeUndefined();
  });

  // "Try again" re-renders the same tree that just threw. When the fault is in
  // the interface itself, that is the same fault again, and telling the owner to
  // keep pressing is advice that cannot work - so the screen has to stop giving
  // it AND take the button away. Saying "trying again will not get past this"
  // above a button labelled "Try again" leaves the owner pressing it anyway.
  it('stops advising "try again", and removes the button, once trying again has already failed', () => {
    const view = render(
      <AppErrorBoundary>
        <Boom broken />
      </AppErrorBoundary>,
    );
    expect(view.getByText(/Try again, and if it keeps happening/)).toBeTruthy();

    fireEvent.press(view.getByText('Try again'));

    expect(view.queryByText(/Try again, and if it keeps happening/)).toBeNull();
    expect(view.getByText(/Trying again here will not get past it/)).toBeTruthy();
    expect(view.queryByText('Try again')).toBeNull();
  });

  // This screen is reached by a render throwing part way through. It knows the
  // render stopped and nothing else - not whether the work behind it reached the
  // server, and not whether a newer version of the app exists, let alone whether
  // one would help. Both sentences were invented reassurance and invented
  // diagnosis, and the second sent owners off to update a phone that was fine.
  it('claims nothing about saved work or app versions, neither of which it can know', () => {
    let broken = true;
    const Child = () => <Boom broken={broken} />;
    const view = render(
      <AppErrorBoundary>
        <Child />
      </AppErrorBoundary>,
    );
    expect(view.queryByText(/Nothing you have saved/)).toBeNull();
    expect(view.queryByText(/latest version/)).toBeNull();

    fireEvent.press(view.getByText('Try again'));

    expect(view.queryByText(/Nothing you have saved/)).toBeNull();
    expect(view.queryByText(/latest version/)).toBeNull();
  });

  // accessibilityLiveRegion is an Android-only property and iOS gives the
  // "alert" role no VoiceOver trait, so this suite (which runs as iOS) was
  // proving an announcement an iPhone owner never actually heard.
  it('speaks the recovery screen aloud where a live region alone says nothing', () => {
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => undefined);
    render(
      <AppErrorBoundary>
        <Boom broken />
      </AppErrorBoundary>,
    );
    expect(announce).toHaveBeenCalledWith(expect.stringContaining('Something went wrong'));
  });

  // The count behind that advice used to run for the whole life of the app, so
  // one crash at breakfast made an unrelated stumble at lunch read as "it
  // happened again in the same place" - and sent the owner off to update a
  // phone that was fine.
  it('does not diagnose a later, unrelated stumble as the same fault coming back', () => {
    let broken = true;
    const Child = () => <Boom broken={broken} />;
    const view = render(
      <AppErrorBoundary>
        <Child />
      </AppErrorBoundary>,
    );
    expect(view.getByText(/Try again, and if it keeps happening/)).toBeTruthy();

    broken = false;
    fireEvent.press(view.getByText('Try again'));
    expect(view.getByText('Home')).toBeTruthy();

    broken = true;
    view.rerender(
      <AppErrorBoundary>
        <Child />
      </AppErrorBoundary>,
    );

    expect(view.getByText(/Try again, and if it keeps happening/)).toBeTruthy();
    expect(view.queryByText(/Trying again here will not get past it/)).toBeNull();
  });

  // The only way off this screen is its button, and the screen is drawn above
  // the frame the rest of the app sits inside - so it gets none of that frame's
  // padding. With a flat 32 the button's edge landed a couple of points from the
  // phone's gesture bar, where a press starts a system swipe instead.
  it('keeps its content clear of the notch and the gesture bar', () => {
    const view = render(
      <AppErrorBoundary>
        <Boom broken />
      </AppErrorBoundary>,
    );
    const content = StyleSheet.flatten(
      view.getByTestId('app-recovery').props.contentContainerStyle,
    );
    // 32 of its own, plus what this phone says the notch and the gesture bar
    // take (mocked at the top of this file to a phone that has both).
    expect(content.paddingTop).toBe(32 + LAUNCH_INSETS.top);
    expect(content.paddingBottom).toBe(32 + LAUNCH_INSETS.bottom);
  });

  it('gives the screen back when the owner taps Try again and the fault has cleared', () => {
    let broken = true;
    const Child = () => <Boom broken={broken} />;
    const view = render(
      <AppErrorBoundary>
        <Child />
      </AppErrorBoundary>,
    );
    broken = false;
    fireEvent.press(view.getByText('Try again'));
    expect(view.getByText('Home')).toBeTruthy();
    expect(view.queryByText('Something went wrong')).toBeNull();
  });
});
