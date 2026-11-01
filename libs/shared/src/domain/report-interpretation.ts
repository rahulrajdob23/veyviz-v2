import type { ReportBusinessAnalysis } from './report-business';

export const REPORT_RELATION_ACTIONS = {
  observed_activity: 'review_area_pattern',
  compare_periods: 'review_period_change',
  repeated_incidents: 'review_repeat_incidents',
  review_active_incident: 'review_incident',
  evidence_gap: 'verify_incident_evidence',
  coverage_limits_conclusion: 'verify_source_coverage',
  camera_attention: 'inspect_camera',
} as const;
export type ReportRelation = keyof typeof REPORT_RELATION_ACTIONS;
export type ReportInsight = {
  unitId: string; relation: ReportRelation; action: string;
  evidenceFactIds: string[]; limitationFactIds: string[];
};
export type ReportInterpretation = {
  schemaVersion: 'report.interpretation.v1'; snapshotHash: string; insights: ReportInsight[];
};
export type ReportReasoningUnit = {
  id: string; subject: string; allowedRelations: ReportRelation[];
  evidenceFactIds: string[]; limitationFactIds: string[];
  section?: ReportBusinessAnalysis['sections'][number];
  incidents?: ReportBusinessAnalysis['incidents'];
  camera?: { label: string; dimension: string; knownMs: number; unknownMs: number };
};
export type ReportReasoningHealth = { labels: Record<string, string>; cameras: Array<{ cameraId: string; dimensions: Array<{
  dimension: string; knownMs: number; unknownMs: number; durationsMs: Partial<Record<string, number>>;
  detections: Array<{ state: string }>;
}> }> };
export type ReportReasoningContext = {
  schemaVersion: 'report.reasoning.v1'; snapshotHash: string; locale: string;
  syntheticTestData: boolean; globalFactIds: string[]; units: ReportReasoningUnit[];
};

