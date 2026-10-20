import type { RequestUser } from '../auth/types';

const TECHNICAL_FIELDS = new Set([
  'sourceSystem', 'messageContract', 'contractVersion', 'messageId', 'lifecycleStage',
  'ruleId', 'ruleVersion', 'geometryId', 'calibrationVersion', 'criteriaHash',
  'criteriaRevisionId', 'subjectId', 'sourceEventIds', 'notificationEventId',
  'incidentNotificationEventId', 'lastNotificationEventId', 'alertMessage',
  'presentationVersion', 'templateVersion', 'templateUnavailableReason',
]);

export function canViewAlertDiagnostics(user: RequestUser | undefined, tenantId: string): boolean {
  return Boolean(user && user.tenantId === tenantId &&
    (user.principalType === undefined || user.principalType === 'user') && user.roles?.includes('admin'));
}

// Retain routing identities and readable event facts; support provenance is admin-only.
export function redactAlertDiagnostics(value: unknown, allowed = false): unknown {
  if (allowed || !value || typeof value !== 'object' || value instanceof Date) return value;
  if (Array.isArray(value)) return value.map(item => redactAlertDiagnostics(item));
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !TECHNICAL_FIELDS.has(key))
    .map(([key, item]) => [key, key === 'aiRule' ? redactAiRule(item) : redactAlertDiagnostics(item)]));
}

function redactAiRule(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const rule = value as Record<string, unknown>;
  return Object.fromEntries(['ruleName', 'thresholdType', 'metrics', 'thresholds']
    .filter(key => rule[key] !== undefined)
    .map(key => [key, redactAlertDiagnostics(rule[key])]));
}
