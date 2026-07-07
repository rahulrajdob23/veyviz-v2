import type { RawData } from 'ws';

export const SIGNALING_EVENTS = ['join', 'signal', 'heartbeat'] as const;

export type SignalingEventType = (typeof SIGNALING_EVENTS)[number];

export type WsMessageEnvelope = {
  type: SignalingEventType;
  payload?: Record<string, unknown>;
};

export type WsMessagePolicyConfig = {
  maxMessageBytes: number;
  rateLimitWindowMs: number;
  rateLimitMaxMessages: number;
};

export type WsMessagePolicyState = {
  windowStartedAt: number;
  messageCount: number;
};

export type WsMessagePolicyResult =
  | {
      ok: true;
      envelope: WsMessageEnvelope;
      state: WsMessagePolicyState;
    }
  | {
      ok: false;
      reason:
        | 'message_too_large'
        | 'rate_limited'
        | 'invalid_json'
        | 'invalid_envelope';
      detail: string;
      state: WsMessagePolicyState;
    };

const DEFAULT_MAX_MESSAGE_BYTES = readPositiveInt(
  process.env.SIGNALING_WS_MAX_MESSAGE_BYTES,
  16 * 1024,
);
const DEFAULT_RATE_LIMIT_WINDOW_MS = readPositiveInt(
  process.env.SIGNALING_WS_RATE_LIMIT_WINDOW_MS,
  10_000,
);
const DEFAULT_RATE_LIMIT_MAX_MESSAGES = readPositiveInt(
  process.env.SIGNALING_WS_RATE_LIMIT_MAX_MESSAGES,
  120,
);

export function defaultWsMessagePolicyConfig(): WsMessagePolicyConfig {
  return {
    maxMessageBytes: DEFAULT_MAX_MESSAGE_BYTES,
    rateLimitWindowMs: DEFAULT_RATE_LIMIT_WINDOW_MS,
    rateLimitMaxMessages: DEFAULT_RATE_LIMIT_MAX_MESSAGES,
  };
}

export function createWsMessagePolicyState(now = Date.now()): WsMessagePolicyState {
  return {
    windowStartedAt: now,
    messageCount: 0,
  };
}

export function enforceWsMessagePolicy(
  raw: RawData,
  state: WsMessagePolicyState,
  config: WsMessagePolicyConfig,
  now = Date.now(),
): WsMessagePolicyResult {
  const normalized = normalizeRawData(raw);
  const size =
    typeof normalized === 'string'
      ? Buffer.byteLength(normalized)
      : normalized.length;
  if (size > config.maxMessageBytes) {
    return {
      ok: false,
      reason: 'message_too_large',
      detail: `message size ${size} exceeds ${config.maxMessageBytes} bytes`,
      state,
    };
  }

  if (now - state.windowStartedAt >= config.rateLimitWindowMs) {
    state.windowStartedAt = now;
    state.messageCount = 0;
  }

  state.messageCount += 1;
  if (state.messageCount > config.rateLimitMaxMessages) {
    return {
      ok: false,
      reason: 'rate_limited',
      detail: `message count ${state.messageCount} exceeds ${config.rateLimitMaxMessages} in ${config.rateLimitWindowMs}ms`,
      state,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(
      typeof normalized === 'string'
        ? normalized
        : normalized.toString('utf8'),
    );
  } catch {
    return {
      ok: false,
      reason: 'invalid_json',
      detail: 'invalid JSON received',
      state,
    };
  }

  const envelope = validateEnvelope(parsed);
  if (!envelope.ok) {
    return {
      ok: false,
      reason: 'invalid_envelope',
      detail: envelope.detail,
      state,
    };
  }

  return {
    ok: true,
    envelope: envelope.envelope,
    state,
  };
}

function normalizeRawData(raw: RawData): Buffer | string {
  if (typeof raw === 'string') {
    return raw;
  }
  if (Buffer.isBuffer(raw)) {
    return raw;
  }
  if (Array.isArray(raw)) {
    return Buffer.concat(raw.map((item) => Buffer.from(item)));
  }
  return Buffer.from(raw);
}

function validateEnvelope(
  parsed: unknown,
):
  | { ok: true; envelope: WsMessageEnvelope }
  | { ok: false; detail: string } {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      detail: 'message must be a JSON object',
    };
  }

  const candidate = parsed as Record<string, unknown>;
  if (
    typeof candidate.type !== 'string' ||
    !SIGNALING_EVENTS.includes(candidate.type as SignalingEventType)
  ) {
    return {
      ok: false,
      detail: 'message type is not allowed',
    };
  }

  if (
    candidate.payload !== undefined &&
    (!candidate.payload ||
      typeof candidate.payload !== 'object' ||
      Array.isArray(candidate.payload))
  ) {
    return {
      ok: false,
      detail: 'message payload must be an object when present',
    };
  }

  return {
    ok: true,
    envelope: {
      type: candidate.type as SignalingEventType,
      payload: candidate.payload as Record<string, unknown> | undefined,
    },
  };
}

function readPositiveInt(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return Math.floor(parsed);
}
