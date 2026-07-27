// apps/mobile/tests/render/v2/app-tabs.render.test.tsx
import { render } from '@testing-library/react-native';
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AppTabs } from '../../../src/redesign-v2/navigation/AppTabs';

describe('the v2 tab registry', () => {
  it('mounts all five tabs, each showing its own placeholder until a feature plan lands', async () => {
    const view = render(
      <ThemeProvider scheme="dark">
        <NavigationContainer>
          <AppTabs />
        </NavigationContainer>
      </ThemeProvider>,
    );

    // NavigationContainer resolves its initial state (linking config) async,
    // so the tree is empty on the first synchronous render.
    expect(await view.findByText('Home is not built yet')).toBeTruthy();

    for (const name of ['Home', 'Live', 'Alerts', 'Insights', 'More']) {
      // The tab-bar label for each of the five registered tabs.
      expect(view.getAllByText(name).length).toBeGreaterThan(0);
    }
  });
});
