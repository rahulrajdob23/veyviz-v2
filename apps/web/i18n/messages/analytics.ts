export type AnalyticsLocale = 'en' | 'ar';

const ENGLISH_ANALYTICS_COPY = {
  common: {
    unavailable: 'Unavailable',
    available: 'Available',
    live: 'Current',
    stale: 'Unavailable · stale reading',
    noData: 'No data available yet.',
    minutesShort: 'min',
    perHour: '/hr',
  },
  page: {
    title: 'Analytics Command Center',
    refresh: 'Refresh',
    live: 'LIVE',
    reconnecting: 'RECONNECTING',
  },
  measurementTrust: {
    sampledLabel: 'Sampled history · not auditable',
    sampledNotice:
      'Older crossing and dwell views use sampled history. They may undercount and cannot be audited as exact totals. Direct area readings and values marked “Verified reporting day” use their own confirmed sources.',
    exactDayLabel: 'Verified reporting day',
    exactDayNotice: 'This boundary uses its confirmed reporting-day total.',
    rateUnavailable: 'Unavailable because lifetime samples cannot prove an hourly rate.',
  },
  directReadings: {
    title: 'Direct area readings',
    availableOfConfigured: '{available} of {configured} current',
    storesUnavailable: 'Stores: Unavailable',
    commonAreasUnavailable: 'Common areas: Unavailable',
    coverage: 'Current readings, never a sum across areas',
    stores: 'Stores: {available}/{configured}',
    commonAreas: 'Common areas: {available}/{configured}',
  },
  queue: {
    eyebrow: 'AI queue rules',
    description:
      'Queue incidents are grouped by rule and camera. Repeated detections in the same incident count once; detections are shown separately.',
    directReading: 'Direct reading',
    subjects: 'Subjects',
    depth: 'Queue depth',
    unavailableMeasurement: 'Unavailable',
  },
  leaderboards: {
    title: 'Performance leaderboards',
    tabs: {
      conversion: 'Top capture rate',
      flow: 'Top entries',
      direct: 'Top direct readings',
      dwell: 'Top dwell',
    },
    labels: {
      conversion: 'Sampled capture estimate',
      flow: 'Sampled boundary entries',
      direct: 'Direct area reading',
      dwell: 'Sampled stay estimate',
    },
    sampledNotice: 'This ranking uses sampled crossing history and cannot be audited as exact.',
    directNotice:
      'These are separate current area readings. They are ranked, never added together.',
    empty: 'No data available yet.',
  },
  hotCold: {
    title: 'Area exploration',
    hot: 'Largely explored (sampled)',
    cold: 'Less explored (sampled)',
    sampledTraffic: 'Sampled boundary entries',
    peakDay: 'Sampled peak day',
    peakMonth: 'Sampled peak month',
    insight:
      'This comparison uses sampled boundary history. It may undercount and is not an auditable total.',
  },
  directory: {
    title: 'Granular directory analytics',
    description:
      'Direct area readings are current. Crossing and dwell figures are sampled unless marked as a verified reporting-day total.',
    tabs: {
      cameras: 'Cameras',
      stores: 'Stores',
      passages: 'Boundary lines',
      perimeters: 'Areas',
    },
    storeName: 'Store name',
    storeEntries: 'Sampled store entries',
    directReading: 'Direct reading',
    estimatedDwell: 'Sampled dwell estimate',
    boundaryName: 'Boundary line',
    entries: 'Entries',
    exits: 'Exits',
    sampledEntries: 'Sampled entries',
    sampledExits: 'Sampled exits',
    reportingDayEntries: 'Reporting-day entries',
    reportingDayExits: 'Reporting-day exits',
    entriesPerHour: 'Entries per hour',
    peakInstance: 'Sampled peak entry hour',
    areaName: 'Area name',
    type: 'Type',
    areaDwell: 'Sampled area dwell estimate',
    action: 'Action',
    analyze: 'Analyze',
    commonArea: 'Common area',
    noStores: 'No store data available.',
    noPassages: 'No boundary-line data available.',
    noAreas: 'No area readings available.',
  },
  drilldown: {
    badge: 'Granular entity analytics',
    totalEntries: 'Sampled observed entries ({range})',
    peakDirectReading: 'Peak direct reading ({range})',
    trendTitle: 'Boundary crossings and direct readings',
    patternTitle: 'Average direct reading by hour',
    sharedCamera: 'Camera measurements',
    accessDenied: 'You are not allowed to open detailed history for this item.',
    sampledNotice:
      'Crossing history in this panel is sampled, may undercount, and cannot be audited as an exact total.',
    ranges: { Day: 'Day', Week: 'Week', Month: 'Month' },
  },
  charts: {
    unavailable: 'Unavailable',
    value: 'Value',
    entries: 'Sampled entries',
    exits: 'Sampled exits',
    directReading: 'Direct reading',
    peakDirectReading: 'Peak direct reading',
    averageDirectReading: 'Average direct reading',
    passageEntries: 'Sampled passage entries',
    storeEntries: 'Sampled store entries',
    captureRate: 'Sampled capture estimate',
  },
  camera: {
    overview: 'Camera measurements',
    overviewDescription:
      'Each configured boundary reports entries and exits. Each configured area reports its own direct reading.',
    configuration: 'Configuration',
    areas: 'Areas',
    boundaryLines: 'Boundary lines',
    boundaryCrossings: 'Boundary crossings',
    entries: 'entries',
    exits: 'exits',
    inbound: 'inbound',
    outbound: 'outbound',
    balanced: 'balanced',
    unavailable: 'Unavailable',
    sampledCrossings: 'Sampled history · may undercount · cannot be audited as an exact total',
    exactCrossings: 'Verified reporting-day total',
    noCrossings: 'No crossings in this measurement',
    directAreaReadings: 'Direct area readings',
    alertsByHour: 'Alerts by hour',
    noAlerts: 'No alert events were returned for this window',
    alerts: 'alerts',
    close: 'Close camera measurements',
    failedToLoad: 'Camera measurements failed to load',
    categories: {
      mallEntry: 'Mall entry',
      floorEntry: 'Floor entry',
      store: 'Store',
      passage: 'Passage',
      commonArea: 'Common area',
    },
  },
} as const;

