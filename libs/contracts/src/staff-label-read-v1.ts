import { z } from 'zod';
const id=z.string().min(1).max(200).refine(value=>value.trim()===value&&!/[\u0000-\u001f\u007f]/.test(value));
export const StaffLabelReadBodySchema=z.object({ids:z.array(id).min(1).max(2).refine(ids=>new Set(ids).size===ids.length)}).strict();
export const StaffLabelReadResultSchema=z.discriminatedUnion('available',[z.object({available:z.literal(false)}).strict(),z.object({available:z.literal(true),items:z.array(z.object({id,label:id}).strict()).min(1).max(2)}).strict()]);
