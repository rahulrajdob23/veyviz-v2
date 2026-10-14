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

const COPY: Record<InsightsLanguage, InsightsPeopleCopy> = {
  en: {
    peopleCounts: 'People counts',
    peopleInsideNow: 'People inside now',
    mallPeopleEstimate: 'Mall people estimate',
    directCameraReading: 'Direct camera reading',
    openingBalanceMethod: 'Opening count + entries − exits',
    latestMovement: 'Latest movement',
    reportingDay: 'Reporting day',
    entered: 'entered',
    exited: 'exited',
    good: 'Good',
    stale: 'Out of date',
    incomplete: 'Some camera data missing',
    unavailable: 'Unavailable',
    observed: 'Observed',
    observedUnknown: 'Observation time unavailable',
    dataMissing: 'Setup or complete camera data is missing',
    reportingTimeUnavailable: 'Reporting time is unavailable',
    dayStarts: 'day starts',
    loading: 'Loading people counts…',
    denied: 'Your account cannot view people counts for this site.',
    loadFailed: 'People counts could not be loaded. Pull down to try again.',
    unavailableHere: 'People counts are not switched on for this site.',
    signInAgain: 'Sign in again to view people counts.',
    offline: 'Reconnect to load current people counts.',
    staleData: 'These saved people counts may be out of date.',
    noFacts: 'No approved people-count areas or entrances are configured for this site.',
    setupIncomplete: 'Setup incomplete',
    exteriorSetupMissing: 'The exterior entrances and exits have not been confirmed.',
    completeExteriorSetup:
      'Add and confirm every exterior entrance and exit before using a whole-site estimate.',
    confirmExteriorCoverage:
      'Confirm that every exterior entrance and exit is covered once before using this estimate.',
    addOpeningCount: 'Add the opening people count and its exact time before using this estimate.',
    saveReportingTime: 'Save the reporting timezone and day start before using this estimate.',
  },
  ar: {
    peopleCounts: 'أعداد الأشخاص',
    peopleInsideNow: 'الأشخاص في الداخل الآن',
    mallPeopleEstimate: 'تقدير عدد الأشخاص في المركز',
    directCameraReading: 'قراءة مباشرة من الكاميرا',
    openingBalanceMethod: 'العدد الافتتاحي + الدخول − الخروج',
    latestMovement: 'آخر حركة',
    reportingDay: 'يوم التقارير',
    entered: 'دخلوا',
    exited: 'خرجوا',
    good: 'جيد',
    stale: 'قديمة',
    incomplete: 'بعض بيانات الكاميرا مفقودة',
    unavailable: 'غير متاح',
    observed: 'تمت المشاهدة',
    observedUnknown: 'وقت المشاهدة غير متاح',
    dataMissing: 'الإعداد أو بيانات الكاميرا الكاملة مفقودة',
    reportingTimeUnavailable: 'وقت التقارير غير متاح',
    dayStarts: 'يبدأ اليوم',
    loading: 'جارٍ تحميل أعداد الأشخاص…',
    denied: 'لا يمكن لهذا الحساب عرض أعداد الأشخاص في هذا الموقع.',
    loadFailed: 'تعذر تحميل أعداد الأشخاص. اسحب للأسفل للمحاولة مرة أخرى.',
    unavailableHere: 'أعداد الأشخاص غير مفعلة لهذا الموقع.',
    signInAgain: 'سجّل الدخول مرة أخرى لعرض أعداد الأشخاص.',
    offline: 'أعد الاتصال لتحميل أعداد الأشخاص الحالية.',
    staleData: 'قد تكون أعداد الأشخاص المحفوظة هذه قديمة.',
    noFacts: 'لا توجد مناطق أو مداخل معتمدة لعد الأشخاص في هذا الموقع.',
    setupIncomplete: 'الإعداد غير مكتمل',
    exteriorSetupMissing: 'لم يتم تأكيد المداخل والمخارج الخارجية.',
    completeExteriorSetup: 'أضف كل مدخل ومخرج خارجي وأكّد إعداده قبل استخدام تقدير الموقع بالكامل.',
    confirmExteriorCoverage: 'أكّد تغطية كل مدخل ومخرج خارجي مرة واحدة قبل استخدام هذا التقدير.',
    addOpeningCount: 'أضف عدد الأشخاص عند الافتتاح ووقته الدقيق قبل استخدام هذا التقدير.',
    saveReportingTime: 'احفظ المنطقة الزمنية للتقارير ووقت بدء اليوم قبل استخدام هذا التقدير.',
  },
};

export function resolveInsightsLanguage(
  locale = Intl.DateTimeFormat().resolvedOptions().locale,
  _isRtl = false,
): InsightsLanguage {
  // Layout direction does not identify a language: Hebrew and Persian are RTL too.
  return /^ar(?:-|$)/i.test(locale.trim()) ? 'ar' : 'en';
}

export function insightsPeopleCopy(language: InsightsLanguage): InsightsPeopleCopy {
  return COPY[language];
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
): ProjectedPeopleCounts {
  const copy = insightsPeopleCopy(language);
  return {
    language,
    rtl: language === 'ar',
    copy,
    reportingTime:
      snapshot.reportingTime.status === 'available'
        ? `${snapshot.reportingTime.ianaTimezone} · ${copy.dayStarts} ${snapshot.reportingTime.businessDayStartsAt}`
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
            ? (language === 'ar' ? 'تقدير الإشغال' : 'Occupancy estimate')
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
