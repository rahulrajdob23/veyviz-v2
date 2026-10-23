import type {
  ReportAlerts,
  ReportAnalytics,
  ReportConversionFunnel,
  ReportData,
  ReportDemographics,
  ReportFootfallEntry,
  ReportFloorPerformance,
  ReportKpis,
  ReportPerimeterAnalytics,
  ReportSummaryText,
  ReportTemplateAction,
  ReportTemplateAlertTotals,
  ReportTemplateCameraHealthBreakdown,
  ReportTemplateCharts,
  ReportTemplateData,
  ReportTemplateDataQuality,
  ReportTemplateMeta,
  ReportTemplateNamedCount,
  ReportTemplateRisk,
  ReportTemplateTone,
  ReportTemplateVisibility,
  ReportTemplateZonePerformanceRow,
  ReportTimeAnalysisPoint,
  ReportTimeSegment,
  ReportZoneFlowEntry,
} from './report-contract';
import { displayResourceName, operatorTerm } from '@veyviz/shared/dist/domain/operator-presentation';
import { reportAlertTypeLabel } from './report-operator-labels';

export type ReportTemplateBuildInput = {
  meta: ReportTemplateMeta;
  summary: ReportSummaryText;
  kpis: ReportKpis;
  demographics: ReportDemographics;
  timeAnalysis: {
    hourly: ReportTimeAnalysisPoint[];
    segments: ReportTimeSegment[];
  };
  floorPerformance: ReportFloorPerformance[];
  alerts: ReportAlerts;
  analytics: ReportAnalytics;
};

type ReportTopEntryLocation = NonNullable<ReportTemplateData['topEntryLocation']>;

const SAMPLED_CROSSING_CAVEAT =
  'Pre-cutover crossing history is sampled, can undercount, and is not auditable.';

