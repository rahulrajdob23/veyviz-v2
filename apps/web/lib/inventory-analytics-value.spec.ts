import {
  formatInventoryAnalyticsValue,
  isAvailableInventoryAnalyticsValue,
  isCurrentInventoryDirectReading,
} from './inventory-analytics-value';
import { INVENTORY_MESSAGES } from '@/i18n/messages/inventory';

describe('inventory analytics values', () => {
  it('keeps a measured zero visible in English and Arabic', () => {
    expect(isAvailableInventoryAnalyticsValue(0)).toBe(true);
    expect(formatInventoryAnalyticsValue(0, 'en', 'Unavailable')).toBe('0');
    expect(formatInventoryAnalyticsValue(0, 'ar', 'غير متاح')).toBe('٠');
  });

  it.each([undefined, null, Number.NaN, Number.POSITIVE_INFINITY, -1])(
    'renders %p as unavailable instead of inventing zero',
    (value) => {
      expect(isAvailableInventoryAnalyticsValue(value)).toBe(false);
      expect(formatInventoryAnalyticsValue(value, 'en', 'Unavailable')).toBe('Unavailable');
    },
  );

  it('formats a returned count without changing its value', () => {
    expect(formatInventoryAnalyticsValue(1245, 'en', 'Unavailable')).toBe('1,245');
    expect(formatInventoryAnalyticsValue(1245, 'ar', 'غير متاح')).toBe('١٬٢٤٥');
  });

  it('labels old line totals as sampled and keeps direct area readings separate', () => {
    expect(INVENTORY_MESSAGES.en.inventory.analytics.sampledCrossingNotice).toContain(
      'cannot be audited',
    );
    expect(INVENTORY_MESSAGES.en.inventory.analytics.directReadingLabel).toContain(
      'direct area reading',
    );
    const analytics = INVENTORY_MESSAGES.ar.inventory.analytics;
    if (typeof analytics !== 'object' || !analytics)
      throw new Error('Missing Arabic analytics messages');
    expect(analytics.sampledCrossingNotice).toContain('بالعينة');
  });

  it('only treats a direct area reading as current when it has a recent observation time', () => {
    const now = Date.parse('2026-09-08T12:00:00.000Z');
    expect(isCurrentInventoryDirectReading(87, now - 60_000, now)).toBe(true);
    expect(isCurrentInventoryDirectReading(0, now - 60_000, now)).toBe(true);
    expect(isCurrentInventoryDirectReading(87, now - 5 * 60_000 - 1, now)).toBe(false);
    expect(isCurrentInventoryDirectReading(87, undefined, now)).toBe(false);
  });
});
