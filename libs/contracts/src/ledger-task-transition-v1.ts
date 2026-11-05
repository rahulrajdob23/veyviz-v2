import {z} from 'zod';
const ref=z.string().trim().min(1).max(200);
/** Actual Ledger task-cycle identity carried by the committed transition outbox. */
export const LedgerTaskTransitionIdentitySchema=z.object({taskCycleId:ref,commandId:ref}).strict();
export type LedgerTaskTransitionIdentity=z.infer<typeof LedgerTaskTransitionIdentitySchema>;
