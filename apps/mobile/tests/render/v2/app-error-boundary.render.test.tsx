// apps/mobile/tests/render/v2/app-error-boundary.render.test.tsx
import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { AppErrorBoundary } from '../../../App';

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
