import { type MobileApiResult } from './mobileApiClient';
import { resolveMobileApiBaseUrl } from './mobileServerEndpoints';
import type { AuthSession } from './veyvizPorts';

export type PrivateRecordingVideoSource = {
  uri: string;
  headers: { authorization: string; 'cache-control': 'no-store' };
  contentType: 'progressive';
  useCaching: false;
};

export type RecordingPlaybackRuntimePort = {
  startPlayback(input: {
    session: AuthSession;
    recordingId: string;
  }): Promise<MobileApiResult<{ recordingId: string; status: 'ready' }>>;
  clear(): void;
};

type RecordingPlaybackRuntimeOptions = {
  apiBaseUrl: string;
  onSource(source: PrivateRecordingVideoSource | undefined): void;
};

/**
 * Creates an in-memory, authenticated progressive source for the native player.
 * The bearer value is never persisted, logged, returned through the safe media
 * handoff contract, or placed in a URL.
 */
export class ExpoRecordingPlaybackRuntime implements RecordingPlaybackRuntimePort {
  constructor(private readonly options: RecordingPlaybackRuntimeOptions) {}

  async startPlayback(input: {
    session: AuthSession;
    recordingId: string;
  }): Promise<MobileApiResult<{ recordingId: string; status: 'ready' }>> {
    const recordingId = input.recordingId?.trim();
    const accessToken = input.session.accessToken?.trim();
    const endpoint = recordingPlaybackUrl(this.options.apiBaseUrl, recordingId);
    if (!endpoint || !accessToken) {
      this.clear();
      return playbackError(
        'MOBILE_VALIDATION_FAILED',
        'Recording playback requires an authenticated HTTPS session.',
      );
    }

    this.options.onSource({
      uri: endpoint,
      headers: {
        authorization: `Bearer ${accessToken}`,
        'cache-control': 'no-store',
      },
      contentType: 'progressive',
      useCaching: false,
    });
    return { ok: true, data: { recordingId, status: 'ready' }, meta: {} };
  }

  clear() {
    this.options.onSource(undefined);
  }
}

export function createExpoRecordingPlaybackRuntimeFromEnv(
  onSource: (source: PrivateRecordingVideoSource | undefined) => void,
  options: { apiBaseUrl?: string } = {},
) {
  return new ExpoRecordingPlaybackRuntime({
    apiBaseUrl: resolveMobileApiBaseUrl(options.apiBaseUrl),
    onSource,
  });
}

export function recordingPlaybackUrl(apiBaseUrl: string, recordingId: string) {
  if (!safeId(recordingId)) return undefined;
  try {
    const parsed = new URL(apiBaseUrl.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    return `${parsed.origin}/api/mobile/v1/recordings/${encodeURIComponent(recordingId)}/clip`;
  } catch {
    return undefined;
  }
}

function safeId(value: string) {
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value || '');
}

function playbackError(code: string, message: string): MobileApiResult<never> {
  return { ok: false, error: { code, message, retryable: false }, meta: {} };
}
