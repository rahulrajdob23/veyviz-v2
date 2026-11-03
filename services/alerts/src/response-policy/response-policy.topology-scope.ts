import { readFileSync } from 'node:fs';
import type { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { MeasurementConfigProjectionV2Schema } from '@veyviz/shared/dist/domain/measurement-v2';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import type { ResponsePolicyV1 } from './response-policy.contract';

export class ResponsePolicyTopologyScope {
  private client?: ClientProxy;

  async allows(policy: ResponsePolicyV1, allowedCameraIds: ReadonlySet<string>): Promise<boolean> {
    // shortcut: only a single-camera drawing can be proven until other location owners expose current revision cuts.
    if (policy.location.kind !== 'drawing' || policy.stages.some(stage => stage.routeRefs.length) ||
      policy.selectors.some(selector => selector.kind !== 'rule' || selector.registryIds.length !== 1 ||
        selector.ruleRevisions?.length !== 1)) return false;
    const ids = [...new Set(policy.selectors.flatMap(selector => selector.registryIds))];
    if (ids.length !== 1 || !allowedCameraIds.has(ids[0])) return false;
    const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken = tokenFile ? readFileSync(tokenFile, 'utf8').trim() : process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) throw new Error('response_policy_unavailable');
    this.client ??= createInternalTcpClient({ hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'], defaultHost: 'topology-service' });
    let raw: unknown;
    try {
      const response = await firstValueFrom(this.client.send<{ data: unknown }>({ cmd: 'measurement-config-projection.read' },
        { tenantId: policy.tenantId, registryId: ids[0], internalToken }).pipe(timeout(5000)));
      raw = response?.data;
    } catch { throw new Error('response_policy_unavailable'); }
    const parsed = MeasurementConfigProjectionV2Schema.safeParse(raw);
    if (!parsed.success) return false;
    const projection = parsed.data;
    if (projection.tenantId !== policy.tenantId || projection.siteId !== policy.location.siteId || projection.registryId !== ids[0]) return false;
    const geometry = projection.geometries.find(item => item.geometryId === policy.location.id &&
      item.geometryRevisionId === policy.location.revision && item.tenantId === policy.tenantId &&
      item.siteId === policy.location.siteId && item.registryId === ids[0]);
    if (!geometry) return false;
    return policy.selectors.every(selector => projection.rules.some(rule => rule.ruleId === selector.sourceId &&
      rule.ruleRevisionId === selector.ruleRevisions![0] && rule.tenantId === policy.tenantId &&
      rule.registryId === ids[0] && rule.geometryId === geometry.geometryId && rule.active && rule.enabled &&
      rule.reviewStatus === 'approved' && (selector.predicateIndex ?? 0) < rule.condition.predicates.length &&
      projection.geometryRevisionIdByRuleId[rule.ruleId] === geometry.geometryRevisionId));
  }

  async onModuleDestroy() { await this.client?.close(); }
}
