import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { requireSharedInternalToken } from './internal-token';

describe('requireSharedInternalToken', () => {
  const previousFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;

  afterEach(() => {
    if (previousFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    else process.env.INTERNAL_SERVICE_TOKEN_FILE = previousFile;
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  });

  it('reads the mounted Secret Manager file used in production', () => {
    const directory = mkdtempSync(join(tmpdir(), 'veyviz-iam-token-'));
    const tokenFile = join(directory, 'INTERNAL_SERVICE_TOKEN');
    writeFileSync(tokenFile, 'mounted-token\n', 'utf8');
    process.env.INTERNAL_SERVICE_TOKEN_FILE = tokenFile;
    delete process.env.INTERNAL_SERVICE_TOKEN;

    expect(requireSharedInternalToken('policy audit calls')).toBe('mounted-token');
    rmSync(directory, { recursive: true, force: true });
  });

  it('fails closed when neither file nor environment token is configured', () => {
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    delete process.env.INTERNAL_SERVICE_TOKEN;
    expect(() => requireSharedInternalToken('policy audit calls')).toThrow(
      'INTERNAL_SERVICE_TOKEN is required for policy audit calls.',
    );
  });
});
