import React from 'react';
import { render } from '@testing-library/react-native';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { MetricCard } from '../../../src/redesign-v2/design-system/components/MetricCard';
import { formatCountLabel } from '../../../src/redesign-v2/state/resourceState';

const wrap = (node: React.ReactElement) => render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

it('missing and loading are different readable and spoken states; neither implies zero', () => {
  const view = wrap(<MetricCard label="Incidents today" value={null} />);
  expect(view.getByText('Unavailable')).toBeTruthy();
  expect(view.getByLabelText('Incidents today. Unavailable')).toBeTruthy();
  expect(view.queryByText('0')).toBeNull();
  expect(view.queryByText('—')).toBeNull();
  view.rerender(<ThemeProvider scheme="dark"><MetricCard label="Incidents today" value={null} stateLabel="Loading" /></ThemeProvider>);
  expect(view.getByText('Loading')).toBeTruthy();
  expect(view.getByLabelText('Incidents today. Loading')).toBeTruthy();
  expect(view.queryByText('Unavailable')).toBeNull();
});

it('caller-supplied state retains count scope and uses normal text size', () => {
  const view = wrap(<MetricCard label="Cameras online" caption="of 27" value={null} stateLabel="Waiting for connection" />);
  expect(view.getByLabelText('Cameras online. Waiting for connection. of 27')).toBeTruthy();
  const state = view.getByText('Waiting for connection');
  // State prose must not inherit the large numeric style: a sentence still fits
  // and remains legible instead of becoming a display-sized placeholder.
  expect(state.props.style.fontSize).toBeLessThan(20);
  expect(view.getByText('of 27')).toBeTruthy();
});

it('blank caller state cannot hide the fact that the value is missing', () => {
  const view = wrap(<MetricCard label="Open incidents" value={null} stateLabel="  " />);
  expect(view.getByText('Unavailable')).toBeTruthy();
  expect(view.getByLabelText('Open incidents. Unavailable')).toBeTruthy();
});

it('verified zero overrides a stale caller state and retains numeric formatting', () => {
  const view = wrap(<MetricCard label="Incidents today" value={0} stateLabel="Loading" />);
  expect(view.getByText(formatCountLabel(0))).toBeTruthy();
  expect(view.getByLabelText('Incidents today. 0')).toBeTruthy();
  expect(view.queryByText('Loading')).toBeNull();
  expect(view.queryByText('Unavailable')).toBeNull();
});
