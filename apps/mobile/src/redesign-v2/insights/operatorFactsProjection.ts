import { insightsT, type InsightsTranslator } from './insightsTranslation';
import type {
  MobileOperatorFact,
  MobileOperatorSiteFactSnapshot,
} from '../../services/veyvizPorts';

export type InsightsLanguage = 'en' | 'ar';

export type InsightsPeopleCopy = {
  peopleCounts: string;
  peopleInsideNow: string;
  mallPeopleEstimate: string;
  directCameraReading: string;
  openingBalanceMethod: string;
  latestMovement: string;
  reportingDay: string;
  entered: string;
  exited: string;
  good: string;
  stale: string;
  incomplete: string;
  unavailable: string;
  observed: string;
  observedUnknown: string;
  dataMissing: string;
  reportingTimeUnavailable: string;
  dayStarts: string;
  loading: string;
  denied: string;
  loadFailed: string;
  unavailableHere: string;
  signInAgain: string;
  offline: string;
  staleData: string;
  noFacts: string;
  setupIncomplete: string;
  exteriorSetupMissing: string;
  completeExteriorSetup: string;
  confirmExteriorCoverage: string;
  addOpeningCount: string;
  saveReportingTime: string;
};

export function insightsPeopleCopy(language: InsightsLanguage, tx: InsightsTranslator = insightsT): InsightsPeopleCopy {
  return {
    peopleCounts: tx('people.peopleCounts', { lng: language }),
    peopleInsideNow: tx('people.peopleInsideNow', { lng: language }),
    mallPeopleEstimate: tx('people.mallPeopleEstimate', { lng: language }),
    directCameraReading: tx('people.directCameraReading', { lng: language }),
    openingBalanceMethod: tx('people.openingBalanceMethod', { lng: language }),
    latestMovement: tx('people.latestMovement', { lng: language }),
    reportingDay: tx('people.reportingDay', { lng: language }),
    entered: tx('people.entered', { lng: language }),
    exited: tx('people.exited', { lng: language }),
    good: tx('people.good', { lng: language }),
    stale: tx('people.stale', { lng: language }),
    incomplete: tx('people.incomplete', { lng: language }),
    unavailable: tx('people.unavailable', { lng: language }),
    observed: tx('people.observed', { lng: language }),
    observedUnknown: tx('people.observedUnknown', { lng: language }),
    dataMissing: tx('people.dataMissing', { lng: language }),
    reportingTimeUnavailable: tx('people.reportingTimeUnavailable', { lng: language }),
    dayStarts: tx('people.dayStarts', { lng: language }),
    loading: tx('people.loading', { lng: language }),
    denied: tx('people.denied', { lng: language }),
    loadFailed: tx('people.loadFailed', { lng: language }),
    unavailableHere: tx('people.unavailableHere', { lng: language }),
    signInAgain: tx('people.signInAgain', { lng: language }),
    offline: tx('people.offline', { lng: language }),
    staleData: tx('people.staleData', { lng: language }),
    noFacts: tx('people.noFacts', { lng: language }),
    setupIncomplete: tx('people.setupIncomplete', { lng: language }),
    exteriorSetupMissing: tx('people.exteriorSetupMissing', { lng: language }),
    completeExteriorSetup: tx('people.completeExteriorSetup', { lng: language }),
    confirmExteriorCoverage: tx('people.confirmExteriorCoverage', { lng: language }),
    addOpeningCount: tx('people.addOpeningCount', { lng: language }),
    saveReportingTime: tx('people.saveReportingTime', { lng: language }),
  };
}

export type ProjectedFactQuality = {
  label: string;
  tone: 'healthy' | 'warning' | 'neutral';
};

export type ProjectedAreaPeopleCount = {
  id: string;
  label: string;
  value: string;
  available: boolean;
  metricLabel: string;
  methodLabel: string;
  quality: ProjectedFactQuality;
  observedLabel: string;
  limitation: string | null;
};

export type ProjectedCrossingValue = {
  value: string;
  available: boolean;
  label: string;
};

