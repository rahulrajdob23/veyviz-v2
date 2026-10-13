import React from 'react';
import { render } from '@testing-library/react-native';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { TopBar } from '../../../src/redesign-v2/design-system/components/TopBar';

describe('probe', () => {
  it('throws without ServicesProvider', () => {
    expect(() =>
      render(
        <ThemeProvider scheme="dark">
          <TopBar title="x" />
        </ThemeProvider>,
      ),
    ).toThrow();
  });
});
