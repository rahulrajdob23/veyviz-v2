import {z} from 'zod';
import {ruleEpisodeHash} from './rule-episode-v1';

const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/u.test(value));
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const positive=z.number().int().positive().safe();
const token=z.string().min(1).max(4096);

export const RULE_ACTIONABLE_PIN_COMMANDS={
  acquire:'analytics.measurements.rule-actionable.pin.acquire.v1',
  release:'analytics.measurements.rule-actionable.pin.release.v1',
  status:'alerts.rule-actionable.operation.status.v1',
} as const;
export const RuleActionableHeadV1Schema=z.object({tenantId:ref,registryId:ref,ruleId:ref,episodeId:ref,
  streamGeneration:positive,decisionThrough:positive,checkpointId:ref,checkpointHash:hash}).strict();
export const RuleActionableOperationV1Schema=z.object({version:z.literal(1),tenantId:ref,operationId:ref,inputHash:hash,
  sourceCausalActionId:ref,policyId:ref,caseId:ref,notificationAttemptHash:hash,
  heads:z.array(RuleActionableHeadV1Schema).min(1).max(16)}).strict().superRefine((value,ctx)=>{
  const keys=value.heads.map(head=>JSON.stringify([head.registryId,head.ruleId]));
  if(value.heads.some(head=>head.tenantId!==value.tenantId)||new Set(keys).size!==keys.length)
    ctx.addIssue({code:'custom',message:'heads must be unique and tenant-bound'});
});
export type RuleActionableOperationV1=z.infer<typeof RuleActionableOperationV1Schema>;
/** SHA-256 using the existing sorted-key ruleEpisodeHash codec; inputHash is omitted. */
export const ruleActionableOperationHash=(operation:RuleActionableOperationV1)=>{
  const {inputHash:_inputHash,...body}=operation;return ruleEpisodeHash(body);
};
export const RuleActionableAcquireV1Schema=z.object({tenantId:ref,internalToken:token,operation:RuleActionableOperationV1Schema}).strict()
  .refine(value=>value.tenantId===value.operation.tenantId,'tenant mismatch');
export const RuleActionablePinV1Schema=z.object({version:z.literal(1),tenantId:ref,operationId:ref,inputHash:hash,
  heads:z.array(RuleActionableHeadV1Schema).min(1).max(16),issuedAt:z.number().int().nonnegative().safe(),
  validUntil:z.number().int().positive().safe(),pinHash:hash}).strict().superRefine((value,ctx)=>{
  const keys=value.heads.map(head=>JSON.stringify([head.registryId,head.ruleId]));
  if(value.heads.some(head=>head.tenantId!==value.tenantId)||new Set(keys).size!==keys.length)
    ctx.addIssue({code:'custom',message:'heads must be unique and tenant-bound'});
  if(value.validUntil<=value.issuedAt)ctx.addIssue({code:'custom',message:'invalid owner proof interval'});
});
export type RuleActionablePinV1=z.infer<typeof RuleActionablePinV1Schema>;
export const ruleActionablePinHash=(pin:RuleActionablePinV1)=>{const {pinHash:_pinHash,...body}=pin;return ruleEpisodeHash(body);};
export const RuleActionableAcquireResultV1Schema=z.object({data:RuleActionablePinV1Schema}).strict();
export const RuleActionableReleaseV1Schema=z.object({tenantId:ref,internalToken:token,operationId:ref,inputHash:hash,
  terminal:z.enum(['committed','aborted'])}).strict();
export const RuleActionableReleaseResultV1Schema=z.object({data:z.object({version:z.literal(1),tenantId:ref,operationId:ref,
  inputHash:hash,terminal:z.enum(['committed','aborted'])}).strict()}).strict();
export const RuleActionableStatusV1Schema=z.object({tenantId:ref,internalToken:token,operationId:ref,inputHash:hash}).strict();
export const RuleActionableTerminalV1Schema=z.discriminatedUnion('status',[
  z.object({status:z.literal('committed'),decisionHash:hash,terminalHash:hash}).strict(),
  z.object({status:z.literal('aborted'),abortHash:hash,terminalHash:hash}).strict(),
]);
export type RuleActionableTerminalV1=z.infer<typeof RuleActionableTerminalV1Schema>;
export const ruleActionableTerminalHash=(operation:RuleActionableOperationV1,terminal:RuleActionableTerminalV1)=>{
  const {terminalHash:_terminalHash,...body}=terminal;return ruleEpisodeHash({operation,terminal:body});
};
export const RuleActionableStatusResultV1Schema=z.object({data:z.object({operation:RuleActionableOperationV1Schema,
  status:z.enum(['open','committed','aborted']),terminal:RuleActionableTerminalV1Schema.optional()}).strict()
  .refine(value=>value.status==='open'?value.terminal===undefined:value.terminal?.status===value.status,'terminal state mismatch').nullable()}).strict();
