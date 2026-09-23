import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ServiceUnavailableException } from '@nestjs/common';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';

export type TurnCredentials = { host: string; username: string; credential: string; expiresAt: number | null };
export function mintTurnCredentials(subject: string, ttlSec = 300, requireExpiring = false): TurnCredentials {
  const host = (process.env.TURN_EXTERNAL_IP || process.env.APP_HOST || '').trim();
  const readFile = (path: string) => { try { return readFileSync(path, 'utf8'); } catch { return undefined; } };
  const secret = resolveSecretEnvValue({ fileKeys: ['TURN_STATIC_AUTH_SECRET_FILE'], valueKeys: ['TURN_STATIC_AUTH_SECRET'], readFile, rejectSentinel: true });
  if (!host) throw new ServiceUnavailableException('live relay credentials are not configured');
  if (secret) {
    const expiresAt = Math.floor(Date.now() / 1000) + ttlSec;
    const username = `${expiresAt}:${subject.trim().replace(/[^A-Za-z0-9_.@-]/g, '_').slice(0, 80) || 'viewer'}`;
    return { host, username, credential: createHmac('sha1', secret).update(username).digest('base64'), expiresAt };
  }
  const username = process.env.TURN_USER?.trim();
  const credential = resolveSecretEnvValue({ fileKeys: ['TURN_PASS_FILE'], valueKeys: ['TURN_PASS'], readFile, rejectSentinel: true });
  if (requireExpiring || !username || !credential) throw new ServiceUnavailableException('live relay credentials are not configured');
  return { host, username, credential, expiresAt: null };
}

export function buildIceServers(turn: TurnCredentials) {
  return [
    { urls: [`stun:${turn.host}:3478`] },
    { urls: [`turn:${turn.host}:3478?transport=udp`, `turn:${turn.host}:3478?transport=tcp`], username: turn.username, credential: turn.credential },
  ];
}
