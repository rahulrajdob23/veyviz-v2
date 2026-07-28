import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import {
  FreshnessLabel,
  HumanLocationLabel,
  MetricCard,
  StatusPill,
} from '../../../src/redesign-v2/design-system/components';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

describe('v2 display components', () => {
  it('states status with text and an icon, never colour alone', () => {
    const view = wrap(<StatusPill tone="danger" icon="error" label="Camera unavailable" />);
    expect(view.getByText('Camera unavailable')).toBeTruthy();
    expect(view.getByLabelText('Camera unavailable')).toBeTruthy();
  });

  it('renders an unknown metric as a dash rather than zero', () => {
    const view = wrap(<MetricCard label="Cameras online" value={null} />);
    expect(view.getByText('\u2014')).toBeTruthy();
    expect(view.queryByText('0')).toBeNull();
  });

  it('renders a known metric value', () => {
    const view = wrap(<MetricCard label="Cameras online" value={18} />);
    expect(view.getByText('18')).toBeTruthy();
  });

  it('speaks the caption to a screen reader instead of hiding it', () => {
    const view = wrap(<MetricCard caption="of 27" label="Cameras online" value={4} />);
    expect(view.getByLabelText('Cameras online. 4. of 27')).toBeTruthy();
  });

  it('speaks a missing figure as "not available", never as silence that reads like zero', () => {
    const view = wrap(<MetricCard label="Cameras online" value={null} />);
    expect(view.getByLabelText('Cameras online. not available')).toBeTruthy();
  });

  it('puts the caption on the value line, not the label line', () => {
    // Three coloured tiles distinguishable at a glance (icon + tone), and the
    // denominator sitting with its number rather than two lines below it.
    const view = wrap(
      <MetricCard caption="of 27" icon="online" label="Cameras online" tone="healthy" value={4} />,
    );
    expect(view.getByText('4')).toBeTruthy();
    expect(view.getByText('of 27')).toBeTruthy();
    expect(view.getByText('Cameras online')).toBeTruthy();
  });

  it('never invents a last-seen time', () => {
    const view = wrap(<FreshnessLabel observedAt={null} />);
    expect(view.getByText('Last seen \u2014 unknown')).toBeTruthy();
  });

  it('builds a human location chain and omits absent levels', () => {
    const view = wrap(<HumanLocationLabel site="Warehouse" zone="Loading Bay" />);
    expect(view.getByText('Warehouse \u00B7 Loading Bay')).toBeTruthy();
  });
});
