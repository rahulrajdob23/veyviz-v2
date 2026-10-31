import { Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { SiteBusinessTimePolicySchema } from '@veyviz/contracts/dist/operator-facts';
import { historyRequestProfile } from './history-request-profile';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import type { AreaAssignment, BoundarySet, MallEstimateApproval } from './fact-query-core';
import type {
  OperatorFactConfigurationOwner,
  OperatorFactOwnerSnapshot,
} from './operator-fact-site-reader';

export const TOPOLOGY_OPERATOR_FACT_CONFIGURATION_COMMAND =
  'topology.operator_facts.configuration' as const;
const READ_TIMEOUT_MS = 5_000;

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function id(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value ||
    value !== value.trim() ||
    /[\u0000-\u001f\u007f]/.test(value) ||
    /[\uD800-\uDFFF]/u.test(value)
  ) {
    throw new Error('Topology operator-fact owner returned an invalid identifier');
  }
  return value;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return (
    Object.keys(value).length === keys.length &&
    Object.keys(value).every((key) => keys.includes(key))
  );
}

function area(value: unknown): AreaAssignment {
  if (
    !record(value) ||
    !['cameraId', 'areaId', 'label'].every((key) => key in value) ||
    Object.keys(value).some(
      (key) =>
        ![
          'cameraId',
          'areaId',
          'label',
          'calibrationVersion',
          'calibrationId',
          'objectClass',
          'effectiveFrom',
          'measurementV2',
        ].includes(key),
    )
  ) {
    throw new Error('Topology operator-fact owner returned an invalid area');
  }
  const versioned = value.calibrationVersion !== undefined || value.calibrationId !== undefined;
  if (
    (versioned &&
      (!Number.isSafeInteger(value.calibrationVersion) ||
        (value.calibrationVersion as number) <= 0)) ||
    (value.objectClass !== undefined && value.objectClass !== 'person')
  )
    throw new Error('Topology operator-fact owner returned an invalid area version');
  let measurementV2: AreaAssignment['measurementV2'];
  if (value.measurementV2 !== undefined) {
    const binding = value.measurementV2;
    if (!record(binding) ||
      !exactKeys(binding, ['measurementBindingId', 'bindingRevisionId', 'bindingHash', 'projectionSeq']) ||
      !Number.isSafeInteger(binding.projectionSeq) || (binding.projectionSeq as number) <= 0 ||
      !versioned || value.objectClass !== 'person')
      throw new Error('Topology operator-fact owner returned an invalid V2 area binding');
    measurementV2 = {
      measurementBindingId: id(binding.measurementBindingId),
      bindingRevisionId: id(binding.bindingRevisionId),
      bindingHash: id(binding.bindingHash),
      projectionSeq: binding.projectionSeq as number,
    };
  }
  return {
    cameraId: id(value.cameraId),
    areaId: id(value.areaId),
    label: id(value.label),
    ...(versioned
      ? {
          calibrationVersion: value.calibrationVersion as number,
          calibrationId: id(value.calibrationId),
        }
      : {}),
    ...(value.objectClass === 'person' ? { objectClass: 'person' as const } : {}),
    ...(value.effectiveFrom !== undefined ? { effectiveFrom: id(value.effectiveFrom) } : {}),
    ...(measurementV2 ? { measurementV2 } : {}),
  };
}

function assignment(value: unknown) {
  if (!record(value) || !exactKeys(value, ['cameraId', 'boundaryId'])) {
    throw new Error('Topology operator-fact owner returned an invalid boundary assignment');
  }
  return { cameraId: id(value.cameraId), boundaryId: id(value.boundaryId) };
}

function boundarySet(value: unknown): BoundarySet {
  if (
    !record(value) ||
    !['id', 'label', 'assignments'].every((key) => key in value) ||
    Object.keys(value).some(
      (key) => !['id', 'label', 'assignments', 'scope', 'configurationVersion'].includes(key),
    ) ||
    !Array.isArray(value.assignments)
  ) {
    throw new Error('Topology operator-fact owner returned an invalid boundary set');
  }
  if (
    value.scope !== undefined &&
    (!record(value.scope) ||
      !exactKeys(value.scope, ['kind', 'id', 'label']) ||
      !['site', 'floor', 'named_area'].includes(value.scope.kind as string))
  )
    throw new Error('Topology operator-fact owner returned an invalid boundary scope');
  return {
    id: id(value.id),
    label: id(value.label),
    assignments: value.assignments.map(assignment),
    ...(value.scope !== undefined
      ? {
          scope: {
            kind: (value.scope as Record<string, unknown>).kind as 'site' | 'floor' | 'named_area',
            id: id((value.scope as Record<string, unknown>).id),
            label: id((value.scope as Record<string, unknown>).label),
          },
        }
      : {}),
    ...(value.configurationVersion !== undefined
      ? { configurationVersion: id(value.configurationVersion) }
      : {}),
  };
}

