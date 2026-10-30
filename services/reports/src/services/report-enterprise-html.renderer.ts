import { createReportI18n } from '../i18n/report-i18n';
import { localizeReportGeneratedText } from '../i18n/report-generated-text';
import { escapeHtml } from '../utils/html';
import { stabilizeReportPdfData, type ReportLocaleInput, type ReportPdfData } from './report-pdf';
import type { ReportOperatorFactValue, ReportOperatorFacts } from './report-metrics';
import type { ReportIncidentFacts, ReportIncidentSnapshot } from './report-incident-facts';
import type { SiteReportFacts } from './report-site-facts';
import { renderDetectionForecast } from './report-forecast-renderer';
import type { DailyDetectionForecast } from './report-forecast';
import { displayResourceName, isTestReplay, withTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import { reportAlertTypeLabel } from './report-operator-labels';
import { usesCustomerReportPresentation, buildReportCustomerPresentation, renderReportCustomerHtml } from './report-customer-presentation';
import { buildReportIncidentChart } from './report-charts';

export type ReportHtmlCharts = { hourlyFootfall?: string; occupancyCurve?: string };
export type ReportHtmlRenderInput = {
  data: ReportPdfData;
  localeInput?: ReportLocaleInput;
  charts?: ReportHtmlCharts;
};

type Report = ReturnType<typeof stabilizeReportPdfData>;
type ReportWithOperatorFacts = Report & { operatorFacts?: ReportOperatorFacts };
type ReportCoverage = { sourceAvailability?: Record<string, string> };

function sourceNameLabel(name: string, i18n: I18n): string {
  const label = i18n.strings.enterprise.sources[name as keyof typeof i18n.strings.enterprise.sources];
  return typeof label === 'string' ? label : (i18n.locale === 'ar' ? 'اسم المصدر غير متاح' : 'Source name unavailable');
}

function sourceStatusLabel(value: string, i18n: I18n): string {
  const label = i18n.strings.enterprise.status[value as keyof typeof i18n.strings.enterprise.status];
  return typeof label === 'string' ? label : (i18n.locale === 'ar' ? 'الحالة غير متاحة' : 'Status unavailable');
}

function siteFactsSection(report: Report, i18n: I18n) {
  const facts = (report as Report & { siteFacts?: SiteReportFacts }).siteFacts;
  if (!facts) return '';
  const ar = i18n.locale === 'ar';
  const sourceBasis: Record<string, readonly [string, string]> = {
    current_tenant_profile_inventory: ['Current tenant-wide Watchlist profile inventory at capture time', 'مخزون ملفات قائمة المراقبة الحالي على مستوى المستأجر وقت الالتقاط'],
    current_tenant_policy_inventory: ['Current tenant-wide vehicle policy inventory at capture time', 'مخزون سياسات المركبات الحالي على مستوى المستأجر وقت الالتقاط'],
    retained_owner_records: ['Retained source records', 'السجلات المحتفظ بها لدى المصدر'],
    entry_time_retained_visits: ['Retained vehicle visits by entry time', 'زيارات المركبات المحتفظ بها حسب وقت الدخول'],
    decision_time_retained_operator_actions: ['Retained operator actions by decision time', 'إجراءات المشغل المحتفظ بها حسب وقت القرار'],
    decision_time_retained_principals: ['Retained operator identities by decision time', 'هويات المشغلين المحتفظ بها حسب وقت القرار'],
    historical_policy_evaluations_not_retained: ['Historical policy evaluations are not retained', 'تقييمات السياسات التاريخية غير محتفظ بها'],
    first_commit_retained_policy_observations: ['Retained policy observations at first processing', 'ملاحظات السياسات المحتفظ بها عند المعالجة الأولى'],
    retained_profile_sync_events: ['Retained Watchlist profile synchronization events', 'أحداث مزامنة ملفات قائمة المراقبة المحتفظ بها'],
    retained_indexed_intervals: ['Retained indexed recording intervals', 'فترات التسجيل المفهرسة المحتفظ بها'],
    current_owner_object_metadata_checks: ['Current source checks of recording object metadata', 'فحوص المصدر الحالية للبيانات الوصفية لملفات التسجيل'],
    decoded_playback: ['Decoded recording playback evidence', 'دليل تشغيل التسجيل بعد فك الترميز'],
    retained_search_rows: ['Retained Forensics search records', 'سجلات البحث الجنائي المحتفظ بها'],
    retained_live_state_observations: ['Retained camera status observations', 'ملاحظات حالة الكاميرات المحتفظ بها'],
    analytics_current_camera_status: ['Current camera status from the live dashboard source', 'حالة الكاميرات الحالية من مصدر لوحة العرض المباشر'],
    gateway_current_camera_status: ['Current camera status including ready live streams', 'حالة الكاميرات الحالية بما يشمل البث المباشر الجاهز'],
  };
  const basisLabel = (basis?: string) => sourceBasis[basis ?? '']?.[ar ? 1 : 0]
    ?? (ar ? 'تفاصيل أساس المصدر غير متاحة' : 'Source basis details unavailable');
  const siteName = displayResourceName(report.meta.siteName, 'site', i18n.locale);
  const timezone = report.meta.runContext?.timezone ?? 'UTC';
  const dateTime = new Intl.DateTimeFormat(i18n.localeTag, {
    timeZone: timezone, year: 'numeric', month: 'short', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3,
    hourCycle: 'h23', timeZoneName: 'longOffset',
  });
  const timestamp = (value: string | number) => `${dateTime.format(new Date(value))} (${timezone})`;
  const window = ar
    ? `من ${timestamp(facts.scope.from)} (شامل) إلى ${timestamp(facts.scope.to)} (غير شامل)`
    : `From ${timestamp(facts.scope.from)} (inclusive) to ${timestamp(facts.scope.to)} (exclusive)`;
  const sourceText = (text: string, capturedAt?: string) => text
    .replace('No retained search rows were found in the report window.', i18n.strings.enterprise.noRetainedSearchRows)
    .replace(/\[from,\s*to\)/g, window)
    .replace(/\bcapturedAt\b/g, capturedAt ? timestamp(capturedAt) : (ar ? 'وقت الالتقاط غير متاح' : 'capture time unavailable'))
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z/g, value => timestamp(value));
  const labels: Record<string, string> = {
    lpr: 'زيارات المركبات حسب وقت الدخول',
    lprPolicies: 'مخزون سياسات المركبات على مستوى المستأجر',
    lprDecisions: 'قرارات المشغل حسب وقت القرار',
    lprActors: 'هويات المشغلين الموثقة حسب وقت القرار',
    lprPolicyHits: 'السياسات المرصودة عند المعالجة الأولى لقراءات المركبات',
    watchlist: 'مطابقات قائمة المراقبة المحتفظ بها',
    watchlistProfiles: 'مخزون ملفات قائمة المراقبة على مستوى المستأجر',
    watchlistProfileChanges: 'أحداث مزامنة الملفات المحتفظ بها على مستوى المستأجر',
    recordings: 'تغطية التسجيلات المفهرسة',
    recordingMedia: 'توافر وسائط التسجيل المؤكد',
    recordingPlayback: 'دليل تشغيل التسجيلات',
    notifications: 'تسليم الإشعارات',
    forensics: 'حقائق البحث الجنائي',
    systemHealth: 'لقطة حالة الكاميرات',
    totalVisits: 'عدد الزيارات',
    policyInventory: 'عدد السياسات الحالي',
    decisionEvents: 'عدد أحداث القرار',
    distinctDecidedVisits: 'عدد الزيارات ذات القرارات',
    distinctActors: 'عدد هويات المشغلين الموثقة المختلفة',
    unknownActorEvents: 'أحداث بهوية مشغل غير معروفة',
    recognitionEvents: 'سجلات قراءة المركبات المحتفظ بها',
    evaluatedRecognitionEvents: 'سجلات ذات ملاحظة سياسة موثقة',
    policyHitEvents: 'ملاحظات تطابق سياسة',
    noPolicyMatchEvents: 'ملاحظات دون تطابق سياسة',
    unknownPolicyEvaluationEvents: 'سجلات بتقييم سياسة غير معروف',
    profileInventory: 'عدد الملفات الحالي',
    recordingSegments: 'عدد المقاطع المفهرسة',
    indexedCoverageMs: 'التغطية المفهرسة (ثواني كاميرا)',
    indexedGapsMs: 'الفجوات المفهرسة (ثواني كاميرا)',
    profileChangeEvents: 'عدد أحداث مزامنة الملفات المحتفظ بها',
    profileUpserts: 'عمليات إضافة أو تحديث الملفات مجمعة',
    profileDeletions: 'عمليات حذف الملفات',
    mediaCoverageMs: 'تغطية الوسائط المؤكدة (ثواني كاميرا)',
    mediaGapsMs: 'الفجوات في الوسائط المؤكدة (ثواني كاميرا)',
    confirmedSegments: 'مقاطع مؤكدة التوافر',
    missingSegments: 'مقاطع مفقودة',
    unknownSegments: 'مقاطع مجهولة التوافر',
    configuredCameras: 'الكاميرات المهيأة',
    onlineCameras: 'الكاميرات المتصلة',
    degradedCameras: 'الكاميرات المتدهورة',
    confirmedOfflineCameras: 'الكاميرات غير المتصلة بصورة مؤكدة',
    unreportedCameras: 'الكاميرات دون تقارير',
    confirmedMatchAlerts: 'مطابقات مؤكدة',
    belowThresholdMatchAlerts: 'مطابقات دون الحد',
    indeterminateMatchAlerts: 'مطابقات غير حاسمة',
    unknownDecisionMatchAlerts: 'قرارات مطابقة مجهولة',
    log_only: 'تسجيل فقط',
    monitor: 'مراقبة',
    restrict: 'تقييد',
    auto_allow: 'سماح تلقائي',
    unknown: 'مجهول',
    denied_entry: 'رفض الدخول',
    authorized_once: 'سماح لمرة واحدة',
    authorized_by_manager: 'سماح المدير',
    false_read: 'قراءة خاطئة',
    escalated: 'تصعيد',
    resolved: 'حل',
    sourceAlerts: 'التنبيهات المصدرية',
    unlinkedSourceAlerts: 'تنبيهات دون ارتباط بسجل تسليم',
    deliveryJobs: 'مهام تسليم الإشعارات',
    searches_total: 'إجمالي عمليات البحث المحتفظ بها',
    searches_queued: 'عمليات البحث في الانتظار',
    searches_running: 'عمليات البحث الجارية',
    searches_completed: 'عمليات البحث المكتملة',
    searches_failed: 'عمليات البحث الفاشلة',
    person_tasks_total: 'إجمالي مهام البحث عن الأشخاص',
    person_tasks_pending: 'مهام البحث عن الأشخاص المعلقة',
    person_tasks_completed: 'مهام البحث عن الأشخاص المكتملة',
    person_tasks_failed: 'مهام البحث عن الأشخاص الفاشلة',
    person_tasks_completed_with_results: 'مهام البحث المكتملة مع نتائج',
    person_tasks_completed_without_results: 'مهام البحث المكتملة دون نتائج',
    result_count: 'نتائج مهام البحث المكتملة',
  };
  const englishLabels: Record<string, string> = {
    lpr: 'Vehicle visits by entry time',
    lprPolicies: 'Tenant-wide vehicle policy inventory',
    lprDecisions: 'Operator decisions by decision time',
    lprActors: 'Verified operators by decision time',
    lprPolicyHits: 'Vehicle policy observations at first processing',
    watchlist: 'Retained Watchlist matches',
    watchlistProfiles: 'Tenant-wide Watchlist profile inventory',
    watchlistProfileChanges: 'Retained tenant-wide profile synchronization events',
    recordings: 'Indexed recording coverage',
    recordingMedia: 'Confirmed recording media availability',
    recordingPlayback: 'Recording playback evidence',
    notifications: 'Notification deliveries',
    forensics: 'Retained Forensics search facts',
    systemHealth: 'Camera status snapshot',
    totalVisits: 'Vehicle visits',
    policyInventory: 'Current vehicle policies',
    decisionEvents: 'Operator decision events',
    distinctDecidedVisits: 'Distinct visits with operator decisions',
    distinctActors: 'Distinct verified operators',
    unknownActorEvents: 'Decision events with unknown operator identity',
    recognitionEvents: 'Retained vehicle recognition records',
    evaluatedRecognitionEvents: 'Recognition records with a policy observation',
    policyHitEvents: 'Policy match observations',
    noPolicyMatchEvents: 'Observations without a policy match',
    unknownPolicyEvaluationEvents: 'Records with unknown policy evaluation',
    profileInventory: 'Current Watchlist profiles',
    recordingSegments: 'Indexed recording segments',
    indexedCoverageMs: 'Indexed recording coverage (camera-seconds)',
    indexedGapsMs: 'Indexed recording gaps (camera-seconds)',
    profileChangeEvents: 'Retained profile synchronization events',
    profileUpserts: 'Profile additions and updates combined',
    profileDeletions: 'Profile deletions',
    mediaCoverageMs: 'Confirmed media coverage (camera-seconds)',
    mediaGapsMs: 'Confirmed media gaps (camera-seconds)',
    confirmedSegments: 'Segments with confirmed media availability',
    missingSegments: 'Segments with missing media',
    unknownSegments: 'Segments with unknown media availability',
    configuredCameras: 'Configured cameras',
    onlineCameras: 'Online cameras',
    degradedCameras: 'Degraded cameras',
    confirmedOfflineCameras: 'Confirmed offline cameras',
    unreportedCameras: 'Cameras without a status report',
    confirmedMatchAlerts: 'Confirmed Watchlist matches',
    belowThresholdMatchAlerts: 'Watchlist matches below the threshold',
    indeterminateMatchAlerts: 'Indeterminate Watchlist matches',
    unknownDecisionMatchAlerts: 'Watchlist matches with unknown decisions',
    log_only: 'Log only', monitor: 'Monitor', restrict: 'Restrict', auto_allow: 'Allow automatically',
    unknown: 'Unknown', denied_entry: 'Entry denied', authorized_once: 'One-time authorization',
    authorized_by_manager: 'Manager authorization', false_read: 'Incorrect vehicle reading',
    escalated: 'Escalated', resolved: 'Resolved',
    sourceAlerts: 'Source alerts',
    unlinkedSourceAlerts: 'Alerts without a linked delivery record',
    deliveryJobs: 'Notification delivery jobs',
    searches_total: 'Total retained searches',
    searches_queued: 'Queued searches',
    searches_running: 'Running searches',
    searches_completed: 'Completed searches',
    searches_failed: 'Failed searches',
    person_tasks_total: 'Total person search tasks',
    person_tasks_pending: 'Pending person search tasks',
    person_tasks_completed: 'Completed person search tasks',
    person_tasks_failed: 'Failed person search tasks',
    person_tasks_completed_with_results: 'Completed person search tasks with results',
    person_tasks_completed_without_results: 'Completed person search tasks without results',
    result_count: 'Results from completed search tasks',
  };
  const deliveryLabels: Record<string, readonly [string, string]> = {
    test_only: ['Test only; no customer delivery', 'اختبار فقط دون تسليم للعميل'],
    queued: ['Queued deliveries', 'عمليات التسليم في الانتظار'],
    sending: ['Deliveries being sent', 'عمليات التسليم قيد الإرسال'],
    submitted: ['Provider-accepted deliveries; receipt not confirmed', 'عمليات قبلها المزود دون تأكيد الاستلام'],
    delivered: ['Confirmed deliveries', 'عمليات التسليم المؤكدة'],
    read: ['Deliveries confirmed as read', 'عمليات التسليم المؤكدة كمقروءة'],
    retrying: ['Deliveries awaiting another attempt', 'عمليات تسليم تنتظر محاولة أخرى'],
    failed: ['Failed deliveries', 'عمليات التسليم الفاشلة'],
    unknown: ['Deliveries with unknown status', 'عمليات تسليم بحالة مجهولة'],
  };
  const label = (name: string, metric = false, source?: string) => {
    const delivery = metric && source === 'notifications' ? /^(?:(email|whatsapp)_)?(.+)$/.exec(name) : null;
    const deliveryLabel = delivery && deliveryLabels[delivery[2]]?.[ar ? 1 : 0];
    if (deliveryLabel) {
      const channel = delivery?.[1];
      return channel ? `${channel === 'email' ? (ar ? 'البريد الإلكتروني' : 'Email') : 'WhatsApp'} — ${deliveryLabel}` : deliveryLabel;
    }
    const description = (ar ? labels[name] : englishLabels[name]);
    return typeof description === 'string' ? description
      : metric ? (ar ? 'وصف المقياس غير متاح' : 'Metric description unavailable') : sourceNameLabel(name, i18n);
  };
  const status = (value: string) => sourceStatusLabel(value, i18n);
  const notes = new Map<string, string[]>();
  for (const [name, item] of Object.entries(facts.sources)) {
    for (const raw of [item.reason, item.timeBasis].filter(Boolean)) {
      const text = sourceText(raw === item.basis ? basisLabel(item.basis) : raw, item.capturedAt);
      const owners = notes.get(text) ?? [];
      if (!owners.includes(name)) owners.push(name);
      notes.set(text, owners);
    }
  }
  const note = (text: string, owners: string[]) => {
    return (
      '<p dir="auto">' +
      escapeHtml(i18n.strings.enterprise.appliesTo + ' ' + owners.map((name) => label(name)).join(', ')) + ': ' +
      escapeHtml(text) +
      '</p>'
    );
  };
  const health = facts.sources.systemHealth;
  const inventory =
    health?.status !== 'unavailable' ? health?.metrics?.configuredCameras : undefined;
  const cameras =
    inventory === undefined ? i18n.strings.enterprise.status.unavailable : count(i18n, inventory);
  const unavailable = Object.entries(facts.sources).filter(
    ([, source]) => source.status === 'unavailable',
  );
  return panel(
    ar ? 'حقائق المصادر ونطاقها' : 'Site-wide source facts',
    `<p dir="auto" style="white-space:pre-wrap">${ar ? `الموقع ${escapeHtml(siteName)}؛ مخزون الكاميرات: ${escapeHtml(cameras)}. الفترة ${ltr(window)}. وقت الالتقاط ${ltr(timestamp(facts.capturedAt))}.` : escapeHtml(`Site ${siteName}; camera inventory: ${cameras}. Window ${window}. Captured ${timestamp(facts.capturedAt)}.`)}</p>` +
      (unavailable.length
        ? `<p>${escapeHtml(status('unavailable') + ': ' + unavailable.map(([name]) => label(name)).join(', '))}.</p>`
        : '') +
      Object.entries(facts.sources)
        .filter(([, source]) => source.status !== 'unavailable')
        .map(
          ([name, source]) =>
            '<h3>' +
            escapeHtml(label(name)) +
            ' — ' +
            escapeHtml(status(source.status)) +
            '</h3>' +
            (name === 'lprPolicyHits' && ar
              ? `<p dir="auto">سجلات القراءة حسب وقت الحدوث في الفترة المحددة؛ رُصدت السياسة عند المعالجة الأولى ${source.evaluatedFrom != null ? ltr(source.evaluatedFrom) : 'غير معروف'} حتى ${source.evaluatedThrough != null ? ltr(source.evaluatedThrough) : 'غير معروف'}، وليس بالضرورة عند وقت حدوث القراءة. التغطية جزئية والسجلات القديمة أو غير الصالحة تبقى غير معروفة؛ مخزون السياسات وقرارات المشغل حقائق منفصلة.</p>`
              : '') +
            (source.capturedAt
              ? `<p>${ar ? `وقت الالتقاط ${ltr(timestamp(source.capturedAt))}؛ البيانات حتى ${source.dataThrough != null ? ltr(timestamp(source.dataThrough)) : 'غير مثبت'}؛ أساس الحساب ${escapeHtml(basisLabel(source.basis))}.` : escapeHtml(`Captured ${timestamp(source.capturedAt)}; data through ${source.dataThrough != null ? timestamp(source.dataThrough) : 'not established'}; basis ${basisLabel(source.basis)}.`)}</p>`
              : '') +
            (source.metrics
              ? renderTable(
                  ar ? ['المقياس', 'القيمة'] : ['Metric', 'Value'],
                  Object.entries(source.metrics).map(([key, value]) => [
                    label(key, true, name),
                    key.endsWith('Ms')
                      ? new Intl.NumberFormat(ar ? 'ar-EG' : 'en-US', {
                          maximumFractionDigits: 3,
                        }).format(value / 1000)
                      : count(i18n, value),
                  ]),
                  `${label(name)} — ${status(source.status)}${source.capturedAt ? ` · ${ar ? 'وقت الالتقاط' : 'Captured'} ${timestamp(source.capturedAt)}` : ''}`,
                )
              : ''),
        )
        .join('') +
      (notes.size
        ? `<div class="source-notes"><h3>${ar ? 'نطاق المصادر وحدودها' : 'Source scope and limitations'}</h3>${Array.from(notes, ([text, owners]) => note(text, owners)).join('')}</div>`
        : ''),
  );
}

