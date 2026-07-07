import { AlertIngestSchema } from './media.dto';

const validAlert = {
  alertId: 'ai-alert:cam-1:track-7',
  type: 'watchlist_match',
  timestamp: 1770000000000,
  camera: { id: 'cam-1', name: 'Main Entry' },
  floor: { id: 'floor-1', name: 'Ground Floor' },
  zone: { id: 'zone-1', name: 'Entry Zone' },
  snapshot: {
    bucket: 'tenant-alerts',
    objectKey: 'alerts/a-1001.jpg',
  },
};

describe('AlertIngestSchema', () => {
  it('keeps AI severity optional so Hub policy owns final severity', () => {
    const parsed = AlertIngestSchema.parse(validAlert);

    expect(parsed.severity).toBeUndefined();
  });

  it('accepts AI severity as evidence when supplied', () => {
    const parsed = AlertIngestSchema.parse({
      ...validAlert,
      severity: 'critical',
      category: 'suspicious',
    });

    expect(parsed.severity).toBe('critical');
    expect(parsed.category).toBe('suspicious');
  });

  it('rejects unsafe external alert ids before dedupe', () => {
    expect(() =>
      AlertIngestSchema.parse({
        ...validAlert,
        alertId: 'plate KA-05-MX-1234',
      }),
    ).toThrow(/alert id/i);
    expect(() =>
      AlertIngestSchema.parse({
        ...validAlert,
        alertId: 'a'.repeat(161),
      }),
    ).toThrow(/alert id/i);
  });
});
