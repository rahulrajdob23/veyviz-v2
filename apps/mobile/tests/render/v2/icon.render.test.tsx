import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import {
  ErrorState,
  Icon,
  ScopeSelector,
  TextField,
  iconMarkup,
} from '../../../src/redesign-v2/design-system/components';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

// jest.setup.ts renders Material Icons as a <Text> carrying the icon name. So
// finding that text back proves the design's own geometry did NOT render - which
// is exactly the check that matters here, and the check a copy-matching test
// could never make.
const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="light">{node}</ThemeProvider>);

const noop = () => {};

describe('Icon', () => {
  it('draws the design own geometry for a design icon, not an icon-font glyph', () => {
    const view = wrap(<Icon color="#000000" name="plates" size={24} testID="probe" />);
    expect(view.queryByText('plates')).toBeNull();
    expect(view.getByTestId('probe')).toBeTruthy();
  });

  it('every design icon renders without falling through to the icon font', () => {
    for (const name of Object.keys(iconMarkup)) {
      const view = wrap(<Icon color="#000000" name={name} size={24} />);
      expect(view.queryByText(name)).toBeNull();
      view.unmount();
    }
  });

  it('still renders a name the design does not define, so screens keep their icons', () => {
    const view = wrap(<Icon color="#000000" name="videocam" size={24} />);
    expect(view.getByText('videocam')).toBeTruthy();
  });

  it('takes its colour from the caller and never picks one itself', () => {
    for (const markup of Object.values(iconMarkup)) {
      expect(markup).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });
});

describe('components that had a stand-in icon', () => {
  it('shows the design attention mark on an error, not the Material error glyph', () => {
    const view = wrap(<ErrorState title="We could not load this" body="Try again in a moment." />);
    expect(view.queryByText('error-outline')).toBeNull();
    expect(view.getByText('We could not load this')).toBeTruthy();
  });

  it('offers to reveal a hidden password and to hide a shown one', () => {
    const hidden = wrap(
      <TextField
        label="Password"
        onChangeText={noop}
        onToggleSecure={noop}
        secureTextEntry
        value=""
      />,
    );
    // The Material glyph names would render as text if the fallback ran.
    expect(hidden.queryByText('visibility')).toBeNull();
    expect(hidden.getByLabelText('Show password')).toBeTruthy();
    hidden.unmount();

    const shown = wrap(
      <TextField
        label="Password"
        onChangeText={noop}
        onToggleSecure={noop}
        secureTextEntry={false}
        value=""
      />,
    );
    expect(shown.queryByText('visibility-off')).toBeNull();
    expect(shown.getByLabelText('Hide password')).toBeTruthy();
  });

  it('shows the design chevron on the scope selector, not the Material one', () => {
    const view = render(
      <ThemeProvider scheme="light">
        <ServicesProvider value={{ sites: [{ id: 'site-1', name: 'Warehouse' }] } as never}>
          <ScopeProvider>
            <ScopeSelector />
          </ScopeProvider>
        </ServicesProvider>
      </ThemeProvider>,
    );
    expect(view.queryByText('expand-more')).toBeNull();
    expect(view.getByText('All sites')).toBeTruthy();
  });
});