type WidenCopy<T> = {
  readonly [K in keyof T]: T[K] extends string ? string : WidenCopy<T[K]>;
};

export type AnalyticsCopy = WidenCopy<typeof ENGLISH_ANALYTICS_COPY>;

export const ANALYTICS_MESSAGES: Readonly<Record<AnalyticsLocale, AnalyticsCopy>> = {
  en: ENGLISH_ANALYTICS_COPY,
  ar: {
    common: {
      unavailable: 'غير متاح',
      available: 'متاح',
      live: 'حالي',
      stale: 'غير متاح · قراءة قديمة',
      noData: 'لا توجد بيانات متاحة حتى الآن.',
      minutesShort: 'دقيقة',
      perHour: '/ساعة',
    },
    page: {
      title: 'مركز تحليلات العمليات',
      refresh: 'تحديث',
      live: 'مباشر',
      reconnecting: 'جارٍ إعادة الاتصال',
    },
    measurementTrust: {
      sampledLabel: 'سجل بالعينة · غير قابل للتدقيق',
      sampledNotice:
        'تستخدم عروض العبور والبقاء القديمة سجلاً بالعينة. قد يكون العدد أقل من الواقع ولا يمكن تدقيقه كإجمالي دقيق. تستخدم قراءات المناطق المباشرة والقيم المعلّمة «يوم تقارير موثّق» مصادرها المؤكدة.',
      exactDayLabel: 'يوم تقارير موثّق',
      exactDayNotice: 'يستخدم هذا الحد إجمالي يوم التقارير المؤكد له.',
      rateUnavailable: 'غير متاح لأن عينات المدة الكاملة لا تثبت معدلاً بالساعة.',
    },
    directReadings: {
      title: 'قراءات المناطق المباشرة',
      availableOfConfigured: '{available} من {configured} قراءات حالية',
      storesUnavailable: 'المتاجر: غير متاح',
      commonAreasUnavailable: 'المناطق المشتركة: غير متاح',
      coverage: 'قراءات حالية منفصلة، وليست مجموعاً بين المناطق',
      stores: 'المتاجر: {available}/{configured}',
      commonAreas: 'المناطق المشتركة: {available}/{configured}',
    },
    queue: {
      eyebrow: 'قواعد طوابير الذكاء الاصطناعي',
      description:
        'تُجمع حوادث الطابور حسب القاعدة والكاميرا. تُحسب الاكتشافات المتكررة في الحادث نفسه مرة واحدة، ويظهر عدد الاكتشافات بشكل منفصل.',
      directReading: 'القراءة المباشرة',
      subjects: 'الأشخاص المرصودون',
      depth: 'عمق الطابور',
      unavailableMeasurement: 'غير متاح',
    },
    leaderboards: {
      title: 'لوحات ترتيب الأداء',
      tabs: {
        conversion: 'أعلى معدل جذب',
        flow: 'أعلى عدد دخول',
        direct: 'أعلى القراءات المباشرة',
        dwell: 'أطول مدة بقاء',
      },
      labels: {
        conversion: 'تقدير جذب بالعينة',
        flow: 'دخول الحدود بالعينة',
        direct: 'قراءة منطقة مباشرة',
        dwell: 'تقدير بقاء بالعينة',
      },
      sampledNotice: 'يستخدم هذا الترتيب سجل عبور بالعينة ولا يمكن تدقيقه كعدد دقيق.',
      directNotice: 'هذه قراءات حالية منفصلة للمناطق. يجري ترتيبها ولا يتم جمعها معاً.',
      empty: 'لا توجد بيانات متاحة حتى الآن.',
    },
    hotCold: {
      title: 'استكشاف المناطق',
      hot: 'أكثر استكشافاً (بالعينة)',
      cold: 'أقل استكشافاً (بالعينة)',
      sampledTraffic: 'دخول الحدود بالعينة',
      peakDay: 'يوم الذروة بالعينة',
      peakMonth: 'شهر الذروة بالعينة',
      insight:
        'تستخدم هذه المقارنة سجل الحدود بالعينة. قد يكون العدد أقل من الواقع وليست إجمالياً قابلاً للتدقيق.',
    },
    directory: {
      title: 'دليل التحليلات التفصيلي',
      description:
        'قراءات المناطق حالية. أرقام العبور والبقاء مأخوذة بالعينة ما لم تُعلّم كإجمالي موثّق ليوم التقارير.',
      tabs: {
        cameras: 'الكاميرات',
        stores: 'المتاجر',
        passages: 'خطوط العبور',
        perimeters: 'المناطق',
      },
      storeName: 'اسم المتجر',
      storeEntries: 'دخول المتجر بالعينة',
      directReading: 'القراءة المباشرة',
      estimatedDwell: 'تقدير البقاء بالعينة',
      boundaryName: 'خط العبور',
      entries: 'الدخول',
      exits: 'الخروج',
      sampledEntries: 'دخول بالعينة',
      sampledExits: 'خروج بالعينة',
      reportingDayEntries: 'دخول يوم التقارير',
      reportingDayExits: 'خروج يوم التقارير',
      entriesPerHour: 'الدخول في الساعة',
      peakInstance: 'ساعة ذروة الدخول بالعينة',
      areaName: 'اسم المنطقة',
      type: 'النوع',
      areaDwell: 'تقدير بقاء المنطقة بالعينة',
      action: 'الإجراء',
      analyze: 'تحليل',
      commonArea: 'منطقة مشتركة',
      noStores: 'لا تتوفر بيانات للمتاجر.',
      noPassages: 'لا تتوفر بيانات لخطوط العبور.',
      noAreas: 'لا تتوفر قراءات للمناطق.',
    },
    drilldown: {
      badge: 'تحليلات تفصيلية للعنصر',
      totalEntries: 'الدخول المرصود بالعينة ({range})',
      peakDirectReading: 'أعلى قراءة مباشرة ({range})',
      trendTitle: 'عمليات عبور الحدود والقراءات المباشرة',
      patternTitle: 'متوسط القراءة المباشرة حسب الساعة',
      sharedCamera: 'قياسات الكاميرا',
      accessDenied: 'لا تملك صلاحية فتح السجل التفصيلي لهذا العنصر.',
      sampledNotice:
        'سجل العبور في هذه اللوحة مأخوذ بالعينة، وقد يكون أقل من الواقع، ولا يمكن تدقيقه كإجمالي دقيق.',
      ranges: { Day: 'يوم', Week: 'أسبوع', Month: 'شهر' },
    },
    charts: {
      unavailable: 'غير متاح',
      value: 'القيمة',
      entries: 'دخول بالعينة',
      exits: 'خروج بالعينة',
      directReading: 'القراءة المباشرة',
      peakDirectReading: 'أعلى قراءة مباشرة',
      averageDirectReading: 'متوسط القراءة المباشرة',
      passageEntries: 'دخول الممر بالعينة',
      storeEntries: 'دخول المتجر بالعينة',
      captureRate: 'تقدير الجذب بالعينة',
    },
    camera: {
      overview: 'قياسات الكاميرا',
      overviewDescription:
        'يعرض كل خط عبور عمليات الدخول والخروج، وتعرض كل منطقة قراءتها المباشرة المستقلة.',
      configuration: 'الإعداد',
      areas: 'المناطق',
      boundaryLines: 'خطوط العبور',
      boundaryCrossings: 'عمليات عبور الحدود',
      entries: 'دخول',
      exits: 'خروج',
      inbound: 'اتجاه الدخول',
      outbound: 'اتجاه الخروج',
      balanced: 'متوازن',
      unavailable: 'غير متاح',
      sampledCrossings: 'سجل بالعينة · قد يكون أقل من الواقع · لا يمكن تدقيقه كإجمالي دقيق',
      exactCrossings: 'إجمالي موثّق ليوم التقارير',
      noCrossings: 'لا توجد عمليات عبور في هذا القياس',
      directAreaReadings: 'قراءات المناطق المباشرة',
      alertsByHour: 'التنبيهات حسب الساعة',
      noAlerts: 'لم تُرجع هذه الفترة أي أحداث تنبيه',
      alerts: 'تنبيهات',
      close: 'إغلاق قياسات الكاميرا',
      failedToLoad: 'تعذر تحميل قياسات الكاميرا',
      categories: {
        mallEntry: 'مدخل المركز',
        floorEntry: 'مدخل الطابق',
        store: 'متجر',
        passage: 'ممر',
        commonArea: 'منطقة مشتركة',
      },
    },
  },
};

