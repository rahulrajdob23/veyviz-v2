export type SecretEnv = Record<string, string | undefined>;
export type SecretFileReader = (filePath: string) => string | undefined;

export type ResolveSecretEnvValueOptions = {
  env?: SecretEnv;
  fileKeys?: readonly string[];
  valueKeys: readonly string[];
  readFile?: SecretFileReader;
  /**
   * Treat the literal string "undefined" as absent. A Helm or Compose template that
   * interpolates a missing key yields that literal, and a caller that would rather fall
   * through to its next candidate than connect with it opts in here. Off by default,
   * because for most callers "undefined" is simply a configured value they should honour
   * or fail on, and flipping that globally changes what a missing secret means.
   */
  rejectSentinel?: boolean;
};

export function resolveSecretEnvValue({
  env,
  fileKeys = [],
  valueKeys,
  readFile,
  rejectSentinel = false,
}: ResolveSecretEnvValueOptions): string {
  const sourceEnv = env ?? getProcessEnv();
  const clean = (value: string | undefined) => cleanValue(value, rejectSentinel);
  for (const key of fileKeys) {
    const filePath = clean(sourceEnv[key]);
    if (!filePath || !readFile) continue;

    const fileValue = clean(readFile(filePath));
    if (fileValue) return fileValue;
  }

  for (const key of valueKeys) {
    const value = clean(sourceEnv[key]);
    if (value) return value;
  }

  return '';
}

function getProcessEnv(): SecretEnv {
  const maybeProcess = (
    globalThis as typeof globalThis & {
      process?: { env?: SecretEnv };
    }
  ).process;
  return maybeProcess?.env ?? {};
}

function cleanValue(value: string | undefined, rejectSentinel: boolean): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (rejectSentinel && trimmed === 'undefined') return '';
  return trimmed;
}
