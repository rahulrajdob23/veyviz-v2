import { z } from 'zod';
import { TICKET_TASK_ACTIONS_V3, TicketTaskActionV3BodySchema } from './incident-task-context-v3';
import { ref } from './response-policy-v1';

const closureActions = z.enum(TICKET_TASK_ACTIONS_V3).extract(['resolve', 'verify']).enum;
const evidenceKind = TicketTaskActionV3BodySchema.innerType().shape.evidenceRefs.unwrap().keyof();
const evidenceKinds = z.array(evidenceKind).max(evidenceKind.options.length).refine(
  values => new Set(values).size === values.length,
  { message: 'Evidence kinds must be unique' },
);

export const TicketingWorkflowClosurePolicyV3Schema = z.object({
  schemaVersion: z.literal('ticketingWorkflowClosureV3'),
  tenantId: ref,
  workflowId: ref,
  workflowRevision: ref,
  evidenceKinds: z.object({
    [closureActions.resolve]: evidenceKinds,
    [closureActions.verify]: evidenceKinds,
  }).strict(),
  verification: z.discriminatedUnion('required', [
    z.object({ required: z.literal(false), requireDistinctActor: z.literal(false) }).strict(),
    z.object({ required: z.literal(true), requireDistinctActor: z.literal(true) }).strict(),
  ]),
}).strict();

export type TicketingWorkflowClosurePolicyV3 = z.infer<typeof TicketingWorkflowClosurePolicyV3Schema>;
