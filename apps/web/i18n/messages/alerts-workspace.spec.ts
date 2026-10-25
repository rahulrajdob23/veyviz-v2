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
    // A dynamic message key requires the union of its statically inferred string arguments.
    const parameters = { critical: '2', high: '2', medium: '2', low: '2', window: '2', label: '2',
      count: '2', title: '2', camera: '2', kind: '2', type: '2', zone: '2', floor: '2', status: '2',
      id: '2', hours: '2', minutes: '2' };
    for (const [key, value] of Object.entries(messages.alertsWorkspace)) {
      const placeholders = [...value.matchAll(/\{(\w+)\}/gu)];
      for (const match of placeholders) expect(parameters).toHaveProperty(match[1]);
      const rendered = t(key as keyof typeof messages.alertsWorkspace, parameters);
      expect(rendered).not.toBe(`alertsWorkspace.${key}`);
      expect(rendered).not.toMatch(/\{\w+\}/u);
      if (placeholders.length) expect(rendered).toContain('2');
    }
    expect(onError).not.toHaveBeenCalled();
  });
});
