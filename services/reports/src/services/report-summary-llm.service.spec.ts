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
  const catalogue = { 'C-001': '1 camera was offline at capture time; historical uptime is unavailable.',
    'C-002': '3 grouped incidents were recorded in the frozen window.',
    'C-003': '12 reporting-day entries were recorded.', 'C-004': 'The derived people estimate was 5 people.' };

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

  it.each([
    'There were 900 incidents in the selected window.',
    'Three incidents were caused by coordinated sabotage.',
    'All cameras were online and no incidents occurred.',
  ])('R15 rejects unsupported summary: %s', async (content) => {
    const service = new ReportSummaryLlmService();
    global.fetch = jest.fn(async () => ({ ok: true,
      json: async () => ({ choices: [{ message: { content } }] }),
    } as Response)) as typeof fetch;
    expect(await service.generateSummary({ locale: 'en', localeTag: 'en-US', facts, catalogue })).toBeNull();
  });

  it('sends Arabic system instructions and returns Arabic text', async () => {
    const service = new ReportSummaryLlmService();
    global.fetch = jest.fn(async (_input, init) => {
      const body = JSON.parse(String(init?.body));
      expect(body.messages[0].content).toContain('Modern Standard Arabic');
      expect(body.messages[0].content).toContain('2 to 4 distinct fact IDs');
      expect(body.messages[1].content).toContain('"locale":"ar"');
      expect(body.messages[1].content).toContain('"catalogue":');
      expect(body.messages[1].content).not.toContain('"totalOccupancy"');
      expect(body.messages[1].content).not.toContain('"context"');
      expect(body.messages[1].content).not.toContain('\n');

      return {
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: '{"factIds":["C-001","C-002"]}',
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
      catalogue: { 'C-001': 'لقطة حالة الكاميرات.', 'C-002': 'عدد الحوادث في الفترة المجمدة.' },
    });

    expect(text).toBe('لقطة حالة الكاميرات. عدد الحوادث في الفترة المجمدة.');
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
      catalogue,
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
                content: '{"factIds":["C-001","C-002"]}',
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
        catalogue,
      });

      expect(text).toBe(`${catalogue['C-001']} ${catalogue['C-002']}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    '{"factIds":["C-001","C-001"]}', '{"factIds":["C-001","unknown"]}',
    '{"factIds":["C-001",2]}', '{"factIds":["C-001","C-002"],"text":"900 incidents"}',
    '{"factIds":["C-001","C-002"],"count":900}', 'not JSON',
    '{"factIds":["C-001"]}', '{"factIds":["C-001","C-002","C-003","C-004","C-005"]}',
  ])('rejects the entire invalid selection %s', async content => {
    global.fetch = jest.fn(async () => ({ok: true, json: async () => ({choices: [{message: {content}}]})} as Response)) as typeof fetch;
    expect(await new ReportSummaryLlmService().generateSummary({locale: 'en', localeTag: 'en-US', facts, catalogue})).toBeNull();
  });

  it.each([2, 4])('joins %i checked catalogue sentences without model prose', async length => {
    const ids = Object.keys(catalogue).slice(0, length);
    global.fetch = jest.fn(async () => ({ok: true, json: async () => ({choices: [{message: {content: JSON.stringify({factIds: ids})}}]})} as Response)) as typeof fetch;
    expect(await new ReportSummaryLlmService().generateSummary({locale:'en', localeTag:'en-US', facts, catalogue}))
      .toBe(ids.map(id => catalogue[id as keyof typeof catalogue]).join(' '));
  });

  it('does not call the model with fewer than two checked facts or legacy input', async () => {
    global.fetch = jest.fn() as typeof fetch;
    const service = new ReportSummaryLlmService();
    expect(await service.generateSummary({locale:'en', localeTag:'en-US', facts})).toBeNull();
    expect(await service.generateSummary({locale:'en', localeTag:'en-US', facts, catalogue: {'C-001': catalogue['C-001']}})).toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
