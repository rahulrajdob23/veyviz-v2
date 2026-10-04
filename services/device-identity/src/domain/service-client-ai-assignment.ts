import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AiInboxGrantSchema, AiRouteIdSchema, type AiInboxGrant } from '@veyviz/contracts';
import { randomUUID } from 'node:crypto';
import type { JsonRecord } from '../persistence/device-identity.store';

export const AI_ASSIGNMENT_VALIDATOR = Symbol('trusted_ai_assignment_source_owner');
export type AssignmentSelection = {
  expectedAssociationVersion: number;
  action: 'save_disabled' | 'enable';
  connectorDeviceId: string;
  connectorAgentId: string;
  cameraRefs: string[];
  scopeRefs: string[];
  requestedCapabilityVersions: Record<string, string>;
  kinds: AiInboxGrant['kinds'];
};
export type AssignmentChange =
  | AssignmentSelection
  | { expectedAssociationVersion: number; action: 'unlink' };
export type AssignmentValidationRequest = Omit<
  AssignmentSelection,
  'expectedAssociationVersion' | 'action'
> & { tenantId: string; serviceClientId: string };
export type AssignmentValidation = {
  validationRevision: string;
  capabilityVersions: Record<string, string>;
  capabilityLimits: Record<string, number>;
  scopeCameraRelations: Array<{ scopeRef: string; cameraRef: string }>;
  kinds: AiInboxGrant['kinds'];
};
/** Bind only to the trusted topology/source owner. No provider or HTTP request may self-grant. */
export interface AiAssignmentValidator {
  validate(request: AssignmentValidationRequest): Promise<AssignmentValidation>;
}
export type AssignmentDependencies = {
  getDevice(tenantId: string, deviceId: string): Promise<JsonRecord | null>;
  getActiveCertificate(
    tenantId: string,
    kind: 'service_client',
    clientId: string,
  ): Promise<JsonRecord | null>;
  validateMappings(tenantId: string, agents: string[], cameras: JsonRecord[]): Promise<unknown>;
  validator?: AiAssignmentValidator;
};
const fail = (): never => {
  throw new BadRequestException('invalid AI Connector assignment');
};
const record = (value: unknown): value is JsonRecord =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const id = (value: unknown): string => {
  const parsed = AiRouteIdSchema.safeParse(value);
  return parsed.success ? parsed.data : fail();
};
const refs = (value: unknown, max: number): string[] => {
  if (!Array.isArray(value) || !value.length || value.length > max) return fail();
  const parsed = value.map(id);
  if (new Set(parsed).size !== parsed.length) return fail();
  return parsed;
};
export function parseAssignmentChange(value: unknown): AssignmentChange {
  if (!record(value)) return fail();
  const expectedAssociationVersion = value.expectedAssociationVersion;
  if (!Number.isSafeInteger(expectedAssociationVersion) || Number(expectedAssociationVersion) < 0)
    return fail();
  const base = { expectedAssociationVersion: Number(expectedAssociationVersion) };
  if (value.action === 'unlink') {
    if (Object.keys(value).some((key) => !['expectedAssociationVersion', 'action'].includes(key)))
      return fail();
    return { ...base, action: 'unlink' };
  }
  if (value.action !== 'save_disabled' && value.action !== 'enable') return fail();
  const allowed = [
    'expectedAssociationVersion',
    'action',
    'connectorDeviceId',
    'connectorAgentId',
    'cameraRefs',
    'scopeRefs',
    'requestedCapabilityVersions',
    'kinds',
  ];
  if (Object.keys(value).some((key) => !allowed.includes(key))) return fail();
  if (!record(value.requestedCapabilityVersions)) return fail();
  const entries = Object.entries(value.requestedCapabilityVersions);
  if (!entries.length || entries.length > 64) return fail();
  const requestedCapabilityVersions = Object.fromEntries(
    entries.map(([key, version]) => [id(key), id(version)]),
  );
  const kinds = refs(value.kinds, 2);
  if (kinds.some((kind) => !['observation_analysis', 'read_investigation'].includes(kind)))
    return fail();
  return {
    ...base,
    action: value.action,
    connectorDeviceId: id(value.connectorDeviceId),
    connectorAgentId: id(value.connectorAgentId),
    cameraRefs: refs(value.cameraRefs, 10000),
    scopeRefs: refs(value.scopeRefs, 10000),
    requestedCapabilityVersions,
    kinds: kinds as AiInboxGrant['kinds'],
  };
}
export function assignmentVersion(value: unknown): number {
  if (!record(value)) return 0;
  const nested =
    record(value.grant) && record(value.grant.association)
      ? value.grant.association.associationVersion
      : 0;
  const revision = value.associationVersion ?? nested;
  return Number.isSafeInteger(revision) && Number(revision) > 0 ? Number(revision) : 0;
}
export function assignmentSession(value: unknown): number {
  if (!record(value)) return 0;
  const revision = value.sessionEpoch ?? (record(value.grant) ? value.grant.sessionEpoch : 0);
  return Number.isSafeInteger(revision) && Number(revision) > 0 ? Number(revision) : 0;
}

