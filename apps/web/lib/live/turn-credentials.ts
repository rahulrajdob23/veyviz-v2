import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

export type TurnCredentials = {
  username: string;
  credential: string;
  expiresAt: number | null;
};

const DEFAULT_TTL_SECONDS = 5 * 60;

function clean(value: string | undefined | null) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function readSecretValue(fileEnv: string, valueEnv: string) {
  const filePath = clean(process.env[fileEnv]);
  if (filePath) {
    return readFileSync(filePath, 'utf8').trim();
  }
  return clean(process.env[valueEnv]) ?? '';
}

export function createTurnCredentials(
  secret: string,
  identity: string,
  ttlSeconds = DEFAULT_TTL_SECONDS,
): TurnCredentials {
  const safeTtl = Math.max(60, Math.min(Math.floor(ttlSeconds), 3600));
  const expiresAt = Math.floor(Date.now() / 1000) + safeTtl;
  const subject = identity.replace(/[^A-Za-z0-9_.@-]/g, '_').slice(0, 80) || 'viewer';
  const username = `${expiresAt}:${subject}`;
  const credential = createHmac('sha1', secret).update(username).digest('base64');
  return { username, credential, expiresAt };
}
