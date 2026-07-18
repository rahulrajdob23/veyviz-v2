import { readFileSync } from 'node:fs';

export function requireSharedInternalToken(purpose: string) {
  const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
  const token = tokenFile
    ? readFileSync(tokenFile, 'utf8').trim()
    : process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!token) throw new Error(`INTERNAL_SERVICE_TOKEN is required for ${purpose}.`);
  return token;
}
