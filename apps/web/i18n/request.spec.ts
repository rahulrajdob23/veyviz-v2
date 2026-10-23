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

it.each<[number, string]>([
  [0, 'وجوه'], [1, 'وجه'], [2, 'وجهان'], [3, 'وجوه'], [11, 'وجهًا'], [102, 'وجه'],
])('formats the face count %s through the loaded Arabic plural branch', async (count, noun) => {
  for (const locale of ['en', 'ar']) {
    const config = await requestConfig({ requestLocale: Promise.resolve(locale) });
    const t = createTranslator({ locale, messages: config.messages!, namespace: 'forensics.workspace.people' });
    expect(t('faceCount', { count })).toBe(
      `${new Intl.NumberFormat(locale).format(count)} ${locale === 'ar' ? noun : count === 1 ? 'face' : 'faces'}`,
    );
  }
});

it('loads complete Arabic Live and Forensics copy with the English key and placeholder contracts', async () => {
  const english = await requestConfig({ requestLocale: Promise.resolve('en') });
  const arabic = await requestConfig({ requestLocale: Promise.resolve('ar') });
  const inspect = (en: Record<string, unknown>, ar: Record<string, unknown>) => {
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
    for (const [key, value] of Object.entries(en)) {
      if (typeof value === 'string') {
        expect(typeof ar[key]).toBe('string');
        const translated = ar[key] as string;
        expect(translated).toMatch(/[\u0600-\u06ff]/u);
        expect(translated.match(/\{\w+\}/gu) ?? []).toEqual(value.match(/\{\w+\}/gu) ?? []);
      } else {
        inspect(value as Record<string, unknown>, ar[key] as Record<string, unknown>);
      }
    }
  };
  const enMessages = english.messages as Record<string, Record<string, unknown>>;
  const arMessages = arabic.messages as Record<string, Record<string, unknown>>;
  inspect(enMessages.live, arMessages.live);
  inspect(enMessages.forensics.workspace as Record<string, unknown>, arMessages.forensics.workspace as Record<string, unknown>);
  const onError = jest.fn();
  const t = createTranslator({ locale: 'ar', messages: arabic.messages!, onError });
  expect(t('forensics.workspace.people.selectedCount', { count: 2 })).toContain('2');
  expect(t('forensics.workspace.fields.recording', { value: 'Recording-ABC' })).toContain('Recording-ABC');
  expect(t('live.grid.quality', { quality: 'HD' })).toContain('HD');
  expect(t('live.cameraCard.newAlerts', { count: 3 })).toContain('3');
  expect(t('watchlist.workspace.defaults.never')).toBe('لم يحدث بعد');
  expect(onError).not.toHaveBeenCalled();
});