function getSystemHealthFacts(report: Report) {
  return (report as Report & { siteFacts?: SiteReportFacts }).siteFacts?.sources.systemHealth;
}

function systemUptime(report: Report) {
  const historical = report.analytics.systemUptimePct;
  return historical ?? (getSystemHealthFacts(report) ? undefined : report.kpis.cameraHealth);
}

function cameraOnlineMetric(report: Report, i18n: I18n) {
  const health = getSystemHealthFacts(report);
  if (health) {
    const metrics = health.metrics;
    if (!metrics || health.status === 'unavailable') {
      return {
        value: i18n.strings.enterprise.status.unavailable,
        hint: i18n.strings.enterprise.healthUnavailable,
      };
    }
    return {
      value: `${count(i18n, metrics.onlineCameras)} / ${count(i18n, metrics.configuredCameras)}`,
      hint: i18n.formatMessage(i18n.strings.enterprise.healthSnapshot, {
        status: i18n.strings.enterprise.status[health.status],
        degraded: count(i18n, metrics.degradedCameras),
        offline: count(i18n, metrics.confirmedOfflineCameras),
        unreported: count(i18n, metrics.unreportedCameras),
      }),
    };
  }
  return {
    value: `${count(i18n, Math.max(0, (report.kpis.cameraTotal ?? 0) - (report.kpis.cameraOffline ?? 0)))} / ${count(i18n, report.kpis.cameraTotal)}`,
    hint: i18n.strings.enterprise.legacyHealth,
  };
}

