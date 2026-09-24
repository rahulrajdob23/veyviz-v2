import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import type { StatsScope } from './dashboard-stats-authorizer';

const secret = resolveSecretEnvValue({
  fileKeys: ['WS_TICKET_SECRET_FILE'],
  valueKeys: ['WS_TICKET_SECRET'],
  readFile: (path) => readFileSync(path, 'utf8'),
});
const key = secret ? createHash('sha256').update(secret).digest() : null;

function binding(scope: StatsScope) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        scope.tenantId,
        scope.siteId,
        scope.principalIds.slice().sort(),
        scope.sections.slice().sort(),
        Object.entries(scope.camerasBySection)
          .map(([section, cameras]) => [section, cameras.slice().sort()])
          .sort(),
      ]),
    )
    .digest('hex');
}

export function sealStatsCursor(
  scope: StatsScope,
  epoch: string,
  streamId: string,
): string {
  if (!key) throw new Error('WS_TICKET_SECRET is required');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([
    cipher.update(JSON.stringify({ binding: binding(scope), epoch, streamId })),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function openStatsCursor(
  scope: StatsScope,
  cursor: string,
): { epoch: string; streamId: string } | null {
  if (!key || !/^[A-Za-z0-9_-]{40,2048}$/.test(cursor)) return null;
  try {
    const bytes = Buffer.from(cursor, 'base64url');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      bytes.subarray(0, 12),
    );
    decipher.setAuthTag(bytes.subarray(12, 28));
    const parsed: unknown = JSON.parse(
      Buffer.concat([
        decipher.update(bytes.subarray(28)),
        decipher.final(),
      ]).toString(),
    );
    if (!parsed || typeof parsed !== 'object') return null;
    const data = parsed as Record<string, unknown>;
    if (
      data.binding !== binding(scope) ||
      typeof data.epoch !== 'string' ||
      typeof data.streamId !== 'string' ||
      !/^\d+-\d+$/.test(data.streamId)
    )
      return null;
    return { epoch: data.epoch, streamId: data.streamId };
  } catch {
    return null;
  }
}
