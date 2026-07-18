import { getRandomValues as getExpoRandomValues } from 'expo-crypto';

import type { ScreenAction, ScreenId, VeyvizWebViewMessage } from './types';

export type ValidatedBridgeMessage =
  | { type: 'navigate'; action: ScreenAction; target: ScreenId; selectionIndex?: number }
  | { type: 'back'; action: ScreenAction }
  | { type: 'disabled'; action: ScreenAction; reason?: string }
  | { type: 'native'; action: ScreenAction; nativeAction: NonNullable<ScreenAction['nativeAction']>; selectionIndex?: number };

type CryptoLike = {
  getRandomValues(bytes: Uint8Array): Uint8Array;
};

export function createBridgeNonce() {
  const bytes = new Uint8Array(16);
  const crypto = (globalThis as unknown as { crypto?: CryptoLike }).crypto;
  if (crypto?.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    getExpoRandomValues(bytes);
  }
  return Array.from(bytes).map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function parseVeyvizWebViewMessage(
  rawData: string,
  expectedScreenId: ScreenId,
  expectedNonce: string,
  actions: ScreenAction[],
): ValidatedBridgeMessage | null {
  let message: VeyvizWebViewMessage;

  try {
    message = JSON.parse(rawData) as VeyvizWebViewMessage;
  } catch {
    return null;
  }

  if (!isBridgeMessageShape(message)) {
    return null;
  }

  if (message.screenId !== expectedScreenId || message.nonce !== expectedNonce) {
    return null;
  }

  const action = actions.find((candidate) => candidate.key === message.actionKey);
  if (!action) {
    return null;
  }
  const selectionIndex = message.selectionIndex;
  if (
    selectionIndex !== undefined &&
    (!Number.isInteger(selectionIndex) || selectionIndex < 0 || selectionIndex > 199)
  ) {
    return null;
  }

  if (message.type === 'back') {
    return action.behavior === 'back' ? { type: 'back', action } : null;
  }

  if (message.type === 'disabled') {
    return action.behavior === 'disabled'
      ? { type: 'disabled', action, reason: message.reason }
      : null;
  }

  if (message.type === 'native') {
    return action.behavior === 'native' && action.nativeAction
      ? {
          type: 'native',
          action,
          nativeAction: action.nativeAction,
          ...(selectionIndex === undefined ? {} : { selectionIndex }),
        }
      : null;
  }

  if (!action.target || action.behavior === 'disabled' || message.target !== action.target) {
    return null;
  }

  return {
    type: 'navigate',
    action,
    target: action.target,
    ...(selectionIndex === undefined ? {} : { selectionIndex }),
  };
}

function isBridgeMessageShape(value: unknown): value is VeyvizWebViewMessage {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const message = value as Partial<VeyvizWebViewMessage>;
  const knownType =
    message.type === 'navigate' ||
    message.type === 'back' ||
    message.type === 'disabled' ||
    message.type === 'native';

  return (
    knownType &&
    typeof message.actionKey === 'string' &&
    typeof message.screenId === 'string' &&
    typeof message.nonce === 'string' &&
    (message.selectionIndex === undefined || typeof message.selectionIndex === 'number')
  );
}
