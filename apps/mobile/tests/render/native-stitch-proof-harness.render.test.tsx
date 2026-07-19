import React from 'react';

jest.mock('expo-video', () => ({
  useVideoPlayer: () => ({ play: jest.fn(), pause: jest.fn() }),
  VideoView: () => null,
}));
import { fireEvent, render } from '@testing-library/react-native';

import {
  isNativeStitchProofRequested,
  NativeStitchProofHarness,
  NATIVE_STITCH_PROOF_SCREEN_IDS,
  resolveNativeStitchProofScreen,
} from '../../src/native/proof/NativeStitchProofHarness';
import { SCREENS } from '../../src/stitch/screenRegistry';

describe('development-only native Stitch proof harness', () => {
  const previous = process.env.EXPO_PUBLIC_STITCH_PROOF_START_SCREEN_ID;

  afterEach(() => {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_STITCH_PROOF_START_SCREEN_ID;
    else process.env.EXPO_PUBLIC_STITCH_PROOF_START_SCREEN_ID = previous;
  });

  it('covers all 47 registry IDs with no duplicate proof routes', () => {
    expect(NATIVE_STITCH_PROOF_SCREEN_IDS).toHaveLength(47);
    expect(new Set(NATIVE_STITCH_PROOF_SCREEN_IDS).size).toBe(47);
    expect(NATIVE_STITCH_PROOF_SCREEN_IDS).toEqual(Object.keys(SCREENS));
  });

  it('fails closed outside development and preserves the existing default resolver', () => {
    expect(isNativeStitchProofRequested('c01-dashboard-operator-center', false)).toBe(false);
    expect(isNativeStitchProofRequested(undefined, true)).toBe(false);
    expect(resolveNativeStitchProofScreen(undefined)).toBe('a02-sign-in-redesigned');
  });

  it('starts from the requested phase-one screen and advances without a rebuild', () => {
    process.env.EXPO_PUBLIC_STITCH_PROOF_START_SCREEN_ID = 'c01-dashboard-operator-center';
    const result = render(<NativeStitchProofHarness />);

    expect(
      result.getByTestId('native-stitch-proof.screen.c01-dashboard-operator-center'),
    ).toBeTruthy();
    fireEvent.press(result.getByTestId('native-stitch-proof.selector.show'));
    fireEvent.press(result.getByLabelText('Next Stitch proof screen'));
    expect(result.getByTestId('native-stitch-proof.screen.c09-analytics-overview')).toBeTruthy();
  });

  it('allows explicit development capture of reference-only registry states', () => {
    process.env.EXPO_PUBLIC_STITCH_PROOF_START_SCREEN_ID = 'h14-user-role-management';
    expect(resolveNativeStitchProofScreen()).toBe('h14-user-role-management');
    const result = render(<NativeStitchProofHarness />);
    expect(result.getByTestId('native-stitch-proof.screen.h14-user-role-management')).toBeTruthy();
  });
});
