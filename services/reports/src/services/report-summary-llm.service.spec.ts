import { ReportSummaryLlmService } from './report-summary-llm.service';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('ReportSummaryLlmService', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  const facts = {
    siteName: 'Site A',
    window: {
      from: '2026-03-27T00:00:00.000Z',
      to: '2026-03-27T01:00:00.000Z',
    },
    kpis: {
      totalEntries: 12,
      mallPeopleEstimate: 5,
      peakOccupancy: 8,
      peakTime: '12:30',
      cameraHealth: 98.5,
      cameraOffline: 1,
      floorsMonitored: 2,
      activeZones: 4,
    },
    alerts: {
      total: 3,
      byType: [{ type: 'intrusion', count: 2 }],
    },
    anomalies: [{ message: 'Offline camera detected', severity: 'high', time: '12:15' }],
  };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      REPORT_SUMMARY_LLM_ENABLED: 'true',
      REPORT_SUMMARY_LLM_PROVIDER: 'openai',
      REPORT_SUMMARY_LLM_API_KEY: 'test-key',
      REPORT_SUMMARY_LLM_MODEL: 'gpt-test',
      REPORT_SUMMARY_LLM_BASE_URL: 'https://example.test/v1',
      REPORT_SUMMARY_LLM_TIMEOUT_MS: '1000',
      REPORT_SUMMARY_LLM_MAX_OUTPUT_TOKENS: '120',
      REPORT_SUMMARY_LLM_TEMPERATURE: '0.1',
    };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('sends Arabic system instructions and returns Arabic text', async () => {
    const service = new ReportSummaryLlmService();
    global.fetch = jest.fn(async (_input, init) => {
      const body = JSON.parse(String(init?.body));
      expect(body.messages[0].content).toContain('Modern Standard Arabic');
      expect(body.messages[0].content).toContain(
        'never call it current occupancy, average occupancy, or a direct area count',
      );
      expect(body.messages[1].content).toContain('"locale":"ar"');
      expect(body.messages[1].content).toContain('"mallPeopleEstimate":5');
      expect(body.messages[1].content).not.toContain('"totalOccupancy"');
      expect(body.messages[1].content).not.toContain('"context"');
      expect(body.messages[1].content).not.toContain('\n');

      return {
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: 'هذا ملخص تشغيلي عربي موجز للحالة الحالية في الموقع.',
              },
            },
          ],
        }),
      } as Response;
    }) as typeof fetch;

    const text = await service.generateSummary({
      locale: 'ar',
      localeTag: 'ar-EG',
      facts,
    });

    expect(text).toBe('هذا ملخص تشغيلي عربي موجز للحالة الحالية في الموقع.');
    expect(global.fetch).toHaveBeenCalledWith(
      'https://example.test/v1/chat/completions',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('falls back when Arabic is requested but the model responds in English', async () => {
    const service = new ReportSummaryLlmService();
    global.fetch = jest.fn(async () => {
      return {
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: 'English summary that does not satisfy Arabic output.',
              },
            },
          ],
        }),
      } as Response;
    }) as typeof fetch;

    const text = await service.generateSummary({
      locale: 'ar',
      localeTag: 'ar-EG',
      facts,
    });

    expect(text).toBeNull();
  });

  it('returns null when disabled', async () => {
    process.env.REPORT_SUMMARY_LLM_ENABLED = 'false';
    const service = new ReportSummaryLlmService();
    global.fetch = jest.fn() as typeof fetch;

    const text = await service.generateSummary({
      locale: 'en',
      localeTag: 'en-US',
      facts,
    });

    expect(text).toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('reads the API key from the mounted secret file env when direct env is absent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'veyviz-report-llm-'));
    const keyPath = join(dir, 'REPORT_SUMMARY_LLM_API_KEY');
    writeFileSync(keyPath, 'file-backed-key\n', 'utf8');
    delete process.env.REPORT_SUMMARY_LLM_API_KEY;
    process.env.REPORT_SUMMARY_LLM_API_KEY_FILE = keyPath;

    const service = new ReportSummaryLlmService();
    global.fetch = jest.fn(async (_input, init) => {
      expect(init?.headers).toMatchObject({
        Authorization: 'Bearer file-backed-key',
      });
      return {
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: 'The site stayed operational with a small number of alerts.',
              },
            },
          ],
        }),
      } as Response;
    }) as typeof fetch;

    try {
      const text = await service.generateSummary({
        locale: 'en',
        localeTag: 'en-US',
        facts,
      });

      expect(text).toBe('The site stayed operational with a small number of alerts.');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
