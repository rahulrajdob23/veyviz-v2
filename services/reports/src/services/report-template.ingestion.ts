export const ENTERPRISE_REPORT_TEMPLATE_SOURCE_FILE =
  'services/reports/src/templates/veyviz_enterprise_report_template.html';

export const ENTERPRISE_REPORT_TEMPLATE_ID = 'veyviz-enterprise-report-template';
export const ENTERPRISE_REPORT_TEMPLATE_TITLE = 'Veyviz Enterprise Report Template';
export const ENTERPRISE_REPORT_TEMPLATE_VERSION = '2026-04-17';

export type EnterpriseReportTemplateCssBlock = {
  id: string;
  purpose: string;
  selectors: readonly string[];
  notes?: readonly string[];
};

export type EnterpriseReportTemplateSection = {
  id: string;
  title: string;
  purpose: string;
  cssBlocks: readonly string[];
  placeholders: readonly string[];
  notes?: readonly string[];
};

export type EnterpriseReportTemplatePage = {
  id: string;
  title: string;
  purpose: string;
  sections: readonly EnterpriseReportTemplateSection[];
};

export type EnterpriseReportTemplateBlueprint = {
  id: string;
  title: string;
  sourceFile: string;
  version: string;
  cssBlocks: readonly EnterpriseReportTemplateCssBlock[];
  pages: readonly EnterpriseReportTemplatePage[];
  rules: readonly string[];
};

