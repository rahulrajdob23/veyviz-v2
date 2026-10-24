import { createTranslator } from 'next-intl';
import { ALERTS_WORKSPACE_MESSAGES } from './alerts-workspace';

describe('Alerts workspace messages', () => {
  it('provides matching English and Arabic keys, placeholders and plain text', () => {
    const english = ALERTS_WORKSPACE_MESSAGES.en.alertsWorkspace;
    const arabic = ALERTS_WORKSPACE_MESSAGES.ar.alertsWorkspace;
    expect(Object.keys(arabic).sort()).toEqual(Object.keys(english).sort());
    expect(Object.keys(english).length).toBeGreaterThan(0);
    for (const [key, value] of Object.entries(english)) {
      const translated = arabic[key as keyof typeof arabic];
      expect(translated).toMatch(/[\u0600-\u06ff]/u);
      expect(translated).not.toMatch(/<[^>]*>/u);
      expect((translated.match(/\{\w+\}/gu) ?? []).sort()).toEqual(
        (value.match(/\{\w+\}/gu) ?? []).sort(),
      );
    }
  });

  it.each(['en', 'ar'] as const)('formats every %s message without a missing key or invalid interpolation', (locale) => {
    const onError = jest.fn();
    const messages = ALERTS_WORKSPACE_MESSAGES[locale];
    const t = createTranslator({ locale, messages, namespace: 'alertsWorkspace', onError });
    for (const [key, value] of Object.entries(messages.alertsWorkspace)) {
      const parameters = Object.fromEntries(
        [...value.matchAll(/\{(\w+)\}/gu)].map(match => [match[1], 2]),
      );
      expect(t(key as keyof typeof messages.alertsWorkspace, parameters)).not.toBe(`alertsWorkspace.${key}`);
    }
    expect(onError).not.toHaveBeenCalled();
  });
});
