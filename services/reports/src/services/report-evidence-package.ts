import { createHash } from 'node:crypto';
import type { ReportTemplateData } from './report-contract';
import type { SiteReportFacts, SiteReportSource } from './report-site-facts';
import type { ReportOperatorFacts } from './report-metrics';
import type { ReportCameraHistory } from './report-camera-history';
import { buildReportReasoningContext, type ReportReasoningContext } from '@veyviz/shared/dist/domain/report-interpretation';
import type { DailyDetectionForecast } from './report-forecast';
import type { ReportIncidentFacts, ReportIncidentSnapshot } from './report-incident-facts';

export type ReportCoverageStatus = 'available' | 'partial' | 'unavailable' | 'unsupported';
type Report = Omit<ReportTemplateData, 'operatorFacts'> & {
  siteFacts?: SiteReportFacts;
  operatorFacts?: ReportOperatorFacts;
  cameraHistory?: ReportCameraHistory;
  cameraLabels?: Record<string, string>;
  forecast?: DailyDetectionForecast;
  incidentFacts?: ReportIncidentFacts & { reportSnapshot?: ReportIncidentSnapshot };
};
type Metric = { key: string; en: string; ar: string; unit: string };
export type ReportFeatureAdapter = {
  id: string; owner: string; version: string; metrics: readonly Metric[];
};
/** Owners publish stable report contracts; their physical database is deliberately absent. */
export const REPORT_FEATURE_ADAPTERS: readonly ReportFeatureAdapter[] = [
  { id: 'lpr', owner: 'lpr', version: 'report-owner-summary.v1', metrics: [
    { key: 'totalVisits', en: 'Recorded vehicle visits', ar: 'زيارات المركبات المسجلة', unit: 'visits' },
  ] },
  { id: 'lprDecisions', owner: 'lpr', version: 'report-owner-summary.v1', metrics: [
    { key: 'decisionEvents', en: 'Recorded vehicle decisions', ar: 'قرارات المركبات المسجلة', unit: 'decisions' },
    { key: 'distinctDecidedVisits', en: 'Vehicle visits with a recorded decision', ar: 'زيارات المركبات ذات قرار مسجل', unit: 'visits' },
  ] },
  { id: 'watchlist', owner: 'watchlist', version: 'report-owner-summary.v1', metrics: [
    { key: 'confirmedMatchAlerts', en: 'Watchlist alerts marked confirmed', ar: 'تنبيهات قائمة المراقبة المصنفة مؤكدة', unit: 'records' },
    { key: 'indeterminateMatchAlerts', en: 'Uncertain Watchlist matches', ar: 'مطابقات قائمة المراقبة غير الحاسمة', unit: 'records' },
  ] },
  { id: 'notifications', owner: 'alerts', version: 'notification-deliveries.summary', metrics: [
    { key: 'deliveryJobs', en: 'Recorded notification jobs', ar: 'مهام الإشعارات المسجلة', unit: 'jobs' },
    { key: 'unlinkedSourceAlerts', en: 'Alerts without linked notification records', ar: 'تنبيهات دون سجلات إشعار مرتبطة', unit: 'alerts' },
  ] },
  { id: 'forensics', owner: 'forensics', version: 'forensics.report.site-summary', metrics: [
    { key: 'searches_total', en: 'Recorded forensic searches', ar: 'عمليات البحث الجنائي المسجلة', unit: 'searches' },
    { key: 'searches_completed', en: 'Completed forensic searches', ar: 'عمليات البحث الجنائي المكتملة', unit: 'searches' },
    { key: 'searches_failed', en: 'Failed forensic searches', ar: 'عمليات البحث الجنائي المتعذرة', unit: 'searches' },
  ] },
  // Coverage is useful here; camera-milliseconds do not establish a playable incident clip.
  { id: 'recordings', owner: 'recordings', version: 'report-owner-summary.v1', metrics: [] },
  { id: 'recordingMedia', owner: 'recordings', version: 'report-owner-summary.v1', metrics: [] },
  { id: 'recordingPlayback', owner: 'recordings', version: 'report-owner-summary.v1', metrics: [] },
  { id: 'systemHealth', owner: 'topology', version: 'report-camera-status.v1', metrics: [] },
];

