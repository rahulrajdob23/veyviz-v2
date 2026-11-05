import {z} from 'zod';

const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/u.test(value));
const generation=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}(?![\s\S])/);
export const REDIS_MEASUREMENT_ROUTE_RESOLVE='redis-publisher-access.measurement-route.resolve.v1';
export const RedisMeasurementAssociationV1Schema=z.object({version:z.literal(1),associationId:ref,serviceClientId:ref,producerGeneration:generation}).strict();
export type RedisMeasurementAssociationV1=z.infer<typeof RedisMeasurementAssociationV1Schema>;
export const RedisMeasurementSourceV1Schema=z.object({tenantId:ref,publisherId:ref,producerGeneration:generation,sourceStreamKey:z.string().min(1).max(512),
  sourceMessageId:z.string().regex(/^[0-9]+-[0-9]+$/)}).strict();
export const RedisMeasurementRouteRequestV1Schema=RedisMeasurementSourceV1Schema.extend({internalToken:z.string().min(1).max(4096)}).strict();
export const RedisMeasurementRouteV1Schema=z.object({tenantId:ref,publisherId:ref,brokerPublisherId:ref,producerGeneration:generation,
  sourceStreamKey:z.string().min(1).max(512),credentialRef:ref}).strict();
export const RedisMeasurementRouteResultV1Schema=z.object({data:RedisMeasurementRouteV1Schema}).strict();