function incidentHistory(report: Report, i18n: I18n) {
  const facts = (
    report as Report & {
      incidentFacts?: ReportIncidentFacts & { reportSnapshot?: ReportIncidentSnapshot };
    }
  ).incidentFacts;
  if (!facts) return '';
  const snapshot = facts.reportSnapshot;
  const timezone = snapshot?.timezone ?? facts.timezone ?? 'UTC';
  const labels = i18n.strings.incidentHistory;
  const dateTime = new Intl.DateTimeFormat(i18n.localeTag, {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'longOffset',
  });
  const formatTimestamp = (value: number) => dateTime.format(new Date(value));
  const freshness = snapshot?.freshness;
  const health = getSystemHealthFacts(report);
  const cameraInventory =
    health?.status !== 'unavailable' ? health?.metrics?.configuredCameras : undefined;
  const snapshotRows = snapshot
    ? [
        [
          labels.alertsSnapshot,
          snapshot.completeness === 'complete' ? labels.complete : labels.partial,
        ],
        [
          labels.capturedAt,
          snapshot.capturedAt && !Number.isNaN(Date.parse(snapshot.capturedAt))
            ? formatTimestamp(Date.parse(snapshot.capturedAt))
            : labels.timeNotSupplied,
        ],
        [labels.reportTimezone, timezone],
        [
          labels.window,
          formatTimeRange(
            i18n,
            new Date(snapshot.scope.from).toISOString(),
            new Date(snapshot.scope.to).toISOString(),
            timezone,
          ),
        ],
        [
          labels.cameras,
          cameraInventory === undefined ? labels.unavailable : count(i18n, cameraInventory),
        ],
        [
          labels.hourlyBuckets,
          snapshot.buckets.hourly === 'available' ? labels.available : labels.unavailable,
        ],
        [
          labels.dailyBuckets,
          snapshot.buckets.daily === 'available' ? labels.available : labels.unavailable,
        ],
        [
          labels.frozenRevisions,
          i18n.formatMessage(labels.revisionRange, {
            from: count(i18n, snapshot.journalCursor.fromRevision),
            through: count(i18n, snapshot.journalCursor.throughRevision),
          }),
        ],
        [
          labels.legacyAlertCoverage,
          snapshot.journalCursor.baselineComplete
            ? labels.baselineComplete
            : labels.baselineIncomplete,
        ],
        [
          labels.projectionFreshness,
          freshness
            ? freshness.status === 'current'
              ? labels.current
              : labels.recomputed
            : labels.freshnessUnavailable,
        ],
        [
          labels.checkedAt,
          freshness
            ? formatTimestamp(Date.parse(freshness.checkedAt))
            : labels.freshnessUnavailable,
        ],
        [
          labels.ownerRevision,
          freshness ? count(i18n, freshness.ownerRevision) : labels.freshnessUnavailable,
        ],
        [
          labels.recoveryReason,
          freshness
            ? freshness.recoveryReason
              ? labels.bucketProjectionMismatch
              : labels.noRecovery
            : labels.freshnessUnavailable,
        ],
        ...(snapshot.missingData?.includes('alerts_baseline_incomplete')
          ? [[labels.missingData, labels.alertsBaselineIncomplete]]
          : []),
      ]
    : [];
  const snapshotNote = snapshot ? renderTable([labels.field, labels.value], snapshotRows) : '';
  return (
    snapshotNote +
    (['hourly', 'daily'] as const)
      .map((period) => {
        const rows = facts[period];
        if (!rows) return '';
        return panel(
          `${labels[period]} (${timezone})`,
          `<p>${escapeHtml(labels.distinctIncidentNote)}</p>${renderTable(
            [labels.bucketStart, labels.incidents, labels.detections],
            rows.map((row) => [
              formatTimestamp(row.from),
              count(i18n, row.incidentCount),
              count(i18n, row.detectionCount),
            ]),
          )}`,
        );
      })
      .join('')
  );
}
type I18n = ReturnType<typeof createReportI18n>;
type Metric = { label: string; value: string; hint: string; valueDir?: 'ltr' };

