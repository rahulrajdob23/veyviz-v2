import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';

import { resolveSecretEnvValue } from './secret-env.ts';

describe('resolveSecretEnvValue', () => {
  it('prefers mounted secret files over plain environment values', () => {
    const value = resolveSecretEnvValue({
      env: {
        REDIS_URL_FILE: '/run/secrets/veyviz/REDIS_URL',
        REDIS_URL: 'redis://plain-env:6379/0',
      },
      fileKeys: ['REDIS_URL_FILE'],
      valueKeys: ['REDIS_URL'],
      readFile: (filePath) =>
        filePath === '/run/secrets/veyviz/REDIS_URL' ? 'rediss://mounted-secret:6379/0\n' : '',
    });

    assert.equal(value, 'rediss://mounted-secret:6379/0');
  });

  it('falls back to ordered plain environment values when files are empty', () => {
    const value = resolveSecretEnvValue({
      env: {
        REDIS_URL_FILE: '/run/secrets/veyviz/REDIS_URL',
        REDIS_URL: '',
        SHARED_REDIS_URL: 'rediss://shared-env:6379/0',
      },
      fileKeys: ['REDIS_URL_FILE'],
      valueKeys: ['REDIS_URL', 'SHARED_REDIS_URL'],
      readFile: () => '   ',
    });

    assert.equal(value, 'rediss://shared-env:6379/0');
  });

  it('treats the literal string "undefined" as unset only when the caller opts in', () => {
    const env = {
      REDIS_URL_FILE: 'undefined',
      REDIS_URL: 'undefined',
      SHARED_REDIS_URL: 'rediss://shared-env:6379/0',
    };
    const fileKeys = ['REDIS_URL_FILE'];
    const valueKeys = ['REDIS_URL', 'SHARED_REDIS_URL'];
    const readFile = () => 'undefined';

    assert.equal(resolveSecretEnvValue({ env, fileKeys, valueKeys, readFile }), 'undefined');
    assert.equal(
      resolveSecretEnvValue({
        env,
        fileKeys,
        valueKeys,
        readFile,
        rejectSentinel: true,
      }),
      'rediss://shared-env:6379/0',
    );
  });
});