export type ProjectedBoundaryPeopleCount = {
  id: string;
  label: string;
  quality: ProjectedFactQuality;
  estimate: {
    value: string;
    available: boolean;
    metricLabel: string;
    methodLabel: string;
    quality: ProjectedFactQuality;
    observedLabel: string;
    limitation: string | null;
    setupNotice: string | null;
  };
  latestEntries: ProjectedCrossingValue;
  latestExits: ProjectedCrossingValue;
  dayEntries: ProjectedCrossingValue;
  dayExits: ProjectedCrossingValue;
};

export type ProjectedMissingSiteEstimate = {
  id: string;
  label: string;
  value: string;
  available: false;
  metricLabel: string;
  methodLabel: string;
  quality: ProjectedFactQuality;
  limitation: string;
  setupNotice: string;
};

export type ProjectedPeopleCounts = {
  language: InsightsLanguage;
  rtl: boolean;
  copy: InsightsPeopleCopy;
  reportingTime: string;
  areas: ProjectedAreaPeopleCount[];
  boundaries: ProjectedBoundaryPeopleCount[];
  missingSiteEstimate: ProjectedMissingSiteEstimate | null;
};

export function projectOperatorFacts(
  snapshot: MobileOperatorSiteFactSnapshot,
  language: InsightsLanguage,
  tx: InsightsTranslator = insightsT,
): ProjectedPeopleCounts {
  const copy = insightsPeopleCopy(language, tx);
  return {
    language,
    rtl: language === 'ar',
    copy,
    reportingTime:
      snapshot.reportingTime.status === 'available'
        ? tx('people.reportingTime', { lng: language, timezone: language === 'ar' ? `\u2066${snapshot.reportingTime.ianaTimezone}\u2069` : snapshot.reportingTime.ianaTimezone, time: reportingClock(snapshot.reportingTime.businessDayStartsAt, language) })
        : copy.reportingTimeUnavailable,
    areas: snapshot.areas.map((fact) => ({
      id: fact.scope.id,
      label: fact.scope.label,
      value: factValue(fact, language, copy),
      available: fact.status === 'available',
      metricLabel: copy.peopleInsideNow,
      methodLabel: copy.directCameraReading,
      quality: qualityLabel(fact, copy),
      observedLabel: observedLabel(fact, language, copy),
      limitation: fact.status === 'unavailable' ? unavailableReason(fact, copy) : null,
    })),
    missingSiteEstimate:
      !snapshot.boundaries.some(boundary => ['mall', 'site'].includes(boundary.mallOccupancyEstimate.scope.kind))
        ? {
            id: snapshot.siteId,
            label: snapshot.siteLabel,
            value: copy.unavailable,
            available: false,
            metricLabel: copy.mallPeopleEstimate,
            methodLabel: copy.openingBalanceMethod,
            quality: { label: copy.unavailable, tone: 'neutral' },
            limitation: copy.exteriorSetupMissing,
            setupNotice: copy.completeExteriorSetup,
          }
        : null,
    boundaries: snapshot.boundaries.map((boundary) => {
      const estimate = boundary.mallOccupancyEstimate;
      const boundaryFacts = [
        boundary.latestActivity.entries,
        boundary.latestActivity.exits,
        boundary.businessDayTotals.entries,
        boundary.businessDayTotals.exits,
        estimate,
      ];
      return {
        id: boundary.boundarySetId,
        label: boundary.label,
        quality: aggregateBoundaryQuality(boundaryFacts, copy),
        estimate: {
          value: factValue(estimate, language, copy),
          available: estimate.status === 'available',
          metricLabel: ['floor', 'named_area'].includes(estimate.scope.kind)
            ? tx('people.occupancyEstimate', { lng: language })
            : copy.mallPeopleEstimate,
          methodLabel: copy.openingBalanceMethod,
          quality: qualityLabel(estimate, copy),
          observedLabel: observedLabel(estimate, language, copy),
          limitation: estimate.status === 'unavailable' ? unavailableReason(estimate, copy) : null,
          setupNotice: estimateSetupNotice(estimate, copy),
        },
        latestEntries: crossingValue(boundary.latestActivity.entries, copy.entered, language, copy),
        latestExits: crossingValue(boundary.latestActivity.exits, copy.exited, language, copy),
        dayEntries: crossingValue(boundary.businessDayTotals.entries, copy.entered, language, copy),
        dayExits: crossingValue(boundary.businessDayTotals.exits, copy.exited, language, copy),
      };
    }),
  };
}

