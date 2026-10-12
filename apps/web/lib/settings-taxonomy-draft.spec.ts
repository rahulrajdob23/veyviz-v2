/** @jest-environment jsdom */
import type { AlertTypeDefinition } from '@veyviz/shared';
import { clearTaxonomyDraft, hasTaxonomyDraftConflict, restoreTaxonomyDraft, storeTaxonomyDraft, taxonomyDraftIdentity } from './settings-taxonomy-draft';

const key = 'veyviz:settings:taxonomy-draft:v1';
const now = 1_800_000_000_000;
const identity = taxonomyDraftIdentity({ status: 'authenticated', tenant: 'tenant-a', principal: 'actor-a', catalog: 'general', canManage: true })!;
const base: AlertTypeDefinition = {
  id: 'type-a', key: 'custom_draft', label: 'Existing alert', category: 'operational',
  defaultSeverity: 'medium', isDefault: false, enabled: true, description: 'Saved description',
  notifications: { email: ['owner@example.test'], whatsapp: ['+123456789'], notifyOnSeverities: ['high'] },
};

beforeEach(() => { sessionStorage.clear(); });

it('restores the same unsaved row after an auth remount without submitting a write or storing contacts', () => {
  const fetchSpy = jest.fn();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchSpy;
  try {
    expect(storeTaxonomyDraft(identity, base, { ...base, description: 'Unsaved marker', notifications: { ...base.notifications, notifyOnSeverities: ['critical'] } }, now)).toBe(true);
    const stored = sessionStorage.getItem(key)!;
    expect(stored).not.toContain('owner@example.test');
    expect(stored).not.toContain('+123456789');
    expect(restoreTaxonomyDraft(null, [base], now + 1)).toBeNull();
    const recovered = restoreTaxonomyDraft({ ...identity }, [base], now + 2);
    expect(recovered).toMatchObject({ kind: 'restored', row: { id: 'type-a', description: 'Unsaved marker', notifications: { email: ['owner@example.test'], notifyOnSeverities: ['critical'] } } });
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally { globalThis.fetch = originalFetch; }
});

it.each([
  { status: 'unauthenticated', canManage: true },
  { status: 'loading', canManage: true },
  { status: 'authenticated', canManage: false },
])('cannot restore while authentication or the current manage grant is absent: %o', (access) => {
  storeTaxonomyDraft(identity, base, { ...base, description: 'Private draft' }, now);
  const denied = taxonomyDraftIdentity({ ...access, tenant: 'tenant-a', principal: 'actor-a', catalog: 'general' });
  expect(denied).toBeNull();
  expect(restoreTaxonomyDraft(denied, [base], now)).toBeNull();
});

it.each([{ ...identity, principal: 'actor-b' }, { ...identity, tenant: 'tenant-b' }])('never restores another principal or tenant and removes the old actor draft', (other) => {
  storeTaxonomyDraft(identity, base, { ...base, description: 'Private draft' }, now);
  expect(restoreTaxonomyDraft(other, [base], now)).toBeNull();
  expect(sessionStorage.getItem(key)).toBeNull();
});

it('keeps the LPR and general catalogs isolated without deleting the other mounted catalog draft', () => {
  storeTaxonomyDraft({ ...identity, catalog: 'lnpr_detection' }, base, { ...base, description: 'LPR draft' }, now);
  expect(restoreTaxonomyDraft(identity, [base], now)).toBeNull();
  expect(restoreTaxonomyDraft({ ...identity, catalog: 'lnpr_detection' }, [base], now)).toMatchObject({ kind: 'restored' });
  clearTaxonomyDraft(identity);
  expect(sessionStorage.getItem(key)).not.toBeNull();
});

it.each(['{broken', JSON.stringify({ token: 'must-not-restore' }), 'x'.repeat(32_769)])('rejects malformed, unexpected or oversized storage', (raw) => {
  sessionStorage.setItem(key, raw);
  expect(restoreTaxonomyDraft(identity, [base], now)).toBeNull();
  expect(sessionStorage.getItem(key)).toBeNull();
});

it('rejects stale and future drafts, and a draft tampered to change the existing type identity', () => {
  storeTaxonomyDraft(identity, base, { ...base, description: 'Draft' }, now);
  expect(restoreTaxonomyDraft(identity, [base], now + 24 * 60 * 60 * 1000 + 1)).toBeNull();
  storeTaxonomyDraft(identity, base, { ...base, description: 'Draft' }, now);
  expect(restoreTaxonomyDraft(identity, [base], now - 1)).toBeNull();
  expect(storeTaxonomyDraft(identity, base, { ...base, id: 'other-type' }, now)).toBe(false);
  storeTaxonomyDraft(identity, base, { ...base, description: 'Draft' }, now);
  const tampered = JSON.parse(sessionStorage.getItem(key)!);
  tampered.row.key = 'other_type';
  sessionStorage.setItem(key, JSON.stringify(tampered));
  expect(restoreTaxonomyDraft(identity, [base], now)).toBeNull();
});

it('refuses a changed or deleted server row; fresh server recipients are never overwritten by storage', () => {
  storeTaxonomyDraft(identity, base, { ...base, description: 'Draft' }, now);
  expect(restoreTaxonomyDraft(identity, [{ ...base, description: 'Concurrent edit' }], now)).toEqual({ kind: 'conflict' });
  expect(restoreTaxonomyDraft(identity, [], now)).toEqual({ kind: 'conflict' });
  expect(restoreTaxonomyDraft(identity, [{ ...base, notifications: { ...base.notifications, email: ['current@example.test'] } }], now)).toMatchObject({ kind: 'restored', row: { notifications: { email: ['current@example.test'] } } });
});

it('clears on discard/success and never revives a discarded draft on a later remount', () => {
  storeTaxonomyDraft(identity, base, { ...base, description: 'Draft' }, now);
  clearTaxonomyDraft(identity);
  expect(restoreTaxonomyDraft(identity, [base], now)).toBeNull();
});

it('restores a new local row only when no current row already uses its type key', () => {
  const row = { ...base, id: 'local-1', key: 'custom_new' };
  expect(storeTaxonomyDraft(identity, null, row, now)).toBe(true);
  expect(restoreTaxonomyDraft(identity, [base], now)).toMatchObject({ kind: 'restored', row: { id: 'local-1' }, base: null });
  expect(restoreTaxonomyDraft(identity, [{ ...row, id: 'server-id' }], now)).toEqual({ kind: 'conflict' });
});

it('rejects unsafe/incomplete identity and cannot persist a draft with excessive text', () => {
  expect(taxonomyDraftIdentity({ status: 'authenticated', tenant: 'tenant-a', catalog: 'general', canManage: true })).toBeNull();
  expect(storeTaxonomyDraft(identity, base, { ...base, description: 'x'.repeat(4097) }, now)).toBe(false);
});

it('blocks known configuration and recipient changes between recovery and explicit save', () => {
  expect(hasTaxonomyDraftConflict(base, { ...base, description: 'Draft' }, [base])).toBe(false);
  expect(hasTaxonomyDraftConflict(base, base, [{ ...base, description: 'New server edit' }])).toBe(true);
  expect(hasTaxonomyDraftConflict(base, base, [{ ...base, notifications: { ...base.notifications, email: ['fresh@example.test'] } }])).toBe(true);
  expect(hasTaxonomyDraftConflict(base, base, [])).toBe(true);
});

it('fails safely when browser storage is unavailable', () => {
  const write = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage blocked'); });
  try { expect(storeTaxonomyDraft(identity, base, base, now)).toBe(false); }
  finally { write.mockRestore(); }
});
