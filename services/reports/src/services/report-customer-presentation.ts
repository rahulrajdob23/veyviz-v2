import { createReportI18n } from '../i18n/report-i18n';
import { escapeHtml } from '../utils/html';
import type { ReportPdfData, ReportLocaleInput } from './report-pdf';
import type { ReportIncidentFacts, ReportIncidentSnapshot } from './report-incident-facts';
import type { ReportOperatorFacts } from './report-metrics';
import type { SiteReportFacts } from './report-site-facts';
import type { ReportCameraHistory } from './report-camera-history';
import { REPORT_FEATURE_ADAPTERS, type ReportDataCoverage } from './report-evidence-package';
import { isTestReplay, withTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import { reportAlertTypeLabel } from './report-operator-labels';
import type { ReportBusinessAnalysis } from '@veyviz/shared/dist/domain/report-business';

export type ReportCustomerData = ReportPdfData & {
  reportPresentationVersion?: 'plain-v1'; reportCoverage?: ReportDataCoverage;
  reportFactCatalogue?: Record<string, string>;
  reportBusinessAnalysis?: ReportBusinessAnalysis;
  siteFacts?: SiteReportFacts; operatorFacts?: ReportOperatorFacts;
  incidentFacts?: ReportIncidentFacts & { reportSnapshot?: ReportIncidentSnapshot }; cameraHistory?: ReportCameraHistory;
  cameraLabels?: Record<string, string>;
  verifiedIncidentRecordings?: Array<{ incidentId: string; tenantId: string; cameraId: string; siteId: string;
    from: number; to: number; recordingId: string; confirmedAvailable: boolean; authorized: boolean }>;
};
export type ReportCustomerPresentation = {
  title: string; site: string; window: string; overview: string;
  headings: { findings: string; other: string; activity: string; cameras: string; actions: string; outlook: string; limits: string };
  findings: Array<{ label: string; value: string; note?: string }>;
  activity: { headers: string[]; rows: string[][] };
  otherFindings: { headers: string[]; rows: string[][] };
  cameras: { headers: string[]; rows: string[][] };
  actions: Array<{ text: string; evidenceIds: string[] }>;
  outlook: { headers: string[]; rows: string[][]; note: string } | null;
  limitations: string[]; reportId: string; generatedAt: string; attachmentNotice: string;
  business?: ReportBusinessAnalysis; timezone?: string; locale?: string;
};

export function usesCustomerReportPresentation(report: ReportPdfData): boolean {
  return (report as ReportCustomerData).reportPresentationVersion === 'plain-v1';
}

export function buildReportCustomerPresentation(report: ReportCustomerData, localeInput?: ReportLocaleInput): ReportCustomerPresentation {
  const i18n = createReportI18n(localeInput ?? report.meta.runContext ?? report.meta);
  const ar = i18n.locale === 'ar';
  const timezone = report.meta.runContext?.timezone ?? 'UTC';
  const n = (value: number) => i18n.formatCount(value, '0');
  const date = (value: string | number) => {
    const instant = new Date(value);
    return Number.isFinite(instant.getTime()) ? new Intl.DateTimeFormat(i18n.localeTag, {
      timeZone: timezone, year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
      hourCycle: 'h23',
    }).format(instant) : ar ? 'وقت غير معروف' : 'Time unknown';
  };
  const duration = (ms: number) => ms > 0 && ms < 60_000 ? ar ? 'أقل من دقيقة' : 'Less than 1 min'
    : ar ? `${n(Math.round(ms / 60_000))} دقيقة` : `${n(Math.round(ms / 60_000))} min`;
  if (report.reportBusinessAnalysis) {
    const context = buildReportCustomerPresentation({ ...report, reportBusinessAnalysis: undefined }, localeInput);
    return {
      title: withTestReplay(ar ? 'تقرير الأعمال والعمليات' : 'Business and operations report', isTestReplay(report.meta)),
      site: report.meta.siteName,
      window: `${date(report.meta.dateFrom ?? report.meta.generatedAt)} – ${date(report.meta.dateTo ?? report.meta.generatedAt)} (${timezone})`,
      overview: report.summary.text.trim(), business: report.reportBusinessAnalysis, timezone, locale:i18n.locale,
      headings: { findings:'',other:'',activity:'',cameras:'',actions:'',outlook:context.headings.outlook,limits:'' },
      findings:context.findings, activity:{headers:[],rows:[]}, otherFindings:{headers:[],rows:[]}, cameras:{headers:[],rows:[]},
      actions:[...new Map([...report.reportBusinessAnalysis.actions, ...context.actions.filter(action=>action.evidenceIds.length)]
        .map(action=>[action.text,action])).values()], outlook:context.outlook,
      limitations:[...new Set([...report.reportBusinessAnalysis.limitations, ...context.limitations])],
      reportId:report.meta.reportId, generatedAt:date(report.meta.generatedAt),
      attachmentNotice:ar ? 'أُرفق التقرير بصيغة PDF.' : 'The report PDF is attached.',
    };
  }
  const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  const facts = report.incidentFacts;
  const health = report.siteFacts?.sources.systemHealth;
  const healthMetrics = health?.status !== 'unavailable' ? health?.metrics : undefined;
  const offline = healthMetrics?.confirmedOfflineCameras;
  const total = healthMetrics?.configuredCameras;
  const online = healthMetrics?.onlineCameras;
  const findings: ReportCustomerPresentation['findings'] = [];
  const limitations = new Set<string>();
  if (facts && finite(facts.total)) {
    findings.push({ label: ar ? 'الحوادث المسجلة' : 'Recorded incidents', value: n(facts.total),
      ...(facts.completeness === 'partial' ? { note: ar ? 'السجلات المتاحة؛ ليست إجمالياً كاملاً.' : 'Available records; not a complete total.' } : {}) });
    if (facts.completeness === 'partial') limitations.add(ar ? 'سجلات الحوادث غير مكتملة وقد لا تشمل كل ما حدث.' : 'Incident records are incomplete and may not include everything that happened.');
    if (facts.reportSnapshot?.freshness?.status === 'partial' && facts.reportSnapshot.capturedAt && Number.isFinite(Date.parse(facts.reportSnapshot.capturedAt))) {
      const baseline = date(facts.reportSnapshot.capturedAt);
      limitations.add(ar ? `آخر لقطة أساسية مؤكدة للحوادث: ${baseline}. قد تكون السجلات الأحدث غير مكتملة.`
        : `Last confirmed incident baseline: ${baseline}. Newer records may be incomplete.`);
    }
  } else limitations.add(ar ? 'لم يتوفر عدد موثق للحوادث.' : 'A verified incident count was not available.');
  const healthNote = [health?.capturedAt ? `${ar ? 'وقت التقاط الحالة' : 'Status captured'}: ${date(health.capturedAt)}` : '',
    health?.dataThrough ? `${ar ? 'أحدث رصد محفوظ' : 'Latest retained observation'}: ${date(health.dataThrough)}` : ar ? 'وقت أحدث رصد غير متاح.' : 'Latest observation time unavailable.',
    health?.status === 'partial' ? ar ? 'تغطية الحالة جزئية.' : 'Status coverage is partial.' : '',
  ].filter(Boolean).join(' ');
  if (finite(online) && finite(total)) findings.push({ label: ar ? 'الكاميرات المصنفة متصلة في لقطة الحالة' : 'Cameras marked online in the status snapshot',
    value: `${n(online)} / ${n(total)}`, note: healthNote });
  if (finite(offline) && offline > 0) findings.push({ label: ar ? 'الكاميرات غير المتصلة في اللقطة' : 'Cameras offline in the snapshot', value: n(offline) });
  const unknownCameras = healthMetrics?.unreportedCameras;
  if (finite(unknownCameras) && unknownCameras > 0) findings.push({label: ar ? 'حالة الكاميرات غير معروفة' : 'Camera status unknown', value:n(unknownCameras)});
  if (report.operatorFacts?.status === 'available') {
    const observed = (value: { observedAt: string | null; provenance?: { quality: { state: string } } }, explanation: string) => [
      explanation, value.observedAt ? `${ar ? 'وقت الرصد' : 'Observed'}: ${date(value.observedAt)}` : '',
      ['stale', 'incomplete'].includes(value.provenance?.quality.state ?? '') ? ar ? 'جودة المصدر قديمة أو غير مكتملة.' : 'Source quality is stale or incomplete.' : '',
    ].filter(Boolean).join(' ');
    if (!report.operatorFacts.boundaries.some(boundary => boundary.dayEntries.status === 'available')) limitations.add(ar
      ? 'إجمالي الدخول ليوم التقرير غير متاح.' : 'Reporting-day entry totals are unavailable.');
    for (const boundary of report.operatorFacts.boundaries) {
      const scopeLabel = ` — ${boundary.label}`;
      for (const [fact, label] of [[boundary.latestEntries, ar ? 'أحدث دخول' : 'Latest entries'],
        [boundary.latestExits, ar ? 'أحدث خروج' : 'Latest exits']] as const) {
        if (fact.status === 'available' && finite(fact.value)) findings.push({ label: label + scopeLabel, value: n(fact.value),
          note: observed(fact, ar ? 'أحدث حركة؛ ليست إجمالي اليوم.' : 'Latest movement; not a daily total.') });
      }
      if (boundary.dayEntries.status === 'available' && finite(boundary.dayEntries.value)) findings.push({
        label: (ar ? 'الدخول خلال يوم العمل' : 'Reporting-day entries') + scopeLabel, value: n(boundary.dayEntries.value),
        note: observed(boundary.dayEntries, ar ? 'إجمالي يوم العمل؛ ليس عدد الأشخاص في الموقع.' : 'Business-day total; not people currently on site.'),
      });
      if (boundary.dayExits.status === 'available' && finite(boundary.dayExits.value)) findings.push({
        label: (ar ? 'الخروج خلال يوم العمل' : 'Reporting-day exits') + scopeLabel, value: n(boundary.dayExits.value),
        note: observed(boundary.dayExits, ar ? 'إجمالي يوم العمل؛ قد يختلف عن فترة التقرير المحددة.' : 'Business-day total; may differ from the selected report window.'),
      });
      if (boundary.mallEstimate.status === 'available' && finite(boundary.mallEstimate.value)) findings.push({
        label: (ar ? 'تقدير عدد الأشخاص' : 'People estimate') + scopeLabel, value: n(boundary.mallEstimate.value),
        note: observed(boundary.mallEstimate, ar ? 'تقدير محسوب من الرصيد الافتتاحي والدخول والخروج.' : 'Calculated from the opening balance, entries and exits.'),
      });
    }
    for (const area of report.operatorFacts.areas) {
      if (area.currentPeople.status === 'available' && finite(area.currentPeople.value)) findings.push({
        label: ar ? `قراءة الأشخاص — ${area.label}` : `People reading — ${area.label}`, value: n(area.currentPeople.value),
        note: observed(area.currentPeople, ar ? 'قراءة حالية موثقة؛ ليست إجمالي فترة التقرير.' : 'Current verified snapshot; not a report-period total.'),
      });
    }
  } else limitations.add(ar ? 'بيانات أعداد الأشخاص الموثقة غير متاحة.' : 'Verified people-count data is unavailable.');
  const actions: ReportCustomerPresentation['actions'] = [];
  const suspicious = facts?.byCategory?.find(row => row.category.toLowerCase() === 'suspicious')?.count;
  if (finite(suspicious) && suspicious > 0) actions.push({
    text: ar ? `راجع سجلات ${n(suspicious)} حادثة مصنفة كمشتبه بها لتحديد الحاجة إلى متابعة. التصنيف لا يثبت وقوع مخالفة.`
      : `Review the ${n(suspicious)} incidents flagged as suspicious to decide whether follow-up is needed. A flag does not establish wrongdoing.`,
    evidenceIds: ['C-002'],
  });
  if (finite(offline) && offline > 0) actions.push({
    text: ar ? `تأكد من الحالة الحالية للكاميرات ${n(offline)} التي صُنفت غير متصلة آخر مرة. إذا كان الانقطاع غير متوقع، افحص الاتصال أو الطاقة.`
      : `Confirm the current status of the ${n(offline)} cameras last marked offline. If an outage is unexpected, inspect connection or power.`,
    evidenceIds: ['C-001'],
  });
  const history = report.cameraHistory;
  const cameraRows: string[][] = [];
  if (history?.schemaVersion === 'report.camera-history.v1') {
    for (const camera of history.cameras) {
      const cameraLabel = report.cameraLabels?.[camera.cameraId]?.trim() || (ar ? 'اسم الكاميرا غير متاح' : 'Camera name unavailable');
      const connectivity = camera.dimensions.find(row => row.dimension === 'connectivity');
      const tamper = camera.dimensions.find(row => row.dimension === 'tamper');
      if (connectivity && connectivity.knownMs > 0) cameraRows.push([cameraLabel,
        ar ? 'مدة الانقطاع ضمن السجل المغطى' : 'Offline time in covered history', duration(connectivity.durationsMs.offline ?? 0),
        connectivity.unknownMs ? ar ? `وقت غير معروف: ${duration(connectivity.unknownMs)}` : `Unknown time: ${duration(connectivity.unknownMs)}` : '']);
      for (const dimension of camera.dimensions.filter(row => row.dimension !== 'connectivity' && row.knownMs > 0)) {
        const unknownNote = dimension.unknownMs ? ar ? `وقت غير معروف: ${duration(dimension.unknownMs)}` : `Unknown time: ${duration(dimension.unknownMs)}` : '';
        if (dimension.dimension === 'recording') cameraRows.push([cameraLabel,
          ar ? 'عدم توفر التسجيل ضمن السجل المغطى' : 'Recording unavailable time in covered history',
          duration(dimension.durationsMs.unavailable ?? 0), unknownNote]);
        else {
          cameraRows.push([cameraLabel, ar ? 'مدة العبث المؤكد ضمن السجل المغطى' : 'Confirmed tamper time in covered history',
            duration(dimension.durationsMs.confirmed ?? 0), unknownNote]);
          if ((dimension.durationsMs.suspected ?? 0) > 0) cameraRows.push([cameraLabel,
            ar ? 'مدة الاشتباه بالعبث ضمن السجل المغطى' : 'Suspected tamper time in covered history',
            duration(dimension.durationsMs.suspected!), unknownNote]);
        }
      }
      for (const detection of tamper?.detections ?? []) {
        cameraRows.push([cameraLabel, detection.state === 'confirmed' ? ar ? 'عبث مؤكد مسجل' : 'Recorded confirmed tamper'
          : ar ? 'رصد عبث مشتبه به' : 'Suspected tamper detection',
        `${date(detection.from)}${detection.to !== detection.from ? ` – ${date(detection.to)}` : ''}`,
        ar ? 'فترة رصد؛ مدة العبث المستمر غير معروفة.' : 'Observation span; continuous tamper duration is unknown.']);
      }
      if ((tamper?.detections.length ?? 0) > 0) actions.push({
        text: ar ? `رُصد عبث مشتبه به للكاميرا «${cameraLabel}». افحص وجود حجب أو تحريك وتأكد مما إذا كان متوقعاً قبل تحديد السبب.`
          : `Suspected tamper was detected for “${cameraLabel}”. Inspect it for obstruction or movement and confirm whether this was expected before determining the cause.`,
        evidenceIds: tamper!.detections.map(row => row.id),
      });
      for (const dimension of camera.dimensions.filter(row => row.dimension !== 'tamper')) {
        for (const detection of dimension.detections) cameraRows.push([cameraLabel,
          dimension.dimension === 'connectivity' ? ar ? 'رصد متعلق بالاتصال' : 'Connectivity observation'
            : ar ? 'رصد متعلق بالتسجيل' : 'Recording observation',
          `${date(detection.from)}${detection.to !== detection.from ? ` – ${date(detection.to)}` : ''}`,
          ar ? 'فترة رصد؛ مدة الحالة المستمرة غير معروفة.' : 'Observation span; continuous condition duration is unknown.']);
      }
    }
    if (history.status !== 'available') limitations.add(ar
      ? 'سجل حالة الكاميرات المستمر غير مكتمل. لا يمكن استنتاج مدة الانقطاع أو العبث من اللقطة الحالية.'
      : 'Continuous camera history is incomplete. Outage or tamper duration cannot be inferred from the current snapshot.');
  } else limitations.add(ar ? 'لم يتوفر سجل موثق لمدة انقطاع الكاميرات أو العبث بها.' : 'Verified camera outage and tamper-duration history was not available.');
  const scope = history?.scope;
  for (const media of report.verifiedIncidentRecordings ?? []) {
    const detection = history?.cameras.find(camera => camera.cameraId === media.cameraId)?.dimensions
      .flatMap(row => row.detections).find(row => row.id === media.incidentId);
    if (!scope || !detection || media.tenantId !== scope.tenantId || !media.confirmedAvailable || !media.authorized || !media.recordingId ||
        (scope.siteId !== 'all' && media.siteId !== scope.siteId) || !scope.cameraIds.includes(media.cameraId) ||
        !finite(media.from) || !finite(media.to) || media.to <= media.from || media.from > detection.from || media.to < detection.to) continue;
    actions.push({ text: ar ? `راجع التسجيل المتاح المرتبط بالحادثة ${media.incidentId}.`
      : `Review the available recording linked to incident ${media.incidentId}.`, evidenceIds: [media.incidentId, media.recordingId] });
  }
  const sourceRows = Object.values(report.siteFacts?.sources ?? {});
  if (sourceRows.some(source => source.status !== 'available')) limitations.add(ar
    ? 'بعض مصادر البيانات غير مكتملة أو غير متاحة؛ لا تمثل القيم المتاحة إجماليات شاملة.'
    : 'Some data sources are incomplete or unavailable; available values are not necessarily complete totals.');
  if (report.reportCoverage?.status === 'partial') limitations.add(ar
    ? 'لم تكتمل تغطية جميع مصادر التقرير.' : 'Coverage of all report sources was not established.');
  const otherRows: string[][] = [];
  for (const adapter of REPORT_FEATURE_ADAPTERS) {
    const source = report.siteFacts?.sources[adapter.id];
    const coverage = report.reportCoverage?.sources.find(row => row.id === adapter.id);
    if (!source || source.attribution === 'tenant_wide' || !['available', 'partial'].includes(source.status) ||
        !coverage || !['available', 'partial'].includes(coverage.status)) continue;
    for (const metric of adapter.metrics) {
      const factId = `S-${adapter.id}-${metric.key}`;
      const fact = report.reportCoverage?.facts[factId];
      if (!fact || fact.sourceId !== adapter.id || fact.unit !== metric.unit || !['available', 'partial'].includes(fact.status) ||
          !coverage.factIds.includes(factId) || !finite(source.metrics?.[metric.key])) continue;
      const statement = report.reportFactCatalogue?.[factId]?.trim();
      if (!statement) throw new Error('The frozen report fact catalogue is incomplete; an approved finding cannot be displayed.');
      otherRows.push([statement]);
    }
  }
  const activityRows = (facts?.byType ?? []).filter(row => finite(row.count)).map(row => [
    reportAlertTypeLabel(row, i18n.locale), n(row.count), facts?.completeness === 'partial' ? ar ? 'تغطية جزئية' : 'Partial coverage' : '',
  ]);
  const forecast = report.forecast;
  const outlook = forecast?.status === 'available' && forecast.quality.accepted && forecast.forecast.length > 0 &&
    forecast.forecast.every(row => finite(row.point) && finite(row.lower) && finite(row.upper) && row.lower <= row.point && row.point <= row.upper) ? {
    headers: ar ? ['اليوم', 'التقدير', 'النطاق التجريبي'] : ['Day', 'Estimate', 'Empirical range'],
    rows: forecast.forecast.map(row => [row.day, n(row.point), `${n(row.lower)} – ${n(row.upper)}`]),
    note: ar ? `توقع لعدد أحداث الرصد اليومية. النطاقات مقدرة من الأخطاء التاريخية وليست ضماناً. ${forecast.quality.demonstratedGain ? 'أظهرت الاختبارات الحديثة تحسناً في الدقة مقارنة بخطوط الأساس البسيطة.' : 'لم تثبت الاختبارات الحديثة تحسناً في الدقة مقارنة بخطوط الأساس البسيطة.'}`
      : `Forecast of daily detection counts. Ranges are estimated from historical errors and are not guaranteed. ${forecast.quality.demonstratedGain ? 'Recent testing showed an accuracy gain over the simple baselines.' : 'Recent testing did not establish an accuracy gain over the simple baselines.'}`,
  } : null;
  const fallbackOverview = facts ? (ar
    ? `سُجلت ${n(facts.total)} حادثة خلال هذه الفترة.${facts.completeness === 'partial' ? ' السجلات المتاحة غير مكتملة.' : ''}`
    : `${n(facts.total)} incidents were recorded during this period.${facts.completeness === 'partial' ? ' Available records are incomplete.' : ''}`)
    : ar ? 'تعذر إعداد ملخص موثق للحوادث لهذه الفترة.' : 'A verified incident summary could not be established for this period.';
  return {
    title: withTestReplay(ar ? 'ملخص السلامة والنشاط' : 'Safety and activity summary', isTestReplay(report.meta)),
    site: report.meta.siteName, window: `${date(report.meta.dateFrom ?? report.meta.generatedAt)} – ${date(report.meta.dateTo ?? report.meta.generatedAt)} (${timezone})`,
    overview: report.summary.text.trim() || fallbackOverview,
    headings: ar ? { findings: 'ما حدث وما يستدعي الانتباه', other: 'نتائج أخرى موثقة', activity: 'الحوادث المسجلة', cameras: 'سجل الكاميرات والتغطية', actions: 'الخطوات المقترحة', outlook: 'نظرة مستقبلية', limits: 'حدود هذا التقرير' }
      : { findings: 'What happened and what matters', other: 'Other verified findings', activity: 'Recorded incidents', cameras: 'Camera history and coverage', actions: 'Suggested next steps', outlook: 'Outlook', limits: 'Limits of this report' },
    findings, activity: { headers: ar ? ['نوع الحادثة', 'العدد', 'التغطية'] : ['Incident type', 'Count', 'Coverage'], rows: activityRows },
    otherFindings: { headers: [ar ? 'النتيجة المسجلة وحدودها' : 'Recorded finding and its limits'], rows: otherRows },
    cameras: { headers: ar ? ['الكاميرا', 'الملاحظة', 'الفترة أو المدة', 'حدود التفسير'] : ['Camera', 'Observation', 'Period or duration', 'Interpretation limit'], rows: cameraRows },
    actions, outlook, limitations: [...limitations], reportId: report.meta.reportId, generatedAt: date(report.meta.generatedAt),
    attachmentNotice: ar ? 'أُرفق التقرير بصيغة PDF.' : 'The report PDF is attached.',
  };
}

export function renderReportCustomerHtml(presentation: ReportCustomerPresentation, options: {
  locale: string; direction: string; charts?: { hourlyFootfall?: string; occupancyCurve?: string; incidents?: string; incidentCaption?: string }; email?: boolean;
}): string {
  if (presentation.business) return renderBusinessReportHtml(presentation, options);
  const p = presentation;
  const escape = (value: unknown) => escapeHtml(String(value ?? ''));
  const table = (headers: string[], rows: string[][]) => `<table><thead><tr>${headers.map(value => `<th>${escape(value)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(value => `<td dir="auto">${escape(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const section = (title: string, body: string) => `<section><h2>${escape(title)}</h2>${body}</section>`;
  const charts = options.email ? '' : [
    options.charts?.incidents ? `<figure><figcaption>${escape(options.charts.incidentCaption)}</figcaption><img alt="${options.locale === 'ar' ? 'عدد الحوادث لكل فترة' : 'Incident count per interval'}" src="${escape(options.charts.incidents)}" /></figure>` : '',
    options.charts?.hourlyFootfall ? `<figure><figcaption>${options.locale === 'ar' ? 'الدخول حسب الوقت — عدد حالات الدخول' : 'Entries over time — entry count'}</figcaption><img alt="${options.locale === 'ar' ? 'الدخول حسب الوقت' : 'Entries over time'}" src="${escape(options.charts.hourlyFootfall)}" /></figure>` : '',
    options.charts?.occupancyCurve ? `<figure><figcaption>${options.locale === 'ar' ? 'قراءات الأشخاص حسب الوقت — عدد الأشخاص' : 'People readings over time — people count'}</figcaption><img alt="${options.locale === 'ar' ? 'قراءات الأشخاص حسب الوقت' : 'People readings over time'}" src="${escape(options.charts.occupancyCurve)}" /></figure>` : '',
  ].join('');
  return `<!doctype html><html lang="${escape(options.locale)}" dir="${escape(options.direction)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(p.title)} — ${escape(p.site)}</title><style>
    @page{size:A4;margin:16mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#142434;background:#fff;margin:0;font-size:11pt;line-height:1.5}.document{max-width:960px;margin:auto;padding:28px}h1{font-size:25pt;line-height:1.2;margin:0 0 8px}h2{font-size:15pt;margin:0 0 10px}header{border-bottom:3px solid #008875;padding-bottom:16px;margin-bottom:22px}.site{font-size:17pt;font-weight:bold}.period,.note,footer{color:#475569;font-size:9pt}.overview{font-size:12pt}section{margin:20px 0;break-inside:avoid}table{width:100%;border-collapse:collapse;font-size:10pt}thead{display:table-header-group}th,td{text-align:start;padding:8px;border-bottom:1px solid #dbe3e8;vertical-align:top}th{background:#eef5f4}tr{break-inside:avoid}ul,ol{padding-inline-start:24px}li{margin:8px 0}figure{margin:18px 0;break-inside:avoid}figure img{width:100%;height:auto}footer{border-top:1px solid #cbd5e1;margin-top:24px;padding-top:10px;overflow-wrap:anywhere}@media print{.document{padding:0}section{break-inside:auto}h2{break-after:avoid}}
    </style></head><body><main class="document"><header><h1>${escape(p.title)}</h1><div class="site" dir="auto">${escape(p.site)}</div><p class="period">${escape(p.window)}</p><p class="overview" dir="auto">${escape(p.overview)}</p></header>
    ${p.findings.length ? section(p.headings.findings, `<ul>${p.findings.map(row => `<li><strong>${escape(row.label)}: ${escape(row.value)}</strong>${row.note ? `<br><span class="note">${escape(row.note)}</span>` : ''}</li>`).join('')}</ul>`) : ''}
    ${p.activity.rows.length ? section(p.headings.activity, table(p.activity.headers, p.activity.rows)) : ''}${charts}
    ${p.otherFindings.rows.length ? section(p.headings.other, table(p.otherFindings.headers, p.otherFindings.rows)) : ''}
    ${p.cameras.rows.length ? section(p.headings.cameras, table(p.cameras.headers, p.cameras.rows)) : ''}
    ${p.actions.length ? section(p.headings.actions, `<ol>${p.actions.map(action => `<li dir="auto">${escape(action.text)}</li>`).join('')}</ol>`) : ''}
    ${p.outlook ? section(p.headings.outlook, table(p.outlook.headers, p.outlook.rows) + `<p class="note">${escape(p.outlook.note)}</p>`) : ''}
    ${p.limitations.length ? section(p.headings.limits, `<ul>${p.limitations.map(value => `<li>${escape(value)}</li>`).join('')}</ul>`) : ''}
    ${options.email ? `<p>${escape(p.attachmentNotice)}</p>` : ''}<footer>${escape(p.reportId)} · ${escape(p.generatedAt)}</footer></main></body></html>`;
}

export function reportCustomerText(p: ReportCustomerPresentation): string {
  if (p.business) return businessReportText(p);
  return [p.title, p.site, p.window, p.overview,
    ...(p.findings.length ? [p.headings.findings, ...p.findings.map(row => `${row.label}: ${row.value}${row.note ? ` — ${row.note}` : ''}`)] : []),
    ...(p.activity.rows.length ? [p.headings.activity, ...p.activity.rows.map(row => row.filter(Boolean).join(' | '))] : []),
    ...(p.otherFindings.rows.length ? [p.headings.other, ...p.otherFindings.rows.map(row => row.join(' | '))] : []),
    ...(p.cameras.rows.length ? [p.headings.cameras, ...p.cameras.rows.map(row => row.filter(Boolean).join(' | '))] : []),
    ...(p.actions.length ? [p.headings.actions, ...p.actions.map((action, index) => `${index + 1}. ${action.text}`)] : []),
    ...(p.outlook ? [p.headings.outlook, ...p.outlook.rows.map(row => row.join(' | ')), p.outlook.note] : []),
    ...(p.limitations.length ? [p.headings.limits, ...p.limitations] : []), p.attachmentNotice, p.reportId, p.generatedAt,
  ].join('\n\n');
}

function businessCopy(locale: string) {
  return locale === 'ar' ? {
    purpose:'هدف التقرير',configuration:'إعدادات النطاق عند',period:'هذه الفترة',reference:'فترة المقارنة',change:'التغير',
    metric:'المقياس',value:'النتيجة',basis:'الفترة أو وقت الرصد',coverage:'ما الذي تغطيه هذه النتيجة',health:'حالة الكاميرات',
    missing:'فترات بلا بيانات',changes:'تغييرات تؤثر في المقارنة',incidents:'الحوادث التي تساعد في تفسير النتائج',
    when:'متى',where:'أين',what:'ما الذي رُصد',state:'حالة السجل',lastObserved:'آخر رصد',
    actions:'الخطوات التالية ولماذا',continuity:'المتابعة من الفترات السابقة',limits:'حدود الاستنتاج',
    scope:'الإعدادات وتوفر البيانات',feature:'الميزة',notConfigured:'غير مهيأة في هذا النطاق',unknownConfiguration:'لم يُتحقق من الإعدادات',
    partial:'تغطية جزئية',unavailable:'البيانات غير متاحة',available:'بيانات متاحة',unknown:'غير معروف',
    test:'بيانات اختبار — يتضمن هذا التقرير بيانات محاكاة ولا يثبت نشاطاً فعلياً.',
    testShort:'بيانات اختبار',observed:'وقت الرصد',series:'سجل الفترة',gap:'الفجوات تعني أن البيانات غير متاحة؛ ولا تعني صفراً.',
  } : {
    purpose:'Report purpose',configuration:'Scope configuration as of',period:'This period',reference:'Comparison period',change:'Change',
    metric:'Measure',value:'Result',basis:'Period or observation time',coverage:'What this result covers',health:'Camera health',
    missing:'Missing periods',changes:'Changes affecting comparison',incidents:'Incidents that help explain the results',
    when:'When',where:'Where',what:'What was observed',state:'Record state',lastObserved:'Last observed',
    actions:'Next steps and why',continuity:'Follow-up from previous periods',limits:'Limits of the conclusion',
    scope:'Configuration and data availability',feature:'Feature',notConfigured:'Not configured in this scope',unknownConfiguration:'Configuration not verified',
    partial:'Partial coverage',unavailable:'Data unavailable',available:'Data available',unknown:'Unknown',
    test:'TEST DATA — this report includes simulated data and does not establish real activity.',
    testShort:'TEST DATA',observed:'Observed',series:'Period history',gap:'Gaps mean data is unavailable; they do not mean zero.',
  };
}

function businessDate(value: string | number, locale: string, timezone: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return businessCopy(locale).unknown;
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-US', {timeZone:timezone,
    year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(date);
}

type BusinessSeries = NonNullable<ReportBusinessAnalysis['sections'][number]['series']>[number];

/** Draw the owner's frozen intervals; never interpolate a missing measurement or period. */
function renderBusinessSeries(series: BusinessSeries, locale: string, timezone: string, synthetic: boolean): string {
  const e = (value: unknown) => escapeHtml(String(value ?? ''));
  const copy = businessCopy(locale);
  const points = [...series.points].sort((a,b) => a.from-b.from);
  const validIntervals = points.length > 0 && points.every((point,index) => Number.isFinite(point.from) && Number.isFinite(point.to) &&
    Number.isFinite(new Date(point.from).getTime()) && Number.isFinite(new Date(point.to).getTime()) &&
    point.to > point.from && (index === 0 || point.from >= points[index-1].to));
  const number = (value: number) => new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-US', {maximumFractionDigits:2}).format(value);
  const known = points.filter(point => typeof point.value === 'number' && Number.isFinite(point.value));
  const caption = `${series.label} (${series.unit}) · ${timezone}${synthetic ? ` · ${copy.testShort}` : ''}`;
  if (!validIntervals || known.length < 2) {
    if (!validIntervals) return `<p class="coverage-note">${e(series.label)}: ${e(copy.unavailable)}</p>`;
    return `<table class="series-values"><caption>${e(caption)}</caption><thead><tr><th>${e(copy.period)}</th><th>${e(copy.value)}</th></tr></thead><tbody>${points.map(point =>
      `<tr><td>${e(businessDate(point.from,locale,timezone))} – ${e(businessDate(point.to,locale,timezone))}</td><td>${point.value !== null && Number.isFinite(point.value) ? `${e(number(point.value))} ${e(series.unit)}` : e(copy.unknown)}</td></tr>`).join('')}</tbody></table>`;
  }
  const width=760,height=250,left=58,right=20,top=20,bottom=62,plotWidth=width-left-right,plotHeight=height-top-bottom;
  const from=points[0].from,to=points[points.length-1].to;
  const minimum=Math.min(0,...known.map(point=>point.value!)),dataMaximum=Math.max(0,...known.map(point=>point.value!));
  const maximum=dataMaximum===minimum?minimum+1:dataMaximum,range=maximum-minimum;
  const x=(point:typeof points[number])=>left+((point.from+point.to)/2-from)/(to-from)*plotWidth;
  const y=(value:number)=>top+(maximum-value)/range*plotHeight;
  const round=(value:number)=>Math.round(value*100)/100;
  const segments:string[][]=[];let segment:string[]=[];
  const dots=points.map((point,index)=>{
    if (point.value === null || !Number.isFinite(point.value)) {if(segment.length)segments.push(segment);segment=[];return '';}
    const cx=round(x(point)),cy=round(y(point.value));segment.push(`${cx},${cy}`);
    if(index<points.length-1&&points[index+1].from>point.to){segments.push(segment);segment=[];}
    return `<circle cx="${cx}" cy="${cy}" r="3" fill="#087f77"><title>${e(businessDate(point.from,locale,timezone))} – ${e(businessDate(point.to,locale,timezone))}: ${e(number(point.value))} ${e(series.unit)}</title></circle>`;
  }).join('');
  if(segment.length)segments.push(segment);
  const paths=segments.filter(row=>row.length>1).map(row=>`<polyline points="${row.join(' ')}" fill="none" stroke="#087f77" stroke-width="2.5"/>`).join('');
  const ticks=known.every(point=>Number.isInteger(point.value))&&range<=4
    ? Array.from({length:Math.floor(range)+1},(_,index)=>minimum+index)
    : Array.from({length:5},(_,index)=>minimum+range*index/4);
  const grid=ticks.map(value=>`<line x1="${left}" y1="${round(y(value))}" x2="${width-right}" y2="${round(y(value))}" stroke="#dbe5e8"/><text x="${left-8}" y="${round(y(value)+4)}" text-anchor="end">${e(number(value))}</text>`).join('');
  const dateFormatter=new Intl.DateTimeFormat(locale === 'ar'?'ar-EG':'en-US',{timeZone:timezone,month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const stride=Math.max(1,Math.ceil(points.length/4));
  const labels=points.filter((_,index)=>index%stride===0).map(point=>`<text x="${round(x(point))}" y="${height-bottom+23}" text-anchor="middle">${e(dateFormatter.format(point.from))}</text>`).join('');
  const hasGaps=known.length!==points.length||points.some((point,index)=>index>0&&point.from>points[index-1].to);
  return `<figure class="business-chart"><figcaption>${e(caption)}</figcaption><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${e(caption)}" viewBox="0 0 ${width} ${height}"><title>${e(caption)}</title>${grid}${labels}${paths}${dots}</svg>${hasGaps?`<p class="coverage-note">${e(copy.gap)}</p>`:''}</figure>`;
}

function renderBusinessReportHtml(p: ReportCustomerPresentation, options:{locale:string;direction:string;email?:boolean}):string {
  const analysis=p.business!;const c=businessCopy(options.locale),timezone=p.timezone??'UTC';
  const e=(value:unknown)=>escapeHtml(String(value??''));
  const date=(value:string|number)=>businessDate(value,options.locale,timezone);
  const list=(values:string[])=>values.length?`<ul>${values.map(value=>`<li>${e(value)}</li>`).join('')}</ul>`:'';
  const table=(headers:string[],rows:string[][])=>`<table><thead><tr>${headers.map(value=>`<th>${e(value)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(value=>`<td dir="auto">${e(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const sections=analysis.sections.filter(section=>section.configured!=='not_configured').map(section=>{
    const coverage=section.coverage;
    const status=section.status==='partial'?c.partial:section.status==='unavailable'?c.unavailable:c.available;
    const comparison=section.comparison;
    return `<section class="business-section"><div class="section-kicker">${e(status)}${section.configured==='unknown'?` · ${e(c.unknownConfiguration)}`:''}</div><h2>${e(section.title)}</h2><p class="question">${e(section.question)}</p><p class="section-story">${e(section.summary)}</p>
      ${section.findings.map(finding=>`<article class="finding"><h3>${e(finding.title)}</h3><p>${e(finding.statement)}</p></article>`).join('')}
      ${section.metrics.length?table([c.metric,c.value,c.basis],section.metrics.map(metric=>[metric.label,`${metric.value}${metric.unit?` ${metric.unit}`:''}`,[metric.timeBasis,metric.observedAt?`${c.observed}: ${date(metric.observedAt)}`:''].filter(Boolean).join(' · ')])):''}
      ${comparison?`<div class="comparison"><h3>${e(comparison.label)}</h3>${comparison.status==='available'?table([c.period,c.reference,c.change],[[comparison.current??c.unknown,comparison.baseline??c.unknown,comparison.change??c.unknown]]):`<p>${e(comparison.reason??c.unavailable)}</p>`}</div>`:''}
      ${(section.series??[]).map(series=>renderBusinessSeries(series,options.locale,timezone,analysis.syntheticTestData)).join('')}
      <aside class="coverage"><h3>${e(c.coverage)}</h3><p>${e(coverage.statement)}</p><p><strong>${e(c.health)}:</strong> ${e(coverage.cameraHealth)}</p>
      ${coverage.missingPeriods?.length?`<p><strong>${e(c.missing)}:</strong> ${coverage.missingPeriods.map(period=>`${e(date(period.from))} – ${e(date(period.to))}`).join('; ')}</p>`:''}
      ${coverage.changes.length?`<h4>${e(c.changes)}</h4>${list(coverage.changes)}`:''}</aside></section>`;
  }).join('');
  const unconfigured=analysis.sections.filter(section=>section.configured==='not_configured');
  const incidentRows=analysis.incidents.map(incident=>[
    `${date(incident.when)}${incident.lastObservedAt!==undefined?` · ${c.lastObserved}: ${date(incident.lastObservedAt)}`:''}`,
    incident.where,`${incident.type}: ${incident.what}`,incident.state,
  ]);
  return `<!doctype html><html lang="${e(options.locale)}" dir="${e(options.direction)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${e(p.title)} — ${e(p.site)}</title><style>
    @page{size:A4;margin:16mm 15mm 18mm}*{box-sizing:border-box}body{margin:0;background:#fff;color:#172c3c;font:10.5pt/1.48 Arial,sans-serif}.business-document{max-width:960px;margin:auto;padding:28px}header{border-bottom:3px solid #087f77;margin-bottom:24px;padding-bottom:16px}h1{font-size:25pt;line-height:1.16;margin:0 0 8px}h2{font-size:17pt;margin:3px 0 9px}h3{font-size:11pt;margin:12px 0 5px}h4{font-size:10pt;margin:8px 0 4px}p{margin:7px 0}.site-name{font-size:16pt;font-weight:bold}.period,.configuration,.coverage-note,.section-kicker,footer{font-size:9pt;color:#4a6171}.purpose{font-size:12pt}.overview{font-size:11pt;white-space:pre-line}.business-section{margin:25px 0;padding-top:7px;border-top:1px solid #cfdddf}.section-kicker{font-weight:bold;color:#087568}.question{font-weight:bold}.section-story{font-size:11pt}.finding{border-inline-start:3px solid #7bb9b1;padding-inline-start:12px;margin:13px 0}.finding h3{margin-top:0}.coverage{background:#f2f6f6;padding:10px 13px;margin-top:13px;font-size:9pt}.coverage h3{margin-top:0}table{width:100%;border-collapse:collapse;table-layout:fixed;margin:12px 0;font-size:9.2pt}thead{display:table-header-group}th,td{text-align:start;padding:7px 8px;border-bottom:1px solid #dbe5e8;vertical-align:top;overflow-wrap:anywhere}th{background:#eaf2f1;font-weight:bold}tr{break-inside:avoid}caption,figcaption{text-align:start;font-size:10pt;font-weight:bold;margin:7px 0}figure{margin:16px 0;break-inside:avoid}.business-chart svg{display:block;width:100%;max-height:250px;font:11px Arial,sans-serif;fill:#4a6171}.test-banner{border:2px solid #a33b18;background:#fff3df;color:#772600;padding:12px;font-weight:bold;margin:0 0 18px}.test-stamp{display:none}ul,ol{padding-inline-start:22px}li{margin:6px 0}.actions li{padding-inline-start:3px;margin:10px 0}footer{border-top:1px solid #cfdddf;padding-top:10px;margin-top:24px;overflow-wrap:anywhere}@media print{.business-document{padding:0}h2,h3,h4,.question{break-after:avoid}section,article,aside{break-inside:auto}.finding{break-inside:avoid}.test-stamp{display:block;position:fixed;bottom:-11mm;inset-inline-end:0;font-size:8pt;color:#a33b18}}
    </style></head><body><main class="business-document">${analysis.syntheticTestData?`<div class="test-banner" role="note">${e(c.test)}</div><div class="test-stamp">${e(c.testShort)}</div>`:''}<header><h1>${e(p.title)}</h1><div class="site-name" dir="auto">${e(p.site)}</div><p class="period">${e(p.window)}</p><p class="purpose"><strong>${e(c.purpose)}:</strong> ${e(analysis.purpose)}</p>${p.overview&&p.overview!==analysis.purpose?`<p class="overview">${e(p.overview)}</p>`:''}<p class="configuration">${e(c.configuration)}: ${e(date(analysis.configurationAsOf))}</p></header>
    ${p.findings.length?`<section><h2>${e(options.locale==='ar'?'السياق المتحقق منه':'Verified context')}</h2><ul>${p.findings.map(finding=>`<li><strong>${e(finding.label)}: ${e(finding.value)}</strong>${finding.note?`<br>${e(finding.note)}`:''}</li>`).join('')}</ul></section>`:''}
    ${sections}
    ${analysis.incidents.length?`<section><h2>${e(c.incidents)}</h2>${table([c.when,c.where,c.what,c.state],incidentRows)}</section>`:''}
    ${p.actions.length?`<section class="actions"><h2>${e(c.actions)}</h2><ol>${p.actions.map(action=>`<li>${e(action.text)}</li>`).join('')}</ol></section>`:''}
    <section><h2>${e(c.continuity)}</h2><p>${e(analysis.continuity.statement)}</p></section>
    ${unconfigured.length?`<section><h2>${e(c.scope)}</h2>${table([c.feature,c.scope],unconfigured.map(section=>[section.title,`${c.notConfigured}. ${section.summary} ${section.coverage.statement}`]))}</section>`:''}
    ${p.outlook?`<section><h2>${e(p.headings.outlook)}</h2>${table(p.outlook.headers,p.outlook.rows)}<p class="coverage-note">${e(p.outlook.note)}</p></section>`:''}
    ${p.limitations.length?`<section><h2>${e(c.limits)}</h2>${list(p.limitations)}</section>`:''}
    ${options.email?`<p>${e(p.attachmentNotice)}</p>`:''}<footer>${e(p.reportId)} · ${e(p.generatedAt)}</footer></main></body></html>`;
}

function businessReportText(p:ReportCustomerPresentation):string {
  const analysis=p.business!,locale=p.locale??'en',c=businessCopy(locale),timezone=p.timezone??'UTC';
  const date=(value:string|number)=>businessDate(value,locale,timezone);
  return [analysis.syntheticTestData?c.test:'',p.title,p.site,p.window,analysis.purpose,p.overview,`${c.configuration}: ${date(analysis.configurationAsOf)}`,
    ...p.findings.map(finding=>`${finding.label}: ${finding.value}${finding.note?` — ${finding.note}`:''}`),
    ...analysis.sections.flatMap(section=>section.configured==='not_configured'?[`${section.title}: ${c.notConfigured}. ${section.summary} ${section.coverage.statement}`]:[
      section.title,section.question,section.summary,...section.findings.map(finding=>`${finding.title}: ${finding.statement}`),
      ...section.metrics.map(metric=>`${metric.label}: ${metric.value}${metric.unit?` ${metric.unit}`:''} · ${metric.timeBasis}${metric.observedAt?` · ${c.observed}: ${date(metric.observedAt)}`:''}`),
      ...(section.comparison?[section.comparison.label,section.comparison.status==='available'?`${c.period}: ${section.comparison.current??c.unknown} · ${c.reference}: ${section.comparison.baseline??c.unknown} · ${c.change}: ${section.comparison.change??c.unknown}`:section.comparison.reason??c.unavailable]:[]),
      ...(section.series??[]).flatMap(series=>[`${series.label} (${series.unit})`,...series.points.map(point=>`${date(point.from)} – ${date(point.to)}: ${point.value===null?c.unknown:`${point.value} ${series.unit}`}`)]),
      `${c.coverage}: ${section.coverage.statement}`,`${c.health}: ${section.coverage.cameraHealth}`,
      ...(section.coverage.missingPeriods??[]).map(period=>`${c.missing}: ${date(period.from)} – ${date(period.to)}`),...section.coverage.changes,
    ]),
    ...(analysis.incidents.length?[c.incidents,...analysis.incidents.map(incident=>`${date(incident.when)}${incident.lastObservedAt!==undefined?` · ${c.lastObserved}: ${date(incident.lastObservedAt)}`:''} · ${incident.where} · ${incident.type}: ${incident.what} · ${incident.state}`)]:[]),
    ...(p.actions.length?[c.actions,...p.actions.map((action,index)=>`${index+1}. ${action.text}`)]:[]),c.continuity,analysis.continuity.statement,
    ...(p.outlook?[p.headings.outlook,p.outlook.headers.join(' · '),...p.outlook.rows.map(row=>row.join(' · ')),p.outlook.note]:[]),
    ...(p.limitations.length?[c.limits,...p.limitations]:[]),p.attachmentNotice,p.reportId,p.generatedAt,
  ].filter(Boolean).join('\n\n');
}
