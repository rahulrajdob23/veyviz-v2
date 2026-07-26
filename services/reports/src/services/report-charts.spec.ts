import { createReportI18n } from '../i18n/report-i18n';
import { buildReportCharts } from './report-charts';
import type { ReportPdfData } from './report-pdf';

function decode(dataUri: string): string {
  const [prefix, payload] = dataUri.split(',');
  expect(prefix).toBe('data:image/svg+xml;base64');
  return Buffer.from(payload, 'base64').toString('utf8');
}

function createAnalytics(overrides: Partial<ReportPdfData['analytics']> = {}) {
  return {
    footfall: { totalIn: 0, totalOut: 0, peakHour: '', netFlow: 0 },
    hourlyFootfall: [],
    occupancyCurve: [],
    hotColdZones: [],
    anomalies: [],
    offlineCameras: [],
    perimeters: [],
    ...overrides,
  } as unknown as ReportPdfData['analytics'];
}

function createReport(analytics: ReportPdfData['analytics']): ReportPdfData {
  return { analytics } as unknown as ReportPdfData;
}

const i18n = createReportI18n('en');

describe('buildReportCharts', () => {
  it('renders both charts as self-contained SVG with no outbound request', () => {
    const charts = buildReportCharts(
      createReport(
        createAnalytics({
          hourlyFootfall: [
            { hour: '09:00', count: 12 },
            { hour: '10:00', count: 48 },
            { hour: '11:00', count: 7 },
          ],
          occupancyCurve: [
            { hour: '09:00', count: 3 },
            { hour: '10:00', count: 19 },
          ],
        }),
      ),
      i18n,
    );

    const bar = decode(charts.hourlyFootfall as string);
    const line = decode(charts.occupancyCurve as string);

    expect(bar).toContain('<svg');
    expect(bar).toContain('<rect');
    expect(bar).toContain('09:00');
    expect(line).toContain('<polyline');
    // The whole point of this module: charts reference no host at all. The SVG
    // namespace is a URI, never a request, so it is the one allowed match.
    const withoutSvgNamespace = `${bar}${line}`.split('http://www.w3.org/2000/svg').join('');
    expect(withoutSvgNamespace).not.toMatch(/https?:\/\//);
  });

  it('omits a chart entirely when every bucket is zero', () => {
    const charts = buildReportCharts(
      createReport(
        createAnalytics({
          hourlyFootfall: [
            { hour: '09:00', count: 0 },
            { hour: '10:00', count: 0 },
          ],
          occupancyCurve: [],
        }),
      ),
      i18n,
    );

    expect(charts.hourlyFootfall).toBeUndefined();
    expect(charts.occupancyCurve).toBeUndefined();
  });

  it('is deterministic, so an unchanged report renders an unchanged document', () => {
    const analytics = createAnalytics({
      hourlyFootfall: [
        { hour: '09:00', count: 5 },
        { hour: '10:00', count: 9 },
      ],
    });

    expect(buildReportCharts(createReport(analytics), i18n)).toEqual(
      buildReportCharts(createReport(analytics), i18n),
    );
  });

  it('escapes hostile bucket labels instead of injecting markup', () => {
    const charts = buildReportCharts(
      createReport(
        createAnalytics({
          hourlyFootfall: [{ hour: '</text><script>x()</script>', count: 4 }],
        }),
      ),
      i18n,
    );

    const svg = decode(charts.hourlyFootfall as string);
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
  });

  it('keeps every bar inside the plot area, including the tallest', () => {
    const charts = buildReportCharts(
      createReport(
        createAnalytics({
          hourlyFootfall: [
            { hour: '09:00', count: 1 },
            { hour: '10:00', count: 977 },
          ],
        }),
      ),
      i18n,
    );

    const svg = decode(charts.hourlyFootfall as string);
    const bars = [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)"[^>]*height="([\d.]+)"/g)];
    expect(bars).toHaveLength(2);
    for (const [, , y, height] of bars) {
      expect(Number(y)).toBeGreaterThanOrEqual(20);
      expect(Number(y) + Number(height)).toBeLessThanOrEqual(344.01);
    }
  });
});
