import {
  StaffGroupArchiveBodySchema, StaffGroupListBodySchema, StaffGroupListResultSchema,
  StaffGroupReadBodySchema, StaffGroupRecordSchema, StaffGroupUpsertBodySchema,
} from '@veyviz/contracts/dist/staff-group-v1';
import { invalidateEffectiveAccessAfterIamMutation } from '@/components/providers/effective-access-cache';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { AUTHENTICATED_SCOPE_HEADER } from '@/lib/authenticated-scope';
import { StaffGroupsRequestError, type StaffGroupsPanelProps } from './staff-groups-panel';

const base = '/web-api/iam/staff-groups';

function groupPath(groupId: string) {
  if (groupId === '.' || groupId === '..') throw new StaffGroupsRequestError(400);
  return `${base}/${encodeURIComponent(groupId)}`;
}

export function staffGroupsApi(scope: string, tenantId: string, accessScope: string): Pick<StaffGroupsPanelProps, 'list' | 'read' | 'upsert' | 'archive'> {
  async function request(path: string, signal: AbortSignal, body?: object) {
    const response = await authenticatedFetch(scope, path, {
      cache: 'no-store', signal,
      ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      const changed = response.status === 409 && response.headers.get(AUTHENTICATED_SCOPE_HEADER) === 'changed';
      throw new StaffGroupsRequestError(changed ? 401 : response.status);
    }
    return response.json();
  }

  function scopedRecord(raw: unknown, groupId?: string) {
    const record = StaffGroupRecordSchema.parse(raw);
    if (record.tenantId !== tenantId || (groupId && record.groupId !== groupId)) throw new StaffGroupsRequestError(403);
    return record;
  }

  function mutationRecord(raw: unknown, signal: AbortSignal, expectedRev: number, archived: boolean, groupId?: string) {
    const record = scopedRecord(raw, groupId);
    if (record.rev !== expectedRev + 1 || record.archived !== archived) throw new StaffGroupsRequestError(503);
    if (!signal.aborted) invalidateEffectiveAccessAfterIamMutation(accessScope);
    return record;
  }

  return {
    async list(input, signal) {
      const { limit, siteId, cursor } = StaffGroupListBodySchema.parse(input);
      const query = new URLSearchParams({ limit: String(limit) });
      if (siteId) query.set('siteId', siteId);
      if (cursor) query.set('cursor', cursor);
      const result = StaffGroupListResultSchema.parse(await request(`${base}?${query}`, signal));
      if (result.groups.some(group => group.tenantId !== tenantId)) throw new StaffGroupsRequestError(403);
      return result;
    },
    async read(input, signal) {
      const { groupId } = StaffGroupReadBodySchema.parse(input);
      return scopedRecord(await request(groupPath(groupId), signal), groupId);
    },
    async upsert(input, signal) {
      const body = StaffGroupUpsertBodySchema.parse(input);
      return mutationRecord(await request(base, signal, body), signal, body.expectedRev, false, body.groupId);
    },
    async archive(input, signal) {
      const { groupId, ...body } = StaffGroupArchiveBodySchema.parse(input);
      return mutationRecord(await request(`${groupPath(groupId)}/archive`, signal, body), signal, body.expectedRev, true, groupId);
    },
  };
}
