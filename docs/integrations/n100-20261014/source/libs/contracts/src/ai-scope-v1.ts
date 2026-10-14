import { z } from 'zod';

export const AiScopeKindSchema = z.enum(['site', 'zone']);
export type AiScopeKind = z.infer<typeof AiScopeKindSchema>;