function estimateSetupNotice(fact: MobileOperatorFact, copy: InsightsPeopleCopy): string | null {
  if (fact.status !== 'unavailable') return null;
  switch (fact.reason) {
    case 'exterior_configuration_missing':
      return copy.completeExteriorSetup;
    case 'exterior_coverage_unconfirmed':
    case 'exterior_overlap_unconfirmed':
      return copy.confirmExteriorCoverage;
    case 'opening_baseline_missing':
      return copy.addOpeningCount;
    case 'site_time_policy_missing':
      return copy.saveReportingTime;
    default:
      return null;
  }
}

function aggregateBoundaryQuality(
  facts: MobileOperatorFact[],
  copy: InsightsPeopleCopy,
): ProjectedFactQuality {
  if (facts.some((fact) => fact.status === 'unavailable' || fact.quality.state === 'unknown')) {
    return { label: copy.unavailable, tone: 'neutral' };
  }
  if (facts.some((fact) => fact.quality.state === 'incomplete')) {
    return { label: copy.incomplete, tone: 'warning' };
  }
  if (facts.some((fact) => fact.quality.state === 'stale')) {
    return { label: copy.stale, tone: 'warning' };
  }
  return { label: copy.good, tone: 'healthy' };
}

function factValue(
  fact: MobileOperatorFact,
  language: InsightsLanguage,
  copy: InsightsPeopleCopy,
): string {
  return fact.status === 'available' && fact.value !== null
    ? formatOperatorCount(fact.value, language)
    : copy.unavailable;
}

function crossingValue(
  fact: MobileOperatorFact,
  label: string,
  language: InsightsLanguage,
  copy: InsightsPeopleCopy,
): ProjectedCrossingValue {
  return {
    value: factValue(fact, language, copy),
    available: fact.status === 'available',
    label,
  };
}

function qualityLabel(fact: MobileOperatorFact, copy: InsightsPeopleCopy): ProjectedFactQuality {
  switch (fact.quality.state) {
    case 'good':
      return { label: copy.good, tone: 'healthy' };
    case 'stale':
      return { label: copy.stale, tone: 'warning' };
    case 'incomplete':
      return { label: copy.incomplete, tone: 'warning' };
    default:
      return { label: copy.unavailable, tone: 'neutral' };
  }
}

function unavailableReason(fact: MobileOperatorFact, copy: InsightsPeopleCopy): string {
  if (fact.reason === 'exterior_configuration_missing') return copy.exteriorSetupMissing;
  if (fact.quality.state === 'stale') return copy.stale;
  if (fact.quality.state === 'incomplete') return copy.incomplete;
  return copy.dataMissing;
}

function observedLabel(
  fact: MobileOperatorFact,
  language: InsightsLanguage,
  copy: InsightsPeopleCopy,
): string {
  if (!fact.observedAt || !fact.timezone) return copy.observedUnknown;
  const timestamp = Date.parse(fact.observedAt);
  if (!Number.isFinite(timestamp)) return copy.observedUnknown;
  try {
    const locale = language === 'ar' ? 'ar-u-nu-arab' : 'en-GB';
    const time = new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: fact.timezone,
    }).format(timestamp);
    return `${copy.observed} ${time}`;
  } catch {
    return copy.observedUnknown;
  }
}

export function formatOperatorCount(value: number, language: InsightsLanguage): string {
  return new Intl.NumberFormat(language === 'ar' ? 'ar-u-nu-arab' : 'en-US', {
    maximumFractionDigits: 0,
    useGrouping: true,
  }).format(value);
}

function reportingClock(clock: string, language: InsightsLanguage): string {
  const match = /^(\d{2}):(\d{2})$/.exec(clock);
  if (!match || language === 'en') return clock;
  return new Intl.DateTimeFormat('ar-u-nu-arab', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' })
    .format(Date.UTC(2000, 0, 1, Number(match[1]), Number(match[2])));
}
