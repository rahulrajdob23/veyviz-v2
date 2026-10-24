/** @jest-environment node */
import { webcrypto } from 'node:crypto';
import { recoverSavedReportRun } from './report-run-recovery';

const artifact = {
  // Actual owner identity for this fixed tenant/key vector, independently observed in staging.
  reportId: 'RPT-realmtesti-IDEM-8f45b191e8c1f7f67b97d945',
  filename: 'report.pdf', contentType: 'application/pdf', version: 'a'.repeat(64),
  sizeBytes: 128, generatedAt: '2026-10-24T18:20:53.000Z', siteId: 'all',
};
const key = 'e534d202-bdbb-4870-99a3-7217b4d2666c';
const response = (data: unknown, status = 200) => ({
  ok: status === 200, status, json: async () => data,
} as Response);

beforeAll(() => { Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto }); });
afterEach(() => { jest.restoreAllMocks(); });

it('recovers only the exact owner tenant/key/site artifact through read-only history', async () => {
  const fetcher = jest.fn().mockResolvedValue(response({ data: [
    { ...artifact, reportId: 'unrelated-run' }, { ...artifact, siteId: 'foreign-site' }, artifact,
  ] }));
  expect(await recoverSavedReportRun('realmtesting', key, 'all', fetcher, new AbortController().signal)).toEqual(artifact);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith('/web-api/reports/history?site=all', expect.any(AbortSignal));
});

it('bounds missing-run reads and never substitutes a different report', async () => {
  jest.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void) => {
    callback(); return 0;
  }) as unknown as typeof setTimeout);
  const fetcher = jest.fn().mockResolvedValue(response({ data: [{ ...artifact, reportId: 'other-run' }] }));
  expect(await recoverSavedReportRun('realmtesting', key, 'all', fetcher, new AbortController().signal)).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(4);
});

it.each([400, 401, 403, 409, 500])('does not loop on rejected history status %s', async status => {
  const fetcher = jest.fn().mockResolvedValue(response({}, status));
  expect(await recoverSavedReportRun('realmtesting', key, 'all', fetcher, new AbortController().signal)).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('rejects a response arriving after its identity lifetime was cancelled', async () => {
  const controller = new AbortController();
  const fetcher = jest.fn(async () => { controller.abort(); return response({ data: [artifact] }); });
  await expect(recoverSavedReportRun('realmtesting', key, 'all', fetcher, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
});

it('checks cancellation again after decoding the history body', async () => {
  const controller = new AbortController();
  const fetcher = jest.fn().mockResolvedValue({ ok: true, json: async () => {
    controller.abort(); return { data: [artifact] };
  } } as Response);
  await expect(recoverSavedReportRun('realmtesting', key, 'all', fetcher, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
});

it('passes a finite deadline to the read without cancelling the original identity signal', async () => {
  const deadline = new AbortController();
  const reason = new DOMException('Recovery deadline', 'TimeoutError');
  const timeout = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
  const identity = new AbortController();
  const fetcher = jest.fn((_url: string, signal: AbortSignal) => new Promise<Response>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    deadline.abort(reason);
  }));
  await expect(recoverSavedReportRun('realmtesting', key, 'all', fetcher, identity.signal)).rejects.toBe(reason);
  expect(timeout).toHaveBeenCalledWith(12_000);
  expect(identity.signal.aborted).toBe(false);
});

it('does not recover malformed authority or an absent authenticated tenant', async () => {
  const fetcher = jest.fn().mockResolvedValue(response({ data: [{ reportId: artifact.reportId }] }));
  await expect(recoverSavedReportRun('realmtesting', key, 'all', fetcher, new AbortController().signal)).rejects.toThrow();
  fetcher.mockClear();
  expect(await recoverSavedReportRun(undefined, key, 'all', fetcher, new AbortController().signal)).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});
