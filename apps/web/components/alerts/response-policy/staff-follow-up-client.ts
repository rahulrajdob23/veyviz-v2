import { z } from 'zod';
import type { ResponsePolicyV1 } from '@veyviz/contracts/dist/response-policy-v1';
import { authenticatedFetch } from '@/lib/authenticated-fetch';

const ref = z.string().min(1).max(200).refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value));
const choices = z.object({ items: z.array(z.object({ workflowId: ref, name: z.string().trim().min(1).max(100), revision: ref, attendanceDueMs: z.number().int().positive().safe(), acceptanceDueMs: z.number().int().positive().safe().optional(), reminderMs: z.number().int().positive().safe().optional(),
  cameraIds: z.array(ref).min(1).max(64), principals: z.array(z.object({ id: ref, label: z.string().trim().min(1).max(300) }).strict()).max(50) }).strict()).max(10),
  nextCursor: z.string().min(1).max(1024).nullable(), principalSearchLimited: z.boolean(), selectionValid: z.boolean().optional(), selectedLabels: z.array(z.object({id:ref,label:z.string().trim().min(1).max(200)}).strict()).min(1).max(2).optional() }).strict();
export type StaffFollowUpChoices = z.infer<typeof choices>;
export async function readStaffFollowUpChoices(scope: string, policy: ResponsePolicyV1, query?: string, cursor?: string, signal?: AbortSignal, validateSelection = false): Promise<StaffFollowUpChoices> {
  const response = await authenticatedFetch(scope, '/web-api/alerts/response-policies/follow-up/choices', {
    method: 'POST', cache: 'no-store', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ policy, ...(query ? { query } : {}), ...(cursor ? { cursor } : {}), ...(validateSelection ? { validateSelection: true } : {}) }), signal,
  });
  if (!response.ok) throw new Error('Staff follow-up choices unavailable');
  return choices.parse(await response.json());
}
