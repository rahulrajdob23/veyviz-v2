import { existsSync, readFileSync } from 'node:fs';

export function requireOwnerInternalToken(
  owner: string,
  valueKey: string,
  fileKey: string,
): string {
  const filePath = process.env[fileKey]?.trim();
  const token = filePath
    ? existsSync(filePath)
      ? readFileSync(filePath, 'utf8').trim()
      : ''
    : process.env[valueKey]?.trim();
  if (!token) {
    throw new Error(`${valueKey} is required for ${owner} calls.`);
  }
  return token;
}
