import * as FileSystem from 'expo-file-system/legacy';
import type { AuthSession } from '@veyviz/mobile-runtime';
import { privateMediaCacheKey, privateMediaUrl } from './recordingPresentation';

const PRIVATE_RECORDING_CACHE = 'veyviz-private-recordings/';

export async function downloadPrivateRecordingMedia(input: {
  recordingId: string;
  kind: 'thumbnail' | 'clip';
  path: string;
  session: AuthSession;
}) {
  const configuredBase =
    process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || process.env.EXPO_PUBLIC_API_URL?.trim();
  if (!configuredBase || !FileSystem.cacheDirectory) {
    throw new Error('Private recording media is unavailable on this device.');
  }
  const tenantId = input.session.tenantId?.trim();
  const principalId = input.session.principalId?.trim() || input.session.sessionId?.trim();
  if (!tenantId || !principalId) {
    throw new Error('Tenant-bound private recording media is unavailable for this session.');
  }
  const directory = privateRecordingCacheDirectory();
  if (!directory) throw new Error('Private recording media is unavailable on this device.');
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  const cacheIdentity = `${tenantId}\u0000${principalId}\u0000${input.recordingId}`;
  const destination = `${directory}${privateMediaCacheKey(cacheIdentity, input.kind)}`;
  await FileSystem.deleteAsync(destination, { idempotent: true });
  const result = await FileSystem.downloadAsync(
    privateMediaUrl(configuredBase, input.path),
    destination,
    {
      headers: {
        Accept: input.kind === 'clip' ? 'video/mp4' : 'image/*',
        Authorization: `Bearer ${input.session.accessToken}`,
        'Cache-Control': 'no-store',
      },
    },
  );
  if (result.status < 200 || result.status >= 300) {
    await FileSystem.deleteAsync(destination, { idempotent: true });
    throw new Error('Private recording media could not be loaded.');
  }
  return result.uri;
}

export async function purgePrivateRecordingMedia(uri: string | null | undefined) {
  const directory = privateRecordingCacheDirectory();
  if (!uri || !directory || !uri.startsWith(directory)) return;
  await FileSystem.deleteAsync(uri, { idempotent: true });
}

export async function purgeAllPrivateRecordingMedia() {
  const directory = privateRecordingCacheDirectory();
  if (!directory) return;
  await FileSystem.deleteAsync(directory, { idempotent: true });
}

function privateRecordingCacheDirectory() {
  return FileSystem.cacheDirectory
    ? `${FileSystem.cacheDirectory}${PRIVATE_RECORDING_CACHE}`
    : undefined;
}
