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

const flatten = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.flat(Infinity).filter(Boolean))
    : ((style ?? {}) as Record<string, unknown>);

describe('v2 display components', () => {
  it('states status with text and an icon, never colour alone', () => {
    const view = wrap(<StatusPill tone="danger" icon="error" label="Camera unavailable" />);
    expect(view.getByText('Camera unavailable')).toBeTruthy();
    expect(view.getByLabelText('Camera unavailable')).toBeTruthy();
  });

  it('gives way to the camera name beside it rather than pushing it off the row', () => {
    // On Site overview the camera's name is the only other thing on this row.
    // Before this the pill took whatever width its wording wanted, so a longer
    // status at a large text size left the owner reading "Camera unavailable"
    // with no way to tell which camera it was about.
    const view = wrap(
      <StatusPill tone="danger" icon="error" label="Camera unavailable since Tuesday" />,
    );
    const text = view.getByText('Camera unavailable since Tuesday');
    expect(text.props.numberOfLines).toBe(1);
    expect(flatten(text.props.style).flexShrink).toBe(1);
    // Whatever the visible text has to give up, the full wording is still spoken.
    expect(view.getByLabelText('Camera unavailable since Tuesday')).toBeTruthy();
    // And it has to give it up FIRST. A row hands back width in proportion to
    // how much each side asked for, so with both set to give way equally the
    // long camera name lost more of itself than the short status word did -
    // the opposite of what this pill is for. Twice makes the pill go first.
    // (The row's own floor for the name lives on the screen that lays the row
    // out; this is the shared half, and it is the half every caller inherits.)
    const pill = view.getByLabelText('Camera unavailable since Tuesday');
    expect(flatten(pill.props.style).flexShrink).toBe(2);
    expect(flatten(text.props.style).flexShrink).toBeLessThan(2);
  });

  it('renders an unknown metric as readable Unavailable rather than zero', () => {
    const view = wrap(<MetricCard label="Cameras online" value={null} />);
    expect(view.getByText('Unavailable')).toBeTruthy();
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

  it('speaks the same Unavailable state a sighted owner reads, never as zero', () => {
    const view = wrap(<MetricCard label="Cameras online" value={null} />);
    expect(view.getByLabelText('Cameras online. Unavailable')).toBeTruthy();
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

  it('keeps "of 210" inside the tile instead of letting it fall off the edge', () => {
    // "198" on its own reads as every camera this business owns. The caption is
    // what makes it twelve cameras short, so it has to stay on the tile: it
    // wraps under the number and shrinks, and never gets pushed outside.
    const view = wrap(<MetricCard caption="of 210" label="Cameras online" value={198} />);
    expect(flatten(view.getByText('of 210').props.style).flexShrink).toBe(1);
    expect(flatten(view.getByTestId('metric-value-row').props.style).flexWrap).toBe('wrap');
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