export function buildReportTemplateData(input: ReportTemplateBuildInput): ReportTemplateData {
  const hourlyFootfallHasData = input.analytics.hourlyFootfall.length > 0;
  const occupancyCurveHasData = input.analytics.occupancyCurve.length > 0;
  const anomaliesHasData = input.analytics.anomalies.length > 0;
  const offlineCamerasHasData = (input.analytics.offlineCameras?.length ?? 0) > 0;
  const topAlertCategory = buildTopAlertCategory(input.alerts, input.meta.locale);
  const topEntryLocation = buildTopEntryLocation(input.analytics.footfall.entries, input.meta.locale);
  const alertTotals = buildAlertTotals(input.alerts);
  const cameraHealthBreakdown = buildCameraHealthBreakdown(input.kpis);
  const dataQuality = buildDataQuality({
    summaryText: input.summary.text,
    kpis: input.kpis,
    alerts: input.alerts,
    analytics: input.analytics,
    floorPerformance: input.floorPerformance,
  });
  const topRisks = buildTopRisks(input, topAlertCategory);
  const recommendedActions = buildRecommendedActions(
    input,
    topAlertCategory,
    cameraHealthBreakdown,
  );
  const zonePerformanceRows = buildZonePerformanceRows(input);
  const trafficInsight = buildTrafficInsight(input, topEntryLocation);
  const occupancyInsight = buildOccupancyInsight(input);
  const infrastructureNarrative = buildInfrastructureNarrative(input, cameraHealthBreakdown);
  const charts: ReportTemplateCharts = {};
  const visibility: ReportTemplateVisibility = {
    topRisks: topRisks.length > 0,
    recommendedActions: recommendedActions.length > 0,
    zonePerformance: zonePerformanceRows.length > 0,
    alerts: {
      anomalies: anomaliesHasData,
      offlineCameras: offlineCamerasHasData,
    },
    charts: {
      hourlyFootfall: hourlyFootfallHasData,
      occupancyCurve: occupancyCurveHasData,
    },
  };

  const template: ReportData = {
    meta: { ...input.meta },
    summary: { ...input.summary },
    dataQuality,
    kpis: { ...input.kpis },
    demographics: {
      ...input.demographics,
      distribution: [...input.demographics.distribution],
    },
    timeAnalysis: {
      hourly: [...input.timeAnalysis.hourly],
      segments: [...input.timeAnalysis.segments],
    },
    floorPerformance: input.floorPerformance.map((entry) => ({
      ...entry,
      segments: { ...entry.segments },
    })),
    alerts: {
      ...input.alerts,
      byCategory: input.alerts.byCategory.map((entry) => ({ ...entry })),
      byType: input.alerts.byType.map((entry) => ({ ...entry, label: reportAlertTypeLabel(entry, input.meta.locale) })),
      byZone: input.alerts.byZone.map((entry) => ({ ...entry })),
      byFloor: input.alerts.byFloor?.map((entry) => ({ ...entry })),
      queueBreaches: input.alerts.queueBreaches?.map((entry) => ({ ...entry })),
    },
    analytics: {
      ...input.analytics,
      footfall: {
        ...input.analytics.footfall,
        entries: input.analytics.footfall.entries.map((entry) => normalizeFootfallEntry(entry)),
      },
      perimeters: input.analytics.perimeters.map((entry) => normalizePerimeterEntry(entry)),
      hourlyFootfall: input.analytics.hourlyFootfall.map((entry) => ({ ...entry })),
      occupancyCurve: input.analytics.occupancyCurve.map((entry) => ({ ...entry })),
      anomalies: input.analytics.anomalies.map((entry) => ({ ...entry })),
      hotColdZones: input.analytics.hotColdZones
        ? {
            hot: input.analytics.hotColdZones.hot.map((entry) => normalizeZoneFlowEntry(entry)),
            cold: input.analytics.hotColdZones.cold.map((entry) => normalizeZoneFlowEntry(entry)),
          }
        : undefined,
      conversionFunnel: input.analytics.conversionFunnel?.map((entry) =>
        normalizeConversionFunnelEntry(entry),
      ),
      leaderboards: input.analytics.leaderboards
        ? {
            byVolume: input.analytics.leaderboards.byVolume.map((entry) => ({ ...entry })),
            byDensity: input.analytics.leaderboards.byDensity.map((entry) => ({ ...entry })),
            byDwellTime: input.analytics.leaderboards.byDwellTime.map((entry) => ({ ...entry })),
          }
        : undefined,
      offlineCameras: input.analytics.offlineCameras?.map((entry) => ({ ...entry })),
      topConversionStore: input.analytics.topConversionStore
        ? { ...input.analytics.topConversionStore }
        : undefined,
      hourlyFootfallHasData,
      occupancyCurveHasData,
      anomaliesHasData,
      offlineCamerasHasData,
    },
    topRisks,
    recommendedActions,
    topAlertCategory,
    topEntryLocation,
    trafficInsight,
    occupancyInsight,
    infrastructureNarrative,
    alertTotals,
    alertTone: resolveAlertTone(alertTotals),
    cameraHealthBreakdown,
    zonePerformanceRows,
    charts,
    visibility,
  };

  return template;
}

function buildDataQuality(input: {
  summaryText: string;
  kpis: ReportKpis;
  alerts: ReportAlerts;
  analytics: ReportAnalytics;
  floorPerformance: ReportFloorPerformance[];
}): ReportTemplateDataQuality {
  const sampledCrossingCaveat = hasSampledCrossingHistory(input.analytics)
    ? ` ${SAMPLED_CROSSING_CAVEAT}`
    : '';
  const signals = [
    hasText(input.summaryText),
    hasKpiSignal(input.kpis),
    input.analytics.hourlyFootfall.length > 0 ||
      input.analytics.footfall.entries.some((entry) => (entry.sampleCount ?? 0) > 0),
    input.analytics.occupancyCurve.length > 0 || input.floorPerformance.length > 0,
    input.alerts.byCategory.length > 0 ||
      input.alerts.byType.length > 0 ||
      input.alerts.byZone.length > 0,
    input.kpis.cameraTotal !== undefined ||
      input.kpis.cameraHealth !== undefined ||
      (input.analytics.offlineCameras?.length ?? 0) > 0,
  ];
  const coveragePct = Math.round((signals.filter(Boolean).length / signals.length) * 100);

  if (coveragePct >= 80) {
    return {
      label: 'Complete',
      description: `Core report sections were populated for this reporting window.${sampledCrossingCaveat}`,
      coveragePct,
      tone: 'good',
    };
  }
  if (coveragePct >= 50) {
    return {
      label: 'Partial',
      description: `Some report sections were omitted because the window had sparse data.${sampledCrossingCaveat}`,
      coveragePct,
      tone: 'warn',
    };
  }

  return {
    label: 'Limited',
    description: `Only a limited portion of the report had usable data in this window.${sampledCrossingCaveat}`,
    coveragePct,
    tone: 'bad',
  };
}

