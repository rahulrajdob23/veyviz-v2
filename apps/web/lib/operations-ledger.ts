import { AlertTriageEventSchema, type AlertTriageEvent } from '@veyviz/contracts/dist/alerts-workspace';
import { z } from 'zod';
import { authenticatedFetch } from './authenticated-fetch';

export class OperationsAlertTriageReadError extends Error {
  constructor(public readonly status: number) { super(`Alert triage audit request failed: ${status}`); }
}

export function parseOperationsAuditIncidentId(value: unknown): string | null {
  const parsed = AlertTriageEventSchema.shape.incidentId.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const alertTriageAuditResponse = z.object({
  items: z.array(AlertTriageEventSchema).max(200),
  total: z.number().int().nonnegative(), latest: AlertTriageEventSchema.nullable(),
  generatedAt: z.number().int().nonnegative(),
});
export type OperationsAlertTriageAudit = {
  items: AlertTriageEvent[]; total: number; latest: AlertTriageEvent | null; generatedAt: number;
};

export async function readOperationsAlertTriage(scope: string, incidentId: string, signal?: AbortSignal): Promise<OperationsAlertTriageAudit> {
  const id = parseOperationsAuditIncidentId(incidentId);
  if (!id) throw new OperationsAlertTriageReadError(400);
  const query = new URLSearchParams({ incidentId: id, limit: '200' });
  const response = await authenticatedFetch(scope, `/web-api/operations-ledger/alert-triage?${query}`, { cache: 'no-store', signal });
  if (!response.ok) throw new OperationsAlertTriageReadError(response.status);
  const result = alertTriageAuditResponse.parse(await response.json());
  if (result.total < result.items.length || result.items.some((item) => item.incidentId !== id) ||
    (result.latest && result.latest.incidentId !== id)) throw new OperationsAlertTriageReadError(502);
  return result;
}

export type OperationsEvidenceHealth = {
  status: 'strong' | 'warning' | 'weak';
  message: string;
  reasons?: string[];
};

export type OperationsRuleTemplate = {
  id: string;
  label: string;
  observationType: string;
  requiredGeometry?: string[];
  contextUse?: string;
};

export type OperationsLedgerEvent = {
  id: string;
  tenantId: string;
  siteId: string;
  areaId: string;
  ruleId: string;
  rulePackId: string;
  title: string;
  plainLanguageIssue: string;
  limitation: string;
  status: string;
  occurredAt: string;
  cameraId: string;
  lineId?: string;
  polygonId?: string;
  calibrationVersion?: number;
  evidenceHealth?: OperationsEvidenceHealth;
  financialBasisStatus?: string;
  measurement?: {
    count?: number;
    countIn?: number;
    countOut?: number;
    dwellSeconds?: number;
    occupancy?: number;
    identityStatus?: string;
    identityDisplayName?: string;
  };
  review?: {
    decision?: string;
    reviewedBy?: string;
    reviewedAt?: string;
    note?: string;
    assignToUserId?: string;
  };
};

export type OperationsArea = {
  id: string;
  siteId: string;
  name: string;
  areaType: string;
  cameraIds?: string[];
  drawingRefs?: Array<{
    registryId: string;
    calibrationVersion: number;
    lineIds?: string[];
    polygonIds?: string[];
    ignoreRegionIds?: string[];
  }>;
  enabledRulePackIds?: string[];
};

export type OperationsRule = {
  id: string;
  areaId: string;
  rulePackId: string;
  name?: string;
  enabled: boolean;
  deployabilityStatus: string;
  financialBasisStatus: string;
  parameters?: Record<string, unknown>;
};

export type OperationsReport = {
  id: string;
  module: 'operations_ledger';
  siteId: string;
  from: string;
  to: string;
  sections: string[];
  status: string;
  preview?: {
    totalExceptions?: number;
    openExceptions?: number;
    resolvedExceptions?: number;
    weakEvidence?: number;
    billingPending?: number;
    amountStatus?: string;
  };
};

export type OperationsContext = {
  id: string;
  siteId: string;
  areaIds?: string[];
  type: string;
  label: string;
  startsAt: string;
  endsAt: string;
  timezone?: string;
  expectedPeopleMin?: number;
  expectedPeopleMax?: number;
  allowedOccupancy?: number;
};

export type OperationsCameraCapability = {
  id: string;
  cameraId: string;
  cameraName?: string;
  detectionEnabled?: boolean;
  trackingEnabled?: boolean;
  faceDetectionEnabled?: boolean;
  faceRecognitionEnabled?: boolean;
  faceEligible?: boolean;
  // The real server field. This type used to declare `faceIneligibleReason` and `recommendation`,
  // neither of which any producer sets — see libs/shared OperationsCameraCapabilitySchema.
  faceEligibilityReason?: string;
};

export type OperationsAreaCameraMapping = {
  id: string;
  areaId: string;
  cameraId: string;
  role: string;
  drawingRef?: {
    registryId: string;
    calibrationVersion: number;
    lineIds?: string[];
    polygonIds?: string[];
  };
};

async function requestJson<T>(input: string, init?: RequestInit): Promise<T> {
  const response = await fetch(input, {
    ...init,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    throw new Error(`Operations Ledger request failed: ${response.status}`);
  }
  return (await response.json()) as T;
}

function queryString(query: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value) params.set(key, value);
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

export function listOperationsExceptions(query: {
  siteId?: string;
  status?: string;
  areaId?: string;
  from?: string;
  to?: string;
  limit?: string;
}) {
  return requestJson<OperationsLedgerEvent[]>(
    `/web-api/operations-ledger/exceptions${queryString(query)}`,
  );
}

export function decideOperationsException(
  exceptionId: string,
  body: { decision: string; note?: string; assignToUserId?: string },
) {
  return requestJson(
    `/web-api/operations-ledger/exceptions/${encodeURIComponent(exceptionId)}/decision`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  );
}

export function listOperationsAreas() {
  return requestJson<OperationsArea[]>('/web-api/operations-ledger/areas');
}

export function listOperationsRules(areaId?: string) {
  return requestJson<OperationsRule[]>(
    `/web-api/operations-ledger/rules${queryString({ areaId })}`,
  );
}

export function listOperationsRuleTemplates() {
  return requestJson<OperationsRuleTemplate[]>('/web-api/operations-ledger/rule-templates');
}

export function listOperationsRuleInstances(areaId?: string) {
  return requestJson<OperationsRule[]>(
    `/web-api/operations-ledger/rule-instances${queryString({ areaId })}`,
  );
}

export function createOperationsRuleInstance(body: {
  siteId: string;
  areaId: string;
  ruleTemplateId?: string;
  rulePackId?: string;
  name: string;
  enabled: boolean;
  deployabilityStatus: string;
  financialBasisStatus: string;
  parameters: Record<string, unknown>;
}) {
  return requestJson<OperationsRule>('/web-api/operations-ledger/rule-instances', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function listOperationsContexts(areaId?: string) {
  return requestJson<OperationsContext[]>(
    `/web-api/operations-ledger/contexts${queryString({ areaId })}`,
  );
}

export function createOperationsContext(body: {
  siteId: string;
  areaIds: string[];
  type: string;
  label: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  expectedPeopleMin?: number;
  expectedPeopleMax?: number;
  allowedOccupancy?: number;
  enabled: boolean;
}) {
  return requestJson<OperationsContext>('/web-api/operations-ledger/contexts', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function listOperationsCameraCapabilities() {
  return requestJson<OperationsCameraCapability[]>(
    '/web-api/operations-ledger/camera-capabilities',
  );
}

export function updateOperationsCameraCapability(
  cameraId: string,
  body: {
    siteId: string;
    detectionEnabled: boolean;
    trackingEnabled: boolean;
    faceDetectionEnabled: boolean;
    faceRecognitionEnabled: boolean;
    faceEligible: boolean;
    faceEligibilityReason: string;
  },
) {
  return requestJson<OperationsCameraCapability>(
    `/web-api/operations-ledger/camera-capabilities/${encodeURIComponent(cameraId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(body),
    },
  );
}

export function listOperationsEvidenceHealth() {
  return requestJson<
    Array<{
      id: string;
      siteId: string;
      cameraId: string;
      evidenceHealth: OperationsEvidenceHealth;
      updatedAt?: string;
    }>
  >('/web-api/operations-ledger/evidence-health');
}

export function listOperationsAreaCameraMappings(areaId?: string) {
  return requestJson<OperationsAreaCameraMapping[]>(
    `/web-api/operations-ledger/area-camera-mappings${queryString({ areaId })}`,
  );
}

export function createOperationsReport(body: {
  siteId: string;
  from: string;
  to: string;
  areaIds: string[];
  sections: string[];
}) {
  return requestJson<OperationsReport>('/web-api/operations-ledger/reports', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