function approval(value: unknown): MallEstimateApproval {
  if (
    !record(value) ||
    !exactKeys(value, [
      'tenantId',
      'siteId',
      'source',
      'confirmedBy',
      'confirmedAt',
      'timePolicyVersion',
      'boundarySetId',
      'assignments',
      'completeExteriorCoverage',
      'nonOverlapping',
      'openingBaseline',
    ]) ||
    value.source !== 'operator_confirmed' ||
    !Number.isSafeInteger(value.timePolicyVersion) ||
    (value.timePolicyVersion as number) <= 0 ||
    typeof value.completeExteriorCoverage !== 'boolean' ||
    typeof value.nonOverlapping !== 'boolean' ||
    !Array.isArray(value.assignments)
  ) {
    throw new Error('Topology operator-fact owner returned an invalid approval');
  }
  let openingBaseline: MallEstimateApproval['openingBaseline'] = null;
  if (value.openingBaseline !== null) {
    if (
      !record(value.openingBaseline) ||
      !exactKeys(value.openingBaseline, ['value', 'asOf']) ||
      !Number.isSafeInteger(value.openingBaseline.value) ||
      (value.openingBaseline.value as number) < 0
    ) {
      throw new Error('Topology operator-fact owner returned an invalid opening baseline');
    }
    openingBaseline = {
      value: value.openingBaseline.value as number,
      asOf: id(value.openingBaseline.asOf),
    };
  }
  return {
    tenantId: id(value.tenantId),
    siteId: id(value.siteId),
    source: 'operator_confirmed',
    confirmedBy: id(value.confirmedBy),
    confirmedAt: id(value.confirmedAt),
    timePolicyVersion: value.timePolicyVersion as number,
    boundarySetId: id(value.boundarySetId),
    assignments: value.assignments.map(assignment),
    completeExteriorCoverage: value.completeExteriorCoverage,
    nonOverlapping: value.nonOverlapping,
    openingBaseline,
  };
}

/** Validate the cross-service owner reply before any customer-facing calculation uses it. */
export function parseTopologyOperatorFactOwnerSnapshot(
  value: unknown,
  target: { tenantId: string; siteId: string },
): OperatorFactOwnerSnapshot {
  if (!record(value) || !exactKeys(value, ['authority', 'approvals'])) {
    throw new Error('Topology operator-fact owner returned an invalid response');
  }
  const authority = value.authority;
  if (
    !record(authority) ||
    !exactKeys(authority, ['tenantId', 'siteId', 'siteLabel', 'policy', 'areas', 'boundarySets']) ||
    !Array.isArray(authority.areas) ||
    !Array.isArray(authority.boundarySets) ||
    !Array.isArray(value.approvals)
  ) {
    throw new Error('Topology operator-fact owner returned an invalid authority');
  }
  const tenantId = id(authority.tenantId);
  const siteId = id(authority.siteId);
  if (tenantId !== target.tenantId || siteId !== target.siteId) {
    throw new Error('Topology operator-fact owner returned a mismatched customer or site');
  }
  let policy = null;
  if (authority.policy !== null) {
    const parsed = SiteBusinessTimePolicySchema.safeParse(authority.policy);
    if (!parsed.success || parsed.data.tenantId !== tenantId || parsed.data.siteId !== siteId) {
      throw new Error('Topology operator-fact owner returned an invalid reporting policy');
    }
    policy = parsed.data;
  }
  const approvals = value.approvals.map(approval);
  if (approvals.some((item) => item.tenantId !== tenantId || item.siteId !== siteId)) {
    throw new Error('Topology operator-fact owner returned a mismatched approval');
  }
  return {
    authority: {
      tenantId,
      siteId,
      siteLabel: id(authority.siteLabel),
      policy,
      areas: authority.areas.map(area),
      boundarySets: authority.boundarySets.map(boundarySet),
    },
    approvals,
  };
}

@Injectable()
export class TopologyOperatorFactConfigurationOwner
  implements OperatorFactConfigurationOwner, OnModuleDestroy
{
  readonly coverage = {
    // Topology has no persisted range-completeness owner record yet. Ledger presence is not proof.
    read: async () => null,
  };

  private readonly client: ClientProxy;

  constructor(@Optional() client?: ClientProxy) {
    this.client =
      client ??
      createInternalTcpClient({
        hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
        portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
        tlsEnabledEnvKeys: ['TOPOLOGY_SERVICE_TLS_ENABLED'],
        defaultHost: 'topology-service',
        defaultPort: 7001,
        tlsDefault: false,
      });
  }

  async read(request: { tenantId: string; siteId: string; allowedCameraIds?: string[] }) {
    return historyRequestProfile.total('configuration', async () => {
      const reply = await historyRequestProfile.phase('config_rpc_wait', () => firstValueFrom(
        this.client
          .send(
            { cmd: TOPOLOGY_OPERATOR_FACT_CONFIGURATION_COMMAND },
            {
              tenantId: request.tenantId,
              siteId: request.siteId,
              ...(request.allowedCameraIds === undefined ? {} : { allowedCameraIds: request.allowedCameraIds }),
              internalToken: this.readInternalServiceToken(),
            },
          )
          .pipe(timeout(READ_TIMEOUT_MS)),
      ));
      return historyRequestProfile.sync('config_parse', () => parseTopologyOperatorFactOwnerSnapshot(reply, request));
    });
  }

  async onModuleDestroy() {
    await this.client.close();
  }

  private readInternalServiceToken() {
    const filePath = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    if (filePath) {
      const token = readFileSync(filePath, 'utf8').trim();
      if (token) return token;
    }
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) throw new Error('INTERNAL_SERVICE_TOKEN_REQUIRED');
    return token;
  }
}