/** Relations are admitted by frozen typed evidence, never by matching model prose. */
export function buildReportReasoningContext(business: ReportBusinessAnalysis, catalogue: Record<string, string>,
  snapshotHash: string, locale: string, health?: ReportReasoningHealth): ReportReasoningContext {
  const units: ReportReasoningUnit[] = [];
  const sections = business.sections.filter(section => section.configured === 'configured' || section.id === 'incident-review');
  sections.forEach((section, index) => {
    const prefix = `B-section-${index}`;
    const ids = Object.keys(catalogue).filter(id => id === prefix || id.startsWith(`${prefix}-`));
    const limits = ids.filter(id => id.endsWith('-coverage') || id.endsWith('-comparison-limit'));
    const relations: ReportRelation[] = [];
    if (section.status !== 'unavailable' && section.findings.length) relations.push('observed_activity');
    if (section.comparison?.status === 'available' && section.comparison.current &&
      section.comparison.baseline && section.comparison.change) relations.push('compare_periods');
    if (section.status !== 'available' || section.coverage.missingPeriods?.length || section.coverage.changes.length) {
      relations.push('coverage_limits_conclusion');
    }
    if (relations.length && ids.length) units.push({ id: prefix, subject: section.title, allowedRelations: relations,
      evidenceFactIds: ids.filter(id => !limits.includes(id)), limitationFactIds: limits, section });
  });
  const incidents = new Map<string, Array<{ row: ReportBusinessAnalysis['incidents'][number]; id: string }>>();
  business.incidents.forEach((row, index) => {
    // Unresolved camera/type identity cannot establish a repeating incident pattern.
    const key = row.cameraId && row.typeKey ? JSON.stringify([row.cameraId, row.typeKey]) : `single:${index}`;
    const group = incidents.get(key) ?? []; group.push({ row, id: `B-incident-${index}` }); incidents.set(key, group);
  });
  for (const group of incidents.values()) {
    const rows = group.map(item => item.row);
    const relations: ReportRelation[] = [];
    if (rows.length > 1 && new Set(rows.map(row => row.id)).size === rows.length) relations.push('repeated_incidents');
    if (rows.some(row => row.status === 'active')) relations.push('review_active_incident');
    if (rows.some(row => row.recordingAvailable !== true)) relations.push('evidence_gap');
    if (relations.length) units.push({ id: group[0].id, subject: `${rows[0].where}: ${rows[0].type}`,
      allowedRelations: relations, evidenceFactIds: group.map(item => item.id), limitationFactIds: [], incidents: rows });
  }
  health?.cameras.forEach((camera, index) => camera.dimensions.forEach(dimension => {
    const bad = dimension.dimension === 'tamper' ? ['suspected', 'confirmed'] : dimension.dimension === 'connectivity' ? ['offline'] : ['unavailable'];
    const observedProblem = bad.some(state => (dimension.durationsMs[state] ?? 0) > 0 || dimension.detections.some(event => event.state === state));
    const id = `B-camera-${index}-${dimension.dimension}`;
    if (observedProblem && Object.prototype.hasOwnProperty.call(catalogue, id)) units.push({ id,
      subject: health.labels[camera.cameraId] ?? (locale === 'ar' ? 'اسم الكاميرا غير متاح' : 'Camera name unavailable'),
      allowedRelations: ['camera_attention'], evidenceFactIds: [id], limitationFactIds: [],
      camera: { label: health.labels[camera.cameraId] ?? (locale === 'ar' ? 'اسم الكاميرا غير متاح' : 'Camera name unavailable'),
        dimension: dimension.dimension, knownMs: dimension.knownMs, unknownMs: dimension.unknownMs } });
  }));
  const assigned = new Set(units.flatMap(unit => [...unit.evidenceFactIds, ...unit.limitationFactIds]));
  const globalFactIds = Object.keys(catalogue).filter(id => !assigned.has(id));
  if (!units.length && globalFactIds.includes('B-coverage')) units.push({ id: 'B-coverage', subject: business.purpose,
    allowedRelations: ['coverage_limits_conclusion'], evidenceFactIds: ['B-coverage'], limitationFactIds: [],
  });
  return { schemaVersion: 'report.reasoning.v1', snapshotHash, locale, syntheticTestData: business.syntheticTestData,
    globalFactIds, units };
}

const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const keys = (value: Record<string, unknown>, expected: string[]) => Object.keys(value).sort().join(',') === [...expected].sort().join(',');
const ids = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 1_024 &&
  value.every(id => typeof id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,127}$/.test(id)) && new Set(value).size === value.length;
const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join('\0') === [...b].sort().join('\0');

export function validReportReasoningContext(value: unknown, catalogue: Record<string, string>): value is ReportReasoningContext {
  if (!object(value) || !keys(value, ['schemaVersion', 'snapshotHash', 'locale', 'syntheticTestData', 'globalFactIds', 'units']) ||
    value.schemaVersion !== 'report.reasoning.v1' || typeof value.snapshotHash !== 'string' || !/^[a-f0-9]{64}$/.test(value.snapshotHash) ||
    !['en', 'ar'].includes(value.locale as string) || typeof value.syntheticTestData !== 'boolean' || !ids(value.globalFactIds) ||
    !Array.isArray(value.units) || !value.units.length || value.units.length > 64 || JSON.stringify(value).length > 512_000) return false;
  const accounted = new Set(value.globalFactIds);
  const unitIds = new Set<string>();
  for (const unit of value.units) {
    if (!object(unit) || Object.keys(unit).some(key => !['id', 'subject', 'allowedRelations', 'evidenceFactIds', 'limitationFactIds', 'section', 'incidents', 'camera'].includes(key)) ||
      typeof unit.id !== 'string' || unitIds.has(unit.id) || typeof unit.subject !== 'string' || unit.subject.length > 8_000 ||
      !ids(unit.evidenceFactIds) || !unit.evidenceFactIds.length || !ids(unit.limitationFactIds) ||
      !Array.isArray(unit.allowedRelations) || !unit.allowedRelations.length ||
      !unit.allowedRelations.every(relation => typeof relation === 'string' && Object.prototype.hasOwnProperty.call(REPORT_RELATION_ACTIONS, relation))) return false;
    unitIds.add(unit.id);
    [...unit.evidenceFactIds, ...unit.limitationFactIds].forEach(id => accounted.add(id));
  }
  return same([...accounted], Object.keys(catalogue));
}