export async function prepareAssignment(
  tenantId: string,
  clientId: string,
  client: JsonRecord,
  change: AssignmentChange,
  dependencies: AssignmentDependencies,
): Promise<JsonRecord> {
  id(tenantId);
  id(clientId);
  const prior = record(client.aiWorkerAssignment) ? client.aiWorkerAssignment : {};
  const version = assignmentVersion(prior) + 1;
  const sessionEpoch = assignmentSession(prior) + 1;
  if (!Number.isSafeInteger(version) || !Number.isSafeInteger(sessionEpoch)) return fail();
  if (change.action === 'unlink')
    return { state: 'unlinked', associationVersion: version, sessionEpoch };
  const connector = await dependencies.getDevice(tenantId, change.connectorDeviceId);
  if (
    !connector ||
    connector.tenantId !== tenantId ||
    connector.deviceId !== change.connectorDeviceId ||
    connector.status !== 'active'
  )
    throw new ForbiddenException('Connector assignment is unavailable');
  const mappings = Array.isArray(connector.cameras) ? connector.cameras.filter(record) : [];
  const selected = change.cameraRefs.map((cameraRef) => {
    const mapping = mappings.find(
      (m) => m.cameraId === cameraRef && m.agentId === change.connectorAgentId,
    );
    if (!mapping) throw new ForbiddenException('Camera is not assigned to this Connector');
    return {
      cameraId: cameraRef,
      agentId: change.connectorAgentId,
      ...(typeof mapping.siteId === 'string' ? { siteId: mapping.siteId } : {}),
    };
  });
  const topology = await dependencies.validateMappings(
    tenantId,
    [change.connectorAgentId],
    selected,
  );
  if (!record(topology) || topology.valid !== true)
    throw new ForbiddenException('Connector topology mapping is unavailable');
  const previousInstallation =
    prior.installationRef ?? (record(prior.grant) ? prior.grant.installationRef : undefined);
  const installationRef =
    prior.connectorDeviceId === change.connectorDeviceId && typeof previousInstallation === 'string'
      ? id(previousInstallation)
      : randomUUID();
  const { expectedAssociationVersion: _expected, action: _action, ...selection } = change;
  const pending: JsonRecord = {
    ...selection,
    state: 'disabled',
    validationStatus: 'pending',
    associationVersion: version,
    sessionEpoch,
    installationRef,
  };
  if (change.action === 'save_disabled') return pending;
  if (
    client.adminStatus !== 'active' ||
    !Array.isArray(client.requestedPurposes) ||
    !client.requestedPurposes.includes('ai_jobs')
  )
    throw new ForbiddenException('AI job purpose is required');
  const certificate = await dependencies.getActiveCertificate(tenantId, 'service_client', clientId);
  const now = Date.now();
  if (
    !certificate ||
    certificate.tenantId !== tenantId ||
    certificate.clientId !== clientId ||
    certificate.revokedAt ||
    typeof certificate.validFrom !== 'string' ||
    !(Date.parse(certificate.validFrom) <= now) ||
    typeof certificate.validTo !== 'string' ||
    !(Date.parse(certificate.validTo) > now)
  )
    throw new ForbiddenException('An active AI service certificate is required');
  if (!dependencies.validator)
    throw new ServiceUnavailableException('AI capability and scope validation is unavailable');
  const verified = await dependencies.validator.validate({ tenantId, serviceClientId: clientId, ...selection });
  validateOwnerReply(verified, change);
  const grant = AiInboxGrantSchema.parse({
    association: {
      tenantId,
      serviceClientId: clientId,
      connectorAgentId: change.connectorAgentId,
      associationVersion: version,
      enabled: true,
    },
    installationRef,
    sessionEpoch,
    cameraRefs: change.cameraRefs,
    scopeRefs: change.scopeRefs,
    capabilities: verified.capabilityLimits,
    kinds: change.kinds,
  });
  return {
    ...pending,
    state: 'active',
    validationStatus: 'verified',
    validationRevision: verified.validationRevision,
    scopeCameraRelations: verified.scopeCameraRelations,
    grant,
  };
}
function validateOwnerReply(verified: AssignmentValidation, selected: AssignmentSelection) {
  const unavailable = (): never => {
    throw new ServiceUnavailableException('AI assignment owner validation is incomplete');
  };
  if (
    !record(verified) ||
    !AiRouteIdSchema.safeParse(verified.validationRevision).success ||
    !record(verified.capabilityVersions) ||
    !record(verified.capabilityLimits)
  )
    return unavailable();
  const capabilities = Object.keys(selected.requestedCapabilityVersions);
  if (
    Object.keys(verified.capabilityVersions).length !== capabilities.length ||
    Object.keys(verified.capabilityLimits).length !== capabilities.length ||
    capabilities.some(
      (key) =>
        verified.capabilityVersions[key] !== selected.requestedCapabilityVersions[key] ||
        !Number.isInteger(verified.capabilityLimits[key]) ||
        verified.capabilityLimits[key] < 1 ||
        verified.capabilityLimits[key] > 32,
    )
  )
    return unavailable();
  if (
    !Array.isArray(verified.kinds) ||
    selected.kinds.some((kind) => !verified.kinds.includes(kind))
  )
    return unavailable();
  if (
    !Array.isArray(verified.scopeCameraRelations) ||
    verified.scopeCameraRelations.length > 10000 ||
    verified.scopeCameraRelations.some(
      (relation) =>
        !record(relation) ||
        Object.keys(relation).some((key) => !['scopeRef', 'cameraRef'].includes(key)) ||
        !selected.scopeRefs.includes(relation.scopeRef) ||
        !selected.cameraRefs.includes(relation.cameraRef),
    ) ||
    selected.scopeRefs.some(
      (scope) => !verified.scopeCameraRelations.some((relation) => relation.scopeRef === scope),
    ) ||
    selected.cameraRefs.some(
      (camera) => !verified.scopeCameraRelations.some((relation) => relation.cameraRef === camera),
    )
  )
    return unavailable();
}

