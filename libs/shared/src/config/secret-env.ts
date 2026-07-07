export type SecretEnv = Record<string, string | undefined>;
export type SecretFileReader = (filePath: string) => string | undefined;

export type ResolveSecretEnvValueOptions = {
  env?: SecretEnv;
  fileKeys?: readonly string[];
  valueKeys: readonly string[];
  readFile?: SecretFileReader;
};

export function resolveSecretEnvValue({
  env,
  fileKeys = [],
  valueKeys,
  readFile,
}: ResolveSecretEnvValueOptions): string {
  const sourceEnv = env ?? getProcessEnv();
  for (const key of fileKeys) {
    const filePath = cleanValue(sourceEnv[key]);
    if (!filePath || !readFile) continue;

    const fileValue = cleanValue(readFile(filePath));
    if (fileValue) return fileValue;
  }

  for (const key of valueKeys) {
    const value = cleanValue(sourceEnv[key]);
    if (value) return value;
  }

  return '';
}

function getProcessEnv(): SecretEnv {
  const maybeProcess = (globalThis as typeof globalThis & {
    process?: { env?: SecretEnv };
  }).process;
  return maybeProcess?.env ?? {};
}

function cleanValue(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}