export type ReportDataCoverage = {
  schemaVersion: 'report.coverage.v1'; snapshotHash: string;
  status: 'complete' | 'partial'; expectedFactIds: string[]; mandatoryFactIds: string[];
  sources: Array<{ id: string; owner: string; adapterVersion: string;
    status: ReportCoverageStatus; reason: string; capturedAt?: string; dataThrough?: string | null;
    timeBasis?: string; factIds: string[]; excludedMetricKeys: string[] }>;
  facts: Record<string, { sourceId: string; unit: string; timeBasis: string; status: string; cameraId?: string }>;
};

function canonical(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).filter(key => (value as Record<string, unknown>)[key] !== undefined).sort()
    .map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

function buildBusinessEvidencePackage(report: Report) {
  const business = report.reportBusinessAnalysis!;
  const catalogue: Record<string, string> = {};
  const facts: ReportDataCoverage['facts'] = {};
  const sections = business.sections.filter(section => section.configured === 'configured' || section.id === 'incident-review');
  const add = (id: string, text: string, unit: string, timeBasis: string, status = 'available') => {
    catalogue[id] = text;
    facts[id] = { sourceId: 'business', unit, timeBasis, status };
  };
  add('B-purpose', business.purpose, 'business_purpose', 'report_window');
  add('B-test-data', business.syntheticTestData ? 'This report uses synthetic test data.'
    : 'This report is not marked as synthetic test data.', 'data_classification', 'report_window');
  const incidentCut = report.incidentFacts?.reportSnapshot;
  const incidentCutPartial = incidentCut?.freshness?.status === 'partial';
  const partial = sections.some(section => section.status !== 'available') || business.limitations.length > 0 || incidentCutPartial;
  if (incidentCutPartial && incidentCut?.capturedAt && Number.isFinite(Date.parse(incidentCut.capturedAt))) {
    const baseline = new Intl.DateTimeFormat(report.meta.locale === 'ar' ? 'ar-EG' : 'en-US', {
      timeZone: report.meta.runContext?.timezone ?? 'UTC', year: 'numeric', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(new Date(incidentCut.capturedAt));
    add('B-incident-cut', report.meta.locale === 'ar'
      ? `آخر لقطة أساسية مؤكدة للحوادث: ${baseline}. قد تكون السجلات الأحدث غير مكتملة.`
      : `Last confirmed incident baseline: ${baseline}. Newer records may be incomplete.`, 'coverage_limit', 'report_window', 'partial');
  }
  add('B-coverage', sections.length
    ? `${sections.length} evidence sections apply to this report scope; ${sections.filter(section => section.status !== 'available').length} have incomplete coverage. Current configuration and historical incident evidence are distinct. Available observations do not fill missing periods.`
    : 'No configured business measurement is available for this scope.', 'coverage', 'report_window', partial || !sections.length ? 'partial' : 'available');
  const current = report.operatorFacts;
  if (current?.status === 'available') {
    for (const [index, area] of current.areas.entries()) {
      const value = area.currentPeople;
      if (value.status === 'available' && value.value !== null) add(`B-current-area-${index}`,
        `${area.label}: current verified people reading ${value.value}; observed ${value.observedAt}. This is a snapshot, not a period total or a unique-visitor count.`,
        'people', 'observed_snapshot');
    }
    for (const [index, boundary] of current.boundaries.entries()) {
      for (const [key, label, basis] of [['latestEntries','Latest entries','latest_movement'],['latestExits','Latest exits','latest_movement'],
        ['dayEntries','Reporting-day entries','business_day'],['dayExits','Reporting-day exits','business_day'],
        ['mallEstimate','Opening balance plus entries minus exits people estimate','observed_snapshot']] as const) {
        const value = boundary[key];
        if (value.status === 'available' && value.value !== null) add(`B-current-${index}-${key}`,
          `${boundary.label}: ${label} ${value.value}; observed ${value.observedAt}; basis ${basis}. This is not a selected-report-period total or a sum of area counts.`,
          key === 'mallEstimate' ? 'people' : 'crossings', basis);
      }
    }
  } else add('B-current-limit', 'Verified current people-count data is unavailable; absence is not zero.', 'coverage_limit', 'observed_snapshot', 'unavailable');
  if (report.forecast?.status === 'available' && report.forecast.quality.accepted) {
    add('B-forecast', `Statistical daily detection forecast, not unique visitors or incident totals: ${JSON.stringify(report.forecast.forecast)}. Empirical ranges are not guaranteed. Accuracy gain over seasonal baselines: ${report.forecast.quality.demonstratedGain}.`,
      'detection_forecast', 'future_daily_intervals');
  }
  report.cameraHistory?.cameras.forEach((camera, index) => camera.dimensions.forEach(dimension => {
    const bad = dimension.dimension === 'tamper' ? ['suspected', 'confirmed'] : dimension.dimension === 'connectivity' ? ['offline'] : ['unavailable'];
    if (!bad.some(state => (dimension.durationsMs[state as keyof typeof dimension.durationsMs] ?? 0) > 0 || dimension.detections.some(event => event.state === state))) return;
    add(`B-camera-${index}-${dimension.dimension}`,
      `${report.cameraLabels?.[camera.cameraId] ?? 'Camera name unavailable'} — ${dimension.dimension}: owner-covered history ${dimension.knownMs} ms; unknown history ${dimension.unknownMs} ms; covered-state durations ${JSON.stringify(dimension.durationsMs)}; retained detections ${dimension.detections.length}. Detection spans are not continuous physical fault/tamper duration.`,
      'camera_health_history', 'report_window', dimension.unknownMs ? 'partial' : 'available');
  }));
  const ownedEvidence = new Set(sections.flatMap(section => [
    ...(section.configurationRefs ?? []), ...section.findings.flatMap(finding => finding.evidenceIds),
  ]).concat(business.incidents.flatMap(incident => [incident.id, ...incident.evidenceIds])));
  for (const [index, section] of sections.entries()) {
    const prefix = `B-section-${index}`;
    add(prefix, `${section.title} — ${section.question} ${section.summary}`, 'business_finding', 'report_window', section.status);
    for (const [metricIndex, metric] of section.metrics.entries()) add(`${prefix}-metric-${metricIndex}`,
      `${section.title} — ${metric.label}: ${metric.value}${metric.unit ? ` ${metric.unit}` : ''}.${metric.observedAt ? ` Observed: ${metric.observedAt}.` : ''}`,
      metric.unit ?? 'reported_measurement', metric.timeBasis, section.status);
    const comparison = section.comparison;
    if (comparison?.status === 'available' && comparison.current && comparison.baseline && comparison.change) {
      add(`${prefix}-comparison`, `${section.title} — ${comparison.label}: current ${comparison.current}; baseline ${comparison.baseline}; change ${comparison.change}.`,
        'comparison', 'equivalent_periods', section.status);
    } else if (comparison) add(`${prefix}-comparison-limit`, `${section.title} — ${comparison.label}: ${comparison.reason ?? 'An eligible baseline is unavailable; no change is established.'}`,
      'coverage_limit', 'equivalent_periods', 'unavailable');
    for (const [findingIndex, finding] of section.findings.entries()) add(`${prefix}-finding-${findingIndex}`,
      `${section.title} — ${finding.title}: ${finding.statement}`, 'business_finding', 'report_window', section.status);
    add(`${prefix}-coverage`, `${section.title}: ${section.coverage.statement} ${section.coverage.cameraHealth} ${section.coverage.changes.join(' ')}${section.coverage.missingPeriods?.length
      ? ` Missing observation intervals: ${section.coverage.missingPeriods.map(period => `${new Date(period.from).toISOString()} to ${new Date(period.to).toISOString()}`).join('; ')}.` : ''}`,
    'coverage_limit', 'report_window', section.status);
  }
  for (const [index, incident] of business.incidents.entries()) add(`B-incident-${index}`,
    `${new Date(incident.when).toISOString()} — ${incident.where}: ${incident.type}. ${incident.what} ${incident.state}.${incident.lastObservedAt !== undefined ? ` Last observed: ${new Date(incident.lastObservedAt).toISOString()}.` : ''}${incident.recordingAvailable === undefined ? '' : incident.recordingAvailable ? ' Recording evidence is available.' : ' Recording evidence is unavailable.'}`,
    'incident', 'event_time');
  for (const [index, action] of business.actions.entries()) {
    if (!action.evidenceIds.length || action.evidenceIds.some(id => !ownedEvidence.has(id))) {
      throw new Error('Business report action requires analysis-owned evidence');
    }
    add(`B-action-${index}`, action.text, 'grounded_action', 'report_window');
  }
  add('B-continuity', business.continuity.statement, 'recommendation_continuity', 'prior_reports', business.continuity.status);
  for (const [index, limitation] of business.limitations.entries()) add(`B-limit-${index}`, limitation, 'coverage_limit', 'report_window', 'partial');
  const expectedFactIds = Object.keys(catalogue).sort();
  const sources: ReportDataCoverage['sources'] = [{ id: 'business', owner: 'reports', adapterVersion: business.schemaVersion,
    status: partial || !sections.length ? 'partial' : 'available', reason: 'Configured business measurements and evidence-backed findings for the selected report scope.',
    capturedAt: business.configurationAsOf, timeBasis: 'report_window', factIds: expectedFactIds, excludedMetricKeys: [] }];
  const snapshotHash = createHash('sha256').update(canonical({ template: report, catalogue, sources, facts })).digest('hex');
  const coverage: ReportDataCoverage = { schemaVersion: 'report.coverage.v1', snapshotHash,
    status: sources[0].status === 'available' ? 'complete' : 'partial', expectedFactIds,
    mandatoryFactIds: ['B-coverage', 'B-test-data', ...(catalogue['B-incident-cut'] ? ['B-incident-cut'] : []), ...(business.incidents.length ? ['B-incident-0'] : [])], sources, facts };
  const modelContext = { schemaVersion: 'report.model-context.v1', scope: report.siteFacts?.scope,
    timezone: report.meta.runContext?.timezone, generatedAt: report.meta.generatedAt, facts,
    coverage: sources.map(({ id, status, capturedAt, dataThrough, timeBasis }) => ({ id, status, capturedAt, dataThrough, timeBasis })),
    reasoning: buildReportReasoningContext(business, catalogue, snapshotHash, report.meta.locale,
      report.cameraHistory ? { cameras: report.cameraHistory.cameras, labels: report.cameraLabels ?? {} } : undefined) };
  return { catalogue, coverage, modelContext };
}

export function buildReportEvidencePackage(report: Report,
  adapters: readonly ReportFeatureAdapter[] = REPORT_FEATURE_ADAPTERS): {
    catalogue: Record<string, string>; coverage: ReportDataCoverage;
    modelContext: Omit<ReturnType<typeof buildBusinessEvidencePackage>['modelContext'], 'reasoning'> & { reasoning?: ReportReasoningContext };
  } {
  if (report.reportBusinessAnalysis) return buildBusinessEvidencePackage(report);
  const registry = new Map<string, ReportFeatureAdapter>();
  for (const adapter of adapters) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(adapter.id) || registry.has(adapter.id) ||
      !adapter.owner || !adapter.version || new Set(adapter.metrics.map(metric => metric.key)).size !== adapter.metrics.length) {
      throw new Error('Report feature adapter identity is invalid');
    }
    registry.set(adapter.id, adapter);
  }
  const ar = report.meta.locale === 'ar';
  const n = (value: number) => new Intl.NumberFormat(ar ? 'ar-EG' : 'en-US').format(value);
  const time = (value: string) => new Intl.DateTimeFormat(ar ? 'ar-EG' : 'en-US', {
    timeZone: report.meta.runContext?.timezone ?? 'UTC', year:'numeric',month:'short',day:'numeric',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23',
  }).format(new Date(value));
  const catalogue: Record<string, string> = {};
  const factMetadata: ReportDataCoverage['facts'] = {};
  const mandatoryFactIds: string[] = [];
  const claims = new Map((report.evidence?.claims ?? []).map(claim => [claim.id, claim]));
  const sources: ReportDataCoverage['sources'] = [];
  const add = (id: string, text: string, mandatory = false) => {
    if (catalogue[id]) throw new Error('Duplicate report fact ID');
    catalogue[id] = text;
    factMetadata[id] = { sourceId: id.startsWith('C-002') ? 'incidents' : id === 'C-001' ? 'systemHealth' : 'people',
      unit: id.startsWith('C-002') ? 'incidents' : id === 'C-001' ? 'cameras' : id === 'C-003' ? 'entries' : 'people_estimate',
      timeBasis: id === 'C-001' ? 'current_snapshot' : id === 'C-003' || id === 'C-004' ? 'reporting_day' : 'report_window',
      status: claims.get(id)?.status ?? claims.get(id.split('-review')[0])?.status ?? 'partial' };
    if (mandatory) mandatoryFactIds.push(id);
  };
  if (claims.get('C-002')?.status !== 'unavailable' && claims.has('C-002')) {
    const partial = claims.get('C-002')?.status === 'partial';
    const cut = report.incidentFacts?.reportSnapshot;
    if (cut?.freshness?.status === 'partial' && cut.capturedAt && Number.isFinite(Date.parse(cut.capturedAt))) {
      add('C-002-baseline', ar ? `آخر لقطة أساسية مؤكدة للحوادث: ${time(cut.capturedAt)}. قد تكون السجلات الأحدث غير مكتملة.`
        : `Last confirmed incident baseline: ${time(cut.capturedAt)}. Newer records may be incomplete.`, true);
    }
    add('C-002', ar ? `سُجلت ${n(report.alerts.total)} حادثة خلال فترة التقرير.${partial ? ' السجلات المتاحة لا تمثل تغطية كاملة.' : ''}`
      : `${n(report.alerts.total)} incidents were recorded during this report period.${partial ? ' Available records do not establish complete coverage.' : ''}`, true);
    const suspicious = report.alerts.byCategory.find(row => row.category.toLowerCase() === 'suspicious')?.count;
    if (suspicious !== undefined && suspicious > 0) add('C-002-review', ar
      ? `${n(suspicious)} حادثة صُنفت مشبوهة وتحتاج إلى مراجعة؛ التصنيف لا يؤكد وقوع مخالفة.`
      : `${n(suspicious)} incidents were flagged as suspicious and need review; a flag does not confirm wrongdoing.`, true);
  }
  if (claims.get('C-001')?.status !== 'unavailable' && claims.has('C-001') && report.kpis.cameraTotal !== undefined && report.kpis.cameraOffline !== undefined) {
    const health = report.siteFacts?.sources.systemHealth;
    const captured = health?.capturedAt && Number.isFinite(Date.parse(health.capturedAt)) ? time(health.capturedAt) : undefined;
    const through = health?.dataThrough && Number.isFinite(Date.parse(health.dataThrough)) ? time(health.dataThrough) : undefined;
    const unknown = health?.metrics?.unreportedCameras;
    const online = health?.metrics?.onlineCameras;
    const degraded = health?.metrics?.degradedCameras;
    const reportedStates = [[online, ar ? 'متصلة' : 'online'], [degraded, ar ? 'متدهورة' : 'degraded']] as const;
    const stateText = reportedStates.filter(([value]) => value !== undefined).map(([value,label]) => `${n(value!)} ${label}`).join(', ');
    const partial = claims.get('C-001')?.status === 'partial';
    add('C-001', ar ? `في لقطة حالة الكاميرات${captured ? ` الملتقطة في ${captured}` : ''}، صُنفت ${n(report.kpis.cameraOffline)} من ${n(report.kpis.cameraTotal)} كاميرات كغير متصلة.${stateText ? ` ${stateText}.` : ''}${unknown !== undefined ? ` حالة ${n(unknown)} كاميرات غير معروفة.` : ''}${through ? ` أحدث رصد محفوظ: ${through}.` : ' وقت أحدث رصد غير متاح.'}${partial ? ' تغطية الحالة جزئية.' : ''} لا تثبت اللقطة الحالة الحالية أو مدة الانقطاع التاريخية.`
      : `The camera-status snapshot${captured ? ` captured at ${captured}` : ''} marked ${n(report.kpis.cameraOffline)} of ${n(report.kpis.cameraTotal)} cameras offline.${stateText ? ` ${stateText}.` : ''}${unknown !== undefined ? ` ${n(unknown)} camera statuses were unknown.` : ''}${through ? ` Latest retained observation: ${through}.` : ' The latest observation time was unavailable.'}${partial ? ' Status coverage is partial.' : ''} The snapshot does not establish current availability or historical outage duration.`, report.kpis.cameraOffline > 0);
  }
  for (const [id, labelEn, labelAr, value] of [
    ['C-003', 'Reporting-day entries', 'حالات الدخول في يوم العمل', report.kpis.totalEntries],
    ['C-004', 'Site people estimate', 'تقدير عدد الأشخاص في الموقع', report.kpis.mallPeopleEstimate],
  ] as const) {
    if (!claims.has(id) || claims.get(id)?.status === 'unavailable' || value === undefined || !Number.isFinite(value)) continue;
    const partial = claims.get(id)?.status === 'partial';
    const boundary = report.operatorFacts?.boundaries[0];
    const scopeLabel = id === 'C-003' ? boundary?.dayEntries.provenance?.scope.label ?? boundary?.label
      : boundary?.mallEstimate.provenance?.scope.label ?? report.meta.siteName;
    add(id, `${ar ? labelAr : labelEn}${scopeLabel ? ` — ${scopeLabel}` : ''}: ${n(value)}.${id === 'C-004'
      ? ar ? ' محسوب من الرصيد الافتتاحي والدخول والخروج؛ ليس تعداداً مباشراً.' : ' Calculated from opening balance, entries and exits; not a direct reading.' : ''}${partial
      ? ar ? ' تغطية المصدر جزئية.' : ' Source coverage is partial.' : ''}`);
  }
  if (claims.get('C-002')?.status !== 'unavailable' && claims.has('C-002')) {
    for (const [index, row] of report.alerts.byType.entries()) {
      if (!Number.isSafeInteger(row.count) || row.count < 0) continue;
      const id = `I-type-${index}`;
      const label = (row as typeof row & {label?: string}).label || row.type;
      add(id, ar ? `${label}: ${n(row.count)} حادثة مسجلة في فترة التقرير.` : `${label}: ${n(row.count)} recorded incidents in the report period.`);
      factMetadata[id] = {sourceId:'incidents',unit:'incidents',timeBasis:'report_window',status:claims.get('C-002')!.status};
    }
  }
  const people = report.operatorFacts;
  if (people?.status === 'available') {
    const addPeople = (id: string, label: string, fact: ReportOperatorFacts['areas'][number]['currentPeople'], timeBasis: string) => {
      if (fact.status !== 'available' || fact.value === null || !Number.isFinite(fact.value) || fact.value < 0 ||
          !fact.observedAt || !Number.isFinite(Date.parse(fact.observedAt))) return;
      const partial = ['stale','incomplete'].includes(fact.provenance?.quality.state ?? '');
      add(id, `${label}: ${n(fact.value)}. ${ar ? 'وقت الرصد' : 'Observed'}: ${time(fact.observedAt)}.${timeBasis === 'reporting_day'
        ? ar ? ' إجمالي يوم العمل؛ قد يختلف عن فترة التقرير.' : ' Business-day total; may differ from this report period.'
        : timeBasis === 'latest_movement' ? ar ? ' أحدث حركة؛ ليست إجمالي اليوم.' : ' Latest movement; not a daily total.' : ''}${partial
        ? ar ? ' جودة المصدر قديمة أو غير مكتملة.' : ' Source quality is stale or incomplete.' : ''}`);
      factMetadata[id] = {sourceId:'people',unit:fact.provenance?.unit ?? (timeBasis === 'current_snapshot' ? 'people' : 'crossings'),
        timeBasis,status:partial ? 'partial' : 'available'};
    };
    for (const [index, area] of people.areas.entries()) addPeople(`P-area-${index}`,
      ar ? `قراءة الأشخاص — ${area.label}` : `People reading — ${area.label}`, area.currentPeople, 'current_snapshot');
    for (const [index, boundary] of people.boundaries.entries()) {
      for (const [key, en, arabic, basis] of [
        ['latestEntries','Latest entries','أحدث دخول','latest_movement'], ['latestExits','Latest exits','أحدث خروج','latest_movement'],
        ['dayEntries','Reporting-day entries','الدخول خلال يوم العمل','reporting_day'], ['dayExits','Reporting-day exits','الخروج خلال يوم العمل','reporting_day'],
        ['mallEstimate','Calculated people estimate','تقدير الأشخاص المحسوب','reporting_day'],
      ] as const) addPeople(`P-boundary-${index}-${key}`, `${ar ? arabic : en} — ${boundary[key].provenance?.scope.label ?? boundary.label}`, boundary[key], basis);
    }
  }
  sources.push({ id: 'incidents', owner: 'alerts', adapterVersion: 'report.incidents.v2',
    status: claims.get('C-002')?.status === 'supported' ? 'available' : claims.get('C-002')?.status === 'partial' ? 'partial' : 'unavailable',
    reason: 'Grouped incidents by detection event time; retained coverage is preserved.',
    factIds: Object.keys(catalogue).filter(id => id.startsWith('C-002') || id.startsWith('I-')), excludedMetricKeys: [] });
  sources.push({ id: 'people', owner: 'analytics', adapterVersion: 'operator.fact.v1',
    status: ['C-003', 'C-004'].every(id => claims.get(id)?.status === 'supported') ? 'available' : 'partial',
    reason: 'Reporting-day entries and an estimate are separate measurements; absent facts are not zero.',
    factIds: Object.keys(catalogue).filter(id => id === 'C-003' || id === 'C-004' || id.startsWith('P-')), excludedMetricKeys: [] });
  const available = report.siteFacts?.sources ?? {};
  for (const id of [...new Set([...registry.keys(), ...Object.keys(available)])].sort()) {
    const adapter = registry.get(id);
    const source: SiteReportSource | undefined = available[id];
    const ids: string[] = [];
    const knownKeys = new Set(adapter?.metrics.map(metric => metric.key));
    if (id === 'systemHealth' && catalogue['C-001']) {
      for (const key of ['configuredCameras','onlineCameras','degradedCameras','confirmedOfflineCameras','unreportedCameras']) knownKeys.add(key);
    }
    const excludedMetricKeys = Object.keys(source?.metrics ?? {}).filter(key => !knownKeys.has(key)).sort();
    const isSiteAttributed = source?.attribution !== 'tenant_wide';
    if (adapter && source && isSiteAttributed && source.status !== 'unavailable') {
      for (const metric of adapter.metrics) {
        const value = source.metrics?.[metric.key];
        if (value === undefined || !Number.isFinite(value) || value < 0) continue;
        const factId = `S-${id}-${metric.key}`;
        add(factId, `${ar ? metric.ar : metric.en}: ${n(value)}.${source.status === 'partial'
          ? ar ? ' السجلات المحتفظ بها جزئية؛ هذا ليس إجمالياً كاملاً.' : ' Retained records are partial; this is not a complete total.' : ''}`);
        factMetadata[factId] = { sourceId: id, unit: metric.unit, timeBasis: source.timeBasis, status: source.status };
        ids.push(factId);
      }
    }
    sources.push({ id, owner: adapter?.owner ?? 'unregistered', adapterVersion: adapter?.version ?? 'unsupported',
      status: !adapter ? 'unsupported' : !source || !isSiteAttributed ? 'unavailable' : source.status,
      reason: !adapter ? 'No registered reporting adapter; source was accounted for, not supplied to the model.'
        : !isSiteAttributed ? 'Tenant-wide data cannot be attributed to this selected site.'
          : source?.reason ?? 'Owner did not supply this reporting capability.',
      capturedAt: source?.capturedAt, dataThrough: source?.dataThrough, timeBasis: source?.timeBasis,
      factIds: id === 'systemHealth' && catalogue['C-001'] ? ['C-001', ...ids] : ids, excludedMetricKeys });
  }
  const historyFactIds: string[] = [];
  for (const [index, camera] of (report.cameraHistory?.cameras ?? []).entries()) {
    for (const dimension of camera.dimensions) {
      if (!dimension.detections.length && !dimension.knownMs) continue;
      const id = `H-camera-${index}-${dimension.dimension}`;
      const label = dimension.dimension === 'tamper' ? ar ? 'عبث مشتبه به' : 'suspected tamper'
        : dimension.dimension === 'connectivity' ? ar ? 'انقطاع اتصال' : 'connectivity loss'
          : ar ? 'توافر التسجيل' : 'recording availability';
      const cameraLabel = report.cameraLabels?.[camera.cameraId] ?? (ar ? 'اسم الكاميرا غير متاح' : 'Camera name unavailable');
      const text = ar ? `${cameraLabel}: ${n(dimension.detections.length)} فترات رصد محتفظ بها مرتبطة بـ ${label}. مدة الحالة الفعلية غير معروفة خارج فترات التغطية الموثقة.`
        : `${cameraLabel}: ${n(dimension.detections.length)} retained detection spans related to ${label}. Physical condition duration is unknown outside verified coverage intervals.`;
      add(id, text);
      factMetadata[id] = { sourceId: 'cameraHistory', unit: 'detection_spans', timeBasis: 'retained_detection_span', status: 'partial', cameraId: camera.cameraId };
      historyFactIds.push(id);
    }
  }
  sources.push({ id: 'cameraHistory', owner: 'alerts', adapterVersion: 'report.camera-history.v1',
    status: report.cameraHistory?.status === 'available' ? 'available' : report.cameraHistory?.status === 'partial' ? 'partial' : 'unavailable',
    reason: 'Detection spans, observed condition durations and unknown intervals are separate; no historic duration is inferred from a current snapshot.',
    factIds: historyFactIds, excludedMetricKeys: [] });
  // Give the model product-owned gap explanations without passing arbitrary owner diagnostics.
  for (const source of sources) {
    if (source.status === 'available' && !source.excludedMetricKeys.length) continue;
    const id = `G-${source.id}`;
    const labels: Record<string, [string, string]> = {incidents:['Incidents','الحوادث'],people:['People counts','تعداد الأشخاص'],
      lpr:['Vehicle visits','زيارات المركبات'],lprDecisions:['Vehicle decisions','قرارات المركبات'],watchlist:['Watchlist alerts','تنبيهات قائمة المراقبة'],
      notifications:['Notifications','الإشعارات'],forensics:['Forensic searches','البحث الجنائي'],recordings:['Recording coverage','تغطية التسجيل'],
      recordingMedia:['Recording media','وسائط التسجيل'],recordingPlayback:['Recording playback','تشغيل التسجيل'],systemHealth:['Camera status','حالة الكاميرات'],cameraHistory:['Camera history','سجل الكاميرات']};
    const label = labels[source.id]?.[ar ? 1 : 0] ?? (ar ? 'ميزة إضافية' : 'Additional feature');
    const limitation = source.status === 'unsupported' ? ar ? 'لا يوجد محول تقارير معتمد؛ لم تُرسل بيانات هذه الميزة إلى النموذج.' : 'No approved reporting adapter exists; this feature’s data was not supplied to the model.'
      : source.status === 'unavailable' ? ar ? 'لم تتوفر بيانات موثقة للنطاق والفترة المسموحين؛ الغياب ليس صفراً.' : 'Verified data was unavailable for the authorized scope and period; absence is not zero.'
        : ar ? 'التغطية جزئية؛ لا تمثل القيم المتاحة إجماليات شاملة.' : 'Coverage is partial; available values do not establish complete totals.';
    add(id, `${label}: ${limitation}${source.excludedMetricKeys.length ? ar ? ` ${n(source.excludedMetricKeys.length)} حقول غير مشمولة بعقد التقارير.` : ` ${n(source.excludedMetricKeys.length)} metric fields are outside the reporting contract.` : ''}`);
    factMetadata[id] = {sourceId:source.id,unit:'coverage_gap',timeBasis:source.timeBasis ?? 'report_window',status:'partial'};
    source.factIds.push(id);
  }
  const expectedFactIds = Object.keys(catalogue).sort();
  const binding = { template: report, catalogue, sources, facts: factMetadata };
  const snapshotHash = createHash('sha256').update(canonical(binding)).digest('hex');
  const coverage: ReportDataCoverage = { schemaVersion: 'report.coverage.v1', snapshotHash,
    status: sources.every(source => source.status === 'available' && !source.excludedMetricKeys.length) ? 'complete' : 'partial',
    expectedFactIds, mandatoryFactIds, sources, facts: factMetadata };
  const modelContext = { schemaVersion: 'report.model-context.v1', scope: report.siteFacts?.scope,
    timezone: report.meta.runContext?.timezone, generatedAt: report.meta.generatedAt,
    facts: factMetadata, coverage: sources.map(({ id, status, capturedAt, dataThrough, timeBasis }) =>
      ({ id, status, capturedAt, dataThrough, timeBasis })) };
  return { catalogue, coverage, modelContext };
}

export function validateReportModelReceipt(coverage: ReportDataCoverage, input: {
  snapshotHash?: string; processedFactIds?: string[]; factIds: string[]; modelId?: string;
}) {
  const processed = input.processedFactIds;
  if (!['lfm3', 'qwen3.5-2b'].includes(input.modelId ?? '') || input.snapshotHash !== coverage.snapshotHash || !processed || new Set(processed).size !== processed.length ||
    [...processed].sort().join('\0') !== coverage.expectedFactIds.join('\0') ||
    !input.factIds.length || input.factIds.length > 16 || new Set(input.factIds).size !== input.factIds.length ||
    input.factIds.some(id => !coverage.expectedFactIds.includes(id))) throw new Error('Model did not account for the complete frozen catalogue');
  return [...new Set([...coverage.mandatoryFactIds, ...input.factIds])];
}
