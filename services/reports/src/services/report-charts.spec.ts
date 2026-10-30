import { createReportI18n } from '../i18n/report-i18n';
import { buildReportCharts, buildReportIncidentChart } from './report-charts';
import type { ReportIncidentFacts } from './report-incident-facts';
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
  it('charts distinct owner incidents with dates, timezone, true zeros and absent interval spacing', () => {
    const from = Date.parse('2026-10-30T00:00:00Z'), hour = 3600_000;
    const facts: ReportIncidentFacts = {tenantId:'tenant-1',from,to:from+4*hour,metric:'grouped_incidents',timeBasis:'detection_event_time',
      completeness:'partial',total:1,detectionTotal:99,byFloor:[],byZone:[],journalCursor:{fromRevision:0,throughRevision:99,baselineComplete:false},
      hourly:[{from,to:from+hour,incidentCount:0,detectionCount:0},{from:from+3*hour,to:from+4*hour,incidentCount:1,detectionCount:99}]};
    const svg = decode(buildReportIncidentChart(facts, i18n, 'Asia/Kolkata')!);
    expect(svg).toContain('Oct 30');expect(svg).toContain('05:30');expect(svg).toContain('08:30');
    expect(svg).toContain('height="0"');expect(svg).not.toContain(': 99</title>');
    expect(svg).toContain(': 1</title>');expect(svg).toContain('unavailable reading; not zero');
    const xs=[...svg.matchAll(/<rect x="([\d.]+)"/g)].map(row=>Number(row[1]));
    expect(xs[1]-xs[0]).toBeGreaterThan(500);
    expect(buildReportIncidentChart({...facts,hourly:[{from,to:from+hour,incidentCount:-1,detectionCount:0}]},i18n,'UTC')).toBeUndefined();
  });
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

  it('retains a chart when every measured bucket is zero', () => {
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

    expect(decode(charts.hourlyFootfall as string)).toContain('height="0"');
    expect(charts.occupancyCurve).toBeUndefined();
  });

  it('keeps invalid readings as gaps and does not join through unknown periods', () => {
    const charts = buildReportCharts(createReport(createAnalytics({ occupancyCurve: [
      { hour: '09:00', count: 2 }, { hour: '10:00', count: Number.NaN }, { hour: '11:00', count: 5 },
    ] })), i18n);
    const svg = decode(charts.occupancyCurve as string);
    expect(svg).toContain('data-reading="missing"');
    expect(svg).not.toContain('<polyline');
    expect(svg.match(/<circle /g)).toHaveLength(2);
    expect(svg).toContain('unavailable reading; not zero');
  });

  it('uses elapsed time spacing and breaks lines across absent buckets', () => {
    const charts = buildReportCharts(createReport(createAnalytics({ occupancyCurve: [
      { hour: '09:00', count: 2 }, { hour: '10:00', count: 4 }, { hour: '13:00', count: 5 },
    ] })), i18n);
    const svg = decode(charts.occupancyCurve as string);
    const xs = [...svg.matchAll(/<circle cx="([\d.]+)"/g)].map(row => Number(row[1]));
    expect((xs[2] - xs[1]) / (xs[1] - xs[0])).toBeCloseTo(3, 2);
    expect(svg.match(/<polyline /g)).toHaveLength(1);
  });

  it('omits a series containing no valid readings', () => {
    const charts = buildReportCharts(createReport(createAnalytics({ hourlyFootfall: [
      { hour: '09:00', count: Number.NaN }, { hour: '10:00', count: -1 },
    ] })), i18n);
    expect(charts.hourlyFootfall).toBeUndefined();
  });

  it('does not invent elapsed-time continuity for ambiguous clock ordering', () => {
    const charts = buildReportCharts(createReport(createAnalytics({ occupancyCurve: [
      { hour: '23:00', count: 2 }, { hour: '00:00', count: 5 },
    ] })), i18n);
    const svg = decode(charts.occupancyCurve as string);
    expect(svg).not.toContain('<polyline');
    expect(svg).toContain('elapsed time spacing is unknown');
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
