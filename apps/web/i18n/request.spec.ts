import { createTranslator } from 'next-intl';
import requestConfig from './request';

jest.mock('next/headers', () => ({
  headers: async () => ({ get: () => null }),
  cookies: async () => ({ get: () => undefined }),
}));
jest.mock('next-intl/server', () => ({ getRequestConfig: (configure: unknown) => configure }));

it.each([
  ['en', 'All authorized sites'],
  ['ar', 'جميع المواقع المصرح بها'],
])('resolves Reports incident scope through the loaded %s catalog without missing messages', async (locale, label) => {
  const config = await requestConfig({ requestLocale: Promise.resolve(locale) });
  const onError = jest.fn();
  const translate = createTranslator({
    locale,
    messages: config.messages!,
    namespace: 'analytics.page.incidentPeriod',
    onError,
  });

  expect(translate('allSites')).toBe(label);
  expect(onError).not.toHaveBeenCalled();
});
