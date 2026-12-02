import { z } from 'zod';
import { AiRouteIdSchema } from './ai-wakeup-v1';

export const AiClientDeliveryFamilySchema = z.enum(['topology', 'watchlist', 'forensics']);
export type AiClientDeliveryFamily = z.infer<typeof AiClientDeliveryFamilySchema>;
export const AI_CLIENT_MQTT_GRANT = 'device_identity.ai-client.mqtt-grant.v1';
export const AI_CLIENT_MQTT_TARGETS = 'device_identity.ai-client.mqtt-targets.v1';
export const AI_CLIENT_MQTT_NOTICE_RECORD = 'device_identity.ai-client.mqtt-notice-record.v1';
export const AI_CLIENT_PROJECTION_APPLIED_RECORD = 'device_identity.ai-client.projection-applied.v1';

const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const instant = z.string().datetime({ offset: true });

export const AiClientDeliverySettingsSchema = z.object({
  mode: z.enum(['mqtt', 'webhook']),
  enabled: z.object({ topology: z.boolean(), watchlist: z.boolean(), forensics: z.boolean() }).strict(),
}).strict();

export const AiClientDeliveryChangeSchema = AiClientDeliverySettingsSchema.extend({
  expectedVersion: revision,
}).strict();

export const AiClientDeliveryRouteSchema = z.object({
  tenantId: AiRouteIdSchema,
  serviceClientId: AiRouteIdSchema,
  family: AiClientDeliveryFamilySchema,
  scopeRef: AiRouteIdSchema,
  routeVersion: revision.min(1),
}).strict();
export type AiClientDeliveryRoute = z.infer<typeof AiClientDeliveryRouteSchema>;
export const AiClientMqttTargetsRequestSchema = AiClientDeliveryRouteSchema.pick({ tenantId: true, family: true, scopeRef: true });

export const AiClientWakeSchema = AiClientDeliveryRouteSchema.extend({
  schemaVersion: z.literal('veyviz.ai-client-wake.v1'),
  noticeId: AiRouteIdSchema,
  createdAt: instant,
  expiresAt: instant,
}).strict().refine((value) => Date.parse(value.createdAt) < Date.parse(value.expiresAt), {
  path: ['expiresAt'],
  message: 'notice expiry must follow creation',
});
export type AiClientWake = z.infer<typeof AiClientWakeSchema>;

export const AiClientNoticeRecordSchema = z.object({
  notice: AiClientWakeSchema,
  stage: z.enum(['publishing', 'broker_accepted', 'mqtt_received', 'failed']),
}).strict();
export type AiClientNoticeRecord = z.infer<typeof AiClientNoticeRecordSchema>;

export const AiClientProjectionAppliedSchema = z.object({
  routeVersion: revision.min(1),
  registryId: AiRouteIdSchema,
  calibrationVersion: revision.min(1),
  projectionSeq: revision.min(1),
}).strict();
export type AiClientProjectionApplied = z.infer<typeof AiClientProjectionAppliedSchema>;

export const AiClientProjectionReadinessContextSchema = z.object({
  agentId: z.string().min(1).max(180),
  streamVariant: z.enum(['sd', 'hd', 'hd_ai', 'viewer_hd']),
  topologyCursor: z.string().regex(/^[1-9]\d*$/).refine(value => Number.isSafeInteger(Number(value))),
}).strict();

export const AiClientMqttPeerSchema = z.object({
  tenantId: AiRouteIdSchema,
  serviceClientId: AiRouteIdSchema,
  certificateFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type AiClientMqttPeer = z.infer<typeof AiClientMqttPeerSchema>;

export const AiClientMqttGrantSchema = z.object({
  peer: AiClientMqttPeerSchema,
  mqttClientId: AiRouteIdSchema,
  expiresAt: instant,
  routes: z.array(AiClientDeliveryRouteSchema).min(1),
}).strict().refine(({ peer, routes }) => routes.every((route) =>
  route.tenantId === peer.tenantId && route.serviceClientId === peer.serviceClientId), {
  path: ['routes'],
  message: 'all routes must belong to the verified peer',
});
export type AiClientMqttGrant = z.infer<typeof AiClientMqttGrantSchema>;

export function aiClientDeliveryTopic(route: AiClientDeliveryRoute): string {
  const { tenantId, serviceClientId, family, scopeRef, routeVersion } = AiClientDeliveryRouteSchema.parse({
    tenantId: route.tenantId,
    serviceClientId: route.serviceClientId,
    family: route.family,
    scopeRef: route.scopeRef,
    routeVersion: route.routeVersion,
  });
  return `tenants/${tenantId}/ai-clients/${serviceClientId}/${family}/${scopeRef}/${routeVersion}`;
}