const PLACEHOLDERS = new Set(['', '-', '—', '–', 'n/a', 'na', 'none', 'unknown', 'not available']);
const SAMPLED_CROSSING_CAVEAT =
  'Pre-cutover crossing history is sampled, can undercount, and is not auditable.';
const CSS = `
:root{--bg:#f4f7fb;--surface:#fff;--surface-2:#f8fafc;--ink:#0f172a;--muted:#475569;--subtle:#64748b;--line:#dbe5ef;--good:#0f9f6e;--warn:#d97706;--bad:#dc2626;--shadow:0 8px 24px rgba(15,23,42,.08)}
*{box-sizing:border-box}body{margin:0;font-family:Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;background:var(--bg);color:var(--ink);-webkit-print-color-adjust:exact;print-color-adjust:exact}.report{width:min(1120px,calc(100vw - 32px));margin:24px auto 48px}.page{background:var(--surface);border:1px solid var(--line);border-radius:22px;box-shadow:var(--shadow);overflow:hidden;margin-bottom:24px;page-break-after:auto}.page:last-child{page-break-after:auto}.page-inner{padding:28px 32px}.hero{background:radial-gradient(circle at top right,rgba(0,201,167,.16),transparent 36%),linear-gradient(135deg,#041426 0%,#071e3b 58%,#0a2447 100%);color:#fff;padding:28px 32px 24px}.hero-top{display:flex;justify-content:space-between;gap:24px;align-items:flex-start;margin-bottom:22px}.eyebrow{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#7fe8d5;margin-bottom:10px}.hero h1{margin:0 0 8px;font-size:34px;line-height:1.08;letter-spacing:-.02em}.hero .subtitle{margin:0;font-size:15px;line-height:1.55;max-width:760px;color:#cbd5e1}.meta-stack{min-width:280px;display:grid;gap:12px}.meta-chip{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);border-radius:14px;padding:12px 14px}.meta-label{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#9fb6d1;margin-bottom:5px}.meta-value{font-size:14px;font-weight:700;color:#fff}.hero-bottom{display:grid;grid-template-columns:1.3fr .7fr;gap:18px}.summary-card,.quality-card{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);border-radius:18px;padding:18px}.summary-card h2,.quality-card h2{margin:0 0 10px;font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:#7fe8d5}.summary-card p{margin:0;font-size:15px;line-height:1.7;color:#e2e8f0}.quality-grid,.kpi-grid,.grid-2,.grid-3,.footnotes,.insight-strip,.mini-metrics{display:grid;gap:16px}.quality-grid{grid-template-columns:repeat(2,minmax(0,1fr));margin-top:10px}.quality-stat{background:rgba(255,255,255,.06);border-radius:12px;padding:10px 12px}.q-label{font-size:11px;color:#aac3da;margin-bottom:4px;text-transform:uppercase;letter-spacing:.06em}.q-value{font-size:19px;font-weight:800;color:#fff}.banner{display:flex;justify-content:space-between;gap:12px;background:#eefbf7;border:1px solid #c7f1e6;border-radius:16px;padding:14px 16px;margin:22px 0 18px}.badge{display:inline-flex;align-items:center;border-radius:999px;padding:8px 12px;font-size:12px;font-weight:800}.badge.good{background:#e8f8f2;color:var(--good);border:1px solid #b9ecd8}.badge.warn{background:#fff6e8;color:var(--warn);border:1px solid #f5d7a6}.badge.bad{background:#fff0f0;color:var(--bad);border:1px solid #f2b9b9}.badge.dark{background:#0b2343;color:#7fe8d5;border:1px solid #13345f}.section{margin-top:24px}.section-header{display:flex;justify-content:space-between;gap:12px;align-items:end;margin-bottom:14px}.section-title{margin:0;font-size:22px;line-height:1.2;letter-spacing:-.02em}.section-subtitle{margin:4px 0 0;font-size:13px;color:var(--muted)}.kpi-grid{grid-template-columns:repeat(6,minmax(0,1fr))}.grid-2{grid-template-columns:repeat(2,minmax(0,1fr))}.grid-3{grid-template-columns:repeat(3,minmax(0,1fr))}.footnotes{grid-template-columns:repeat(2,minmax(0,1fr))}.kpi,.panel,.chart-card,.footnote-box{background:var(--surface);border:1px solid var(--line);border-radius:16px;box-shadow:0 4px 14px rgba(15,23,42,.04)}.kpi{padding:16px;min-height:116px}.kpi .label{font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:var(--subtle);margin-bottom:8px}.kpi .value{font-size:24px;font-weight:800;margin-bottom:8px}.kpi .hint{font-size:12px;line-height:1.5;color:var(--muted)}.panel{padding:18px}.panel h3{margin:0 0 10px;font-size:16px}.panel p{margin:0;font-size:13px;line-height:1.65;color:var(--muted)}.pill-row{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:16px}.pill{display:inline-flex;align-items:center;padding:8px 12px;border-radius:999px;background:var(--surface-2);border:1px solid var(--line);color:var(--muted);font-size:12px;font-weight:700}.chart-card{padding:16px}.chart-card h3{margin:0 0 12px;font-size:16px}.chart-frame{background:linear-gradient(180deg,#f8fafc 0%,#eef4f9 100%);border:1px solid #e2e8f0;border-radius:14px;padding:10px;min-height:260px;display:flex;align-items:center;justify-content:center}.chart-frame img{width:100%;height:auto;display:block;border-radius:12px}.insight-strip{grid-template-columns:repeat(3,minmax(0,1fr));margin-top:12px}.insight-chip{background:#f8fafc;border:1px solid var(--line);border-radius:12px;padding:10px 12px}.i-title{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--subtle);margin-bottom:5px}.i-body{font-size:12px;line-height:1.55;color:var(--ink)}.table-wrap{overflow:auto;border:1px solid var(--line);border-radius:14px;background:var(--surface)}table{width:100%;border-collapse:collapse;min-width:680px}thead th{background:var(--surface-2);color:var(--muted);text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.06em;padding:12px 14px;border-bottom:1px solid var(--line)}tbody td{padding:12px 14px;border-bottom:1px solid #e8eef5;font-size:13px;vertical-align:top}tbody tr:last-child td{border-bottom:none}.list{margin:0;padding-left:18px}.list li{margin:0 0 10px;line-height:1.55}.list strong{display:block;margin-bottom:2px;color:var(--ink)}.list small{display:block;color:var(--muted);font-size:12px}.mini-metric{background:#f8fafc;border:1px solid var(--line);border-radius:12px;padding:10px 12px}.mm-label{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--subtle);margin-bottom:4px}.mm-value{font-size:18px;font-weight:800;color:var(--ink)}.divider{margin:14px 0;border-top:1px solid var(--line)}.callout{background:#f8fafc;border:1px solid var(--line);border-radius:14px;padding:14px 16px;color:var(--muted);font-size:13px;line-height:1.6}.callout.positive{background:#eefbf7;border-color:#c7f1e6;color:#14532d}.footnote-box{padding:16px}.footnote-box h4{margin:0 0 10px;font-size:14px;text-transform:uppercase;letter-spacing:.07em;color:#06203f}.footer{margin-top:18px;display:flex;justify-content:space-between;gap:12px;align-items:center;color:var(--muted);font-size:12px}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;color:var(--ink)}@media print{body{background:#fff}.report{width:100%;margin:0}.page{break-after:auto;box-shadow:none;border-radius:0;border:none}.page:last-child{break-after:auto}}@media screen and (max-width:1080px){.hero-top,.hero-bottom,.kpi-grid,.grid-2,.grid-3,.footnotes,.insight-strip,.mini-metrics{grid-template-columns:1fr}.hero-top,.hero-bottom{display:grid}.meta-stack{min-width:0}}
.hero .meta-value.mono{color:#fff}.meta-value,.mono{overflow-wrap:anywhere}
.kpi,.panel,.mini-metric{min-width:0}.kpi .value,.mm-value{overflow-wrap:anywhere}
.camera-metrics.kpi-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.camera-metrics .kpi{padding:12px}.camera-metrics .value{font-size:20px}
.source-notes{margin-top:16px}.source-notes p{margin-bottom:8px}
@media print{
  @page{size:A4;margin:12mm 8mm 16mm;@bottom-left{content:"Veyviz";font-size:9pt;color:#526174}@bottom-right{content:counter(page) " / " counter(pages);font-size:9pt;color:#526174}}
  .page{overflow:visible}.page-inner{padding:20px 24px}
  .hero-top{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr)}
  .hero h1{font-size:28px}.meta-stack{min-width:0}
  .hero-bottom{grid-template-columns:1.3fr .7fr}
  .kpi-grid,.grid-3,.mini-metrics{grid-template-columns:repeat(3,minmax(0,1fr))}
  .grid-2,.footnotes,.quality-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .banner,.kpi,.mini-metric,.meta-chip,.quality-stat,.summary-card,.quality-card,.footnote-box,.list li,tr{break-inside:avoid;page-break-inside:avoid}
  .panel{break-inside:avoid}.panel:has(table){break-inside:auto}
  .panel.report-coverage{break-inside:auto;page-break-inside:auto}
  .footnotes{display:block}.footnote-box{margin-bottom:12px}
  .section-heading,.section-header,h2,h3,h4{break-after:avoid;page-break-after:avoid}
  .footer{break-before:avoid;page-break-before:avoid;break-inside:avoid}
  .source-notes p{break-inside:avoid;page-break-inside:avoid;widows:3;orphans:3}
  .site-identity{font-size:16px;line-height:1.4;overflow-wrap:anywhere;margin:0 0 10px;color:#fff}
  .source-context th{font-size:12px;text-transform:none;letter-spacing:normal;overflow-wrap:anywhere}
  .table-wrap{overflow:visible}table{min-width:0}thead{display:table-header-group}
  th{overflow-wrap:normal;word-break:normal}td{overflow-wrap:break-word}
  .report-coverage th,.report-coverage td{padding:8px 12px}
  .evidence-sources table{table-layout:fixed}.evidence-sources th,.evidence-sources td{padding:8px}
  .evidence-sources th:nth-child(1){width:14%}.evidence-sources th:nth-child(2){width:30%}.evidence-sources th:nth-child(3){width:18%}.evidence-sources th:nth-child(4){width:12%}.evidence-sources th:nth-child(5){width:26%}
}
`;

