import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { ReportBusinessAnalysisSchema, type ReportBusinessAnalysis } from '@veyviz/shared/dist/domain/report-business';
import { MeasurementConfigProjectionV2Schema, type MeasurementConfigProjectionV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import { isTestReplay, resolveAlertDisplayLabel } from '@veyviz/shared/dist/domain/operator-presentation';
import { OperatorFactSchema } from '@veyviz/contracts/dist/operator-facts';
import type { ReportOperatorFacts } from './report-metrics';
import type { ReportIncidentFactsWithSnapshot } from './report-incident-facts';
import type { ReportCameraHistory } from './report-camera-history';

export type ReportBusinessAnalysisInput = {
  scope: { tenantId: string; siteId: string; cameraIds: string[]; from: number; to: number; timezone: string; capturedAt: string };
  cameras: Array<{ cameraId: string; registryId: string; label: string; aliases: string[] }>;
  operatorFacts: ReportOperatorFacts;
  incidentFacts: ReportIncidentFactsWithSnapshot;
  cameraHistory?: ReportCameraHistory;
  locale: string;
  testReplay?: boolean;
};
export type ReportBusinessOwnerRead = (owner: 'topology' | 'analytics' | 'alerts', command: string,
  payload: Record<string, unknown>) => Promise<unknown>;
type Section = ReportBusinessAnalysis['sections'][number];
type Camera = ReportBusinessAnalysisInput['cameras'][number];
type Area = { camera: Camera; projection: MeasurementConfigProjectionV2;
  binding: MeasurementConfigProjectionV2['bindings'][number]; id: string; sectionId: string; label: string };
type Point = { id: string; at: number; value: number };
const HOUR = 3_600_000, DAY = 24 * HOUR;
const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const text = (value: unknown): value is string => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 256;
const time = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const cursorText = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,2048}$/.test(value);
const isoTime = (value: unknown): number => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value ? Date.parse(value) : NaN;