export function resolveAnalyticsLocale(locale: string): AnalyticsLocale {
  return locale.toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

export function getAnalyticsCopy(locale: string): AnalyticsCopy {
  return ANALYTICS_MESSAGES[resolveAnalyticsLocale(locale)];
}

export function interpolateAnalyticsCopy(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
  );
}

export function formatAnalyticsValue(value: unknown, locale: string): string {
  const numeric = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(numeric) || numeric < 0) {
    return getAnalyticsCopy(locale).common.unavailable;
  }
  const resolvedLocale = resolveAnalyticsLocale(locale);
  return new Intl.NumberFormat(resolvedLocale === 'ar' ? 'ar-u-nu-arab' : 'en').format(numeric);
}

export function formatAnalyticsCoverage(
  available: unknown,
  configured: unknown,
  locale: string,
  template: string,
  unavailableTemplate = getAnalyticsCopy(locale).common.unavailable,
): string {
  const availableNumber = typeof available === 'number' ? available : Number.NaN;
  const configuredNumber = typeof configured === 'number' ? configured : Number.NaN;
  if (
    !Number.isFinite(availableNumber) ||
    availableNumber < 0 ||
    !Number.isFinite(configuredNumber) ||
    configuredNumber < 0
  ) {
    return unavailableTemplate;
  }

  return interpolateAnalyticsCopy(template, {
    available: formatAnalyticsValue(availableNumber, locale),
    configured: formatAnalyticsValue(configuredNumber, locale),
  });
}
