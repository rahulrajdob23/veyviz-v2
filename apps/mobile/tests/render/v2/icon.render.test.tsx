// apps/mobile/tests/render/v2/icon.render.test.tsx
//
// Icon.tsx had no test of its own before this - its two-path contract (design
// shape vs Material fallback) was only ever exercised indirectly through the
// tab bar. Locking it here means a future edit to icons.ts or to the fallback
// itself gets caught at the component, not three navigators away.
import { render } from '@testing-library/react-native';
import React from 'react';

import { Icon } from '../../../src/redesign-v2/design-system/components/Icon';

describe('Icon', () => {
  it('draws the design own shape for a name icons.ts defines, not the Material Icons glyph', () => {
    const view = render(<Icon color="#000000" name="home" size={24} testID="icon-under-test" />);
    // jest.setup.ts renders a MaterialIcons glyph as <Text>{name}</Text>. Seeing
    // that text here would mean `home` fell through to the icon font instead of
    // the SVG geometry icons.ts owns for it.
    expect(view.queryByText('home')).toBeNull();
    expect(view.getByTestId('icon-under-test')).toBeTruthy();
  });

  it('still draws through the Material Icons font for a name icons.ts does not define', () => {
    // A caller not yet migrated to a design name (see the cross-file requests
    // recorded against this finding) must keep the glyph it already has, not
    // lose the icon outright - that is the whole reason the fallback exists.
    const view = render(<Icon color="#000000" name="videocam" size={24} />);
    expect(view.getByText('videocam')).toBeTruthy();
  });
});