function buildTopAlertCategory(alerts: ReportAlerts, locale: string): ReportTemplateNamedCount | undefined {
  const category = [...alerts.byCategory].sort((left, right) => {
    return (
      right.count - left.count ||
      operatorTerm(left.category, locale).localeCompare(operatorTerm(right.category, locale), locale, {
        numeric: true,
        sensitivity: 'base',
      })
    );
  })[0];

  if (category && category.count > 0) {
    return {
      name: operatorTerm(category.category, locale),
      count: category.count,
    };
  }

  return undefined;
}

function buildTopEntryLocation(entries: ReportFootfallEntry[], locale: string): ReportTopEntryLocation | undefined {
  const entry = [...entries].sort((left, right) => {
    return (
      right.totalIn - left.totalIn ||
      displayResourceName(left.location, 'location', locale).localeCompare(displayResourceName(right.location, 'location', locale), locale, {
        numeric: true,
        sensitivity: 'base',
      })
    );
  })[0];

  if (entry && entry.totalIn > 0) {
    return {
      name: displayResourceName(entry.location, 'location', locale),
      totalIn: entry.totalIn,
    };
  }

  return undefined;
}

function buildAlertTotals(alerts: ReportAlerts): ReportTemplateAlertTotals {
  const operational =
    alerts.byCategory.find((entry) => normalizeKey(entry.category) === 'operational')?.count ?? 0;
  const suspicious =
    alerts.byCategory.find((entry) => normalizeKey(entry.category) === 'suspicious')?.count ?? 0;
  const categorized = alerts.byCategory.reduce((sum, entry) => sum + entry.count, 0);

  return {
    operational,
    suspicious,
    unclassified: Math.max(0, alerts.total - categorized),
  };
}

function buildCameraHealthBreakdown(kpis: ReportKpis): ReportTemplateCameraHealthBreakdown {
  const offline = kpis.cameraOffline ?? 0;
  const total = kpis.cameraTotal ?? offline;

  return {
    online: Math.max(0, total - offline),
    offline,
  };
}

function buildTopRisks(
  input: ReportTemplateBuildInput,
  topAlertCategory: ReportTemplateNamedCount | undefined,
): ReportTemplateRisk[] {
  const risks: ReportTemplateRisk[] = [];
  const anomaly = normalizeFirst(input.analytics.anomalies);
  if (anomaly) {
    risks.push({
      title: `Priority anomaly: ${operatorTerm(anomaly.severity, input.meta.locale)}`,
      detail: `${anomaly.time} - ${anomaly.message}`,
    });
  }

  const offlineCamera = normalizeFirst(input.analytics.offlineCameras ?? []);
  if (offlineCamera) {
    const offlineCount = input.analytics.offlineCameras?.length ?? 0;
    risks.push({
      title: `${offlineCount} offline camera${offlineCount === 1 ? '' : 's'}`,
      detail: displayResourceName(offlineCamera.location, 'camera', input.meta.locale),
    });
  }

  if (topAlertCategory) {
    risks.push({
      title: `Highest alert category: ${topAlertCategory.name}`,
      detail: `${topAlertCategory.count} ${topAlertCategory.name.toLowerCase()} alert${topAlertCategory.count === 1 ? '' : 's'} were recorded.`,
    });
  }

  return risks.slice(0, 3);
}

function buildRecommendedActions(
  input: ReportTemplateBuildInput,
  topAlertCategory: ReportTemplateNamedCount | undefined,
  cameraHealthBreakdown: ReportTemplateCameraHealthBreakdown,
): ReportTemplateAction[] {
  const actions: ReportTemplateAction[] = [];

  if (input.analytics.anomalies.length > 0) {
    actions.push({
      action: 'Investigate the priority anomaly',
      owner: 'Security',
      priority: 'High',
    });
  }

  if (topAlertCategory) {
    actions.push({
      action: `Review ${topAlertCategory.name.toLowerCase()} alerts`,
      owner: 'Operations',
      priority: input.alerts.byCategory.find(entry => operatorTerm(entry.category, input.meta.locale) === topAlertCategory.name)?.category === 'suspicious' ? 'High' : 'Medium',
    });
  }

  if (cameraHealthBreakdown.offline > 0) {
    actions.push({
      action: 'Restore offline cameras and confirm heartbeats',
      owner: 'Infrastructure',
      priority: 'High',
    });
  }

  return actions.slice(0, 3);
}