export const ENTERPRISE_REPORT_TEMPLATE_BLUEPRINT: EnterpriseReportTemplateBlueprint = {
  id: ENTERPRISE_REPORT_TEMPLATE_ID,
  title: ENTERPRISE_REPORT_TEMPLATE_TITLE,
  sourceFile: ENTERPRISE_REPORT_TEMPLATE_SOURCE_FILE,
  version: ENTERPRISE_REPORT_TEMPLATE_VERSION,
  cssBlocks: [
    {
      id: 'shell-and-tokens',
      purpose: 'Shared report surface tokens, base colors, spacing, radius, and shadows.',
      selectors: [':root', 'body', '.report', '.page', '.page-inner'],
    },
    {
      id: 'hero-and-metadata',
      purpose: 'Executive header, title stack, meta chips, and summary/quality cards.',
      selectors: ['.hero', '.hero-top', '.hero-bottom', '.eyebrow', '.meta-stack', '.meta-chip'],
    },
    {
      id: 'status-and-badges',
      purpose: 'Confidence banner and reusable status pills for good/warn/bad states.',
      selectors: ['.banner', '.badge', '.pill-row', '.pill', '.callout'],
    },
    {
      id: 'section-layout',
      purpose: 'Section titles, subtitles, and the responsive card/grid scaffolding.',
      selectors: ['.section', '.section-header', '.section-title', '.section-subtitle', '.grid-2', '.grid-3'],
    },
    {
      id: 'kpi-cards',
      purpose: 'Executive KPI tiles, mini metrics, and other compact numeric callouts.',
      selectors: ['.kpi-grid', '.kpi', '.mini-metrics', '.mini-metric'],
    },
    {
      id: 'content-panels',
      purpose: 'Neutral panels for narrative blocks, list items, and operational highlights.',
      selectors: ['.panel', '.list', '.divider', '.insight-strip', '.insight-chip'],
    },
    {
      id: 'charts-and-empty-states',
      purpose: 'Chart cards and fallback frames for hiding empty charts or rendering chart images.',
      selectors: ['.chart-card', '.chart-frame'],
      notes: ['Hide empty charts instead of showing placeholder chrome.'],
    },
    {
      id: 'tables',
      purpose: 'Tabular analytics for zones, floors, alerts, and offline camera rows.',
      selectors: ['table', 'thead th', 'tbody td'],
    },
    {
      id: 'methodology-and-footnotes',
      purpose: 'Caveats, metric semantics, and the trust-building footer sections.',
      selectors: ['.footnotes', '.footnote-box', '.footer'],
    },
    {
      id: 'responsive-and-print',
      purpose: 'Print/PDF and responsive preview behavior.',
      selectors: ['@media print', '@media (max-width: 1080px)'],
      notes: ['Preserve both browser preview and print/PDF fidelity.'],
    },
  ],
  pages: [
    {
      id: 'page-1-executive-overview',
      title: 'Executive Overview',
      purpose: 'Front-page hero, confidence banner, key KPIs, and operator recommendations.',
      sections: [
        {
          id: 'hero-overview',
          title: 'Hero Summary',
          purpose: 'Primary title stack and the report window metadata shown above the fold.',
          cssBlocks: ['shell-and-tokens', 'hero-and-metadata'],
          placeholders: [
            'meta.siteName',
            'meta.window',
            'meta.reportId',
            'meta.preparedFor',
            'summary.text',
          ],
        },
        {
          id: 'data-quality-snapshot',
          title: 'Data Quality Snapshot',
          purpose: 'The compact confidence card that summarizes dataset health.',
          cssBlocks: ['hero-and-metadata', 'status-and-badges'],
          placeholders: [
            'dataQuality.label',
            'dataQuality.description',
            'dataQuality.tone',
            'dataQuality.coveragePct',
            'kpis.cameraHealth',
            'kpis.cameraOffline',
            'kpis.floorsMonitored',
            'kpis.activeZones',
          ],
        },
        {
          id: 'executive-kpis',
          title: 'Key Metrics at a Glance',
          purpose: 'Primary operational KPI strip with only the metrics that matter in the window.',
          cssBlocks: ['section-layout', 'kpi-cards'],
          placeholders: [
            'meta.classification',
            'kpis.totalEntries',
            'kpis.peakOccupancy',
            'kpis.peakTime',
            'kpis.totalOccupancy',
            'alerts.total',
            'kpis.cameraHealth',
            'kpis.cameraTotal',
            'analytics.footfall.netTally',
          ],
        },
        {
          id: 'top-risks-actions',
          title: 'Top Risks and Recommended Actions',
          purpose: 'Narrative lists that should collapse away when there is nothing to say.',
          cssBlocks: ['section-layout', 'content-panels'],
          placeholders: [
            'topRisks[].title',
            'topRisks[].detail',
            'recommendedActions[].action',
            'recommendedActions[].owner',
            'recommendedActions[].priority',
          ],
        },
        {
          id: 'operational-highlights',
          title: 'Operational Highlights',
          purpose: 'Short, human-readable takeaways that precede the detailed analytics pages.',
          cssBlocks: ['section-layout', 'content-panels'],
          placeholders: [
            'analytics.footfall.peakHour',
            'topEntryLocation.name',
            'topEntryLocation.totalIn',
            'trafficInsight',
            'topAlertCategory.name',
            'topAlertCategory.count',
            'occupancyInsight',
            'kpis.cameraOffline',
          ],
        },
      ],
    },
    {
      id: 'page-2-traffic-occupancy',
      title: 'Traffic and Occupancy',
      purpose: 'Traffic trends, occupancy charts, zone performance, and floor performance tables.',
      sections: [
        {
          id: 'traffic-and-occupancy-charts',
          title: 'Traffic and Occupancy Charts',
          purpose: 'Chart cards that must hide cleanly when there is no usable data.',
          cssBlocks: ['section-layout', 'charts-and-empty-states', 'status-and-badges'],
          placeholders: [
            'analytics.footfall.totalIn',
            'analytics.footfall.totalOut',
            'analytics.footfall.netTally',
            'analytics.footfall.peakHour',
            'charts.hourlyFootfall',
            'charts.occupancyCurve',
            'analytics.hourlyFootfallHasData',
            'analytics.occupancyCurveHasData',
          ],
        },
        {
          id: 'zone-performance',
          title: 'Zone Performance',
          purpose: 'Readable zone summaries with human labels instead of raw internal identifiers.',
          cssBlocks: ['section-layout', 'tables'],
          placeholders: [
            'zonePerformanceRows[].name',
            'zonePerformanceRows[].status',
            'zonePerformanceRows[].flow',
            'zonePerformanceRows[].peakPeriod',
            'zonePerformanceRows[].insight',
          ],
        },
        {
          id: 'floor-performance',
          title: 'Floor Performance',
          purpose: 'Floor-level performance rows with segment splits and top-zone annotations.',
          cssBlocks: ['section-layout', 'tables'],
          placeholders: [
            'floorPerformance[].floor',
            'floorPerformance[].totalCount',
            'floorPerformance[].peakCount',
            'floorPerformance[].peakPeriod',
            'floorPerformance[].segments.morning',
            'floorPerformance[].segments.afternoon',
            'floorPerformance[].segments.evening',
            'floorPerformance[].topZone',
          ],
        },
      ],
    },
    {
      id: 'page-3-alerts-infrastructure',
      title: 'Alerts, Anomalies, and Infrastructure',
      purpose: 'Security, anomaly, infrastructure health, and trust-building methodology notes.',
      sections: [
        {
          id: 'alerts-breakdown',
          title: 'Alert Breakdown',
          purpose: 'Alert tone and category/type rollups for the report window.',
          cssBlocks: ['section-layout', 'kpi-cards', 'tables', 'status-and-badges'],
          placeholders: [
            'alertTone',
            'alerts.total',
            'alertTotals.operational',
            'alertTotals.suspicious',
            'alertTotals.unclassified',
            'alerts.byType[].type',
            'alerts.byType[].count',
          ],
        },
        {
          id: 'priority-anomalies',
          title: 'Priority Anomalies',
          purpose: 'Operational anomaly list that should become a concise empty-state callout when empty.',
          cssBlocks: ['section-layout', 'content-panels'],
          placeholders: [
            'analytics.anomalies[].message',
            'analytics.anomalies[].severity',
            'analytics.anomalies[].time',
          ],
        },
        {
          id: 'infrastructure-health',
          title: 'Infrastructure Health',
          purpose: 'Camera availability summary plus offline camera detail rows.',
          cssBlocks: ['section-layout', 'kpi-cards', 'tables', 'content-panels'],
          placeholders: [
            'cameraHealthBreakdown.online',
            'cameraHealthBreakdown.offline',
            'kpis.cameraHealth',
            'analytics.offlineCameras[].cameraId',
            'analytics.offlineCameras[].location',
            'analytics.offlineCameras[].lastHeartbeat',
            'infrastructureNarrative',
          ],
        },
        {
          id: 'methodology-caveats',
          title: 'Methodology and Caveats',
          purpose: 'Static trust-building notes that anchor the report semantics and rendering rules.',
          cssBlocks: ['methodology-and-footnotes', 'status-and-badges'],
          placeholders: ['meta.generatedAt', 'meta.reportId', 'meta.classification'],
          notes: [
            'Keep semantic caveats visible even when the operational sections are sparse.',
            'Do not render placeholder metrics such as hardcoded dwell time.',
          ],
        },
      ],
    },
  ],
  rules: [
    'Hide empty charts and zero-only leaderboards.',
    'Never show placeholder metrics such as hardcoded dwell time.',
    'Rename internal system labels to operator-facing names before display.',
    'Prefer concise positive-state copy over useless empty sections.',
    'Keep the same structural order in preview, email, and PDF output.',
  ],
};

