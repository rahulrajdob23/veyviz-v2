import { readFileSync } from 'node:fs';
import type { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';
import { z } from 'zod';
import { MeasurementConfigProjectionV2Schema } from '@veyviz/shared/dist/domain/measurement-v2';
import { DRAWING_PRESENTATION_LIST, DrawingPresentationResponseSchema } from '@veyviz/shared/dist/domain/drawing-presentation';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import type { ResponsePolicyV1 } from './response-policy.contract';

const CameraMetadata = z.object({ id: z.string(), tenantId: z.string(), siteId: z.string(), cameraId: z.string(),
  name: z.string().trim().min(1) }).passthrough();

export class ResponsePolicyTopologyScope {
  private client?: ClientProxy;
  constructor(private readonly routes?:{allows(policy:ResponsePolicyV1,allowedCameraIds:ReadonlySet<string>,requireActive?:boolean):Promise<boolean>}){}

  private async read(command: string, payload: Record<string, unknown>): Promise<unknown> {
    const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    let internalToken: string | undefined;
    try { internalToken = tokenFile ? readFileSync(tokenFile, 'utf8').trim() : process.env.INTERNAL_SERVICE_TOKEN?.trim(); }
    catch { throw new Error('response_policy_unavailable'); }
    if (!internalToken) throw new Error('response_policy_unavailable');
    this.client ??= createInternalTcpClient({ hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'], defaultHost: 'topology-service' });
    try {
      return await firstValueFrom(this.client.send<unknown>({ cmd: command }, { ...payload, internalToken }).pipe(timeout(5000)));
    } catch { throw new Error('response_policy_unavailable'); }
  }

  /** The caller supplies a page already selected from the Gateway-verified camera scope. */
  async cameraChoices(tenantId: string, registryIds: string[]) {
    if (!registryIds.length) return [];
    if (registryIds.length > 10 || new Set(registryIds).size !== registryIds.length) throw new Error('response_policy_unavailable');
    // At most 11 independent owner reads run concurrently; each has the existing 5s deadline.
    const [presentationRaw, ...cameraResults] = await Promise.all([
      this.read(DRAWING_PRESENTATION_LIST, { tenantId, registryIds }),
      ...registryIds.map(cameraRef => this.read('cameras.list', { tenantId, query: { cameraRef, limit: 2 } })),
    ]);
    const presentation = DrawingPresentationResponseSchema.safeParse(presentationRaw);
    if (!presentation.success || presentation.data.tenantId !== tenantId || presentation.data.items.length !== registryIds.length ||
      new Set(presentation.data.items.map(item => item.registryId)).size !== registryIds.length)
      throw new Error('response_policy_unavailable');
    return registryIds.map((registryId, index) => {
      const result = cameraResults[index] as { data?: unknown };
      if (!Array.isArray(result?.data) || result.data.length !== 1) throw new Error('response_policy_unavailable');
      const parsed = CameraMetadata.safeParse(result.data[0]);
      const owner = presentation.data.items.find(item => item.registryId === registryId);
      if (!parsed.success || parsed.data.id !== registryId || parsed.data.tenantId !== tenantId ||
        !owner || owner.siteId !== parsed.data.siteId) throw new Error('response_policy_unavailable');
      return { registryId, name: parsed.data.name, siteId: parsed.data.siteId };
    });
  }

  async catalog(tenantId: string, registryId: string) {
    const projectionRead = async () => {
      const result = await this.read('measurement-config-projection.read', { tenantId, registryId }) as { data?: unknown };
      const parsed = MeasurementConfigProjectionV2Schema.safeParse(result?.data);
      if (!parsed.success || parsed.data.tenantId !== tenantId || parsed.data.registryId !== registryId)
        throw new Error('response_policy_unavailable');
      return parsed.data;
    };
    const projection = await projectionRead();
    // The owner has already checked the exact canonical ID against the verified human scope.
    // cameras.list applies this bounded tenant-scoped filter; raw metadata never leaves this owner.
    const cameraResult = await this.read('cameras.list', { tenantId, query: { cameraRef: registryId, limit: 2 } }) as { data?: unknown };
    if (!Array.isArray(cameraResult?.data) || cameraResult.data.length !== 1) throw new Error('response_policy_unavailable');
    const parsedCamera = CameraMetadata.safeParse(cameraResult.data[0]);
    if (!parsedCamera.success) throw new Error('response_policy_unavailable');
    const camera = parsedCamera.data;
    if (camera.id !== registryId || camera.tenantId !== tenantId || camera.siteId !== projection.siteId ||
      camera.cameraId !== projection.cameraId)
      throw new Error('response_policy_unavailable');
    const presentation = DrawingPresentationResponseSchema.safeParse(await this.read(DRAWING_PRESENTATION_LIST, { tenantId, registryIds: [registryId] }));
    if (!presentation.success || presentation.data.tenantId !== tenantId || presentation.data.items.length !== 1 ||
      presentation.data.items[0].registryId !== registryId || presentation.data.items[0].siteId !== projection.siteId)
      throw new Error('response_policy_unavailable');
    const names = presentation.data.items[0].geometries;
    const drawings = projection.geometries.map(geometry => {
      const matches = names.filter(item => item.geometryId === geometry.geometryId);
      if (geometry.tenantId !== tenantId || geometry.siteId !== projection.siteId || geometry.registryId !== registryId ||
        geometry.cameraId !== projection.cameraId || matches.length !== 1 || !matches[0].name?.trim())
        throw new Error('response_policy_unavailable');
      const rules = projection.rules.filter(rule => rule.geometryId === geometry.geometryId && rule.active && rule.enabled &&
        rule.reviewStatus === 'approved' && rule.tenantId === tenantId && rule.registryId === registryId &&
        rule.cameraId === projection.cameraId && projection.geometryRevisionIdByRuleId[rule.ruleId] === geometry.geometryRevisionId)
        .map(rule => {
          if (!rule.name.trim()) throw new Error('response_policy_unavailable');
          return { ruleId: rule.ruleId, ruleRevisionId: rule.ruleRevisionId, name: rule.name,
          ...(rule.alertTypeKey ? { alertTypeKey: rule.alertTypeKey } : {}),
          predicates: rule.condition.predicates.map((predicate, predicateIndex) => ({ predicateIndex, predicate })) };
        });
      if (new Set(rules.map(rule => rule.ruleId)).size !== rules.length) throw new Error('response_policy_unavailable');
      return { geometryId: geometry.geometryId, geometryRevisionId: geometry.geometryRevisionId,
        calibrationVersion: projection.calibrationVersion, name: matches[0].name!, rules };
    });
    if (new Set(drawings.map(drawing => JSON.stringify([drawing.geometryId, drawing.geometryRevisionId]))).size !== drawings.length)
      throw new Error('response_policy_unavailable');
    if (JSON.stringify(await projectionRead()) !== JSON.stringify(projection)) throw new Error('response_policy_unavailable');
    return { camera: { registryId, name: camera.name, siteId: projection.siteId }, drawings };
  }

  async allows(policy: ResponsePolicyV1, allowedCameraIds: ReadonlySet<string>, requirePurpose = false): Promise<boolean> {
    // shortcut: only a single-camera drawing can be proven until other location owners expose current revision cuts.
    if (policy.location.kind !== 'drawing' ||
      policy.selectors.some(selector => selector.kind !== 'rule' || (requirePurpose && selector.predicateIndex === undefined) || selector.registryIds.length !== 1 ||
        selector.ruleRevisions?.length !== 1)) return false;
    if(policy.stages.some(stage=>stage.routeRefs.length)&&(!this.routes||!await this.routes.allows(policy,allowedCameraIds,requirePurpose)))return false;
    const ids = [...new Set(policy.selectors.flatMap(selector => selector.registryIds))];
    if (ids.length !== 1 || !allowedCameraIds.has(ids[0])) return false;
    const response = await this.read('measurement-config-projection.read', { tenantId: policy.tenantId, registryId: ids[0] }) as { data?: unknown };
    const parsed = MeasurementConfigProjectionV2Schema.safeParse(response?.data);
    if (!parsed.success) return false;
    const projection = parsed.data;
    if (projection.tenantId !== policy.tenantId || projection.siteId !== policy.location.siteId || projection.registryId !== ids[0]) return false;
    const geometries = projection.geometries.filter(item => item.geometryId === policy.location.id &&
      item.geometryRevisionId === policy.location.revision && item.tenantId === policy.tenantId &&
      item.siteId === policy.location.siteId && item.registryId === ids[0] && item.cameraId === projection.cameraId);
    if (geometries.length !== 1) return false;
    const geometry = geometries[0];
    return policy.selectors.every(selector => {
      // The editor and owner must agree on a unique current source; do not select one of conflicting rows.
      const rules = projection.rules.filter(rule => rule.ruleId === selector.sourceId);
      if (rules.length !== 1) return false;
      const rule = rules[0];
      return rule.ruleRevisionId === selector.ruleRevisions![0] && rule.tenantId === policy.tenantId &&
        rule.registryId === ids[0] && rule.cameraId === projection.cameraId && rule.geometryId === geometry.geometryId && rule.active && rule.enabled &&
        rule.reviewStatus === 'approved' && (selector.predicateIndex ?? 0) < rule.condition.predicates.length &&
        (!requirePurpose || rule.condition.predicates[selector.predicateIndex ?? 0].purpose === selector.domainClass) &&
        projection.geometryRevisionIdByRuleId[rule.ruleId] === geometry.geometryRevisionId;
    });
  }

  async onModuleDestroy() { await this.client?.close(); }
}
