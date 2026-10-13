import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { buildTheme, ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import {
  IconButton,
  PrimaryButton,
  ResourceBoundary,
  SecondaryButton,
  TextField,
} from '../../../src/redesign-v2/design-system/components';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

describe('v2 interaction components', () => {
  it('meets the tap target floor', () => {
    const view = wrap(<PrimaryButton label="Sign in" onPress={() => undefined} />);
    const style = view.getByRole('button').props.style;
    const flat = Array.isArray(style) ? Object.assign({}, ...style) : style;
    expect(flat.minHeight).toBeGreaterThanOrEqual(44);
  });

  it('does not fire while busy', () => {
    const onPress = jest.fn();
    const view = wrap(<PrimaryButton label="Sign in" busy onPress={onPress} />);
    fireEvent.press(view.getByRole('button'));
    expect(onPress).not.toHaveBeenCalled();
  });

  // A disabled "Continue"/"Sign in" used to be the blue fill at 50% opacity -
  // ~2.25:1, unreadable outdoors, and it is the resting state of both
  // sign-in screens until the owner types something. It must now be a solid,
  // legible grey instead of a translucent one.
  it('gives a disabled button solid readable colours instead of a translucent overlay', () => {
    const theme = buildTheme('dark');
    const view = wrap(<PrimaryButton label="Continue" disabled onPress={() => undefined} />);
    const style = view.getByRole('button').props.style;
    const flat = Array.isArray(style) ? Object.assign({}, ...style) : style;
    expect(flat.backgroundColor).toBe(theme.color.surface2);
    expect(flat.opacity).toBe(1);
    expect(view.getByText('Continue').props.style.color).toBe(theme.color.text3);
  });

  // Same defect, the other button. A disabled "Show older" faded the whole
  // control to half opacity, so the owner could not read what the button they
  // could not press even said - and "Show older" is the only thing standing
  // between them and the alerts, recordings and plates past the first fifty.
  it('gives a disabled secondary button a readable label instead of a faded one', () => {
    const theme = buildTheme('dark');
    const view = wrap(
      <SecondaryButton
        label="Show older"
        disabled
        disabledHint="Still loading"
        onPress={jest.fn()}
      />,
    );
    const style = view.getByRole('button').props.style;
    const flat = Array.isArray(style) ? Object.assign({}, ...style) : style;
    expect(flat.opacity).toBe(1);
    expect(view.getByText('Show older').props.style.color).toBe(theme.color.text3);
  });

  it('requires an accessibility label on every icon-only control', () => {
    const view = wrap(
      <IconButton icon="close" accessibilityLabel="Dismiss" onPress={() => undefined} />,
    );
    expect(view.getByLabelText('Dismiss')).toBeTruthy();
  });

  it('exposes a labelled secure entry toggle', () => {
    const onToggle = jest.fn();
    const view = wrap(
      <TextField
        label="Password"
        value="hunter2"
        secureTextEntry
        onToggleSecure={onToggle}
        onChangeText={() => undefined}
      />,
    );
    fireEvent.press(view.getByLabelText('Show password'));
    expect(onToggle).toHaveBeenCalled();
  });

  it('sets the field label heavy enough to read on a bright screen', () => {
    // The design draws this label at weight 600. 400 was the first thing to
    // wash out outdoors, which is when a security app actually gets opened.
    const view = wrap(<TextField label="Email" value="" onChangeText={() => undefined} />);
    const label = view.getByText('Email');
    const style = Array.isArray(label.props.style)
      ? Object.assign({}, ...label.props.style)
      : label.props.style;
    expect(style.fontFamily).toBe('Inter_600SemiBold');
  });

  it('shows offline honestly rather than as empty', () => {
    const view = wrap(
      <ResourceBoundary
        state={{ status: 'offline', data: null, error: null, truncated: null }}
        emptyTitle="No incidents"
        emptyBody="Nothing to review."
      >
        {() => <Text>never</Text>}
      </ResourceBoundary>,
    );
    expect(view.getByText("You're offline")).toBeTruthy();
    expect(view.queryByText('No incidents')).toBeNull();
  });

  it('says a partial list is partial and never presents it as the total', () => {
    const view = wrap(
      <ResourceBoundary
        state={{ status: 'partial', data: ['a'], error: null, truncated: { shown: 1 } }}
        emptyTitle="No incidents"
        emptyBody="Nothing to review."
      >
        {(rows: string[]) => <Text>{`rows:${rows.length}`}</Text>}
      </ResourceBoundary>,
    );
    expect(view.getByText('rows:1')).toBeTruthy();
    expect(view.getByText('Showing 1 \u00B7 more not loaded')).toBeTruthy();
  });

  it('marks stale data as old rather than current', () => {
    const view = wrap(
      <ResourceBoundary
        state={{ status: 'stale', data: ['a'], error: null, truncated: null }}
        emptyTitle="No incidents"
        emptyBody="Nothing to review."
      >
        {() => <Text>row</Text>}
      </ResourceBoundary>,
    );
    expect(view.getByText('Showing saved information \u00B7 may be out of date')).toBeTruthy();
    expect(view.getByText('row')).toBeTruthy();
  });

  it('is reassuring, not a failure, on a genuinely empty result', () => {
    const view = wrap(
      <ResourceBoundary
        state={{ status: 'empty', data: null, error: null, truncated: null }}
        emptyTitle="All clear"
        emptyBody="Nothing needs your attention."
      >
        {() => <Text>never</Text>}
      </ResourceBoundary>,
    );
    expect(view.getByText('All clear')).toBeTruthy();
    expect(view.getByText('Nothing needs your attention.')).toBeTruthy();
  });

  it('treats a timed-out session as reauthenticate, never as denied, and offers a way back in', () => {
    const onReauthenticate = jest.fn();
    const view = wrap(
      <ResourceBoundary
        state={{
          status: 'reauthenticate',
          data: null,
          error: { code: 'HTTP_401', message: 'expired', retryable: false },
          truncated: null,
        }}
        emptyTitle="No incidents"
        emptyBody="Nothing to review."
        onReauthenticate={onReauthenticate}
      >
        {() => <Text>never</Text>}
      </ResourceBoundary>,
    );
    expect(view.getByText('Sign in again')).toBeTruthy();
    expect(view.queryByText('Not available to you')).toBeNull();
    fireEvent.press(view.getByText('Sign in'));
    expect(onReauthenticate).toHaveBeenCalled();
  });

  it('renders denied as a restriction with no path back to the same request', () => {
    const view = wrap(
      <ResourceBoundary
        state={{
          status: 'denied',
          data: null,
          error: { code: 'HTTP_403', message: 'forbidden', retryable: false },
          truncated: null,
        }}
        emptyTitle="No incidents"
        emptyBody="Nothing to review."
      >
        {() => <Text>never</Text>}
      </ResourceBoundary>,
    );
    expect(view.getByText('Not available to you')).toBeTruthy();
    expect(view.queryByText('Sign in')).toBeNull();
    expect(view.queryByText('Try again')).toBeNull();
  });
});
