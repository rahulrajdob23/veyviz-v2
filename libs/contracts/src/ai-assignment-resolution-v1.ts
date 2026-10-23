import { z } from 'zod';
import { AiRouteIdSchema } from './ai-wakeup-v1';
import { AiScopeKindSchema } from './ai-scope-v1';

export const AiCameraScopeCheckSchema = z
  .object({
    cameraRef: AiRouteIdSchema,
    connectorAgentId: AiRouteIdSchema,
    scopeKind: AiScopeKindSchema,
    scopeRef: AiRouteIdSchema,
  })
  .strict();
export type AiCameraScopeCheck = z.infer<typeof AiCameraScopeCheckSchema>;

export const AiRequestAssignmentResolveSchema = z
  .object({
    tenantId: AiRouteIdSchema,
    cameraRef: AiRouteIdSchema,
    scopeKind: AiScopeKindSchema,
    scopeRef: AiRouteIdSchema,
    capability: AiRouteIdSchema,
    kind: z.enum(['observation_analysis', 'read_investigation']),
  })
  .strict();
export type AiRequestAssignmentResolve = z.infer<typeof AiRequestAssignmentResolveSchema>;

export const AiResolvedAssignmentRouteSchema = z
  .object({
    tenantId: AiRouteIdSchema,
    serviceClientId: AiRouteIdSchema,
    connectorAgentId: AiRouteIdSchema,
    associationVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
export type AiResolvedAssignmentRoute = z.infer<typeof AiResolvedAssignmentRouteSchema>;