export function getEnterpriseReportTemplateBlueprint(): EnterpriseReportTemplateBlueprint {
  return cloneBlueprint(ENTERPRISE_REPORT_TEMPLATE_BLUEPRINT);
}

export function flattenEnterpriseReportTemplatePlaceholders(
  blueprint: EnterpriseReportTemplateBlueprint = ENTERPRISE_REPORT_TEMPLATE_BLUEPRINT,
) {
  const seen = new Set<string>();
  const paths: string[] = [];

  for (const page of blueprint.pages) {
    for (const section of page.sections) {
      for (const path of section.placeholders) {
        if (seen.has(path)) {
          continue;
        }
        seen.add(path);
        paths.push(path);
      }
    }
  }

  return paths;
}

function cloneBlueprint(blueprint: EnterpriseReportTemplateBlueprint): EnterpriseReportTemplateBlueprint {
  return {
    ...blueprint,
    cssBlocks: blueprint.cssBlocks.map((block) => ({
      ...block,
      selectors: [...block.selectors],
      notes: block.notes ? [...block.notes] : undefined,
    })),
    pages: blueprint.pages.map((page) => ({
      ...page,
      sections: page.sections.map((section) => ({
        ...section,
        cssBlocks: [...section.cssBlocks],
        placeholders: [...section.placeholders],
        notes: section.notes ? [...section.notes] : undefined,
      })),
    })),
    rules: [...blueprint.rules],
  };
}
