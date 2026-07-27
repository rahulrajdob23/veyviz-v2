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

  it('never invents a last-seen time', () => {
    const view = wrap(<FreshnessLabel observedAt={null} />);
    expect(view.getByText('Last seen \u2014 unknown')).toBeTruthy();
  });

  it('builds a human location chain and omits absent levels', () => {
    const view = wrap(<HumanLocationLabel site="Warehouse" zone="Loading Bay" />);
    expect(view.getByText('Warehouse \u00B7 Loading Bay')).toBeTruthy();
  });
});
