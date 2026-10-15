import React from 'react';
import { Text, View } from 'react-native';
import { render } from '@testing-library/react-native';

const nativeDescriptor = Object.getOwnPropertyDescriptor(Intl, 'PluralRules')!;
const counts = [0, 1, 2, 3, 11, 100];
const categories = ['zero', 'one', 'two', 'few', 'many', 'other'];

afterEach(() => { Object.defineProperty(Intl, 'PluralRules', nativeDescriptor); });

it.each(['missing', 'throwing', 'English only'] as const)(
  'renders actual Home/Live Arabic plurals when native rules are %s before singleton import',
  (failure) => {
    if (failure === 'missing') {
      Reflect.deleteProperty(Intl, 'PluralRules');
    } else if (failure === 'throwing') {
      Object.defineProperty(Intl, 'PluralRules', { configurable: true, writable: true, value: class {
        constructor() { throw new Error('Native plural rules unavailable'); }
      } });
    } else {
      const Native = nativeDescriptor.value as typeof Intl.PluralRules;
      class EnglishOnly extends Native {
        static supportedLocalesOf(locales: string | string[]) {
          return (Array.isArray(locales) ? locales : [locales]).filter(locale => locale.startsWith('en'));
        }
      }
      Object.defineProperty(Intl, 'PluralRules', { configurable: true, writable: true, value: EnglishOnly });
    }

    jest.isolateModules(() => {
      const { i18n } = require('../../../src/redesign-v2/i18n/instance');
      const { projectHome } = require('../../../src/redesign-v2/home/homeProjection');
      const { resources } = require('../../../src/redesign-v2/i18n/resources');
      const home = i18n.getFixedT('ar', 'home');
      const live = i18n.getFixedT('ar', 'live');
      const display = (value: number) => new Intl.NumberFormat('ar', { numberingSystem: 'arab' }).format(value);
      expect(counts.map(count => new Intl.PluralRules('ar').select(count))).toEqual(categories);

      // Exercise every existing count family through the real translator, independently of host ICU.
      const leaves = (value: Record<string, unknown>, prefix = ''): string[] =>
        Object.entries(value).flatMap(([key, content]) => typeof content === 'string' ? [`${prefix}${key}`] : leaves(content as Record<string, unknown>, `${prefix}${key}.`));
      let families = 0;
      for (const [namespace, catalog] of Object.entries(resources.ar)) {
        const tx = i18n.getFixedT('ar', namespace);
        for (const zero of leaves(catalog as Record<string, unknown>).filter(key => key.endsWith('_zero'))) {
          families++;
          const key = zero.slice(0, -5);
          counts.forEach((count, index) => {
            const options = Object.freeze({ count, number: display(count), countLabel: display(count), value: display(count), total: '١٠٠' });
            expect(tx(key, options)).toBe(tx(`${key}_${categories[index]}`, options));
            expect(typeof options.count).toBe('number');
          });
        }
      }
      expect(families).toBe(25);
      const projected = projectHome({
        names: { camera: new Map(), site: new Map(), zone: new Map() }, sites: [], cameras: [], alerts: [],
        alertAggregate: null, failed: [], capped: { sites: false, cameras: false, alerts: false }, incidentsToday: 3,
      });
      const translated = counts.map(count => home('incidentSummary', { count, number: display(count) }));
      expect(translated).toEqual(['٠ حوادث اليوم', '١ حادثة اليوم', 'حادثتان اليوم', '٣ حوادث اليوم', '١١ حادثة اليوم', '١٠٠ حادثة اليوم']);
      expect(projected.summaryForLanguage(home, 'ar-EG')).toBe('٣ حوادث اليوم');
      const view = render(<View>
        <Text>{projected.summaryForLanguage(home, 'ar-EG')}</Text>
        <Text>{live('cameraCount', { count: 2, countLabel: '٢' })}</Text>
        <Text>{home('attentionSummary', { count: 2, number: '٢' })}</Text>
      </View>);
      expect(view.getByText('٣ حوادث اليوم')).toBeTruthy();
      expect(view.getByText('كاميرتان')).toBeTruthy();
      expect(view.getByText('أمران يحتاجان إلى انتباهك')).toBeTruthy();
      expect(i18n.getFixedT('en', 'live')('cameraCount', { count: 1, countLabel: '1' })).toBe('1 camera');
      expect(i18n.getFixedT('en', 'live')('cameraCount', { count: 2, countLabel: '2' })).toBe('2 cameras');
      expect(i18n.getFixedT('unsupported', 'home')('incidentSummary', { count: 3, number: '3' })).toBe('3 incidents today.');
    });
  },
);

it('keeps an intact native English/Arabic plural-rules implementation', () => {
  const Native = Intl.PluralRules;
  jest.isolateModules(() => { require('../../../src/redesign-v2/i18n/instance'); });
  expect(Intl.PluralRules).toBe(Native);
});
