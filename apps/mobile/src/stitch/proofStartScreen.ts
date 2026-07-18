import { SCREENS, START_SCREEN_ID } from './screenRegistry';
import type { ScreenId } from './types';

export function isProofStartScreenEnabled(
  rawScreenId = process.env.EXPO_PUBLIC_STITCH_PROOF_START_SCREEN_ID,
  isDev = typeof __DEV__ === 'boolean' ? __DEV__ : false,
): boolean {
  if (!isDev || !rawScreenId) {
    return false;
  }

  return SCREENS[rawScreenId as ScreenId]?.phase === 'phase-1';
}

export function resolveProofStartScreen(
  rawScreenId = process.env.EXPO_PUBLIC_STITCH_PROOF_START_SCREEN_ID,
  isDev = typeof __DEV__ === 'boolean' ? __DEV__ : false,
): ScreenId {
  if (!isProofStartScreenEnabled(rawScreenId, isDev)) {
    return START_SCREEN_ID;
  }

  return SCREENS[rawScreenId as ScreenId].id;
}