function normalize(value: unknown) {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/\s+/g, ' ').trim();
  return PLACEHOLDERS.has(normalized.toLowerCase()) ? null : normalized;
}

function escapeAttr(value: string) {
  return escapeHtml(value);
}

function escapeMultiline(value: string) {
  return escapeHtml(value).replace(/\n/g, '<br />');
}

function ltr(value: unknown) {
  return `<bdi dir="ltr">${escapeHtml(value)}</bdi>`;
}

function count(i18n: I18n, value: number | undefined | null) {
  return i18n.formatCount(value, '-');
}

function pct(i18n: I18n, value: number | undefined | null) {
  return value === undefined || value === null || Number.isNaN(value)
    ? '-'
    : `${i18n.formatPercent(value)}%`;
}

function formatDateTime(i18n: I18n, value: string | undefined | null, timezone: string) {
  return value ? i18n.formatDateTime(value, timezone) : '-';
}

function formatTimeRange(
  i18n: I18n,
  from: string | undefined | null,
  to: string | undefined | null,
  timezone: string,
) {
  if (!from || !to) return i18n.strings.enterprise.status.unavailable;
  const formatter = new Intl.DateTimeFormat(i18n.localeTag, {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  return `${formatter.format(new Date(from))} – ${formatter.format(new Date(to))} (${timezone})`;
}

function panel(title: string, body: string) {
  return `<div class="panel"><h3>${escapeHtml(title)}</h3>${body}</div>`;
}

function renderTable(headers: string[], rows: string[][], context?: string) {
  return rows.length
    ? `<div class="table-wrap"><table><thead>${context ? `<tr class="source-context"><th colspan="${headers.length}" dir="auto">${escapeHtml(context)}</th></tr>` : ''}<tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td dir="auto">${escapeMultiline(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : '';
}

function tableSection(title: string, subtitle: string, headers: string[], rows: string[][]) {
  return `<div class="section"><div class="section-header"><div><h2 class="section-title">${escapeHtml(title)}</h2><p class="section-subtitle">${escapeHtml(subtitle)}</p></div></div>${renderTable(headers, rows)}</div>`;
}

function metricCard(metric: Metric) {
  return `<article class="kpi"><div class="label">${escapeHtml(metric.label)}</div><div class="value">${metric.valueDir ? `<bdi dir="${metric.valueDir}" style="unicode-bidi:isolate-override">${escapeHtml(metric.value)}</bdi>` : escapeHtml(metric.value)}</div><div class="hint">${escapeHtml(metric.hint)}</div></article>`;
}

function metricStat(label: string, value: string) {
  return `<div class="quality-stat"><div class="q-label">${escapeHtml(label)}</div><div class="q-value">${escapeHtml(value)}</div></div>`;
}

function compactMetric(label: string, value: string, hint: string, valueDir?: 'ltr') {
  return `<article class="kpi" style="min-height:90px;"><div class="label">${escapeHtml(label)}</div><div class="value">${valueDir ? `<bdi dir="${valueDir}" style="unicode-bidi:isolate-override">${escapeHtml(value)}</bdi>` : escapeHtml(value)}</div><div class="hint">${escapeHtml(hint)}</div></article>`;
}

function miniMetric(metric: Metric) {
  return `<div class="mini-metric"><div class="mm-label">${escapeHtml(metric.label)}</div><div class="mm-value">${escapeHtml(metric.value)}</div></div>`;
}

function metaChip(label: string, value: string | null | undefined, mono = false) {
  return value
    ? `<div class="meta-chip"><div class="meta-label">${escapeHtml(label)}</div><div class="meta-value${mono ? ' mono' : ''}">${escapeHtml(value)}</div></div>`
    : '';
}

function footer(left: string, right: string) {
  return `<div class="footer"><div>${escapeHtml(left)}</div><div class="mono">${escapeHtml(right)}</div></div>`;
}

function badge(quality: Report['dataQuality'], i18n: I18n) {
  return `<span class="badge ${quality.tone}">${escapeHtml(i18n.formatMessage(i18n.strings.enterprise.dataCoverage, { value: count(i18n, quality.coveragePct) }))}</span>`;
}

function banner(quality: Report['dataQuality'], i18n: I18n) {
  const states = i18n.strings.enterprise.status;
  const label = states[quality.label.toLowerCase() as keyof typeof states] ?? quality.label;
  return `<div class="banner"><div><strong>${escapeHtml(i18n.strings.enterprise.reportConfidence)}: ${escapeHtml(label)}</strong><br /><span>${escapeHtml(quality.description)}</span></div>${badge(quality, i18n)}</div>`;
}

function sectionHeader(title: string, subtitle: string, extra = '') {
  return `<div class="section section-heading"><div class="section-header"><div><h2 class="section-title">${escapeHtml(title)}</h2><p class="section-subtitle">${escapeHtml(subtitle)}</p></div>${extra}</div></div>`;
}

function renderItems(items: Array<{ title: string; detail: string }>) {
  return `<ol class="list">${items.map((item) => `<li><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.detail)}</small></li>`).join('')}</ol>`;
}

function renderActions(
  items: Array<{ action: string; owner: string; priority: string }>,
  i18n: I18n,
) {
  return `<ol class="list">${items.map((item) => `<li><strong>${escapeHtml(item.action)}</strong><small>${escapeHtml(i18n.strings.enterprise.owner)}: ${escapeHtml(item.owner)} · ${escapeHtml(i18n.strings.enterprise.priority)}: ${escapeHtml(item.priority)}</small></li>`).join('')}</ol>`;
}

function buildMetrics(report: Report, i18n: I18n): Metric[] {
  const boundary = (report as ReportWithOperatorFacts).operatorFacts?.boundaries[0];
  const cameraOnline = cameraOnlineMetric(report, i18n);
  return [
    {
      label: i18n.locale === 'ar' ? 'دخول يوم التقارير' : 'Reporting-day entries',
      value: operatorFactValue(boundary?.dayEntries, i18n),
      hint:
        i18n.locale === 'ar'
          ? 'إجمالي الدخول المحفوظ ليوم العمل المبيّن'
          : 'Saved entry total for the reporting day shown',
    },
    {
      label: i18n.locale === 'ar' ? 'تقدير الأشخاص في الموقع' : 'Estimated people on site',
      value: operatorFactValue(boundary?.mallEstimate, i18n),
      hint:
        i18n.locale === 'ar'
          ? 'الرصيد الافتتاحي + الدخول − الخروج'
          : 'Opening balance + entries - exits',
    },
    {
      label: i18n.strings.labels.totalAlerts,
      value: count(i18n, report.alerts.total),
      hint: i18n.strings.enterprise.groupedHint,
    },
    {
      label: i18n.strings.kpi.camerasOnline,
      value: cameraOnline.value,
      valueDir: 'ltr',
      hint: cameraOnline.hint,
    },
    {
      label: i18n.strings.kpi.systemUptime,
      value: pct(i18n, systemUptime(report)),
      hint: i18n.strings.enterprise.uptimeUnavailable,
    },
  ];
}

function operatorFactValue(fact: ReportOperatorFactValue | undefined, i18n: I18n) {
  if (fact?.status === 'available' && fact.value !== null) return count(i18n, fact.value);
  if (fact?.provenance?.quality?.state === 'stale') return i18n.locale === 'ar' ? 'قديم' : 'Stale';
  return i18n.locale === 'ar' ? 'غير متاح' : 'Unavailable';
}

function operatorFactsSection(report: Report, i18n: I18n) {
  const copy =
    i18n.locale === 'ar'
      ? {
          title: 'تعداد الأشخاص الموثّق',
          subtitle:
            'لقطة حالية موثّقة، منفصلة عن فترة الاتجاه المحددة في التقرير. تُعرض القراءات والحركة والإجماليات بتسميات منفصلة.',
          unavailable:
            'بيانات تعداد الأشخاص الموثّقة غير متاحة لهذا التقرير. لم يتم عرض الصفر بدلًا منها.',
          reportingDay: 'يوم التقارير',
          starts: 'يبدأ في',
          current: 'الأشخاص الموجودون الآن',
          direct: 'قراءة مباشرة للمنطقة',
          estimate: 'تقدير الأشخاص في الموقع',
          method: 'الرصيد الافتتاحي + الدخول − الخروج',
          latest: 'أحدث حركة عبر الخط',
          totals: 'إجماليات يوم التقارير',
          entries: 'دخول',
          exits: 'خروج',
        }
      : {
          title: 'Verified people counts',
          subtitle:
            'Current verified snapshot, separate from the selected report trend period. Direct readings, latest movement, and saved totals are labelled separately.',
          unavailable:
            'Verified people-count data is unavailable for this report. It has not been replaced with zero.',
          reportingDay: 'Reporting day',
          starts: 'starts at',
          current: 'People here now',
          direct: 'Direct area reading',
          estimate: 'Estimated people on site',
          method: 'Opening balance + entries - exits',
          latest: 'Latest movement across the line',
          totals: 'Reporting-day totals',
          entries: 'Entries',
          exits: 'Exits',
        };

  const facts = (report as ReportWithOperatorFacts).operatorFacts;
  if (!facts || facts.status === 'unavailable') {
    if (facts?.reason === 'aggregate_operator_facts_not_supported') copy.unavailable = i18n.locale === 'ar'
      ? 'يُعرض تعداد الأشخاص الموثّق لكل موقع على حدة. اختر موقعًا لعرض التعداد المتاح له.'
      : 'Verified people counts are provided for one site at a time. Select a site to view its available counts.';
    return `<div class="section"><div class="section-header"><div><h2 class="section-title">${escapeHtml(copy.title)}</h2><p class="section-subtitle">${escapeHtml(copy.subtitle)}</p></div></div><div class="callout">${escapeHtml(copy.unavailable)}</div></div>`;
  }

  const reportingTime = facts.reportingTime
    ? `<div class="callout"><strong>${escapeHtml(copy.reportingDay)}:</strong> ${ltr(facts.reportingTime.businessDate)} · ${ltr(facts.reportingTime.ianaTimezone)} · ${escapeHtml(copy.starts)} ${ltr(facts.reportingTime.businessDayStartsAt)}</div>`
    : `<div class="callout">${escapeHtml(copy.unavailable)}</div>`;
  const areaCards = facts.areas.map((area: ReportOperatorFacts['areas'][number]) =>
    panel(
      area.label,
      `<div class="mini-metric"><div class="mm-label">${escapeHtml(copy.current)}</div><div class="mm-value">${escapeHtml(operatorFactValue(area.currentPeople, i18n))}</div></div><p style="margin-top:10px">${escapeHtml(copy.direct)}</p>`,
    ),
  );
  const boundaryCards = facts.boundaries.map(
    (boundary: ReportOperatorFacts['boundaries'][number]) =>
      panel(
        boundary.label,
        `<div class="mini-metrics">${miniMetric({ label: copy.estimate, value: operatorFactValue(boundary.mallEstimate, i18n), hint: copy.method })}${miniMetric({ label: copy.latest, value: `${copy.entries} ${operatorFactValue(boundary.latestEntries, i18n)} · ${copy.exits} ${operatorFactValue(boundary.latestExits, i18n)}`, hint: '' })}${miniMetric({ label: copy.totals, value: `${copy.entries} ${operatorFactValue(boundary.dayEntries, i18n)} · ${copy.exits} ${operatorFactValue(boundary.dayExits, i18n)}`, hint: '' })}</div>`,
      ),
  );

  return `<div class="section"><div class="section-header"><div><h2 class="section-title">${escapeHtml(copy.title)}</h2><p class="section-subtitle">${escapeHtml(copy.subtitle)}</p></div></div>${reportingTime}<div class="grid-2" style="margin-top:16px">${[...areaCards, ...boundaryCards].join('')}</div></div>`;
}

function operatorFactsSummary(report: Report, i18n: I18n) {
  const facts = (report as ReportWithOperatorFacts).operatorFacts;
  if (facts?.reason === 'aggregate_operator_facts_not_supported') return i18n.locale === 'ar'
    ? 'يُعرض تعداد الأشخاص الموثّق لكل موقع على حدة. اختر موقعًا لعرض التعداد المتاح له.'
    : 'Verified people counts are provided for one site at a time. Select a site to view its available counts.';
  if (!facts || facts.status === 'unavailable') {
    return i18n.locale === 'ar'
      ? 'تعداد الأشخاص الموثّق غير متاح. لا يعرض التقرير صفرًا بدلًا من البيانات المفقودة.'
      : 'Verified people counts are unavailable. The report does not show zero in place of missing data.';
  }
  const boundary = facts.boundaries[0];
  if (!boundary) {
    return i18n.locale === 'ar'
      ? 'لا توجد حدود دخول وخروج مهيأة لهذا الموقع.'
      : 'No entry/exit boundary is configured for this site.';
  }
  return i18n.locale === 'ar'
    ? `تقدير الأشخاص في الموقع ${operatorFactValue(boundary.mallEstimate, i18n)}. أحدث حركة: دخول ${operatorFactValue(boundary.latestEntries, i18n)} وخروج ${operatorFactValue(boundary.latestExits, i18n)}. إجمالي يوم التقارير: دخول ${operatorFactValue(boundary.dayEntries, i18n)} وخروج ${operatorFactValue(boundary.dayExits, i18n)}.`
    : `Estimated people on site: ${operatorFactValue(boundary.mallEstimate, i18n)}. Latest movement: ${operatorFactValue(boundary.latestEntries, i18n)} entries and ${operatorFactValue(boundary.latestExits, i18n)} exits. Reporting-day totals: ${operatorFactValue(boundary.dayEntries, i18n)} entries and ${operatorFactValue(boundary.dayExits, i18n)} exits.`;
}

function buildRisks(report: Report, i18n: I18n) {
  const items: Array<{ title: string; detail: string }> = [];
  const anomaly = report.analytics.anomalies[0];
  if (anomaly) {
    items.push({
      title: `${normalize(anomaly.severity)?.toUpperCase() ?? 'ANOMALY'} at ${normalize(anomaly.time) ?? 'unknown time'}`,
      detail: normalize(anomaly.message) ?? 'Not available',
    });
  }
  if ((report.analytics.offlineCameras ?? []).length) {
    items.push({
      title: i18n.strings.enterprise.offlineCameras,
      detail: i18n.formatMessage(i18n.strings.enterprise.offlineSummary, {
        count: count(i18n, report.analytics.offlineCameras!.length),
        asset:
          displayResourceName(report.analytics.offlineCameras![0].location, 'camera', i18n.locale),
      }),
    });
  }
  return items;
}

function buildActions(report: Report, i18n: I18n) {
  const items: Array<{ action: string; owner: string; priority: string }> = [];
  if (report.analytics.anomalies.length)
    items.push({
      action: i18n.strings.email.actionInvestigateAnomalies,
      owner: 'Security',
      priority: 'High',
    });
  if ((report.analytics.offlineCameras ?? []).length)
    items.push({
      action: i18n.strings.email.actionRestoreOfflineCameras,
      owner: 'Infrastructure',
      priority: 'High',
    });
  return items;
}

function buildOfflineRows(report: Report, i18n: I18n) {
  return (report.analytics.offlineCameras ?? []).map(
    (entry: NonNullable<Report['analytics']['offlineCameras']>[number]) => [
      displayResourceName(entry.location, 'camera', i18n.locale),
      displayResourceName(entry.location, 'camera', i18n.locale),
      normalize(entry.lastHeartbeat) ?? '-',
      i18n.strings.labels.offline,
    ],
  );
}

function alertSummary(report: Report, i18n: I18n) {
  const copy = i18n.strings.enterprise;
  return report.topAlertCategory
    ? i18n.formatMessage(copy.recordedCategory, {
        count: count(i18n, report.topAlertCategory.count),
        category: report.topAlertCategory.name,
      })
    : report.alerts.total
      ? i18n.formatMessage(copy.recordedIncidents, { count: count(i18n, report.alerts.total) })
      : copy.noAlerts;
}

function infrastructureSummary(report: Report, i18n: I18n, rowsOffline: string[][]) {
  const offline = report.analytics.offlineCameras ?? [];
  const uptime = systemUptime(report);
  const copy = i18n.strings.enterprise;
  if (offline.length) {
    return i18n.formatMessage(copy.offlineSummary, {
      count: count(i18n, offline.length),
      asset: rowsOffline[0]?.[0] ?? displayResourceName(offline[0].location, 'camera', i18n.locale),
    });
  }
  if (uptime !== undefined && uptime < 95) {
    return i18n.formatMessage(copy.healthReview, { value: pct(i18n, uptime) });
  }
  return uptime === undefined ? copy.healthEvidenceUnavailable : copy.healthySnapshot;
}

function footnote(title: string, lines: string[]) {
  return `<div class="footnote-box"><h4>${escapeHtml(title)}</h4><ul class="list">${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul></div>`;
}

function methodology(i18n: I18n) {
  const copy = i18n.strings.enterprise;
  return `<div class="section"><div class="section-header"><div><h2 class="section-title">${escapeHtml(i18n.strings.section.methodologyAndCaveats)}</h2><p class="section-subtitle">${escapeHtml(copy.methodologyHelp)}</p></div></div><div class="footnotes">${footnote(copy.metricSemantics, [copy.directDefinition, copy.movementDefinition, copy.totalsDefinition, copy.estimateDefinition])}${footnote(copy.renderingRules, [copy.zeroRule, copy.unavailableRule, copy.timezoneRule, copy.crossingRule])}</div></div>`;
}

function evidenceAppendix(report: Report, i18n: I18n) {
  const evidence = report.evidence;
  if (!evidence || evidence.sources.length === 0) {
    return '';
  }
  const claimByEvidence = new Map<string, string[]>();
  for (const claim of evidence.claims) {
    for (const evidenceId of claim.evidenceIds) {
      const ids = claimByEvidence.get(evidenceId) ?? [];
      if (!ids.includes(claim.id)) ids.push(claim.id);
      claimByEvidence.set(evidenceId, ids);
    }
  }

  const sourceKinds: Record<string, readonly [string, string]> = {
    'mongo-query': ['Source database query', 'استعلام قاعدة بيانات المصدر'],
    aggregate: ['Aggregated source records', 'سجلات المصدر المجمعة'],
    derived: ['Calculated from source records', 'محسوب من سجلات المصدر'],
    'llm-summary': ['AI-generated report summary', 'ملخص التقرير الذي أنشأه الذكاء الاصطناعي'],
    chart: ['Report chart', 'مخطط التقرير'],
    'runtime-context': ['Report execution context', 'سياق تنفيذ التقرير'],
  };
  const sourceRows = evidence.sources.map(
    (source: NonNullable<Report['evidence']>['sources'][number]) => [
      source.id,
      source.label,
      sourceKinds[source.kind]?.[i18n.locale === 'ar' ? 1 : 0] ?? (i18n.locale === 'ar' ? 'تفاصيل المصدر غير متاحة' : 'Source details unavailable'),
      source.recordCount === undefined ? '-' : String(source.recordCount),
      claimByEvidence.get(source.id)?.join('\n') ?? '-',
    ],
  );
  const claimRows = evidence.claims.map((claim) => [
    claim.id,
    claim.text,
    claim.evidenceIds.join(', ') || '-',
  ]);
  const warningRows = evidence.warnings.length
    ? `<div class="callout" dir="auto">${escapeHtml(evidence.warnings.join(' '))}</div>`
    : '';

  const copy = i18n.strings.enterprise;
  return `<div class="section"><div class="section-header"><div><h2 class="section-title">${escapeHtml(copy.evidenceAppendix)}</h2><p class="section-subtitle">${escapeHtml(copy.evidenceHelp)}</p></div><span class="badge ${evidence.coverage.unavailable ? 'warn' : 'good'}">${escapeHtml(i18n.formatMessage(copy.supportedClaims[evidence.coverage.supported === 0 ? 'zero' : new Intl.PluralRules(i18n.localeTag).select(evidence.coverage.supported)], { count: count(i18n, evidence.coverage.supported) }))}</span></div><div class="evidence-sources">${renderTable([copy.evidenceId, copy.source, copy.kind, copy.records, copy.supports], sourceRows)}</div>${renderTable([copy.claim, copy.statement, copy.evidenceReferences], claimRows)}${warningRows}</div>`;
}

export function renderEnterpriseReportHtml(input: ReportHtmlRenderInput): string {
  const report = stabilizeReportPdfData(input.data);
  const i18n = createReportI18n(input.localeInput ?? report.meta.runContext ?? report.meta);
  if (usesCustomerReportPresentation(report)) {
    const facts = (report as Report & {incidentFacts?: ReportIncidentFacts}).incidentFacts;
    const timezone = report.meta.runContext?.timezone ?? facts?.timezone ?? 'UTC';
    return renderReportCustomerHtml(buildReportCustomerPresentation(report, input.localeInput), {
      locale: i18n.locale, direction: i18n.direction, charts: {
        incidents: buildReportIncidentChart(facts, i18n, timezone),
        incidentCaption: i18n.locale === 'ar' ? `الحوادث المميزة لكل فترة (${timezone}). قد تظهر الحادثة في أكثر من فترة.${facts?.completeness === 'partial' ? ' التغطية جزئية.' : ''}`
          : `Distinct incidents per interval (${timezone}). An incident may appear in more than one interval.${facts?.completeness === 'partial' ? ' Coverage is partial.' : ''}`,
      },
    });
  }
  const replay = isTestReplay(report.meta) || report.alerts.byType.some(entry => entry.testReplay === true);
  const copy = i18n.strings.enterprise;
  const timezone = report.meta.runContext?.timezone ?? 'UTC';
  const rawQuality = withSampledCrossingCaveat(report.dataQuality ?? buildDataQuality(report), report);
  const quality = { ...rawQuality, description: localizeReportGeneratedText(rawQuality.description, i18n.locale) };
  const alertTotals = report.alertTotals ?? buildAlertTotals(report);
  const metrics = buildMetrics(report, i18n);
  const risks = (report.topRisks ?? []).length ? report.topRisks : buildRisks(report, i18n);
  const actions = (report.recommendedActions ?? []).length
    ? report.recommendedActions
    : buildActions(report, i18n);
  const offlineRows = buildOfflineRows(report, i18n);
  const alertRows = (report.alerts.byType ?? []).map(
    (entry: Report['alerts']['byType'][number]) => [reportAlertTypeLabel(entry, i18n.locale), count(i18n, entry.count)],
  );
  const anomalyRows = report.analytics.anomalies
    .slice(0, 5)
    .map((entry: Report['analytics']['anomalies'][number]) => ({
      title: normalize(entry.message) ?? 'Not available',
      detail: `${normalize(entry.severity)?.toUpperCase() ?? 'UNKNOWN'} - ${normalize(entry.time) ?? 'unknown time'}`,
    }));
  const riskActionSection = [
    risks.length ? panel(copy.topRisks, renderItems(risks)) : '',
    actions.length ? panel(copy.actions, renderActions(actions, i18n)) : '',
  ]
    .filter(Boolean)
    .join('');

  return [
    '<!doctype html>',
    `<html lang="${escapeAttr(i18n.localeTag)}" dir="${escapeAttr(i18n.direction)}">`,
    `<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escapeHtml(withTestReplay(i18n.strings.title, replay))}</title><style>`,
    CSS,
    '</style></head><body><div class="report">',
    '<section class="page">',
    replay ? '<p class="badge warn" dir="auto">TEST REPLAY</p>' : '',
    `<div class="hero"><div class="hero-top"><div><div class="eyebrow">${escapeHtml(i18n.strings.title)}</div><h1>${escapeHtml(i18n.formatMessage(copy.operationsTitle, { site: '' }).replace(/^[\s—]+/, ''))}</h1><p class="site-identity" dir="auto">${escapeHtml(normalize(report.meta.siteName) ?? copy.site)}</p><p class="subtitle">${escapeHtml(i18n.strings.subtitle)}</p></div><div class="meta-stack">${metaChip(copy.reportingWindow, formatTimeRange(i18n, report.meta.dateFrom, report.meta.dateTo ?? report.meta.generatedAt, timezone))}${metaChip(copy.reportId, normalize(report.meta.reportId), true)}${metaChip(copy.preparedFor, normalize(report.meta.preparedFor) ?? i18n.strings.preparedForFallback)}</div></div><div class="hero-bottom"><div class="summary-card"><h2>${escapeHtml(i18n.strings.section.executiveSummary)}</h2><p dir="auto">${escapeMultiline(normalize(report.summary.text) ?? copy.noSummary)}</p></div><div class="quality-card"><h2>${escapeHtml(copy.dataQuality)}</h2><div class="quality-grid">${[metricStat(copy.cameraHealth, pct(i18n, report.kpis.cameraHealth ?? report.analytics.systemUptimePct)), metricStat(copy.offlineCameras, count(i18n, report.kpis.cameraOffline)), metricStat(i18n.strings.kpi.floorsMonitored, count(i18n, report.kpis.floorsMonitored)), metricStat(i18n.strings.kpi.activeZones, count(i18n, report.kpis.activeZones))].join('')}</div></div></div></div>`,
    '<div class="page-inner">',
    banner(quality, i18n),
    sectionHeader(
      copy.keyMetrics,
      copy.metricsHelp,
      `<span class="badge dark">${escapeHtml(normalize(report.meta.classification) ?? i18n.strings.classification)}</span>`,
    ),
    `<div class="kpi-grid">${metrics.map(metricCard).join('')}</div>`,
    sectionHeader(copy.highlights, copy.highlightsHelp),
    `<div class="grid-3">${[panel(copy.peopleCounts, `<p>${escapeMultiline(operatorFactsSummary(report, i18n))}</p>`), panel(copy.alerts, `<p>${escapeMultiline(alertSummary(report, i18n))}</p>`), panel(copy.infrastructure, `<p>${escapeMultiline(infrastructureSummary(report, i18n, offlineRows))}</p>`)].join('')}</div>`,
    operatorFactsSection(report, i18n),
    incidentHistory(report, i18n),
    renderDetectionForecast(
      (report as Report & { forecast?: DailyDetectionForecast }).forecast,
      i18n.locale,
    ),
    (report as Report & ReportCoverage).sourceAvailability
      ? `<div class="panel report-coverage"><h3>${escapeHtml(copy.coverage)}</h3>${renderTable(
          [copy.source, copy.evidenceStatus],
          Object.entries((report as Report & ReportCoverage).sourceAvailability!).map(
            ([name, status]) => [
              sourceNameLabel(name, i18n),
              sourceStatusLabel(status, i18n),
            ],
          ),
        )}</div>`
      : '',
    riskActionSection ? `<div class="section grid-2">${riskActionSection}</div>` : '',
    footer(
      i18n.formatMessage(copy.generatedAt, {
        time: `${formatDateTime(i18n, report.meta.generatedAt, timezone)} (${timezone})`,
      }) + (normalize(report.meta.siteLocation) ? ` - ${normalize(report.meta.siteLocation)}` : ''),
      report.meta.reportId,
    ),
    '</div></section>',
    [
      '<section class="page"><div class="page-inner">',
      sectionHeader(
        copy.alertsInfrastructure,
        copy.alertsHelp,
        report.alerts.total
          ? `<span class="badge ${report.alertTone}">${escapeHtml(i18n.formatMessage(copy.incidentsInWindow, { count: count(i18n, report.alerts.total) }))}</span>`
          : '',
      ),
      `<div class="grid-2">${[
        panel(
          copy.alertBreakdown,
          `<div class="mini-metrics">${[miniMetric({ label: copy.operational, value: count(i18n, alertTotals.operational), hint: '' }), miniMetric({ label: copy.suspicious, value: count(i18n, alertTotals.suspicious), hint: '' }), miniMetric({ label: copy.unclassified, value: count(i18n, alertTotals.unclassified), hint: '' })].join('')}</div>${alertRows.length ? `<div class="divider"></div>${renderTable([i18n.strings.table.alertType, i18n.strings.table.count], alertRows)}` : ''}`,
        ),
        panel(
          copy.priorityAnomalies,
          anomalyRows.length
            ? renderItems(anomalyRows)
            : `<div class="callout positive">${escapeHtml(copy.noAnomalies)}</div>`,
        ),
      ].join('')}</div>`,
      '<div class="section">',
      sectionHeader(i18n.strings.section.infrastructureHealth, copy.infrastructureHelp),
      `<div class="grid-2">${[
        panel(
          copy.cameraAvailability,
          `<div class="camera-metrics kpi-grid">${[
            (() => {
              const online = cameraOnlineMetric(report, i18n);
              return compactMetric(copy.online, online.value, online.hint, 'ltr');
            })(),
            compactMetric(
              i18n.strings.labels.offline,
              count(
                i18n,
                getSystemHealthFacts(report)?.metrics?.confirmedOfflineCameras ??
                  (getSystemHealthFacts(report) ? undefined : report.kpis.cameraOffline),
              ),
              copy.confirmedOffline,
            ),
            compactMetric(
              copy.historicalUptime,
              pct(i18n, systemUptime(report)),
              copy.uptimeUnavailable,
            ),
          ].join('')}</div>`,
        ),
        panel(
          copy.operatorNote,
          `<div class="callout">${escapeMultiline(infrastructureSummary(report, i18n, offlineRows))}</div>`,
        ),
      ].join('')}</div>`,
      offlineRows.length
        ? `<div style="margin-top:16px;">${tableSection(copy.offlineCameras, copy.offlineHelp, [copy.camera, i18n.strings.table.location, i18n.strings.table.lastHeartbeat, i18n.strings.table.status], offlineRows)}</div>`
        : '',
      '</div>',
      methodology(i18n),
      evidenceAppendix(report, i18n),
      siteFactsSection(report, i18n),
      footer(copy.footer, report.meta.reportId),
      '</div></section>',
      '</div></body></html>',
    ].join(''),
  ].join('');
}

function buildAlertTotals(report: Report) {
  const operational =
    report.alerts.byCategory.find(
      (entry: Report['alerts']['byCategory'][number]) =>
        normalize(entry.category)?.toLowerCase() === 'operational',
    )?.count ?? 0;
  const suspicious =
    report.alerts.byCategory.find(
      (entry: Report['alerts']['byCategory'][number]) =>
        normalize(entry.category)?.toLowerCase() === 'suspicious',
    )?.count ?? 0;
  const categorized = report.alerts.byCategory.reduce(
    (sum: number, entry: Report['alerts']['byCategory'][number]) => sum + entry.count,
    0,
  );
  return { operational, suspicious, unclassified: Math.max(0, report.alerts.total - categorized) };
}

function buildDataQuality(report: Report) {
  const signals = [
    Boolean(normalize(report.summary.text)),
    hasKpiSignal(report.kpis),
    report.analytics.footfall.entries.length > 0 || report.analytics.hourlyFootfall.length > 0,
    report.analytics.occupancyCurve.length > 0 || report.floorPerformance.length > 0,
    report.alerts.byCategory.length > 0 ||
      report.alerts.byType.length > 0 ||
      report.alerts.byZone.length > 0,
    report.kpis.cameraTotal !== undefined ||
      report.kpis.cameraHealth !== undefined ||
      (report.analytics.offlineCameras?.length ?? 0) > 0,
  ];
  const coveragePct = Math.round((signals.filter(Boolean).length / signals.length) * 100);
  if (coveragePct >= 80)
    return {
      label: 'Complete',
      description: 'Core report sections were populated for this reporting window.',
      coveragePct,
      tone: 'good' as const,
    };
  if (coveragePct >= 50)
    return {
      label: 'Partial',
      description: 'Some report sections were omitted because the window had sparse data.',
      coveragePct,
      tone: 'warn' as const,
    };
  return {
    label: 'Limited',
    description: 'Only a limited portion of the report had usable data in this window.',
    coveragePct,
    tone: 'bad' as const,
  };
}

function withSampledCrossingCaveat(quality: Report['dataQuality'], report: Report) {
  const hasSampledCrossingHistory =
    report.analytics.hourlyFootfall.length > 0 ||
    report.analytics.footfall.entries.length > 0 ||
    report.analytics.footfall.totalIn !== undefined ||
    report.analytics.footfall.totalOut !== undefined ||
    report.analytics.footfall.netTally !== undefined;
  if (!hasSampledCrossingHistory || /not auditable/i.test(quality.description)) {
    return quality;
  }
  return {
    ...quality,
    description: `${quality.description} ${SAMPLED_CROSSING_CAVEAT}`,
  };
}

function hasKpiSignal(kpis: Report['kpis']) {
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
