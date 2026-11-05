import { MeasurementWorkReadinessAuthoritySchema, type MeasurementWorkClaim,
  type MeasurementWorkReadinessAuthority } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import type { CanonicalCameraMeasurementFrameV2 } from '@veyviz/shared/dist/domain/measurement-v2';

const StreamWorkAuthoritySchema = MeasurementWorkReadinessAuthoritySchema.partial({streamVariant:true});

export type BrokerSource = {
  tenantId: string; publisherId: string; producerGeneration: string;
  sourceStreamKey: string; sourceMessageId: string;
};
/** Returned only by the issued credential mapping port; payload fields never construct this authority. */
export type IssuedMeasurementRoute = {
  tenantId: string; publisherId: string; brokerPublisherId: string; producerGeneration: string;
  sourceStreamKey: string; credentialRef: string;
};
export class MeasurementAuthorityUnavailable extends Error {
  constructor(readonly code: string) { super(code); }
}
export type MeasurementStreamAuthorityPorts = {
  resolveIssuedRoute(source: BrokerSource): Promise<IssuedMeasurementRoute | undefined>;
  resolveCurrentWork(route: IssuedMeasurementRoute, registryId: string, claim: MeasurementWorkClaim): Promise<Omit<MeasurementWorkReadinessAuthority, 'streamVariant'>>;
};

export class MeasurementStreamAuthority {
  constructor(private readonly ports?: MeasurementStreamAuthorityPorts) {}

  async issuedRoute(source: BrokerSource) {
    if (!this.ports) throw new MeasurementAuthorityUnavailable('issued_broker_mapping_unavailable');
    const route = await this.ports.resolveIssuedRoute(source);
    if (!route || !route.credentialRef || !route.publisherId || route.tenantId !== source.tenantId ||
      route.brokerPublisherId !== source.publisherId || route.producerGeneration !== source.producerGeneration ||
      route.sourceStreamKey !== source.sourceStreamKey) throw new MeasurementAuthorityUnavailable('issued_broker_mapping_unavailable');
    return route;
  }

  async currentWork(route: IssuedMeasurementRoute, frame: CanonicalCameraMeasurementFrameV2, claim: MeasurementWorkClaim) {
    if (!this.ports) throw new MeasurementAuthorityUnavailable('measurement_authority_unavailable');
    const authority = StreamWorkAuthoritySchema.parse(await this.ports.resolveCurrentWork(route, frame.registryId, claim));
    const fence = authority.fence;
    if ((frame.tenantId !== undefined && frame.tenantId !== route.tenantId) || fence.tenantId !== route.tenantId ||
      fence.publisherId !== route.publisherId || fence.registryId !== frame.registryId || fence.state !== 'active' ||
      Date.parse(fence.expiresAt) <= Date.now() || frame.sourceInstanceId !== claim.sourceInstanceId ||
      fence.assignmentId !== claim.assignmentId || fence.workGeneration !== claim.workGeneration ||
      fence.installationRef !== claim.installationRef || fence.sessionEpoch !== claim.sessionEpoch ||
      fence.sourceInstanceId !== claim.sourceInstanceId ||
      frame.observations.some(row => !row.measurementBindingId || !fence.measurementBindingIds.includes(row.measurementBindingId)))
      throw new MeasurementAuthorityUnavailable('measurement_claim_not_current');
    return authority;
  }
}
