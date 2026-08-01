import type { ReportLocaleContext } from '../i18n/report-i18n';
import type { ReportTemplateData, ReportZoneFlowEntry } from './report-contract';

export type ReportPdfData = ReportTemplateData;
export type ZoneFlowEntry = ReportZoneFlowEntry;

export type ReportLocaleInput = ReportLocaleContext & {
  locale?: string;
  preferredLanguage?: string;
  language?: string;
};

const EMPTY_VALUE = '-';

export const REPORT_PDF_BRAND = {
  dark: '#0a0f1e',
  accent: '#00c9a7',
  surface: '#f8fafb',
  text: '#0f172a',
  muted: '#64748b',
  white: '#ffffff',
  red: '#ef4444',
  amber: '#f59e0b',
  blue: '#3b82f6',
  purple: '#8b5cf6',
  green: '#22c55e',
} as const;

type StringLike = string | undefined | null;

function compareText(left: StringLike, right: StringLike) {
  return (left ?? '').localeCompare(right ?? '', 'en-US', {
    numeric: true,
    sensitivity: 'base',
  });
}

function compareNumberDesc(left: number | undefined, right: number | undefined) {
  return (right ?? Number.NEGATIVE_INFINITY) - (left ?? Number.NEGATIVE_INFINITY);
}

function compareNumberAsc(left: number | undefined, right: number | undefined) {
  return (left ?? Number.POSITIVE_INFINITY) - (right ?? Number.POSITIVE_INFINITY);
}

function stableSort<T>(items: readonly T[], compare: (left: T, right: T) => number) {
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => {
      const result = compare(left.item, right.item);
      return result !== 0 ? result : left.index - right.index;
    })
    .map(({ item }) => item);
}

export function getReportPdfFilename(reportId: string) {
  return `Veyviz_Report_${reportId}.pdf`;
}

export function formatReportNumber(value?: number | null, fallback = EMPTY_VALUE, locale = 'en') {
  if (value === undefined || value === null || Number.isNaN(value)) {
    return fallback;
  }

  return value.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-US');
}

export function formatReportPercent(value?: number, locale = 'en') {
  if (value === undefined || value === null) {
    return EMPTY_VALUE;
  }

  return `${new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-US', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(value)}%`;
}

export function formatReportDate(value?: string, locale = 'en') {
  if (!value) {
    return EMPTY_VALUE;
  }

  try {
    return new Date(value).toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-US', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    return value;
  }
}

function stabilizeZoneFlows(items: readonly ReportZoneFlowEntry[], direction: 'asc' | 'desc') {
  return stableSort(items, (left, right) => {
    const numberCompare =
      direction === 'desc'
        ? compareNumberDesc(left.flow, right.flow)
        : compareNumberAsc(left.flow, right.flow);

    return (
      numberCompare ||
      compareText(left.name, right.name) ||
      compareText(left.peakPeriod, right.peakPeriod) ||
      compareText(left.insight, right.insight)
    );
  });
}

export function stabilizeReportPdfData(data: ReportPdfData): ReportPdfData {
  return {
    ...data,
    timeAnalysis: {
      ...data.timeAnalysis,
      hourly: stableSort(data.timeAnalysis.hourly, (left, right) =>
        compareText(left.time, right.time),
      ),
      segments: [...data.timeAnalysis.segments],
    },
    floorPerformance: stableSort(data.floorPerformance, (left, right) => {
      return (
        compareText(left.floor, right.floor) ||
        compareNumberDesc(left.totalCount, right.totalCount) ||
        compareNumberDesc(left.peakCount, right.peakCount) ||
        compareText(left.topZone, right.topZone)
      );
    }),
    alerts: {
      ...data.alerts,
      byCategory: stableSort(data.alerts.byCategory, (left, right) => {
        return (
          compareNumberDesc(left.count, right.count) || compareText(left.category, right.category)
        );
      }),
      byType: stableSort(data.alerts.byType, (left, right) => {
        return compareNumberDesc(left.count, right.count) || compareText(left.type, right.type);
      }),
      byZone: stableSort(data.alerts.byZone, (left, right) => {
        return (
          compareNumberDesc(left.count, right.count) ||
          compareText(left.floor, right.floor) ||
          compareText(left.zone, right.zone)
        );
      }),
      byFloor: data.alerts.byFloor
        ? stableSort(data.alerts.byFloor, (left, right) => {
            return (
              compareNumberDesc(left.count, right.count) || compareText(left.floor, right.floor)
            );
          })
        : undefined,
    },
    analytics: {
      ...data.analytics,
      footfall: {
        ...data.analytics.footfall,
        entries: stableSort(data.analytics.footfall.entries, (left, right) => {
          return (
            compareText(left.location, right.location) ||
            compareText(left.cameraId, right.cameraId) ||
            compareNumberDesc(left.totalIn, right.totalIn)
          );
        }),
      },
      perimeters: stableSort(data.analytics.perimeters, (left, right) => {
        return (
          compareText(left.zone, right.zone) ||
          compareText(left.cameraId, right.cameraId) ||
          compareNumberDesc(left.maxOccupancy, right.maxOccupancy)
        );
      }),
      hourlyFootfall: [...data.analytics.hourlyFootfall],
      occupancyCurve: [...data.analytics.occupancyCurve],
      anomalies: stableSort(data.analytics.anomalies, (left, right) => {
        return (
          compareText(left.time, right.time) ||
          compareText(left.severity, right.severity) ||
          compareText(left.message, right.message)
        );
      }),
      hotColdZones: data.analytics.hotColdZones
        ? {
            hot: stabilizeZoneFlows(data.analytics.hotColdZones.hot, 'desc'),
            cold: stabilizeZoneFlows(data.analytics.hotColdZones.cold, 'asc'),
          }
        : undefined,
      conversionFunnel: data.analytics.conversionFunnel
        ? stableSort(data.analytics.conversionFunnel, (left, right) => {
            return (
              compareNumberDesc(left.captureRate, right.captureRate) ||
              compareText(left.storeName, right.storeName) ||
              compareText(left.fromPassage, right.fromPassage)
            );
          })
        : undefined,
      leaderboards: data.analytics.leaderboards
        ? {
            byVolume: stableSort(data.analytics.leaderboards.byVolume, (left, right) => {
              return (
                compareNumberDesc(left.entries, right.entries) || compareText(left.name, right.name)
              );
            }),
            byDensity: stableSort(data.analytics.leaderboards.byDensity, (left, right) => {
              return (
                compareNumberDesc(left.count, right.count) || compareText(left.name, right.name)
              );
            }),
            byDwellTime: stableSort(data.analytics.leaderboards.byDwellTime, (left, right) => {
              return (
                compareNumberDesc(left.minutes, right.minutes) || compareText(left.name, right.name)
              );
            }),
          }
        : undefined,
      offlineCameras: data.analytics.offlineCameras
        ? stableSort(data.analytics.offlineCameras, (left, right) => {
            return (
              compareText(left.location, right.location) ||
              compareText(left.cameraId, right.cameraId) ||
              compareText(left.lastHeartbeat, right.lastHeartbeat)
            );
          })
        : undefined,
    },
  };
}
