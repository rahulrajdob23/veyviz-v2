import { Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { withInternalToken } from '../../common/internal-payload';
import { AlertTypesService } from '../../services/alert-types.service';

type AlertTypeScope = {
  siteIds?: string[];
  agentIds?: string[];
  floorIds?: string[];
  zoneIds?: string[];
  cameraIds?: string[];
};

/** As it arrives from the Alert Type owner: `alert-types.list` answers full definitions. */
type AlertTypeRow = {
  id?: string;
  key?: string;
  enabled?: boolean;
  scope?: AlertTypeScope | null;
};

export type ResolvedAlertType = {
  key: string;
  enabled: boolean;
  scope?: AlertTypeScope;
};

/**
 * Pick the tenant's alert type by key, or `null` when it has none — the answer Topology needs
 * before it will activate a mapped rule (pack-14 §2.1).
 *
 * `null` and `undefined` are DIFFERENT on the wire: `null` is "I asked and there is none", and
 * `undefined` is "nobody asked", which Topology refuses. Collapsing them would let a caller that
 * skipped the lookup activate a rule mapped to an alert type nobody checked.
 *
 * A row with no `enabled` field reads as ENABLED, because that is the domain default
 * (`AlertTypeDefinitionSchema.enabled` defaults true) — the risk being guarded here is a rule
 * mapped to a type someone switched OFF, and an absent field is not that.
 */
export function selectAlertType(
  rows: readonly AlertTypeRow[],
  alertTypeKey: string,
): ResolvedAlertType | null {
  const found = rows.find((row) => row.key === alertTypeKey);
  if (!found?.key) {
    return null;
  }
  return {
    key: found.key,
    enabled: found.enabled !== false,
    ...(found.scope ? { scope: found.scope } : {}),
  };
}

/**
 * Pack-14 Phase B. One thin sender per command, exactly as `ai-rule-criteria.service.ts` does —
 * the gateway validates, resolves the tenant and forwards, and owns no drawing logic (ADR-009
 * decision 1).
 *
 * EVERY `cmd` IS A LITERAL AT ITS CALL SITE, and that repetition is load-bearing rather than
 * sloppy. `tools/architecture/generate-architecture-inventory.mjs` finds gateway senders by
 * scanning source for the literal, so a tidier `send(cmd, payload)` helper — which this file had
 * first — left all eleven commands recorded with `gatewaySenders: []` while `contracts:check`
 * still passed. The catalog would then have said nothing calls these, and the check that the
 * gateway is the only caller would have been checking nothing.
 */
@Injectable()
export class DrawingRevisionsService {
  private readonly topologyClient: ClientProxy;

  constructor(private readonly alertTypes: AlertTypesService) {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
  }

  async listGeometry(
    tenantId: string,
    registryId: string,
    calibrationVersion?: number,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'drawing-geometry.list' },
        withInternalToken({ tenantId, registryId, calibrationVersion }),
      ),
    );
  }

  async activateGeometry(
    tenantId: string,
    registryId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'drawing-geometry.activate' },
        withInternalToken({ tenantId, registryId, body, actorId }),
      ),
    );
  }

  async listBindings(
    tenantId: string,
    registryId: string,
    calibrationVersion?: number,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'measurement-binding.list' },
        withInternalToken({ tenantId, registryId, calibrationVersion }),
      ),
    );
  }

  async activateBinding(
    tenantId: string,
    registryId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'measurement-binding.activate' },
        withInternalToken({ tenantId, registryId, body, actorId }),
      ),
    );
  }

  async deactivateBinding(
    tenantId: string,
    registryId: string,
    measurementBindingId: string,
    actorId?: string,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'measurement-binding.deactivate' },
        withInternalToken({
          tenantId,
          registryId,
          measurementBindingId,
          actorId,
        }),
      ),
    );
  }

  async listRules(
    tenantId: string,
    registryId: string,
    calibrationVersion?: number,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'drawing-rule.list' },
        withInternalToken({ tenantId, registryId, calibrationVersion }),
      ),
    );
  }

  async listRuleRevisions(
    tenantId: string,
    registryId: string,
    ruleId: string,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'drawing-rule.revisions' },
        withInternalToken({ tenantId, registryId, ruleId }),
      ),
    );
  }

  /**
   * The one route here that is not a pure forward, and §2.1 is why: an Alert Type must exist, be
   * enabled, belong to the same tenant and be scope-compatible before a mapped rule activates.
   * The gateway is the only process that talks to the Alert Type owner, so the lookup is its; the
   * decision is Topology's, which is the process that knows the camera.
   */
  async activateRule(
    tenantId: string,
    registryId: string,
    body: Record<string, unknown>,
    actorId?: string,
  ) {
    const alertType = await this.resolveAlertType(tenantId, body?.alertTypeKey);
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'drawing-rule.activate' },
        withInternalToken({ tenantId, registryId, body, actorId, alertType }),
      ),
    );
  }

  /** The active drawing rules standing on an alert type, so its delete can be refused with 409. */
  async alertTypeReferences(tenantId: string, alertTypeKey: string) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'drawing-rule.alert-type-references' },
        withInternalToken({ tenantId, alertTypeKey }),
      ),
    );
  }

  private async resolveAlertType(tenantId: string, alertTypeKey: unknown) {
    if (typeof alertTypeKey !== 'string' || alertTypeKey.trim() === '') {
      return undefined;
    }
    // `alert-types.list` is tenant-scoped by its own handler, so "belongs to the same tenant" is
    // answered by construction rather than by a comparison that could be forgotten.
    const rows = (await this.alertTypes.list(
      tenantId,
    )) as unknown as AlertTypeRow[];
    return selectAlertType(rows ?? [], alertTypeKey.trim());
  }

  async deactivateRule(
    tenantId: string,
    registryId: string,
    ruleId: string,
    actorId?: string,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'drawing-rule.deactivate' },
        withInternalToken({ tenantId, registryId, ruleId, actorId }),
      ),
    );
  }

  async deleteRule(
    tenantId: string,
    registryId: string,
    ruleId: string,
    actorId?: string,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'drawing-rule.delete' },
        withInternalToken({ tenantId, registryId, ruleId, actorId }),
      ),
    );
  }

  async readProjection(
    tenantId: string,
    registryId: string,
    calibrationVersion?: number,
  ) {
    return firstValueFrom(
      this.topologyClient.send<unknown>(
        { cmd: 'measurement-config-projection.read' },
        withInternalToken({ tenantId, registryId, calibrationVersion }),
      ),
    );
  }
}