/** No arbitrary prose, URLs, numeric claims or executable actions cross this boundary. */
export function validateReportInterpretation(value: unknown, context: ReportReasoningContext): ReportInterpretation {
  if (!object(value) || !keys(value, ['schemaVersion', 'snapshotHash', 'insights']) ||
    value.schemaVersion !== 'report.interpretation.v1' || value.snapshotHash !== context.snapshotHash ||
    !Array.isArray(value.insights) || !value.insights.length || value.insights.length > 6) throw new Error('Invalid report interpretation');
  const seen = new Set<string>();
  for (const item of value.insights) {
    if (!object(item) || !keys(item, ['unitId', 'relation', 'action', 'evidenceFactIds', 'limitationFactIds']) ||
      !ids(item.evidenceFactIds) || !ids(item.limitationFactIds)) throw new Error('Invalid insight evidence');
    const unit = context.units.find(row => row.id === item.unitId);
    const relation = item.relation as ReportRelation;
    const identity = `${item.unitId}:${relation}`;
    if (!unit || seen.has(identity) || !unit.allowedRelations.includes(relation) ||
      item.action !== REPORT_RELATION_ACTIONS[relation] || !same(item.evidenceFactIds, unit.evidenceFactIds) ||
      !same(item.limitationFactIds, unit.limitationFactIds)) throw new Error('Unsupported report relationship');
    seen.add(identity);
  }
  return value as unknown as ReportInterpretation;
}

