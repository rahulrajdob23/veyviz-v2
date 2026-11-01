import { validReportReasoningContext, type ReportReasoningContext } from '@veyviz/shared/dist/domain/report-interpretation';

export type ReportModelContext = {
  schemaVersion: 'report.model-context.v1';
  scope: { tenantId: string; siteId: string; siteIds?: string[]; cameraIds: string[]; from: number; to: number };
  timezone: string; generatedAt: string;
  facts: Record<string, { sourceId: string; unit: string; timeBasis: string; status: string; cameraId?: string }>;
  coverage: { id: string; status: string; capturedAt?: string | null; dataThrough?: string | null; timeBasis?: string | null }[];
  reasoning?: ReportReasoningContext;
};

const text = (value: unknown, limit = 128): value is string => typeof value === 'string' && value.length > 0 && value.length <= limit;
const idList = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 2048 && value.every(id => text(id));
const date = (value: unknown) => text(value, 64) && Number.isFinite(Date.parse(value));
const onlyKeys = (value: unknown, allowed: string[]) => Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => allowed.includes(key)));

export function validReportModelContext(value: unknown, catalogue: Record<string, string>): value is ReportModelContext {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const context = value as ReportModelContext;
  if (!onlyKeys(context, ['schemaVersion', 'scope', 'timezone', 'generatedAt', 'facts', 'coverage', 'reasoning']) ||
    !onlyKeys(context.scope, ['tenantId', 'siteId', 'siteIds', 'cameraIds', 'from', 'to']) ||
    context.schemaVersion !== 'report.model-context.v1' || !text(context.timezone) || !date(context.generatedAt) ||
    !context.scope || !text(context.scope.tenantId) || !text(context.scope.siteId) || !idList(context.scope.cameraIds) ||
    (context.scope.siteIds !== undefined && !idList(context.scope.siteIds)) || !Number.isFinite(context.scope.from) ||
    !Number.isFinite(context.scope.to) || context.scope.from >= context.scope.to || !context.facts || Array.isArray(context.facts)) return false;
  const keys = Object.keys(catalogue);
  if (Object.keys(context.facts).length !== keys.length || !keys.every(id => {
    const fact = context.facts[id];
    return onlyKeys(fact, ['sourceId', 'unit', 'timeBasis', 'status', 'cameraId']) && fact && text(fact.sourceId) && text(fact.unit, 64) && text(fact.timeBasis, 8_000) &&
      ['supported', 'partial', 'available', 'unavailable', 'unsupported'].includes(fact.status) && (fact.cameraId === undefined || text(fact.cameraId));
  })) return false;
  return (context.reasoning === undefined || validReportReasoningContext(context.reasoning, catalogue)) &&
    Array.isArray(context.coverage) && context.coverage.length <= 64 && context.coverage.every(row =>
    onlyKeys(row, ['id', 'status', 'capturedAt', 'dataThrough', 'timeBasis']) && row &&
    text(row.id) && ['available', 'partial', 'unavailable', 'unsupported'].includes(row.status) &&
    (row.capturedAt === undefined || row.capturedAt === null || date(row.capturedAt)) &&
    (row.dataThrough === undefined || row.dataThrough === null || date(row.dataThrough)) &&
    (row.timeBasis === undefined || row.timeBasis === null || text(row.timeBasis, 8_000)));
}

/** Every batch carries its facts' provenance; all shared coverage is also budgeted. */
export function reportModelBatchData(catalogue: Record<string, string>, context: ReportModelContext | null) {
  if (!context) return catalogue;
  return { scope: context.scope, timezone: context.timezone, generatedAt: context.generatedAt, coverage: context.coverage,
    facts: Object.fromEntries(Object.entries(catalogue).map(([id, sentence]) => [id, { sentence, ...context.facts[id] }])) };
}
