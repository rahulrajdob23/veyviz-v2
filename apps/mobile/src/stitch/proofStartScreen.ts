import { SCREENS, START_SCREEN_ID } from './screenRegistry';
import type { ScreenId } from './types';

export function resolveProofStartScreen(
  rawScreenId = process.env.EXPO_PUBLIC_STITCH_PROOF_START_SCREEN_ID,
  isDev = typeof __DEV__ === 'boolean' ? __DEV__ : false,
): ScreenId {
  if (!isDev || !rawScreenId) {
    return START_SCREEN_ID;
  }

  const screen = SCREENS[rawScreenId as ScreenId];
  if (!screen || screen.phase !== 'phase-1') {
    return START_SCREEN_ID;
  }

  return screen.id;
}
