// apps/mobile/tests/render/v2/app-font-failure.render.test.tsx
//
// Every screen in v2 is set in Inter, so the app holds the splash back until the
// typeface has loaded rather than repainting itself a moment after the owner
// arrives. But a font that fails to load never becomes loaded, and the splash it
// was holding back had no way out: the owner sat on "Starting Veyviz" for ever,
// with nothing said and nothing to press. An app in the phone's own font is a
// worse-looking app; an app that never opens is no app at all.
//
// The mock lives in its own file because it has to answer for the whole module
// for the whole run, and every other suite needs fonts that load.
import { render, waitFor } from '@testing-library/react-native';
import React from 'react';

jest.mock('@expo-google-fonts/inter', () => ({
  __esModule: true,
  ...jest.requireActual('@expo-google-fonts/inter'),
  useFonts: () => [false, new Error('font asset could not be fetched')],
}));

import { RedesignV2App } from '../../../src/redesign-v2/RedesignV2App';
import { HOME_HEADER_NAME, createEnvironment } from './authControllerHarness';

describe('a font asset that never arrives', () => {
  it('opens the app in a substitute typeface instead of holding the splash for ever', async () => {
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    await waitFor(() => expect(view.queryByText('Starting Veyviz')).toBeNull());
  });
});
