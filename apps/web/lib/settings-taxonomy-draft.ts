import { AlertTypeDefinitionSchema, SeveritySchema, type AlertTypeDefinition } from '@veyviz/shared';
import { z } from 'zod';

const DRAFT_KEY = 'veyviz:settings:taxonomy-draft:v1';
const MAX_DRAFT_LENGTH = 32_768;
const MAX_DRAFT_AGE_MS = 24 * 60 * 60 * 1000;
const identitySchema = z.object({
  tenant: z.string().trim().min(1).max(256),
  principal: z.string().trim().min(1).max(256),
  catalog: z.string().max(512),
}).strict();
const rowSchema = AlertTypeDefinitionSchema.omit({ notifications: true }).extend({
  id: z.string().min(1).max(256).optional(),
  label: z.string().max(256),
  description: z.string().max(4096).optional(),
  notifyOnSeverities: z.array(SeveritySchema).max(4).optional(),
}).strict();
const draftSchema = z.object({
  identity: identitySchema,
  savedAt: z.number().int().positive(),
  base: rowSchema.nullable(),
  row: rowSchema,
}).strict();
export type TaxonomyDraftIdentity = z.infer<typeof identitySchema>;
export type TaxonomyDraftRow = AlertTypeDefinition;

export function taxonomyDraftIdentity(input: {
  status: string; tenant?: string | null; principal?: string; catalog: string; canManage: boolean;
}): TaxonomyDraftIdentity | null {
  if (input.status !== 'authenticated' || !input.canManage) return null;
  const parsed = identitySchema.safeParse({ tenant: input.tenant, principal: input.principal, catalog: input.catalog });
  return parsed.success ? parsed.data : null;
}

function safeRow(row: TaxonomyDraftRow) {
  // Notification contacts and auth data never enter browser draft storage.
  return { ...Object.fromEntries(Object.keys(rowSchema.shape).flatMap((key) =>
    key in row ? [[key, row[key as keyof TaxonomyDraftRow]]] : [],
  )), notifyOnSeverities: row.notifications?.notifyOnSeverities };
}

export function clearTaxonomyDraft(identity?: TaxonomyDraftIdentity | null) {
  if (identity === null) return;
  try {
    if (identity) {
      const raw = sessionStorage.getItem(DRAFT_KEY);
      if (!raw || raw.length > MAX_DRAFT_LENGTH) return;
      const stored = draftSchema.safeParse(JSON.parse(raw));
      if (!stored.success || stored.data.identity.tenant !== identity.tenant || stored.data.identity.principal !== identity.principal || stored.data.identity.catalog !== identity.catalog) return;
    }
    sessionStorage.removeItem(DRAFT_KEY);
  } catch { /* Draft storage is optional; logout and discard still work. */ }
}

export function storeTaxonomyDraft(identity: TaxonomyDraftIdentity | null, base: TaxonomyDraftRow | null, row: TaxonomyDraftRow, now = Date.now()): boolean {
  if (!identity) return false;
  const parsed = draftSchema.safeParse({ identity, savedAt: now, base: base ? safeRow(base) : null, row: safeRow(row) });
  if (!parsed.success) { clearTaxonomyDraft(identity); return false; }
  const draft = parsed.data;
  if (draft.base ? draft.base.id !== draft.row.id || draft.base.key !== draft.row.key : !draft.row.id?.startsWith('local-')) return false;
  const raw = JSON.stringify(draft);
  if (raw.length > MAX_DRAFT_LENGTH) return false;
  try { sessionStorage.setItem(DRAFT_KEY, raw); return true; } catch { return false; }
}

export function restoreTaxonomyDraft(identity: TaxonomyDraftIdentity | null, rows: TaxonomyDraftRow[], now = Date.now()): { kind: 'restored'; row: TaxonomyDraftRow; base: TaxonomyDraftRow | null } | { kind: 'conflict' } | null {
  if (!identity) return null;
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    if (raw.length > MAX_DRAFT_LENGTH) { clearTaxonomyDraft(); return null; }
    const parsed = draftSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || now - parsed.data.savedAt > MAX_DRAFT_AGE_MS || parsed.data.savedAt > now) {
      clearTaxonomyDraft(); return null;
    }
    const draft = parsed.data;
    if (draft.base && (draft.base.id !== draft.row.id || draft.base.key !== draft.row.key)) { clearTaxonomyDraft(); return null; }
    if (draft.identity.tenant !== identity.tenant || draft.identity.principal !== identity.principal) {
      clearTaxonomyDraft(); return null;
    }
    if (draft.identity.catalog !== identity.catalog) return null;
    const current = rows.find((row) => draft.base ? (row.id ?? row.key) === (draft.base.id ?? draft.base.key) : row.key === draft.row.key);
    if (draft.base) {
      if (!current || JSON.stringify(rowSchema.parse(safeRow(current))) !== JSON.stringify(draft.base)) return { kind: 'conflict' };
    } else if (!draft.row.id?.startsWith('local-') || current) return { kind: 'conflict' };
    const { notifyOnSeverities, ...fields } = draft.row;
    return { kind: 'restored', row: { ...current, ...fields, notifications: { ...current?.notifications, notifyOnSeverities } }, base: current ?? null };
  } catch { clearTaxonomyDraft(); return null; }
}

export function hasTaxonomyDraftConflict(base: TaxonomyDraftRow | null, row: TaxonomyDraftRow, currentRows: TaxonomyDraftRow[]): boolean {
  const current = currentRows.find((candidate) => base ? (candidate.id ?? candidate.key) === (base.id ?? base.key) : candidate.key === row.key);
  if (!base) return Boolean(current);
  if (!current) return true;
  try {
    const contacts = (value: TaxonomyDraftRow) => ({
      email: [...(value.notifications?.email ?? [])].sort(),
      whatsapp: [...(value.notifications?.whatsapp ?? [])].sort(),
    });
    return JSON.stringify(rowSchema.parse(safeRow(base))) !== JSON.stringify(rowSchema.parse(safeRow(current))) || JSON.stringify(contacts(base)) !== JSON.stringify(contacts(current));
  }
  catch { return true; }
}
