type AiRuleSummaryRecord = Record<string, unknown>;

export type AiRuleAlertProvenanceItem = {
  label: string;
  value: string;
};

export type AiRuleAlertExportFields = {
  aiRuleId?: string;
  aiRuleName?: string;
  aiRuleIntent?: string;
  aiRuleGeometryId?: string;
  aiRuleCalibrationVersion?: number | string;
  aiRuleCriteriaHash?: string;
  aiRuleCriteriaSummary?: string;
  aiRuleQueueDepth?: number;
  aiRuleOccupancy?: number;
  aiRuleSubjectCount?: number;
};

const INTENT_LABELS: Record<string, string> = {
  queue_zone: 'Queue zone',
  dwell_zone: 'Dwell zone',
  restricted_zone: 'Restricted zone',
  lpr_gate: 'LPR gate',
};

function asRecord(value: unknown): AiRuleSummaryRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as AiRuleSummaryRecord)
    : null;
}

function asCleanString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function resolveReadableAlertSummary(...values: unknown[]): string | undefined {
  const summary = values.find(
    (value): value is string =>
      typeof value === 'string' &&
      value.trim().length > 0 &&
      value.trim() !== 'snapshot' &&
      !value.trim().startsWith('{') &&
      !value.trim().startsWith('['),
  );
  return summary?.trim();
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function formatNumber(value: number) {
  return Number.isInteger(value)
    ? String(value)
    : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function shortCriteria(value: string) {
  const normalized = value.startsWith('sha256:') ? value.slice('sha256:'.length) : value;
  return normalized.length > 8 ? normalized.slice(0, 8) : normalized;
}

function appendNumber(parts: string[], label: string, value: unknown, suffix = '') {
  const numeric = asFiniteNumber(value);
  if (numeric !== undefined) {
    parts.push(`${label} ${formatNumber(numeric)}${suffix}`);
  }
}

function pushProvenance(
  items: AiRuleAlertProvenanceItem[],
  label: string,
  value: string | undefined,
) {
  if (value) {
    items.push({ label, value });
  }
}

function formatRule(ruleName: string | undefined, ruleId: string | undefined) {
  if (ruleName && ruleId) return `${ruleName} (${ruleId})`;
  return ruleName ?? ruleId;
}

function formatCriteria(criteriaSummary: string | undefined, criteriaHash: string | undefined) {
  if (criteriaSummary && criteriaHash) return `${criteriaSummary} (${criteriaHash})`;
  return criteriaSummary ?? criteriaHash;
}

function formatCalibrationVersion(value: unknown) {
  const numeric = asFiniteNumber(value);
  if (numeric !== undefined) return `v${formatNumber(numeric)}`;
  const text = asCleanString(value);
  return text ? `v${text.replace(/^v/i, '')}` : undefined;
}

export function extractAiRuleAlertExportFields(
  payload?: AiRuleSummaryRecord,
): AiRuleAlertExportFields {
  const aiRule = asRecord(payload?.aiRule);
  if (!aiRule) return {};
  const metrics = asRecord(aiRule.metrics) ?? {};
  return {
    aiRuleId: asCleanString(aiRule.ruleId),
    aiRuleName: asCleanString(aiRule.ruleName),
    aiRuleIntent: asCleanString(aiRule.intent),
    aiRuleGeometryId: asCleanString(aiRule.geometryId),
    aiRuleCalibrationVersion:
      asFiniteNumber(aiRule.calibrationVersion) ?? asCleanString(aiRule.calibrationVersion),
    aiRuleCriteriaHash: asCleanString(aiRule.criteriaHash),
    aiRuleCriteriaSummary: asCleanString(aiRule.criteriaSummary),
    aiRuleQueueDepth: asFiniteNumber(metrics.queueDepth),
    aiRuleOccupancy: asFiniteNumber(metrics.occupancy),
    aiRuleSubjectCount: asFiniteNumber(metrics.subjectCount),
  };
}

export function buildAiRuleAlertProvenance(
  payload?: AiRuleSummaryRecord,
): AiRuleAlertProvenanceItem[] {
  const fields = extractAiRuleAlertExportFields(payload);
  const items: AiRuleAlertProvenanceItem[] = [];
  pushProvenance(items, 'Rule', formatRule(fields.aiRuleName, fields.aiRuleId));
  pushProvenance(items, 'Intent', fields.aiRuleIntent);
  pushProvenance(items, 'Geometry', fields.aiRuleGeometryId);
  pushProvenance(items, 'Calibration', formatCalibrationVersion(fields.aiRuleCalibrationVersion));
  pushProvenance(
    items,
    'Criteria',
    formatCriteria(fields.aiRuleCriteriaSummary, fields.aiRuleCriteriaHash),
  );
  if (fields.aiRuleQueueDepth !== undefined) {
    pushProvenance(items, 'Queue depth', formatNumber(fields.aiRuleQueueDepth));
  }
  if (fields.aiRuleOccupancy !== undefined) {
    pushProvenance(items, 'Occupancy', formatNumber(fields.aiRuleOccupancy));
  }
  if (fields.aiRuleSubjectCount !== undefined) {
    pushProvenance(items, 'Subjects', formatNumber(fields.aiRuleSubjectCount));
  }
  pushProvenance(items, 'Source system', asCleanString(payload?.sourceSystem));
  pushProvenance(items, 'Message contract', asCleanString(payload?.messageContract));
  pushProvenance(items, 'Message ID', asCleanString(payload?.messageId));
  pushProvenance(items, 'Lifecycle', asCleanString(payload?.lifecycleStage));
  pushProvenance(items, 'Payload title', asCleanString(payload?.title));
  return items;
}

export function formatAiRuleAlertSummary(payload?: AiRuleSummaryRecord): string {
  const aiRule = asRecord(payload?.aiRule);
  if (!aiRule) return '';

  const intent = asCleanString(aiRule.intent);
  const ruleId = asCleanString(aiRule.ruleId);
  if (!intent && !ruleId) return '';

  const metrics = asRecord(aiRule.metrics) ?? {};
  const thresholds = asRecord(aiRule.thresholds) ?? {};
  const label = intent ? (INTENT_LABELS[intent] ?? intent.replace(/_/g, ' ')) : 'AI rule';
  const parts: string[] = [];

  if (intent === 'queue_zone') {
    appendNumber(parts, 'queue depth', metrics.queueDepth);
    appendNumber(parts, 'occupancy', metrics.occupancy);
    appendNumber(parts, 'subjects', metrics.subjectCount);
    appendNumber(parts, 'threshold', thresholds.queueDepthThreshold);
    appendNumber(parts, 'crowd threshold', thresholds.crowdThreshold);
  } else if (intent === 'dwell_zone') {
    appendNumber(parts, 'dwell', metrics.dwellSeconds, 's');
    appendNumber(parts, 'subjects', metrics.subjectCount);
    appendNumber(parts, 'threshold', thresholds.dwellThresholdSeconds, 's');
  } else if (intent === 'restricted_zone') {
    appendNumber(parts, 'occupancy', metrics.occupancy);
    appendNumber(parts, 'dwell', metrics.dwellSeconds, 's');
    appendNumber(parts, 'presence threshold', thresholds.presenceThreshold);
    appendNumber(parts, 'threshold', thresholds.dwellThresholdSeconds, 's');
  } else {
    appendNumber(parts, 'occupancy', metrics.occupancy);
    appendNumber(parts, 'subjects', metrics.subjectCount);
    appendNumber(parts, 'dwell', metrics.dwellSeconds, 's');
  }

  const criteriaHash = asCleanString(aiRule.criteriaHash);
  if (criteriaHash) {
    parts.push(`criteria ${shortCriteria(criteriaHash)}`);
  }
  const criteriaRevisionId = asCleanString(aiRule.criteriaRevisionId);
  if (!criteriaHash && criteriaRevisionId) {
    parts.push(`revision ${criteriaRevisionId}`);
  }

  const head = [label, ruleId].filter(Boolean).join(' ');
  return parts.length ? `${head} - ${parts.join(', ')}` : head;
}
