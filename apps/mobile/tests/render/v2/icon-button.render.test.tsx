import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { IconButton } from '../../../src/redesign-v2/design-system/components/IconButton';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="light">{node}</ThemeProvider>);

// Pressable's style prop is a function of press state; RNTL's toJSON() only
// resolves it once actually rendered, so read the pressed=false style back
// from the Pressable node's own recorded style to check what the owner sees.
const pressableStyle = (view: ReturnType<typeof wrap>, label: string) => {
  const node = view.getByLabelText(label);
  const style = Array.isArray(node.props.style)
    ? Object.assign({}, ...node.props.style)
    : node.props.style;
  return style as Record<string, unknown>;
};

describe('IconButton variants', () => {
  it('draws a bare glyph by default, unchanged for every existing call site', () => {
    const view = wrap(
      <IconButton accessibilityLabel="Close evidence viewer" icon="close" onPress={() => {}} />,
    );
    const style = pressableStyle(view, 'Close evidence viewer');
    expect(style.backgroundColor).toBeUndefined();
    expect(style.borderWidth).toBeUndefined();
  });

  it('gives the analytics door a bordered tile so it reads as a button on every tab', () => {
    const view = wrap(
      <IconButton
        accessibilityLabel="Insights"
        icon="bar-chart"
        onPress={() => {}}
        variant="tile"
      />,
    );
    const style = pressableStyle(view, 'Insights');
    expect(style.backgroundColor).toBe('#FFFFFF');
    expect(style.borderWidth).toBe(1);
    expect(style.borderColor).toBe('#E4E8F0');
  });

  it('gives the back arrow a filled surface so it does not vanish on the page background', () => {
    const view = wrap(
      <IconButton
        accessibilityLabel="Go back"
        icon="arrow-back"
        onPress={() => {}}
        variant="surface"
      />,
    );
    const style = pressableStyle(view, 'Go back');
    expect(style.backgroundColor).toBe('#EDF1F7');
  });
});
