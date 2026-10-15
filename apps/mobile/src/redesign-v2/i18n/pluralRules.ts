import '@formatjs/intl-getcanonicallocales/polyfill';
import '@formatjs/intl-locale/polyfill';
import { shouldPolyfill } from '@formatjs/intl-pluralrules/should-polyfill';

let needsPluralRules = false;
try {
  needsPluralRules = Boolean(shouldPolyfill('en') || shouldPolyfill('ar'));
} catch {
  needsPluralRules = true;
}

if (needsPluralRules) {
  // Load both supported languages before i18next caches any plural rule.
  require('@formatjs/intl-pluralrules/polyfill-force');
  require('@formatjs/intl-pluralrules/locale-data/en');
  require('@formatjs/intl-pluralrules/locale-data/ar');
}