/** Business findings use owner observations; an exhausted page is never a complete time-coverage receipt. */
export async function readReportBusinessAnalysis(input: ReportBusinessAnalysisInput, read: ReportBusinessOwnerRead): Promise<ReportBusinessAnalysis> {
  const { scope } = input;
  const ar = input.locale.toLowerCase().startsWith('ar');
  const tr = (en: string, arabic: string) => ar ? arabic : en;
  const n = (value: number) => new Intl.NumberFormat(ar ? 'ar-EG' : 'en-US', { maximumFractionDigits: 2 }).format(value);
  const limitations = new Set<string>();
  const health = tr('Camera condition duration is unknown unless the retained history includes verified transition coverage.',
    'مدة حالة الكاميرا غير معروفة ما لم يتضمن السجل تغطية انتقالات موثقة.');
  const changes = tr('Configuration was checked at report generation; its history throughout this window is not established.',
    'تم فحص الإعدادات عند إنشاء التقرير؛ ولم يثبت سجلها طوال هذه الفترة.');
  const observed = tr('Observed samples in the selected report window; missing observations are not zero.',
    'عينات مرصودة في فترة التقرير المحددة؛ الملاحظات المفقودة ليست صفراً.');
  const comparison: Section['comparison'] = { status: 'unavailable',
    label: tr('Equivalent previous window', 'الفترة السابقة المماثلة'),
    reason: tr('The owner responses do not prove complete coverage and unchanged configuration in both windows.',
      'استجابات المصدر لا تثبت اكتمال التغطية وثبات الإعدادات في الفترتين.') };
  const unavailable = (id: string, title: string, question: string, summary: string,
    configured: Section['configured'] = 'unknown'): Section => ({ id, title, question, summary, configured,
      status: 'unavailable', metrics: [], findings: [], comparison: { ...comparison },
      coverage: { statement: summary, cameraHealth: health, changes: [changes] } });
  const result: ReportBusinessAnalysis = {
    schemaVersion: 'report.business.v1',
    purpose: tr('Explain what was observed at this site, where attention is needed, and what the retained evidence cannot establish.',
      'شرح ما لوحظ في هذا الموقع، وأين يلزم الانتباه، وما لا تستطيع الأدلة المحتفظ بها إثباته.'),
    syntheticTestData: input.testReplay === true || isTestReplay(input.operatorFacts) || isTestReplay(input.incidentFacts) ||
      Boolean(input.incidentFacts.byType?.some(row => row.testReplay)),
    configurationAsOf: scope.capturedAt, sections: [], incidents: [], actions: [],
    continuity: { status: 'unavailable', statement: tr('Previous approved reports and unresolved findings were not supplied; continuity cannot be established.',
      'لم تُقدم تقارير سابقة معتمدة أو نتائج معلقة؛ لا يمكن إثبات الاستمرارية.') }, limitations: [],
  };
  const allowed = new Set(scope.cameraIds);
  const validScope = text(scope.tenantId) && text(scope.siteId) && scope.siteId !== 'all' &&
    time(scope.from) && time(scope.to) && scope.from < scope.to && Number.isFinite(isoTime(scope.capturedAt)) &&
    allowed.size === scope.cameraIds.length && scope.cameraIds.every(text);
  let hourParts: Intl.DateTimeFormat;
  try { hourParts = new Intl.DateTimeFormat('en-US', { timeZone: scope.timezone, minute: '2-digit', second: '2-digit' }); }
  catch { throw new Error('Valid report timezone required'); }
  if (!validScope) throw new Error('Valid single-site business report scope required');
  const cameras = input.cameras.filter(camera => text(camera.cameraId) && allowed.has(camera.cameraId) && text(camera.registryId) &&
    text(camera.label) && Array.isArray(camera.aliases) && camera.aliases.every(text));
  if (new Set(cameras.map(camera => camera.registryId)).size !== cameras.length ||
      new Set(cameras.map(camera => camera.cameraId)).size !== cameras.length) throw new Error('Ambiguous report camera identity');
  if (cameras.length !== allowed.size || cameras.length > 32) limitations.add(tr('Some authorized cameras could not be examined within the bounded configuration read.',
    'تعذر فحص بعض الكاميرات المصرح بها ضمن قراءة الإعدادات المحدودة.'));
  const selectedCameras = cameras.slice(0, 32);
  const registryIds = selectedCameras.map(camera => camera.registryId);
  const frozenScope = input.incidentFacts.reportSnapshot?.scope;
  const canonicalCameraId = (id: unknown) => {
    const matches = cameras.filter(camera => typeof id === 'string' && camera.aliases.includes(id));
    return matches.length === 1 ? matches[0].cameraId : undefined;
  };
  const incidentCameraIds = frozenScope?.cameraIds.map(canonicalCameraId);
  const incidentScopeMatches = input.incidentFacts.tenantId === scope.tenantId && input.incidentFacts.from === scope.from && input.incidentFacts.to === scope.to &&
    frozenScope?.tenantId === scope.tenantId && frozenScope.siteId === scope.siteId && frozenScope.from === scope.from && frozenScope.to === scope.to &&
    incidentCameraIds?.length === allowed.size && new Set(incidentCameraIds).size === allowed.size && incidentCameraIds.every(id => id !== undefined && allowed.has(id));
  const deadline = performance.now() + 10_000;
  const owner = async (service: Parameters<ReportBusinessOwnerRead>[0], command: string, payload: Record<string, unknown>) => {
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new Error('Business owner deadline reached');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await Promise.race([Promise.resolve().then(() => read(service, command, payload)),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Business owner deadline reached')), Math.min(3_000, remaining)); })]); }
    finally { if (timer !== undefined) clearTimeout(timer); }
  };
  const projections = new Map<string, MeasurementConfigProjectionV2>();
  const areas: Area[] = [];
  const configTask = (async () => {
    let index = 0;
    await Promise.all(Array.from({ length: Math.min(4, selectedCameras.length) }, async () => {
      while (index < selectedCameras.length) {
        const camera = selectedCameras[index++];
        try {
          const response = record(await owner('topology', 'measurement-config-projection.read', { tenantId: scope.tenantId, registryId: camera.registryId }));
          const projection = MeasurementConfigProjectionV2Schema.parse(response?.data);
          const same = (row: { tenantId: string; registryId: string; cameraId: string; calibrationVersion: number; siteId?: string }) =>
            row.tenantId === scope.tenantId && row.registryId === camera.registryId && camera.aliases.includes(row.cameraId) &&
            (row.siteId === undefined || row.siteId === scope.siteId) && row.calibrationVersion === projection.calibrationVersion;
          if (projection.siteId !== scope.siteId || !same(projection) || !projection.bindings.every(same) || !projection.rules.every(same) ||
              !projection.geometries.every(same) || new Set(projection.bindings.map(row => row.measurementBindingId)).size !== projection.bindings.length ||
              new Set(projection.rules.map(row => row.ruleId)).size !== projection.rules.length ||
              new Set(projection.geometries.map(row => row.geometryRevisionId)).size !== projection.geometries.length) throw new Error('Configuration scope mismatch');
          const geometries = new Map(projection.geometries.map(row => [row.geometryRevisionId, row]));
          for (const binding of projection.bindings) {
            const geometry = geometries.get(projection.geometryRevisionIdByMeasurementBindingId[binding.measurementBindingId]);
            if (!geometry || geometry.geometryId !== binding.geometryId) throw new Error('Configuration geometry mismatch');
          }
          for (const rule of projection.rules) {
            const geometry = geometries.get(projection.geometryRevisionIdByRuleId[rule.ruleId]);
            if (!geometry || geometry.geometryId !== rule.geometryId || rule.measurementBindingIds.some(id =>
              !projection.bindings.some(binding => binding.measurementBindingId === id))) throw new Error('Rule configuration mismatch');
          }
          projections.set(camera.registryId, projection);
        } catch { limitations.add(tr(`Published configuration could not be verified for ${camera.label}.`, `تعذر التحقق من الإعدادات المنشورة للكاميرا ${camera.label}.`)); }
      }
    }));
    for (const camera of selectedCameras) {
      const projection = projections.get(camera.registryId);
      if (!projection) continue;
      for (const binding of projection.bindings) {
        if (areas.length === 90) { limitations.add(tr('The configured-area display limit was reached.', 'تم بلوغ حد عرض المناطق المهيأة.')); break; }
        const id = `measurement-v2:${encodeURIComponent(camera.registryId)}:${encodeURIComponent(binding.measurementBindingId)}`;
        const named = input.operatorFacts.siteId === scope.siteId ? input.operatorFacts.areas.find(area => area.id === id)?.label : undefined;
        const rule = projection.rules.find(row => row.measurementBindingIds.includes(binding.measurementBindingId));
        areas.push({ camera, projection, binding, id, sectionId: id.length <= 256 ? id : `configured-area:${createHash('sha256').update(id).digest('hex')}`,
          label: named || rule?.name || tr(`${camera.label}: configured area`, `${camera.label}: منطقة مهيأة`) });
      }
    }
  })();
  const siteTask = (async () => {
    try {
      if (!registryIds.length) return undefined;
      const response = record(await owner('analytics', 'analytics.dashboard.site.history', { tenantId: scope.tenantId, siteId: scope.siteId,
        allowedCameraIds: registryIds, from: new Date(scope.from).toISOString(), to: new Date(scope.to).toISOString(), limit: 500 }));
      const current = OperatorFactSchema.parse(response?.current), factScope = current.scope;
      if (!response || response.tenantId !== scope.tenantId || response.siteId !== scope.siteId || !Array.isArray(response.points) || response.points.length > 500 ||
          typeof response.truncated !== 'boolean' || !Number.isFinite(isoTime(response.readAt)) || current?.tenantId !== scope.tenantId ||
          current.metric !== 'mall_occupancy_estimate' || current.unit !== 'people' || current.calculation !== 'entry_exit_balance' ||
          factScope?.kind !== 'site' || factScope.id !== scope.siteId) throw new Error('Site history scope mismatch');
      return response;
    } catch { limitations.add(tr('Whole-site estimate history could not be verified.', 'تعذر التحقق من سجل تقدير الموقع بالكامل.')); return undefined; }
  })();
  const incidentsTask = (async () => {
    if (!selectedCameras.length) return;
    const seen = new Set<string>(); let cursor: string | undefined, expectedTotal: number | undefined; let records = 0;
    const cursors = new Set<string>(); let complete = false;
    const facts = input.incidentFacts;
    const identity = facts.reportSnapshot?.identityEvidence;
    const authorizedIds = incidentScopeMatches && identity && !identity.overflow
      ? new Set(identity.incidentIds) : undefined;
    if (!authorizedIds) { limitations.add(tr('Frozen incident identities were not available for the selected window.', 'هويات الحوادث المجمدة غير متاحة للفترة المحددة.')); return; }
    try {
      for (let page = 0; page < 4; page++) {
        const response = record(await owner('alerts', 'alerts.list', { tenantId: scope.tenantId,
          query: { view: 'incidents', projection: 'summary', pagination: 'cursor', timeBasis: 'detection_event_time',
            siteId: scope.siteId, cameraIds: [...scope.cameraIds], from: scope.from, to: scope.to, limit: 100, ...(cursor ? { cursor } : {}) } }));
        const meta = record(response?.meta), window = record(meta?.window);
        if (!Array.isArray(response?.data) || response.data.length > 100 || !meta || meta.limit !== 100 || window?.from !== scope.from || window?.to !== scope.to ||
            !count(meta.total) || (expectedTotal !== undefined && expectedTotal !== meta.total) ||
            typeof meta.hasMore !== 'boolean' || (meta.hasMore ? !response.data.length || !cursorText(meta.nextCursor) : meta.nextCursor !== null)) throw new Error('Incident pagination mismatch');
        expectedTotal = meta.total; records += response.data.length;
        for (const value of response.data) {
          const row = record(value);
          const incidentCameraId = canonicalCameraId(row?.cameraId);
          if (!row || !text(row.incidentId) || row.tenantId !== scope.tenantId || row.siteId !== scope.siteId || !incidentCameraId || !allowed.has(incidentCameraId) ||
              !authorizedIds.has(row.incidentId) || !time(row.firstSeenAt) || !time(row.lastSeenAt) || row.firstSeenAt > row.lastSeenAt ||
              row.firstSeenAt >= scope.to || row.lastSeenAt < scope.from || !text(row.type) ||
              !['active', 'closed'].includes(String(row.incidentStatus ?? row.status))) {
            limitations.add(tr('Invalid or out-of-scope incident detail was excluded.', 'تم استبعاد تفاصيل حوادث غير صالحة أو خارج النطاق.')); continue;
          }
          if (seen.has(row.incidentId)) { result.incidents = result.incidents.filter(item => item.id !== row.incidentId);
            limitations.add(tr('Duplicate incident detail was excluded.', 'تم استبعاد تفاصيل الحوادث المكررة.')); continue; }
          seen.add(row.incidentId);
          if (result.incidents.length === 200) { limitations.add(tr('Incident detail was truncated at the export limit.', 'تم اختصار تفاصيل الحوادث عند حد التصدير.')); break; }
          const camera = cameras.find(item => item.cameraId === incidentCameraId);
          const replay = isTestReplay(row); result.syntheticTestData ||= replay;
          const type = resolveAlertDisplayLabel({ key: row.type, configuredLabel: typeof row.typeLabel === 'string' ? row.typeLabel : undefined, locale: input.locale });
          const summary = typeof row.summary === 'string' && row.summary.trim() ? row.summary.trim().slice(0, 1_000) : type;
          result.incidents.push({ id: row.incidentId, when: row.firstSeenAt, lastObservedAt: row.lastSeenAt,
            cameraId: incidentCameraId, typeKey: row.type,
            status: (row.incidentStatus ?? row.status) === 'closed' ? 'closed' : 'active',
            where: camera?.label ?? tr('Camera name unavailable', 'اسم الكاميرا غير متاح'), type,
            what: `${replay ? 'TEST REPLAY — ' : ''}${summary}`,
            state: tr((row.incidentStatus ?? row.status) === 'closed' ? 'Incident closed; physical recovery is not established.' : 'Incident active; operator review is needed.',
              (row.incidentStatus ?? row.status) === 'closed' ? 'الحادث مغلق؛ لم تثبت استعادة الحالة الفعلية.' : 'الحادث نشط؛ تلزم مراجعة المشغل.'), evidenceIds: [row.incidentId] });
        }
        if (!meta.hasMore) { complete = records === expectedTotal; break; }
        const next = meta.nextCursor as string;
        if (cursors.has(next)) throw new Error('Incident cursor repeated');
        cursors.add(next); cursor = next;
      }
    } catch { limitations.add(tr('Retained incident details could not be read completely.', 'تعذر قراءة تفاصيل الحوادث المحتفظ بها بالكامل.')); }
    if (!complete || seen.size !== authorizedIds.size) limitations.add(tr('Incident details do not cover every frozen incident identity.', 'تفاصيل الحوادث لا تغطي جميع هويات الحوادث المجمدة.'));
  })();
  await configTask;
  const areaPoints = new Map<string, Point[]>();
  const areaConflicts = new Map<string, Set<number>>();
  const eligible = new Map(areas.filter(area => area.binding.enabled && area.binding.historyAnalyticsEnabled &&
    area.binding.measurementKind === 'occupancy' && area.binding.objectClass === 'person').map(area => [area.id, area]));
  let areaReadComplete = eligible.size === 0;
  if (eligible.size) {
    let pages = 0; const seen = new Map<string, { key: string; areaId: string; at: number }>(), conflicts = new Set<string>();
    const markConflict = (key: string, areaId: string, at: number) => {
      conflicts.add(key);
      const times = areaConflicts.get(areaId) ?? new Set<number>();
      times.add(at); areaConflicts.set(areaId, times);
    };
    const samples = new Map<string, Point & { areaId: string }>();
    try {
      let start = scope.from;
      while (start < scope.to && pages < 10) {
        const end = Math.min(start + DAY, scope.to); let cursor: string | undefined;
        const cursors = new Set<string>(); let windowComplete = false;
        while (pages < 10) {
          pages++;
          const response = record(await owner('analytics', 'analytics.dashboard.areas.history', { tenantId: scope.tenantId, siteId: scope.siteId,
            allowedCameraIds: registryIds, from: new Date(start).toISOString(), to: new Date(end).toISOString(), limit: 500, ...(cursor ? { after: cursor } : {}) }));
          if (!Array.isArray(response?.points) || response.points.length > 500 || typeof response.truncated !== 'boolean' ||
              !Number.isFinite(isoTime(response.readAt)) || (response.truncated ? !cursorText(response.nextCursor) : response.nextCursor !== null)) throw new Error('Area page invalid');
          for (const value of response.points) {
            const row = record(value), area = row && typeof row.perimeterId === 'string' ? eligible.get(row.perimeterId) : undefined;
            const at = isoTime(row?.observedAt);
            if (!row || !area || typeof row.changeId !== 'string' || !/^measurement-v2:[a-f0-9]{24}$/.test(row.changeId) || row.siteId !== scope.siteId || row.cameraId !== area.camera.registryId ||
                row.calibrationVersion !== area.projection.calibrationVersion || row.objectClass !== 'person' || !count(row.count) ||
                !Number.isFinite(at) || at < start || at >= end || (row.observationConflict !== false && row.observationConflict !== true)) {
              limitations.add(tr('Legacy, conflicting or unverified area observations were excluded.', 'تم استبعاد ملاحظات مناطق قديمة أو متعارضة أو غير موثقة.')); continue;
            }
            const key = `${area.id}\0${at}`;
            if (seen.has(row.changeId)) { const first = seen.get(row.changeId)!; markConflict(first.key, first.areaId, first.at); markConflict(key, area.id, at); limitations.add(tr('Repeated history records were excluded.', 'تم استبعاد سجلات التاريخ المكررة.')); continue; }
            seen.set(row.changeId, { key, areaId: area.id, at });
            if (row.observationConflict === true) { markConflict(key, area.id, at); limitations.add(tr('Legacy, conflicting or unverified area observations were excluded.', 'تم استبعاد ملاحظات مناطق قديمة أو متعارضة أو غير موثقة.')); continue; }
            const previous = samples.get(key);
            if (previous && previous.value !== row.count) { markConflict(key, area.id, at); limitations.add(tr('Legacy, conflicting or unverified area observations were excluded.', 'تم استبعاد ملاحظات مناطق قديمة أو متعارضة أو غير موثقة.')); continue; }
            if (!previous) samples.set(key, { id: row.changeId, at, value: row.count, areaId: area.id });
          }
          if (!response.truncated) { windowComplete = true; break; }
          const next = response.nextCursor as string;
          if (cursors.has(next) || !response.points.length) throw new Error('Area cursor repeated');
          cursors.add(next); cursor = next;
        }
        if (!windowComplete) break;
        start = end;
      }
      areaReadComplete = start === scope.to;
    } catch { limitations.add(tr('Area history could not be read completely within the owner deadline.', 'تعذر قراءة سجل المناطق بالكامل ضمن مهلة المصدر.')); }
    if (!areaReadComplete) limitations.add(tr('Area history was truncated; unread periods remain unknown.', 'تم اختصار سجل المناطق؛ تبقى الفترات غير المقروءة مجهولة.'));
    for (const [key, point] of samples) if (!conflicts.has(key)) {
      const selected = areaPoints.get(point.areaId) ?? []; selected.push(point); areaPoints.set(point.areaId, selected);
    }
  }
  const [site] = await Promise.all([siteTask, incidentsTask]);
  const observedSection = (section: Section, points: Point[], freshnessMs?: number) => {
    const sorted = points.sort((a, b) => a.at - b.at);
    if (!sorted.length) return section;
    section.status = 'partial';
    const low = sorted.reduce((a, b) => a.value <= b.value ? a : b), high = sorted.reduce((a, b) => a.value >= b.value ? a : b);
    section.summary = tr(`Observed values ranged from ${n(low.value)} to ${n(high.value)} people. These are sampled observations, not unique visitors or a full-window total.`,
      `تراوحت القيم المرصودة بين ${n(low.value)} و${n(high.value)} شخصاً. هذه ملاحظات مأخوذة بالعينات، وليست زواراً فريدين أو إجمالي الفترة.`);
    section.metrics = [{ label: tr('Lowest observed', 'أدنى قيمة مرصودة'), value: n(low.value), unit: tr('people', 'أشخاص'), timeBasis: observed, observedAt: new Date(low.at).toISOString() },
      { label: tr('Highest observed', 'أعلى قيمة مرصودة'), value: n(high.value), unit: tr('people', 'أشخاص'), timeBasis: observed, observedAt: new Date(high.at).toISOString() },
      { label: tr('Retained samples', 'العينات المحتفظ بها'), value: n(sorted.length), unit: tr('observations', 'ملاحظات'), timeBasis: observed }];
    section.findings.push({ title: tr('Observed peak', 'الذروة المرصودة'), statement: tr(`The highest retained observation was ${n(high.value)} people; unobserved periods may contain a higher value.`,
      `بلغت أعلى ملاحظة محتفظ بها ${n(high.value)} شخصاً؛ وقد تحتوي الفترات غير المرصودة على قيمة أعلى.`), evidenceIds: [high.id] });
    const hourStart = (at: number) => {
      const parts = hourParts.formatToParts(at), minute = Number(parts.find(part => part.type === 'minute')?.value), second = Number(parts.find(part => part.type === 'second')?.value);
      return at - minute * 60_000 - second * 1_000 - at % 1_000;
    };
    const buckets = new Map<number, number[]>();
    for (const point of sorted) {
      const bucket = hourStart(point.at);
      const values = buckets.get(bucket) ?? []; values.push(point.value); buckets.set(bucket, values);
    }
    const hourly: NonNullable<Section['series']>[number]['points'] = [];
    for (let from = hourStart(scope.from); from < scope.to && hourly.length < 1_000; from += HOUR) {
      const values = buckets.get(from);
      hourly.push({ from: Math.max(scope.from, from), to: Math.min(scope.to, from + HOUR),
        value: values ? values.reduce((sum, value) => sum + value, 0) / values.length : null });
    }
    if (hourly.at(-1)!.to < scope.to) limitations.add(tr('The hourly display limit was reached; later hours were not displayed.', 'تم بلوغ حد العرض الساعي؛ لم تُعرض الساعات اللاحقة.'));
    section.series = [{ label: tr('Hourly mean of retained samples', 'المتوسط الساعي للعينات المحتفظ بها'), unit: tr('people', 'أشخاص'),
      points: hourly }];
    if (freshnessMs) {
      const gaps: Array<{ from: number; to: number }> = []; let previous = scope.from;
      for (const point of sorted) { if (point.at - previous > freshnessMs) gaps.push({ from: previous, to: point.at }); previous = point.at; }
      if (scope.to - previous > freshnessMs) gaps.push({ from: previous, to: scope.to });
      section.coverage.missingPeriods = gaps.slice(0, 1_000);
    }
    section.coverage.statement = observed;
    return section;
  };
  for (const area of areas) {
    const enabled = area.binding.enabled && area.binding.historyAnalyticsEnabled;
    const supported = eligible.has(area.id);
    const summary = !enabled ? tr('Historical analytics is disabled for this published binding.', 'التحليلات التاريخية معطلة لهذا الربط المنشور.')
      : !supported ? tr('This feature is configured, but the available history read does not expose its measurement type.', 'هذه الميزة مهيأة، لكن قراءة السجل المتاحة لا تعرض نوع قياسها.')
        : tr('No verified retained observations were returned; this does not establish zero activity.', 'لم تُرجع ملاحظات محفوظة موثقة؛ وهذا لا يثبت انعدام النشاط.');
    const section = unavailable(area.sectionId, area.label, tr('How did this configured area behave during the report window?', 'كيف تصرفت هذه المنطقة المهيأة خلال فترة التقرير؟'), summary, 'configured');
    if (/SYNTHETIC[\s_-]*DASHBOARD[\s_-]*DEMO/i.test(area.label)) {
      result.syntheticTestData = true;
      limitations.add(tr(`${area.label} is explicitly labeled as a synthetic demonstration area; this does not classify other areas or incidents as simulated.`,
        `${area.label} موسومة صراحةً كمنطقة عرض اصطناعية؛ وهذا لا يصنف المناطق أو الحوادث الأخرى على أنها محاكاة.`));
    }
    const { measurementBindingId, bindingRevisionId } = area.binding;
    const relatedRules = area.projection.rules.filter(rule => rule.measurementBindingIds.includes(measurementBindingId));
    section.configurationRefs = [...new Set([
      bindingRevisionId,
      area.projection.geometryRevisionIdByMeasurementBindingId[measurementBindingId],
      ...relatedRules.flatMap(rule => [rule.ruleRevisionId, area.projection.geometryRevisionIdByRuleId[rule.ruleId]]),
    ])].slice(0, 100);
    if (Date.parse(area.binding.updatedAt) >= scope.from && Date.parse(area.binding.updatedAt) < scope.to) {
      section.coverage.changes.push(tr('The current binding revision was saved during this report window; a consistent historical configuration is not established.',
        'تم حفظ إصدار الربط الحالي خلال فترة التقرير؛ ولم يثبت اتساق الإعدادات التاريخية.'));
    }
    observedSection(section, areaPoints.get(area.id) ?? [], area.binding.freshnessThresholdSeconds * 1_000);
    const conflictTimes = [...(areaConflicts.get(area.id) ?? [])].sort((a, b) => a - b);
    if (conflictTimes.length) {
      const points = (areaPoints.get(area.id) ?? []).map(point => point.at).sort((a, b) => a - b);
      let next = 0;
      const intervals = conflictTimes.map(from => {
        while (next < points.length && points[next] <= from) next++;
        return { from, to: points[next] ?? scope.to };
      });
      const missing = [...(section.coverage.missingPeriods ?? []), ...intervals].sort((a, b) => a.from - b.from);
      const merged: Array<{ from: number; to: number }> = [];
      for (const interval of missing) {
        const last = merged.at(-1);
        if (last && interval.from <= last.to) last.to = Math.max(last.to, interval.to);
        else merged.push({ ...interval });
      }
      section.coverage.missingPeriods = merged.slice(0, 1_000);
    }
    if (!areaReadComplete && supported) section.coverage.statement += tr(' The owner read was truncated.', ' تم اختصار قراءة المصدر.');
    result.sections.push(section);
  }
  if (!areas.length) result.sections.push(unavailable('configured-areas', tr('Configured areas and rules', 'المناطق والقواعد المهيأة'),
    tr('Which features were configured?', 'ما الميزات التي تمت تهيئتها؟'), projections.size === selectedCameras.length && selectedCameras.length
      ? tr('No measurement bindings were present in the current published configuration.', 'لا توجد روابط قياس في الإعدادات المنشورة الحالية.')
      : tr('Published configuration could not be established for the whole selected scope.', 'تعذر إثبات الإعدادات المنشورة للنطاق المحدد بالكامل.'),
    projections.size === selectedCameras.length && selectedCameras.length ? 'not_configured' : 'unknown'));
  const siteSection = unavailable('site-people-estimate', tr('Site people estimate', 'تقدير الأشخاص في الموقع'),
    tr('How did the whole-site people estimate change?', 'كيف تغير تقدير الأشخاص في الموقع بالكامل؟'),
    tr('Qualified whole-site estimate observations were unavailable; area counts were not added together.', 'ملاحظات تقدير الموقع بالكامل غير متاحة؛ ولم تُجمع أعداد المناطق معاً.'));
  if (site) {
    const values = new Map<number, number>(); const conflicts = new Set<number>();
    for (const value of site.points as unknown[]) {
      const row = record(value), at = isoTime(row?.observedAt);
      if (!row || !Number.isFinite(at) || at < scope.from || at >= scope.to || (row.value !== null && !count(row.value))) {
        limitations.add(tr('Invalid or out-of-window site estimates were excluded.', 'تم استبعاد تقديرات موقع غير صالحة أو خارج الفترة.')); continue;
      }
      if (row.value === null) { conflicts.add(at); continue; }
      if (values.has(at) && values.get(at) !== row.value) conflicts.add(at);
      else values.set(at, row.value as number);
    }
    siteSection.configured = 'configured';
    observedSection(siteSection, [...values].filter(([at]) => !conflicts.has(at)).map(([at, value]) => ({ id: `site-estimate:${at}`, at, value })));
    const times = [...new Set([...values.keys(), ...conflicts])].sort((a, b) => a - b);
    siteSection.coverage.missingPeriods = times.filter(at => conflicts.has(at)).map(at => ({ from: at,
      to: times.find(next => next > at) ?? scope.to })).filter(period => period.from < period.to).slice(0, 1_000);
    if (site.truncated) siteSection.coverage.statement += tr(' The owner shortened or sampled this history; full-window coverage is not established.', ' قام المصدر بتقصير السجل أو أخذ عينات منه؛ لم تثبت تغطية الفترة بالكامل.');
    result.syntheticTestData ||= isTestReplay(site.current);
  }
  result.sections.push(siteSection);
  const incidentSection = unavailable('incident-review', tr('Incident review', 'مراجعة الحوادث'),
    tr('What incidents were recorded during this window?', 'ما الحوادث التي سُجلت خلال هذه الفترة؟'),
    tr('Scoped incident totals could not be verified.', 'تعذر التحقق من إجماليات الحوادث ضمن النطاق.'));
  if (incidentScopeMatches && count(input.incidentFacts.total) && count(input.incidentFacts.detectionTotal)) {
    const facts = input.incidentFacts;
    incidentSection.status = facts.completeness === 'complete' ? 'available' : 'partial';
    incidentSection.summary = tr(`${n(facts.total)} grouped incidents were retained from ${n(facts.detectionTotal)} detections. Repeated detections are not separate incidents, and a detection is not confirmation of wrongdoing.`,
      `سُجلت ${n(facts.total)} حوادث مجمعة من ${n(facts.detectionTotal)} ملاحظات رصد. الرصد المتكرر ليس حوادث منفصلة، والرصد لا يؤكد وقوع مخالفة.`);
    incidentSection.metrics = [{ label: tr('Grouped incidents', 'الحوادث المجمعة'), value: n(facts.total), unit: tr('incidents', 'حوادث'),
      timeBasis: tr('Detection event time in the selected report window.', 'وقت حدث الرصد ضمن فترة التقرير المحددة.') }];
    incidentSection.coverage.statement = facts.completeness === 'complete'
      ? tr('The owner marked its retained incident aggregate complete for this window; this does not prove every physical event was detected. Detail availability is reported separately.', 'صنف المصدر إجمالي الحوادث المحتفظ بها مكتملاً لهذه الفترة؛ وهذا لا يثبت رصد جميع الأحداث الفعلية. ويُوضح توفر التفاصيل بشكل منفصل.')
      : tr('The frozen owner incident aggregate is partial; the retained count is not a complete total.', 'إجمالي الحوادث المجمد من المصدر جزئي؛ والعدد المحتفظ به ليس إجمالياً كاملاً.');
    const buckets = facts.hourly ?? facts.daily;
    if (buckets?.length && buckets.length <= 499 && buckets.every((bucket, index) =>
      time(bucket.from) && time(bucket.to) && bucket.from < bucket.to && bucket.from >= scope.from && bucket.to <= scope.to &&
      count(bucket.incidentCount) && (!index || buckets[index - 1].to <= bucket.from))) {
      const points: NonNullable<Section['series']>[number]['points'] = [];
      let through = scope.from;
      for (const bucket of buckets) {
        if (bucket.from > through) points.push({ from: through, to: bucket.from, value: null });
        points.push({ from: bucket.from, to: bucket.to, value: bucket.incidentCount }); through = bucket.to;
      }
      if (through < scope.to) points.push({ from: through, to: scope.to, value: null });
      incidentSection.series = [{ label: tr('Distinct incidents per interval', 'الحوادث المختلفة لكل فترة'), unit: tr('incidents', 'حوادث'), points }];
    }
  }
  result.sections.push(incidentSection);
  if (input.cameraHistory && input.cameraHistory.scope.tenantId === scope.tenantId && input.cameraHistory.scope.siteId === scope.siteId &&
      input.cameraHistory.scope.from === scope.from && input.cameraHistory.scope.to === scope.to &&
      input.cameraHistory.cameras.every(camera => allowed.has(camera.cameraId))) {
    for (const section of result.sections) {
      const area = areas.find(row => row.sectionId === section.id);
      const selected = input.cameraHistory.cameras.filter(camera => !area || camera.cameraId === area.camera.cameraId);
      const known = selected.flatMap(camera => camera.dimensions).some(dimension => dimension.knownMs > 0);
      const tamper = selected.flatMap(camera => camera.dimensions.filter(dimension => dimension.dimension === 'tamper')).reduce((sum, dimension) => sum + dimension.detections.length, 0);
      const offline = selected.flatMap(camera => camera.dimensions.filter(dimension => dimension.dimension === 'connectivity')).reduce((sum, dimension) => sum + dimension.detections.length, 0);
      section.coverage.cameraHealth = (tamper || offline ? tr(`${n(tamper)} retained tamper detection spans and ${n(offline)} connectivity detection spans were observed. `,
        `لوحظت ${n(tamper)} فترات رصد عبث و${n(offline)} فترات رصد انقطاع اتصال محفوظة. `) : '') + (known
        ? tr('Some camera condition intervals have owner coverage; unknown intervals remain unknown.', 'توجد تغطية مصدر لبعض فترات حالة الكاميرات؛ وتبقى الفترات المجهولة مجهولة.') : health);
    }
  }
  result.incidents.sort((a, b) => a.when - b.when || a.id.localeCompare(b.id));
  const active = result.incidents.filter(incident => incident.state === tr('Incident active; operator review is needed.', 'الحادث نشط؛ تلزم مراجعة المشغل.'));
  if (active.length) result.actions.push({ text: tr('Review the active incidents with the responsible site operator; a detection is not confirmation of wrongdoing.',
    'راجع الحوادث النشطة مع مشغل الموقع المسؤول؛ فالرصد لا يؤكد وقوع مخالفة.'), evidenceIds: active.slice(0, 100).map(row => row.id) });
  limitations.add(tr('Area observations may overlap and were not summed. Sample peaks and hourly sample means are not unique visitor counts.',
    'قد تتداخل ملاحظات المناطق ولم تُجمع معاً. ذروات العينات ومتوسطاتها الساعية ليست أعداد زوار فريدين.'));
  limitations.add(changes);
  limitations.add(tr('Current configuration does not establish billing entitlement or identical historical binding revisions. No causal explanation or previous-period change is inferred.',
    'الإعدادات الحالية لا تثبت الاستحقاق المالي أو تطابق إصدارات الربط التاريخية. لم يُستنتج تفسير سببي أو تغير مقارنة بالفترة السابقة.'));
  if (result.syntheticTestData) limitations.add(tr('This report contains identified test data; the label does not mean that every incident or observation is simulated.',
    'يحتوي هذا التقرير على بيانات اختبار محددة؛ ولا تعني التسمية أن جميع الحوادث أو الملاحظات محاكاة.'));
  if (limitations.size) limitations.add(tr('Confirm configuration changes and restore missing source coverage before using this report for whole-window comparisons.',
    'تحقق من تغييرات الإعدادات واستعد تغطية المصادر المفقودة قبل استخدام التقرير لمقارنات الفترة بالكامل.'));
  result.limitations = [...limitations].slice(0, 100);
  return ReportBusinessAnalysisSchema.parse(result);
}
