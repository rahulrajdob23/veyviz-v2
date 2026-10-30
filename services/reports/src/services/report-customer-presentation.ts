import { createReportI18n } from '../i18n/report-i18n';
import { escapeHtml } from '../utils/html';
import type { ReportPdfData, ReportLocaleInput } from './report-pdf';
import type { ReportIncidentFacts } from './report-incident-facts';
import type { ReportOperatorFacts } from './report-metrics';
import type { SiteReportFacts } from './report-site-facts';
import type { ReportCameraHistory } from './report-camera-history';
import { REPORT_FEATURE_ADAPTERS, type ReportDataCoverage } from './report-evidence-package';
import { isTestReplay, withTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import { reportAlertTypeLabel } from './report-operator-labels';

export type ReportCustomerData = ReportPdfData & {
  reportPresentationVersion?: 'plain-v1'; reportCoverage?: ReportDataCoverage;
  reportFactCatalogue?: Record<string, string>;
  siteFacts?: SiteReportFacts; operatorFacts?: ReportOperatorFacts;
  incidentFacts?: ReportIncidentFacts; cameraHistory?: ReportCameraHistory;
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