function buildTrafficInsight(
  input: ReportTemplateBuildInput,
  topEntryLocation: ReportTopEntryLocation | undefined,
) {
  const peakHour = normalizeText(input.analytics.footfall.peakHour);
  const totalIn = input.analytics.footfall.totalIn ?? 0;

  if (!topEntryLocation && totalIn === 0) {
    return 'No sampled pre-cutover crossing history was available for this reporting window.';
  }

  if (topEntryLocation && peakHour) {
    return `Sampled pre-cutover crossing history places the most recorded activity at ${topEntryLocation.name} around ${peakHour}, with ${totalIn} recorded entries. These values can undercount and are not auditable totals.`;
  }

  if (topEntryLocation) {
    return `Sampled pre-cutover crossing history places the most recorded activity at ${topEntryLocation.name}, with ${totalIn} recorded entries in the window. These values can undercount and are not auditable totals.`;
  }

  if (peakHour) {
    return `Sampled pre-cutover crossing history places the highest recorded activity around ${peakHour}, with ${totalIn} recorded entries in the window. These values can undercount and are not auditable totals.`;
  }

  return `Sampled pre-cutover crossing history contains ${totalIn} recorded entries in the window. This value can undercount and is not an auditable total.`;
}

function buildOccupancyInsight(input: ReportTemplateBuildInput) {
  const mallPeopleEstimate = input.kpis.mallPeopleEstimate;
  const peakOccupancy = input.kpis.peakOccupancy;
  const averageSampledAreaCount = input.kpis.totalOccupancy;

  if (mallPeopleEstimate !== undefined) {
    return `Mall people estimate is ${mallPeopleEstimate}. It is derived from the opening people count plus reporting-day entries minus reporting-day exits, and is separate from direct area counts.`;
  }

  if (peakOccupancy === undefined && averageSampledAreaCount === undefined) {
    return 'No usable occupancy data was recorded in this reporting window.';
  }

  if (peakOccupancy !== undefined && averageSampledAreaCount !== undefined) {
    return `Peak recorded area count reached ${peakOccupancy}, while the average sampled area count was ${averageSampledAreaCount}.`;
  }

  if (peakOccupancy !== undefined) {
    return `Peak recorded area count reached ${peakOccupancy} in the reporting window.`;
  }

  return `Average sampled area count was ${averageSampledAreaCount} in the reporting window.`;
}

function buildInfrastructureNarrative(
  input: ReportTemplateBuildInput,
  cameraHealthBreakdown: ReportTemplateCameraHealthBreakdown,
) {
  const total = input.kpis.cameraTotal ?? cameraHealthBreakdown.offline;
  const health = input.kpis.cameraHealth;
  const offlineCount = cameraHealthBreakdown.offline;

  if (total === 0 && health === undefined && offlineCount === 0) {
    return 'No camera health data was available for this report window.';
  }

  if (offlineCount > 0) {
    const suffix = offlineCount === 1 ? 'camera was offline' : 'cameras were offline';
    const healthText =
      health !== undefined ? ` Availability closed at ${health}% across ${total} cameras.` : '';
    return `${offlineCount} ${suffix} at report end.${healthText}`;
  }

  if (health !== undefined) {
    return `All cameras remained online. Availability closed at ${health}% across ${total} cameras.`;
  }

  return `Camera availability was tracked across ${total} cameras during the report window.`;
}

function buildZonePerformanceRows(
  input: ReportTemplateBuildInput,
): ReportTemplateZonePerformanceRow[] {
  const hotMap = new Map(
    (input.analytics.hotColdZones?.hot ?? []).map(
      (entry) => [normalizeKey(entry.name), entry] as const,
    ),
  );
  const coldMap = new Map(
    (input.analytics.hotColdZones?.cold ?? []).map(
      (entry) => [normalizeKey(entry.name), entry] as const,
    ),
  );

  return input.analytics.perimeters
    .map((entry) => {
      const zoneKey = normalizeKey(entry.zone);
      const zoneName = displayResourceName(entry.zone, 'zone', input.meta.locale);
      const hot = hotMap.get(zoneKey);
      const cold = coldMap.get(zoneKey);
      const flow = Math.max(
        0,
        Math.round(entry.windowFlow ?? entry.avgOccupancy ?? entry.maxOccupancy ?? 0),
      );
      const status = resolveZoneStatus(entry, Boolean(hot), Boolean(cold));
      const peakPeriod = normalizeText(hot?.peakPeriod ?? cold?.peakPeriod);
      const insight = resolveZoneInsight(zoneName, entry, hot, cold);

      return {
        name: zoneName,
        status,
        flow,
        ...(peakPeriod ? { peakPeriod } : {}),
        insight,
      };
    })
    .sort((left, right) => {
      return (
        right.flow - left.flow ||
        left.name.localeCompare(right.name, 'en-US', {
          numeric: true,
          sensitivity: 'base',
        })
      );
    });
}