/** The server reconstructs this context from the freeze before accepting any model result. */
export function renderReportInterpretation(value: unknown, context: ReportReasoningContext, catalogue: Record<string, string>) {
  const analysis = validateReportInterpretation(value, context);
  const ar = context.locale === 'ar';
  const tr = (en: string, arabic: string) => ar ? arabic : en;
  return analysis.insights.map(insight => {
    const unit = context.units.find(row => row.id === insight.unitId)!;
    const section = unit.section, incidents = unit.incidents ?? [];
    let observation: string, meaning: string, action: string;
    switch (insight.relation) {
      case 'camera_attention':
        observation = catalogue[unit.evidenceFactIds[0]];
        meaning = unit.camera!.unknownMs > 0
          ? tr('Part of the camera history is unknown. Detection spans do not establish continuous physical fault or tamper duration.', 'جزء من سجل الكاميرا غير معروف. ولا تثبت فترات الرصد مدة عطل أو عبث فعلي مستمر.')
          : tr('The covered history supports the stated duration; it does not establish the cause.', 'يدعم السجل المغطى المدة المذكورة؛ ولا يثبت السبب.');
        action = unit.camera!.dimension === 'tamper'
          ? tr(`Inspect ${unit.subject} for obstruction or movement and confirm whether any change was expected.`, `افحص ${unit.subject} بحثاً عن عائق أو حركة وتحقق مما إذا كان التغيير متوقعاً.`)
          : tr(`Check ${unit.subject} and its ${unit.camera!.dimension === 'connectivity' ? 'connection' : 'recording configuration'}; verify recovery before treating coverage as restored.`, `تحقق من ${unit.subject} ومن ${unit.camera!.dimension === 'connectivity' ? 'اتصالها' : 'إعدادات تسجيلها'}؛ وتحقق من استعادة الحالة قبل اعتبار التغطية مستعادة.`); break;
      case 'repeated_incidents':
        observation = tr(`${incidents.length} retained incidents of this type were recorded at ${incidents[0].where}.`,
          `سُجلت ${incidents.length} حوادث محفوظة من هذا النوع في ${incidents[0].where}.`);
        meaning = tr('The repeated records warrant a joint review; they do not establish a common cause or a complete incident total.',
          'تستدعي السجلات المتكررة مراجعة مشتركة؛ ولا تثبت سبباً مشتركاً أو إجمالياً كاملاً للحوادث.');
        action = tr('Compare the incident timelines and outcomes to determine whether the same issue is recurring.', 'قارن أوقات الحوادث ونتائجها لتحديد ما إذا كانت المشكلة نفسها تتكرر.'); break;
      case 'review_active_incident':
        observation = tr(`${incidents.filter(row => row.status === 'active').length} retained incident records are marked active at ${incidents[0].where}.`,
          `${incidents.filter(row => row.status === 'active').length} سجلات حوادث محفوظة مصنفة نشطة في ${incidents[0].where}.`);
        meaning = tr('Active records need operator review; their status does not prove that the physical condition continues.', 'تحتاج السجلات النشطة إلى مراجعة المشغل؛ ولا تثبت حالتها استمرار الوضع الفعلي.');
        action = tr('Review the incident details and record the verified outcome.', 'راجع تفاصيل الحادث وسجل النتيجة المتحقق منها.'); break;
      case 'evidence_gap':
        observation = tr('Recording availability is unverified or unavailable for at least one of these incidents.', 'توافر التسجيل غير متحقق منه أو غير متاح لحادث واحد على الأقل من هذه الحوادث.');
        meaning = tr('The supplied records do not support visual confirmation of every incident.', 'السجلات المقدمة لا تدعم التأكيد المرئي لكل حادث.');
        action = tr('Review the incident details; establish evidence availability before relying on video.', 'راجع تفاصيل الحادث؛ وتحقق من توافر الأدلة قبل الاعتماد على الفيديو.'); break;
      case 'compare_periods':
        observation = `${section!.comparison!.label}: ${section!.comparison!.current}; ${section!.comparison!.baseline}; ${section!.comparison!.change}.`;
        meaning = tr('This is the supplied eligible period comparison; it does not identify the cause of the change.', 'هذه مقارنة الفترات المؤهلة المقدمة؛ ولا تحدد سبب التغير.');
        action = tr('Review the change with the period coverage and configuration notes before deciding what to adjust.', 'راجع التغير مع ملاحظات تغطية الفترات والإعدادات قبل تحديد ما ينبغي تعديله.'); break;
      case 'observed_activity':
        observation = section!.findings[0].statement;
        meaning = tr('This describes retained observations for this configured feature. It does not establish unique visitors, continuous coverage or a cause.',
          'يصف ذلك الملاحظات المحفوظة لهذه الميزة المهيأة. ولا يثبت عدد الزوار الفريدين أو التغطية المستمرة أو السبب.');
        action = tr(`Review ${unit.subject} alongside its observation times and coverage gaps before changing operations.`, `راجع ${unit.subject} مع أوقات الرصد وفجوات التغطية قبل تغيير العمليات.`); break;
      case 'coverage_limits_conclusion':
        observation = section ? `${section.coverage.statement} ${section.coverage.cameraHealth} ${section.coverage.changes.join(' ')}` : catalogue['B-coverage'];
        meaning = tr('Missing or changed source coverage limits the conclusions; missing observations cannot be treated as zero activity.', 'تحد تغطية المصدر المفقودة أو المتغيرة من الاستنتاجات؛ ولا يجوز اعتبار الرصد المفقود نشاطاً صفرياً.');
        action = tr('Verify the affected source and configuration history before using a whole-window total or comparison.', 'تحقق من المصدر المتأثر وسجل الإعدادات قبل استخدام إجمالي الفترة أو المقارنة.'); break;
    }
    const qualifiers = [...context.globalFactIds.filter(id => id === 'B-test-data'), ...insight.limitationFactIds]
      .map(id => catalogue[id]).filter(Boolean);
    return { title: unit.subject, observation, meaning, action, qualifiers,
      evidenceFactIds: insight.evidenceFactIds, limitationFactIds: insight.limitationFactIds };
  });
}
