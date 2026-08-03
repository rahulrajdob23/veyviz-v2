import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { I18nJsonLoader, I18nModule } from 'nestjs-i18n';
import { AppI18nService } from './app-i18n.service';

// Boots the real loader over the real locale files instead of stubbing `t`.
// problem.filter.spec.ts mocks it as `t: (key) => key`, which is exactly the
// broken behaviour this suite exists to catch, so it can never fail here.
describe('AppI18nService resolves against the real locale files', () => {
  let i18n: AppI18nService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        I18nModule.forRoot({
          fallbackLanguage: 'en',
          loader: I18nJsonLoader,
          loaderOptions: { path: __dirname, watch: false },
        }),
      ],
      providers: [AppI18nService],
    }).compile();

    i18n = moduleRef.get(AppI18nService);
  });

  it('translates the detail every 500 carries', () => {
    // The exact string a customer saw on a failed save in production.
    expect(i18n.t('problem.detail.internalServerError', 'en')).toBe(
      'Internal server error.',
    );
    expect(i18n.t('problem.detail.internalServerError', 'ar')).toBe(
      'حدث خطأ داخلي في الخادم.',
    );
  });

  it('still interpolates arguments through the namespaced key', () => {
    expect(i18n.t('validation.tooSmall.string', 'en', { minimum: 3 })).toBe(
      'Must contain at least 3 characters.',
    );
  });

  // The sweep below proves today's keys resolve. This proves tomorrow's mistake
  // is not silent: a key added to code and forgotten in the catalogue still
  // renders as a machine label, and that is exactly how the whole catalogue
  // shipped mis-namespaced for months without anyone noticing.
  it('reports a missing key instead of quietly rendering it to the customer', () => {
    const reported = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    try {
      const missing = `errors.keyThatDoesNotExist.${Date.now()}`;

      expect(i18n.t(missing, 'en')).toBe(missing);
      expect(reported).toHaveBeenCalledTimes(1);
      expect(reported.mock.calls[0][0]).toContain('i18n_translation_missing');

      // Once per key per process: a catalogue defect is not a per-request event.
      expect(i18n.t(missing, 'en')).toBe(missing);
      expect(reported).toHaveBeenCalledTimes(1);
    } finally {
      reported.mockRestore();
    }
  });

  it('never hands a translation key back as the customer-facing text', () => {
    const keys = collectTranslationKeys(join(__dirname, '..'));

    expect(keys.length).toBeGreaterThan(30);
    for (const key of keys) {
      expect(`en:${i18n.t(key, 'en')}`).not.toBe(`en:${key}`);
      expect(`ar:${i18n.t(key, 'ar')}`).not.toBe(`ar:${key}`);
    }
  });
});

// Every key this gateway can ask for is a literal rooted at one of the three
// top-level sections of `<locale>/common.json`, whether it reaches `t()` from a
// call site or from the message lookup table. Dynamic keys, if any are ever
// added, are not covered.
function collectTranslationKeys(sourceRoot: string): string[] {
  const files = readdirSync(sourceRoot, {
    recursive: true,
    encoding: 'utf8',
  }).filter((name) => name.endsWith('.ts') && !name.endsWith('.spec.ts'));

  const keys = new Set<string>();
  for (const file of files) {
    const source = readFileSync(join(sourceRoot, file), 'utf8');
    for (const match of source.matchAll(
      /'((?:problem|errors|validation)\.[A-Za-z0-9._]+)'/g,
    )) {
      keys.add(match[1]);
    }
  }

  return [...keys].sort();
}
