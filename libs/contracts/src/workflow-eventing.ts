import { z } from 'zod';

export const WorkflowDomainSchema = z.enum([
  'alerts',
  'lpr',
  'legal',
  'device-identity',
  'runtime-config',
  'policy-audit',
  'dashboard',
  'forensics',
  'reports',
  'topology',
]);

export const WorkflowDecisionStatusSchema = z.enum([
  'implemented',
  'not-required',
  'deferred-with-blocker',
]);

export const WorkflowEventingDecisionSchema = z
  .object({
    domain: WorkflowDomainSchema,
    ownerService: z.string().trim().min(1),
    crossServiceWrites: z.boolean(),
    outboxRequired: z.boolean(),
    outboxStatus: WorkflowDecisionStatusSchema,
    crossServiceReads: z.boolean(),
    readModelRequired: z.boolean(),
    readModelStatus: WorkflowDecisionStatusSchema,
    durableReplayRequired: z.boolean(),
    jetstreamRequiredNow: z.boolean(),
    jetstreamStatus: WorkflowDecisionStatusSchema,
    blocker: z.string().trim().min(1).optional(),
    evidence: z.array(z.string().trim().min(1)).default([]),
  })
  .superRefine((decision, context) => {
    if (decision.outboxRequired && decision.outboxStatus === 'not-required') {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['outboxStatus'],
        message: 'required outbox cannot be marked not-required',
      });
    }
    if (decision.readModelRequired && decision.readModelStatus === 'not-required') {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['readModelStatus'],
        message: 'required read model cannot be marked not-required',
      });
    }
    if (decision.jetstreamRequiredNow && decision.jetstreamStatus === 'not-required') {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['jetstreamStatus'],
        message: 'required JetStream cannot be marked not-required',
      });
    }
    const hasDeferredWork =
      decision.outboxStatus === 'deferred-with-blocker' ||
      decision.readModelStatus === 'deferred-with-blocker' ||
      decision.jetstreamStatus === 'deferred-with-blocker';
    if (hasDeferredWork && !decision.blocker) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['blocker'],
        message: 'deferred workflow decisions require an explicit blocker',
      });
    }
  });

export const WorkflowEventingDecisionSetSchema = z.object({
  schemaVersion: z.literal(1),
  phase: z.string().trim().min(1),
  productionReady: z.literal(false),
  tenantSemanticsChanged: z.literal(false),
  decisions: z.array(WorkflowEventingDecisionSchema).min(1),
});

export type WorkflowDomain = z.infer<typeof WorkflowDomainSchema>;
export type WorkflowDecisionStatus = z.infer<typeof WorkflowDecisionStatusSchema>;
export type WorkflowEventingDecision = z.infer<typeof WorkflowEventingDecisionSchema>;
export type WorkflowEventingDecisionSet = z.infer<typeof WorkflowEventingDecisionSetSchema>;
