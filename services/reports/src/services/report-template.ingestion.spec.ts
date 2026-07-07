import {
  ENTERPRISE_REPORT_TEMPLATE_BLUEPRINT,
  flattenEnterpriseReportTemplatePlaceholders,
  getEnterpriseReportTemplateBlueprint,
} from './report-template.ingestion';

describe('enterprise report template ingestion', () => {
  it('captures the page, section, and css block structure from the attached template', () => {
    const blueprint = getEnterpriseReportTemplateBlueprint();

    expect(blueprint.id).toBe('veyviz-enterprise-report-template');
    expect(blueprint.title).toContain('Enterprise Report Template');
    expect(blueprint.sourceFile).toContain('veyviz_enterprise_report_template.html');
    expect(blueprint.pages.map((page) => page.id)).toEqual([
      'page-1-executive-overview',
      'page-2-traffic-occupancy',
      'page-3-alerts-infrastructure',
    ]);
    expect(blueprint.pages[0].sections.map((section) => section.id)).toEqual([
      'hero-overview',
      'data-quality-snapshot',
      'executive-kpis',
      'top-risks-actions',
      'operational-highlights',
    ]);
    expect(blueprint.cssBlocks.map((block) => block.id)).toEqual([
      'shell-and-tokens',
      'hero-and-metadata',
      'status-and-badges',
      'section-layout',
      'kpi-cards',
      'content-panels',
      'charts-and-empty-states',
      'tables',
      'methodology-and-footnotes',
      'responsive-and-print',
    ]);
    expect(blueprint.rules).toEqual(
      expect.arrayContaining([
        'Hide empty charts and zero-only leaderboards.',
        'Never show placeholder metrics such as hardcoded dwell time.',
        'Rename internal system labels to operator-facing names before display.',
      ]),
    );
  });

  it('flattens the dynamic placeholder inventory in render order without duplicates', () => {
    expect(flattenEnterpriseReportTemplatePlaceholders()).toEqual([
      'meta.siteName',
      'meta.window',
      'meta.reportId',
      'meta.preparedFor',
      'summary.text',
      'dataQuality.label',
      'dataQuality.description',
      'dataQuality.tone',
      'dataQuality.coveragePct',
      'kpis.cameraHealth',
      'kpis.cameraOffline',
      'kpis.floorsMonitored',
      'kpis.activeZones',
      'meta.classification',
      'kpis.totalEntries',
      'kpis.peakOccupancy',
      'kpis.peakTime',
      'kpis.totalOccupancy',
      'alerts.total',
      'kpis.cameraTotal',
      'analytics.footfall.netTally',
      'topRisks[].title',
      'topRisks[].detail',
      'recommendedActions[].action',
      'recommendedActions[].owner',
      'recommendedActions[].priority',
      'analytics.footfall.peakHour',
      'topEntryLocation.name',
      'topEntryLocation.totalIn',
      'trafficInsight',
      'topAlertCategory.name',
      'topAlertCategory.count',
      'occupancyInsight',
      'analytics.footfall.totalIn',
      'analytics.footfall.totalOut',
      'charts.hourlyFootfall',
      'charts.occupancyCurve',
      'analytics.hourlyFootfallHasData',
      'analytics.occupancyCurveHasData',
      'zonePerformanceRows[].name',
      'zonePerformanceRows[].status',
      'zonePerformanceRows[].flow',
      'zonePerformanceRows[].peakPeriod',
      'zonePerformanceRows[].insight',
      'floorPerformance[].floor',
      'floorPerformance[].totalCount',
      'floorPerformance[].peakCount',
      'floorPerformance[].peakPeriod',
      'floorPerformance[].segments.morning',
      'floorPerformance[].segments.afternoon',
      'floorPerformance[].segments.evening',
      'floorPerformance[].topZone',
      'alertTone',
      'alertTotals.operational',
      'alertTotals.suspicious',
      'alertTotals.unclassified',
      'alerts.byType[].type',
      'alerts.byType[].count',
      'analytics.anomalies[].message',
      'analytics.anomalies[].severity',
      'analytics.anomalies[].time',
      'cameraHealthBreakdown.online',
      'cameraHealthBreakdown.offline',
      'analytics.offlineCameras[].cameraId',
      'analytics.offlineCameras[].location',
      'analytics.offlineCameras[].lastHeartbeat',
      'infrastructureNarrative',
      'meta.generatedAt',
    ]);
  });

  it('returns a fresh clone so downstream renderers can safely extend it', () => {
    const blueprint = getEnterpriseReportTemplateBlueprint();

    expect(blueprint.pages).not.toBe(ENTERPRISE_REPORT_TEMPLATE_BLUEPRINT.pages);
    expect(blueprint.pages[0]).not.toBe(ENTERPRISE_REPORT_TEMPLATE_BLUEPRINT.pages[0]);
    expect(blueprint.pages[0].sections[0]).not.toBe(
      ENTERPRISE_REPORT_TEMPLATE_BLUEPRINT.pages[0].sections[0],
    );
  });
});
