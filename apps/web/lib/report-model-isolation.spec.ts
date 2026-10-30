import { verifyReportModelNetworkIsolation } from './report-model-isolation';
import { REPORT_MODELS } from './report-model-assets';

it('refuses a policy that blocks data URLs but still allows native HTTPS', async () => {
  const nativeFetch = jest.fn(async (url: RequestInfo | URL) => {
    if (String(url).startsWith('data:')) throw new TypeError('CSP');
    return new Response('{}');
  });
  await expect(verifyReportModelNetworkIsolation('lfm3', nativeFetch)).rejects.toThrow('network policy');
  expect(nativeFetch).toHaveBeenLastCalledWith(
    `https://huggingface.co/${REPORT_MODELS.lfm3.repo}/resolve/${REPORT_MODELS.lfm3.revision}/config.json`,
    { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer' });
});

it('requires native denial for both safe probes before accepting the worker policy', async () => {
  const nativeFetch = jest.fn(async () => { throw new TypeError('CSP'); });
  await expect(verifyReportModelNetworkIsolation('qwen3.5-2b', nativeFetch)).resolves.toBeUndefined();
  expect(nativeFetch).toHaveBeenCalledTimes(2);
});
