import { createHash } from 'node:crypto';

export type IncidentIdentityInput = {
  tenantId: string;
  siteId?: string;
  cameraId: string;
  type: string;
  zoneId?: string;
  payload?: Record<string, unknown>;
  watchlistPersonId?: string;
};

export type IncidentIdentity = {
  activeMatchKey: string;
  ruleId: string;
  ruleVersion?: string;
  ruleName?: string;
  zoneId?: string;
  subjectId?: string;
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function parseRecord(value: unknown) {
  if (record(value)) return record(value);
  if (typeof value !== 'string' || !/^[\[{]/.test(value.trim()))
    return undefined;
  try {
    return record(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function stringValue(...values: unknown[]) {
  return values
    .find(
      (value): value is string =>
        typeof value === 'string' && value.trim().length > 0,
    )
    ?.trim();
}

function normalized(value?: string) {
  return value?.trim().toLowerCase() || undefined;
}

export function buildIncidentIdentity(
  input: IncidentIdentityInput,
): IncidentIdentity {
  const payload = input.payload ?? {};
  const aiRule = record(payload.aiRule) ?? record(payload.rule);
  const subject = record(payload.subject);
  const object = record(payload.object);
  const vehicle = record(payload.vehicle);
  const ruleId = stringValue(
    aiRule?.ruleId,
    payload.ruleId,
    payload.rule_id,
    input.type,
  )!;
  const ruleVersion = stringValue(
    aiRule?.ruleVersion,
    aiRule?.version,
    aiRule?.revision,
    aiRule?.criteriaRevisionId,
    aiRule?.criteriaHash,
    payload.ruleVersion,
    payload.rule_version,
  );
  const zoneId = stringValue(
    input.zoneId,
    aiRule?.zoneId,
    payload.zoneId,
    payload.zone_id,
    aiRule?.geometryId,
    payload.geometryId,
  );
  const subjectId = stringValue(
    aiRule?.trackId,
    aiRule?.subjectId,
    payload.trackId,
    payload.trackingId,
    payload.objectTrackId,
    payload.personTrackId,
    payload.vehicleTrackId,
    payload.subjectId,
    subject?.trackId,
    subject?.trackingId,
    subject?.id,
    object?.trackId,
    object?.trackingId,
    vehicle?.trackId,
    vehicle?.trackingId,
    input.watchlistPersonId,
    payload.watchlistPersonId,
  );
  const keyParts = [
    normalized(input.tenantId) ?? '<unknown-tenant>',
    normalized(input.siteId) ??
      normalized(stringValue(payload.siteId, payload.site_id)) ??
      '<unknown-site>',
    normalized(input.cameraId) ?? '<unknown-camera>',
    normalized(ruleId) ?? '<unknown-rule>',
    normalized(ruleVersion) ?? '<unknown-rule-version>',
    normalized(zoneId) ?? '<unknown-zone>',
    normalized(subjectId) ?? '<unknown-subject>',
  ];
  // Missing fields are explicit values in the key, never wildcards. That keeps a detection
  // with an unknown subject from being merged into one that names a tracked person or object.
  const activeMatchKey = createHash('sha256')
    .update(JSON.stringify(keyParts))
    .digest('hex');
  return {
    activeMatchKey,
    ruleId,
    ruleVersion,
    ruleName: stringValue(aiRule?.ruleName, aiRule?.name, payload.ruleName),
    zoneId,
    subjectId,
  };
}

export function incidentSeverityRank(severity: string) {
  switch (severity.trim().toLowerCase()) {
    case 'critical':
      return 4;
    case 'high':
      return 3;
    case 'medium':
      return 2;
    case 'low':
      return 1;
    default:
      return 0;
  }
}

export function readableAlertSummary(
  payload: Record<string, unknown> | undefined,
  type: string,
) {
  const data = payload ?? {};
  const embedded = [data.message, data.description, data.text, data.title]
    .map(parseRecord)
    .find((value) => value !== undefined);
  const nestedPayload =
    parseRecord(data.payload) ?? parseRecord(embedded?.payload);
  const rule =
    record(data.aiRule) ??
    record(data.rule) ??
    record(embedded?.aiRule) ??
    record(nestedPayload?.aiRule);
  const explicit = [
    data.summary,
    data.description,
    data.message,
    data.text,
    data.title,
    embedded?.summary,
    embedded?.description,
    embedded?.message,
    embedded?.text,
    embedded?.title,
    nestedPayload?.summary,
    nestedPayload?.description,
    nestedPayload?.message,
    nestedPayload?.text,
    nestedPayload?.title,
    rule?.summary,
    rule?.description,
    rule?.ruleName,
    rule?.name,
  ].find(
    (value): value is string =>
      typeof value === 'string' &&
      Boolean(value.trim()) &&
      !/^[\[{]/.test(value.trim()),
  );
  if (explicit) return explicit.trim().slice(0, 300);

  const typeLabels: Record<string, string> = {
    ai_rule_queue_threshold: 'Queue threshold exceeded',
    ai_rule_dwell_threshold: 'Dwell threshold exceeded',
    ai_rule_restricted_presence: 'Restricted zone presence',
    crowd_threshold_exceeded: 'Crowd threshold exceeded',
  };
  const label =
    typeLabels[type.toLowerCase()] ??
    type
      .replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
  const ruleName = stringValue(rule?.ruleName, rule?.name, data.ruleName);
  return ruleName && ruleName.toLowerCase() !== label.toLowerCase()
    ? `${label} — ${ruleName}`
    : label;
}
