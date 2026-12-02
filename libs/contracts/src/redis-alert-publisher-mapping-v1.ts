import {z} from 'zod';

const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/u.test(value));
const generation=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}(?![\s\S])/);
export const REDIS_ALERT_PUBLISHER_MAPPING_RESOLVE='redis-publisher-access.alert-mapping.resolve.v1';
export const RedisAlertPublisherAssociationV1Schema=z.object({version:z.literal(1),associationId:ref,serviceClientId:ref,
  producerGeneration:generation,sourceStream:z.literal('analytics:stream')}).strict();
export type RedisAlertPublisherAssociationV1=z.infer<typeof RedisAlertPublisherAssociationV1Schema>;
export const RedisAlertPublisherAttachV1Schema=z.object({serviceClientId:ref,expectedGeneration:generation}).strict();
export const RedisAlertPublisherMappingRequestV1Schema=z.object({tenantId:ref,brokerPublisherId:ref,producerGeneration:generation,
  sourceStreamKey:z.string().min(1).max(512),internalToken:z.string().min(1).max(4096)}).strict();
export const RedisAlertPublisherMappingResultV1Schema=z.object({data:z.object({tenantId:ref,brokerPublisherId:ref,username:ref,
  producerGeneration:generation,sourceStream:z.literal('analytics:stream'),sourceStreamKey:z.string().min(1).max(512),
  serviceClientId:ref,associationId:ref,mappingRevision:z.string().regex(/^[a-f0-9]{64}(?![\s\S])/),publisherStatus:z.literal('active'),
  expiresAt:z.string().datetime().optional(),disposition:z.literal('mapping_only'),runtimeAvailable:z.literal(false)}).strict()}).strict();

export const REDIS_ALERT_PUBLISHER_AUTHORIZATION_PATH='/api/redis-publishers/mapping-authorization';
export const REDIS_ALERT_PUBLISHER_AUTHORIZATION_PERMISSION='topology.service_identity.configure';
export const RedisPublisherRenewExpiryV1Schema = z.object({
  expectedExpiresAt: z.string().datetime({ precision: 3 }),
  expectedGeneration: generation,
  expiresAt: z.string().datetime({ precision: 3 }),
}).strict();
export type RedisPublisherRenewExpiryV1 = z.infer<typeof RedisPublisherRenewExpiryV1Schema>;

const authorizationIntent = z.object({version:z.literal(1),nonce:z.string().uuid(),
  tenantId:ref,publisherId:ref,producerGeneration:generation,
  bodyHash:z.string().regex(/^[a-f0-9]{64}(?![\s\S])/)}).strict();
export const RedisAlertPublisherAuthorizationIntentV1Schema = z.union([
  authorizationIntent.extend({ operation: z.enum(['create', 'attach']), serviceClientId: ref }),
  authorizationIntent.extend({ operation: z.literal('renew-expiry') }),
]);
export type RedisAlertPublisherAuthorizationIntentV1=z.infer<typeof RedisAlertPublisherAuthorizationIntentV1Schema>;
export const RedisAlertPublisherAuthorizationResultV1Schema=z.object({version:z.literal(1),
  intent:RedisAlertPublisherAuthorizationIntentV1Schema,principalType:z.literal('user'),actorId:ref,
  permission:z.literal(REDIS_ALERT_PUBLISHER_AUTHORIZATION_PERMISSION),authorizedAt:z.string().datetime(),
  disposition:z.literal('mapping_only'),runtimeAvailable:z.literal(false)}).strict();
export type RedisAlertPublisherAuthorizationResultV1=z.infer<typeof RedisAlertPublisherAuthorizationResultV1Schema>;