function resolveZoneStatus(perimeter: ReportPerimeterAnalytics, isHot: boolean, isCold: boolean) {
  if (isHot) {
    return 'Hot';
  }
  if (isCold) {
    return 'Cold';
  }
  if (perimeter.utilizationPct !== undefined) {
    if (perimeter.utilizationPct >= 75) {
      return 'Busy';
    }
    if (perimeter.utilizationPct <= 25) {
      return 'Quiet';
    }
  }
  return 'Stable';
}

function resolveZoneInsight(
  zoneName: string,
  perimeter: ReportPerimeterAnalytics,
  hot: ReportZoneFlowEntry | undefined,
  cold: ReportZoneFlowEntry | undefined,
) {
  if (hot) {
    return `Sampled legacy activity is highest at ${zoneName}. It can undercount and is not auditable.`;
  }
  if (cold) {
    return `Sampled legacy activity is lower at ${zoneName}. It can undercount and is not auditable.`;
  }
  if (perimeter.utilizationPct !== undefined) {
    return `Sampled area utilization closed at ${Math.round(perimeter.utilizationPct)}%; it is not an auditable crossing total.`;
  }
  return `Only sampled legacy activity is available for ${zoneName}; it is not an auditable crossing total.`;
}

function hasSampledCrossingHistory(analytics: ReportAnalytics) {
  return (
    analytics.hourlyFootfall.length > 0 ||
    analytics.footfall.entries.length > 0 ||
    analytics.footfall.totalIn !== undefined ||
    analytics.footfall.totalOut !== undefined ||
    analytics.footfall.netTally !== undefined
  );
}

function normalizeFootfallEntry(entry: ReportFootfallEntry): ReportFootfallEntry {
  return {
    ...entry,
    totalFlow: entry.totalFlow ?? entry.totalIn + entry.totalOut,
  };
}

function normalizePerimeterEntry(entry: ReportPerimeterAnalytics): ReportPerimeterAnalytics {
  return {
    ...entry,
    windowFlow: entry.windowFlow ?? Math.round(entry.avgOccupancy),
    sampleCount: entry.sampleCount ?? 0,
  };
}

function normalizeConversionFunnelEntry(entry: ReportConversionFunnel): ReportConversionFunnel {
  return { ...entry };
}

function normalizeZoneFlowEntry(entry: ReportZoneFlowEntry): ReportZoneFlowEntry {
  return { ...entry };
}

function resolveAlertTone(alertTotals: ReportTemplateAlertTotals): ReportTemplateTone {
  if (alertTotals.suspicious > 0) {
    return 'bad';
  }
  if (alertTotals.operational > 0 || alertTotals.unclassified > 0) {
    return 'warn';
  }
  return 'good';
}

function hasKpiSignal(kpis: ReportKpis) {
  return (
    kpis.mallPeopleEstimate !== undefined ||
    kpis.totalOccupancy !== undefined ||
    kpis.peakOccupancy !== undefined ||
    kpis.peakTime !== undefined ||
    kpis.cameraHealth !== undefined ||
    kpis.cameraTotal !== undefined ||
    kpis.cameraOffline !== undefined ||
    kpis.totalEntries !== undefined ||
    kpis.floorsMonitored !== undefined ||
    kpis.activeZones !== undefined
  );
}

function hasText(value: string | undefined) {
  return Boolean(normalizeText(value));
}

function normalizeText(value: unknown) {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized || undefined;
}

function normalizeKey(value: unknown) {
  const normalized = normalizeText(value);
  return normalized ? normalized.toLowerCase() : '';
}

function normalizeFirst<T>(items: ReadonlyArray<T>) {
  return items[0];
}
