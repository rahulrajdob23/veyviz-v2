import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadInternalServiceToken,
  resolveAnalyticsHttpBinding,
  resolveAnalyticsTcpBinding,
} from './main';

describe('analytics service bootstrap bindings', () => {
  it('resolves HTTP and TCP defaults for private ClusterIP runtime', () => {
    expect(resolveAnalyticsHttpBinding({} as NodeJS.ProcessEnv)).toEqual({
      host: '0.0.0.0',
      port: 3000,
    });
    expect(resolveAnalyticsTcpBinding({} as NodeJS.ProcessEnv)).toEqual({
      host: '0.0.0.0',
      port: 7001,
    });
  });

  it('prefers analytics-specific TCP env without changing HTTP binding', () => {
    const env = {
      HOST: '127.0.0.1',
      PORT: '3100',
      ANALYTICS_HOST: '0.0.0.0',
      ANALYTICS_PORT: '7101',
    } as NodeJS.ProcessEnv;

    expect(resolveAnalyticsHttpBinding(env)).toEqual({
      host: '127.0.0.1',
      port: 3100,
    });
    expect(resolveAnalyticsTcpBinding(env)).toEqual({
      host: '0.0.0.0',
      port: 7101,
    });
  });

  it('loads the internal service token from a mounted secret file', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'analytics-main-'));
    const tokenPath = join(tempDir, 'INTERNAL_SERVICE_TOKEN');
    writeFileSync(tokenPath, 'mounted-token\n');
    const env = {
      INTERNAL_SERVICE_TOKEN_FILE: tokenPath,
    } as NodeJS.ProcessEnv;

    try {
      loadInternalServiceToken(env);
      expect(env.INTERNAL_SERVICE_TOKEN).toBe('mounted-token');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