/** Audit only normalized assignment fields; never copy an entire client or incoming payload. */
export function auditAssignment(value: unknown): JsonRecord | null {
  if (!record(value)) return null;
  const result: JsonRecord = {
    associationVersion: assignmentVersion(value),
    sessionEpoch: assignmentSession(value),
  };
  for (const key of [
    'state',
    'validationStatus',
    'connectorDeviceId',
    'connectorAgentId',
    'installationRef',
    'validationRevision',
  ]) {
    if (AiRouteIdSchema.safeParse(value[key]).success) result[key] = value[key];
  }
  for (const key of ['cameraRefs', 'scopeRefs', 'kinds']) {
    if (Array.isArray(value[key]))
      result[key] = value[key].filter((entry) => AiRouteIdSchema.safeParse(entry).success);
  }
  if (record(value.requestedCapabilityVersions))
    result.requestedCapabilityVersions = Object.fromEntries(
      Object.entries(value.requestedCapabilityVersions).filter(
        ([key, version]) =>
          AiRouteIdSchema.safeParse(key).success && AiRouteIdSchema.safeParse(version).success,
      ),
    );
  if (Array.isArray(value.scopeCameraRelations))
    result.scopeCameraRelations = value.scopeCameraRelations
      .filter(record)
      .filter(
        (relation) =>
          AiRouteIdSchema.safeParse(relation.scopeRef).success &&
          AiRouteIdSchema.safeParse(relation.cameraRef).success,
      )
      .map((relation) => ({ scopeRef: relation.scopeRef, cameraRef: relation.cameraRef }));
  const grant = AiInboxGrantSchema.safeParse(value.grant);
  if (grant.success) result.grant = grant.data;
  return result;
}
