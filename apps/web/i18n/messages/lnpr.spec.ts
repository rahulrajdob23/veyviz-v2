import { readFileSync } from 'node:fs';
import path from 'node:path';
import { LNPR_MESSAGES } from '@/i18n/messages/lnpr';

const inspector = (locale: 'en' | 'ar') =>
  LNPR_MESSAGES[locale].lnpr.inspector as unknown as Record<string, unknown>;

describe('LPR visit inspector copy', () => {
  it('names the allow action after what it does to the vehicle, not after the code that built it', () => {
    // The button posted an `auto_allow` policy while the English label read
    // "Gate automation scaffold" and the Arabic read "add to allowed". A customer
    // saw build-time vocabulary, and the two locales described different actions.
    expect(inspector('en').allowEntry).toBe('Allow Entry');
    expect(inspector('ar').allowEntry).toBe('إضافة إلى المصرح بها');

    const catalogue = JSON.stringify(LNPR_MESSAGES);
    expect(catalogue).not.toMatch(/scaffold/i);
  });

  it('offers exactly one label per inspector action in both locales', () => {
    expect(Object.keys(inspector('ar')).sort()).toEqual(Object.keys(inspector('en')).sort());
  });

  it('keeps every LPR label reachable from the page that renders it', () => {
    const page = readFileSync(
      path.join(__dirname, '..', '..', 'app', '[locale]', 'lnpr', 'page.tsx'),
      'utf8',
    );
    // Dead copy is how "Gate automation scaffold" survived a redesign: the dialog it
    // belonged to was replaced by the policy-type dropdown and its strings stayed.
    const dialog = LNPR_MESSAGES.en.lnpr.policyDialog as unknown as Record<string, unknown>;
    for (const key of Object.keys(dialog)) {
      expect(page).toContain(`policyDialog.${key}`);
    }
  });
});
