import { isReportModelId, type ReportModelId } from './report-model-assets';

export type ReportModelReceipt = {
  modelId: ReportModelId;
  processedFactIds: string[];
  batchCount: number;
  inputTokens: number;
  maxContextTokens: number;
  loadMs: number;
  inferenceMs: number;
  warmInferenceMs?: number;
  totalMs: number;
  isolation: 'csp-native-fetch-blocked';
};

export function validReportModelReceipt(value: unknown, catalogue: Record<string, string>, modelId: ReportModelId): value is ReportModelReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const receipt = value as ReportModelReceipt;
  const keys = Object.keys(catalogue);
  return isReportModelId(receipt.modelId) && receipt.modelId === modelId &&
    receipt.isolation === 'csp-native-fetch-blocked' && Array.isArray(receipt.processedFactIds) &&
    receipt.processedFactIds.length === keys.length && new Set(receipt.processedFactIds).size === keys.length &&
    receipt.processedFactIds.every(id => typeof id === 'string' && Object.prototype.hasOwnProperty.call(catalogue, id)) &&
    Number.isInteger(receipt.batchCount) && receipt.batchCount > 0 && receipt.batchCount <= 64 &&
    Number.isSafeInteger(receipt.inputTokens) && receipt.inputTokens > 0 &&
    receipt.maxContextTokens === 2_048 && [receipt.loadMs, receipt.inferenceMs, receipt.totalMs].every(n => Number.isFinite(n) && n >= 0) &&
    (receipt.warmInferenceMs === undefined || (Number.isFinite(receipt.warmInferenceMs) && receipt.warmInferenceMs >= 0));
}
