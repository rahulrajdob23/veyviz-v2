import { existsSync, readFileSync } from 'node:fs';
import { resolveSecretEnvValue, type SecretEnv } from '@veyviz/shared';

export function readMountedSecretFile(filePath: string): string | undefined {
  try {
    if (!existsSync(filePath)) {
      return undefined;
    }
    return readFileSync(filePath, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * Resolves the internal service token: the inline env value first, then any CSI-mounted file.
 * `extraFileKeys` lets a caller accept its own mount path as well as the shared one.
 */
export function readInternalServiceToken(
  extraFileKeys: readonly string[] = [],
): string | undefined {
  const direct = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (direct) {
    return direct;
  }
  for (const key of ['INTERNAL_SERVICE_TOKEN_FILE', ...extraFileKeys]) {
    const filePath = process.env[key]?.trim();
    if (!filePath || !existsSync(filePath)) {
      continue;
    }
    const value = readFileSync(filePath, 'utf8').trim();
    if (value) {
      return value;
    }
  }
  return undefined;
}

export function resolveNodeSecretEnvValue({
  env = process.env,
  fileKeys = [],
  valueKeys,
}: {
  env?: SecretEnv;
  fileKeys?: readonly string[];
  valueKeys: readonly string[];
}): string {
  return resolveSecretEnvValue({
    env,
    fileKeys,
    valueKeys,
    readFile: readMountedSecretFile,
  });
}
