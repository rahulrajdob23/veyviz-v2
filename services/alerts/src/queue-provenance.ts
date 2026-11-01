export type QueueProvenance = {
  version: 1;
  classification: 'verified_queue' | 'unknown';
  reason: string;
  evidenceSource?: 'legacy_marker' | 'matched_predicate';
  ruleId?: string;
  ruleRevisionId?: string;
  geometryId?: string;
  measurementBindingId?: string;
  measurementKind?: string;
  value?: number;
  ruleName?: string;
  intent?: string;
  calibrationVersion?: number;
};

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** This compatibility proof is for committed owner rows, never external ingest metadata. */
export function committedQueueProvenance(alert: {
  type: string; payload?: unknown; ruleEpisodeOperation?: string; receivedAt?: number;
  queueProvenance?: QueueProvenance;
}): QueueProvenance {
  if (alert.queueProvenance) return alert.queueProvenance;
  if (alert.receivedAt !== undefined) return { version: 1, classification: 'unknown', reason: 'source_classification_unverified' };
  const payload = alert.payload instanceof Map ? Object.fromEntries(alert.payload) : alert.payload;
  const rule = payload && typeof payload === 'object'
    ? (payload as Record<string, unknown>).aiRule : undefined;
  const facts = rule && typeof rule === 'object' && !Array.isArray(rule)
    ? rule as Record<string, unknown> : {};
  // V2 observations alone cannot establish which predicate of an ANY rule qualified.
  if (alert.ruleEpisodeOperation) return { version: 1, classification: 'unknown', reason: 'matched_predicate_unavailable' };
  if (alert.type !== 'ai_rule_queue_threshold' && facts.thresholdType !== 'ai_rule_queue_threshold')
    return { version: 1, classification: 'unknown', reason: 'queue_provenance_unavailable' };
  const metrics = facts.metrics && typeof facts.metrics === 'object'
    ? facts.metrics as Record<string, unknown> : {};
  const value = typeof metrics.queueDepth === 'number' && Number.isFinite(metrics.queueDepth) && metrics.queueDepth >= 0
    ? metrics.queueDepth : undefined;
  return {
    version: 1, classification: 'verified_queue', reason: 'historical_queue_marker', evidenceSource: 'legacy_marker',
    ...(text(facts.ruleId) ? { ruleId: text(facts.ruleId) } : {}),
    ...(text(facts.ruleVersion) ? { ruleRevisionId: text(facts.ruleVersion) } : {}),
    ...(text(facts.geometryId) ? { geometryId: text(facts.geometryId) } : {}),
    ...(text(facts.ruleName) ? { ruleName: text(facts.ruleName) } : {}),
    ...(text(facts.intent) ? { intent: text(facts.intent) } : {}),
    ...(typeof facts.calibrationVersion === 'number' && Number.isSafeInteger(facts.calibrationVersion)
      ? { calibrationVersion: facts.calibrationVersion } : {}),
    ...(value !== undefined ? { value, measurementKind: 'queue_depth' } : {}),
  };
}

export function queueIncidentDetectionFacts<T extends object>(alert: { type: string; payload?: unknown; ruleEpisodeOperation?: string;
  receivedAt?: number; queueProvenance?: QueueProvenance; incidentStatus?: 'active' | 'closed';
  incidentFirstSeenAt?: number; originalEventType?: string; cameraName?: string; agentId?: string }, original: T) {
  return { ...original,
    queueProvenance: committedQueueProvenance(alert),
    ...(alert.incidentStatus ? { status: alert.incidentStatus } : {}),
    ...(alert.incidentFirstSeenAt !== undefined ? { incidentFirstSeenAt: alert.incidentFirstSeenAt } : {}),
    ...(alert.receivedAt !== undefined ? { receivedAt: alert.receivedAt } : {}),
    ...(alert.originalEventType ? { originalEventType: alert.originalEventType } : {}),
    ...(alert.cameraName ? { cameraName: alert.cameraName } : {}),
    ...(alert.agentId ? { agentId: alert.agentId } : {}),
  };
}
