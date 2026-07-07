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
