import type { ReportTemplateData } from './report-contract';
import type { ReportOperatorFacts } from './report-metrics';
import type { SiteReportFacts } from './report-site-facts';

// Sentence values are frozen with the run. The model can select IDs, never author facts.
export function buildSummaryCatalogue(report: ReportTemplateData & {
  operatorFacts?: ReportOperatorFacts; siteFacts?: SiteReportFacts;
}): Record<string, string> {
  const catalogue: Record<string, string> = {};
  const arabic = report.meta.locale === 'ar';
  const boundary = report.operatorFacts?.boundaries[0];
  for (const claim of report.evidence?.claims ?? []) {
    if (claim.id === 'C-005' || claim.status === 'unavailable') continue;
    const time = claim.id === 'C-003' ? boundary?.dayEntries.observedAt :
      claim.id === 'C-004' ? boundary?.mallEstimate.observedAt : undefined;
    let sentence = claim.text;
    if (arabic) {
      if (claim.id === 'C-001') {
        const health = report.siteFacts?.sources.systemHealth;
        const observations = health?.observedFrom && health.dataThrough
          ? `أوقات رصد المصدر المؤرخة المتاحة والمحتفظ بها من ${health.observedFrom} حتى ${health.dataThrough}.`
          : 'لا تتوفر أوقات رصد مؤرخة صالحة للمصدر.';
        sentence = `${report.kpis.cameraOffline ?? 0} من ${report.kpis.cameraTotal ?? 0} كاميرات مهيأة ذات حالة توقف مؤكدة في لقطة الحالة المحتفظ بها؛ وقت التقاط اللقطة ${health?.capturedAt ?? health?.timeBasis.match(/captured at ([^;]+)/)?.[1] ?? 'غير متاح'}. ${observations} أوقات الرصد المفقودة أو غير الصالحة تبقى غير معروفة. لا تثبت هذه اللقطة التوافر التاريخي.`;
      }
      if (claim.id === 'C-002') sentence = `تم تسجيل ${report.alerts.total} حادثة مجمعة وفق وقت الكشف خلال الفترة [${report.meta.dateFrom}, ${report.meta.dateTo ?? report.meta.generatedAt}).`;
      if (claim.id === 'C-003') sentence = `سجل مصدر التحليلات ${boundary?.dayEntries.value} دخولاً خلال يوم العمل؛ وقت الرصد ${time}.`;
      if (claim.id === 'C-004') sentence = `تقدير عدد الأشخاص ${boundary?.mallEstimate.value} شخصاً، محسوب من الرصيد الافتتاحي زائد الدخول ناقص الخروج؛ وقت الرصد ${time}. هذا تقدير وليس قياساً مباشراً للإشغال الحالي.`;
    } else if (time) sentence += ` Observed at ${time}; reporting-day basis.`;
    if (claim.status === 'partial') sentence = (arabic ? 'تغطية المصدر جزئية؛ الأعداد المتاحة ليست إجماليات كاملة. ' : 'Source coverage is partial; available counts are not complete totals. ') + sentence;
    catalogue[claim.id] = sentence;
  }
  const interval = report.siteFacts ? `[${new Date(report.siteFacts.scope.from).toISOString()}, ${new Date(report.siteFacts.scope.to).toISOString()})` : '';
  for (const [name,source] of Object.entries(report.siteFacts?.sources ?? {})) {
    if (source.status === 'unavailable' || !source.capturedAt || !source.completeness || !source.metrics) continue;
    const m = source.metrics;
    let sentence = '';
    if (name === 'lprPolicies') sentence = arabic ? `مخزون سياسات المركبات الحالي على مستوى المستأجر ${m.policyInventory} سياسة عند ${source.capturedAt}؛ لا يمثل مخزوناً خاصاً بالموقع.` : `Current tenant-wide vehicle policy inventory was ${m.policyInventory} policies at ${source.capturedAt}; site attribution is unavailable.`;
    if (name === 'lpr') sentence = arabic ? `تم الاحتفاظ بـ ${m.totalVisits} زيارة مركبة حسب وقت الدخول في الفترة ${interval}.` : `${m.totalVisits} retained vehicle visits entered during ${interval}.`;
    if (name === 'lprDecisions') sentence = arabic ? `${m.decisionEvents} أحداث قرار للمشغل على ${m.distinctDecidedVisits} زيارات مختلفة حسب وقت القرار في ${interval}.` : `${m.decisionEvents} operator decision events affected ${m.distinctDecidedVisits} distinct visits by decision time during ${interval}.`;
    if (name === 'lprActors') sentence = arabic ? `${m.distinctActors} هويات مشغلين موثقة مختلفة في ${m.decisionEvents} أحداث قرار حسب وقت القرار في ${interval}؛ هوية المشغل غير معروفة في ${m.unknownActorEvents} أحداث.` : `${m.distinctActors} distinct verified actors across ${m.decisionEvents} decision events by decision time during ${interval}; ${m.unknownActorEvents} events had an unknown actor.`;
    if (name === 'lprPolicyHits') sentence = arabic ? `سجلات قراءة المركبات المحتفظ بها حسب وقت حدوثها في ${interval}: ${m.policyHitEvents} ملاحظات تطابق سياسة و${m.noPolicyMatchEvents} دون تطابق؛ ${m.unknownPolicyEvaluationEvents} سجلات ذات تقييم سياسة غير معروف. رُصدت السياسة عند المعالجة الأولى من ${source.evaluatedFrom} حتى ${source.evaluatedThrough}، وليس بالضرورة عند وقت حدوث القراءة؛ لا يثبت ذلك تنفيذ بوابة أو تغطية تاريخية كاملة.` : `Retained recognitions by occurrence time during ${interval}: ${m.policyHitEvents} matched policy observations and ${m.noPolicyMatchEvents} no-match observations; ${m.unknownPolicyEvaluationEvents} records had unknown policy evaluation. Policy was observed at first processing from ${source.evaluatedFrom} to ${source.evaluatedThrough}, not necessarily in force at occurrence; this establishes neither physical gate execution nor complete history.`;
    if (name === 'watchlistProfiles') sentence = arabic ? `المخزون الحالي لقائمة المراقبة على مستوى المستأجر ${m.profileInventory} ملفات عند ${source.capturedAt}؛ لا يمثل مخزوناً خاصاً بالموقع.` : `Current tenant-wide Watchlist inventory was ${m.profileInventory} profiles at ${source.capturedAt}; site attribution is unavailable.`;
    if (name === 'watchlistProfileChanges') sentence = arabic ? `أحداث مزامنة الملفات المحتفظ بها على مستوى المستأجر حسب وقت حدوثها في ${interval}: ${m.profileChangeEvents} أحداث، ${m.profileUpserts} عمليات إضافة أو تحديث مجمعة و${m.profileDeletions} عمليات حذف. تقليم السجل وفجوات الإسقاط تمنع اعتبارها تاريخاً كاملاً للتغييرات؛ لا توجد نسبة للموقع المحدد.` : `Retained tenant-wide profile synchronization events by occurrence time during ${interval}: ${m.profileChangeEvents} events, ${m.profileUpserts} combined create/update upserts and ${m.profileDeletions} deletions. Stream trimming and projection gaps prevent complete mutation history; selected-site attribution is unavailable.`;
    if (name === 'watchlist') sentence = arabic ? `سجلات المطابقة المحتفظ بها في ${interval}: ${m.confirmedMatchAlerts} مؤكدة، ${m.belowThresholdMatchAlerts} دون الحد، ${m.indeterminateMatchAlerts} غير حاسمة، و${m.unknownDecisionMatchAlerts} مجهولة القرار.` : `Retained Watchlist records during ${interval}: ${m.confirmedMatchAlerts} confirmed matches, ${m.belowThresholdMatchAlerts} below threshold, ${m.indeterminateMatchAlerts} indeterminate, and ${m.unknownDecisionMatchAlerts} unknown decisions.`;
    if (name === 'recordings') sentence = arabic ? `اتحاد التغطية المفهرسة ${m.indexedCoverageMs} ملي ثانية كاميرا، والفجوات ${m.indexedGapsMs} ملي ثانية كاميرا في ${interval}، مع الحساب لكل كاميرا بشكل مستقل. التشغيل غير مثبت.` : `Indexed recording unions covered ${m.indexedCoverageMs} camera-milliseconds with ${m.indexedGapsMs} camera-milliseconds of gaps during ${interval}, calculated separately per camera. Playback is not established.`;
    if (name === 'recordingMedia') sentence = arabic ? `تغطية الوسائط المؤكدة ${m.mediaCoverageMs} ملي ثانية كاميرا في ${interval}؛ توافر ${m.unknownSegments} مقاطع مجهول. التشغيل غير مثبت.` : `Confirmed media unions covered ${m.mediaCoverageMs} camera-milliseconds during ${interval}; ${m.unknownSegments} segments had unknown availability. Playback is not established.`;
    if (!sentence) continue;
    if (source.status === 'partial') sentence = (arabic ? 'تغطية المصدر جزئية؛ ليست إجماليات كاملة. ' : 'Source coverage is partial; these are not complete totals. ') + sentence;
    catalogue[`S-${name}`] = sentence;
  }
  return catalogue;
}

export function buildSummaryCaveat(report: ReportTemplateData) {
  const unavailable = new Set((report.evidence?.claims ?? []).filter(c => c.status === 'unavailable').map(c => c.id));
  const ar = report.meta.locale === 'ar';
  return [
    unavailable.has('C-001') ? ar ? 'حالة الكاميرات الموثقة غير متاحة.' : 'Checked camera status is unavailable.' : '',
    unavailable.has('C-002') ? ar ? 'عدد الحوادث الموثق غير متاح.' : 'Checked incident totals are unavailable.' : '',
    unavailable.has('C-003') ? ar ? 'إجمالي الدخول ليوم التقرير غير متاح.' : 'Reporting-day entry totals are unavailable.' : '',
    unavailable.has('C-004') ? ar ? 'تقدير عدد الأشخاص غير متاح.' : 'The people estimate is unavailable.' : '',
  ].filter(Boolean).join(' ');
}
