import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requireInternalServiceToken } from './internal-auth';

describe('requireInternalServiceToken', () => {
  const originalEnv = { ...process.env };
  let tempDir: string | undefined;

  afterEach(() => {
    process.env = { ...originalEnv };
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = undefined;
    }
  });

  it('uses the file-backed token instead of a stale process token', () => {
    tempDir = mkdtempSync(join(tmpdir(), 'veyviz-internal-token-'));
    const tokenFile = join(tempDir, 'INTERNAL_SERVICE_TOKEN');
    writeFileSync(tokenFile, 'current-file-token\n', 'utf8');

    process.env.INTERNAL_SERVICE_TOKEN = 'stale-startup-token';
    process.env.INTERNAL_SERVICE_TOKEN_FILE = tokenFile;

    expect(() =>
      requireInternalServiceToken({ internalToken: 'current-file-token' }),
    ).not.toThrow();
  });
});
