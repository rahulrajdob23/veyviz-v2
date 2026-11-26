import { z } from 'zod';
import { IncidentTaskStatusV3ResultSchema } from '@veyviz/contracts/dist/incident-task-context-v3';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { type OperationsLedgerEventEntity, OperationsLedgerTicketV3Schema } from '../models/operations-ledger-event.model';

export const commandTowerPortfolioRowLimit = 500;
export const commandTowerTimelineRowLimit = 50;
export const commandTowerSitePageLimit = 50;

const area = z.object({
  areaId: ref,
  registryIds: z.array(ref).min(1).max(500).refine(ids => new Set(ids).size === ids.length),
}).strict();
const site = z.object({
  siteId: ref,
  label: ref,
  areas: z.array(area).min(1).max(64).refine(areas => new Set(areas.map(area => area.areaId)).size === areas.length),
}).strict();

export const commandTowerReadScopeV3 = z.object({
  tenantId: ref,
  expiresAt: z.number().int().nonnegative().safe(),
  sites: z.array(site).min(1).max(16).refine(sites => new Set(sites.map(site => site.siteId)).size === sites.length),
}).strict().refine(({ sites }) => {
  const areas = sites.flatMap(site => site.areas);
  return areas.length <= 64 && areas.reduce((count, area) => count + area.registryIds.length, 0) <= 500;
});
export type CommandTowerReadScopeV3 = z.infer<typeof commandTowerReadScopeV3>;

export const commandTowerTicketSelectionV3 = z.object({
  tenantId: ref, siteId: ref, registryId: ref, incidentId: ref, eventId: ref, cycleId: ref,
}).strict();

const commandTowerSiteCursorV3 = z.object({
  version: z.literal(3),
  scopeDigest: z.string().regex(/^[a-f0-9]{64}$/),
  occurredAt: z.number().int().nonnegative().safe(),
  eventId: ref,
}).strict();
type CommandTowerSiteCursorV3 = z.infer<typeof commandTowerSiteCursorV3>;

export function readCommandTowerSiteCursorV3(token: string) {
  if (!/^[A-Za-z0-9_-]{1,1024}$/.test(token)) return null;
  const bytes = Buffer.from(token, 'base64url');
  if (bytes.toString('base64url') !== token) return null;
  try {
    const parsed = commandTowerSiteCursorV3.safeParse(JSON.parse(bytes.toString('utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function encodeCommandTowerSiteCursorV3(cursor: CommandTowerSiteCursorV3) {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

type StatusFields = Pick<OperationsLedgerEventEntity, 'tenantId' | 'siteId' | 'registryId' | 'id' |
  'ticketV3' | 'version' | 'sourceEventIds'>;

export function projectCommandTowerTicketV3(row: StatusFields) {
  const stored = OperationsLedgerTicketV3Schema.safeParse(row.ticketV3);
  if (!stored.success || !Array.isArray(row.sourceEventIds) || !row.sourceEventIds.includes(stored.data.sourceEventId)) return null;
  const { incidentId, openingAlertId: _openingAlertId, sourceEventId: _sourceEventId, ...task } = stored.data;
  const status = IncidentTaskStatusV3ResultSchema.safeParse({
    available: true, tenantId: row.tenantId, siteId: row.siteId, registryId: row.registryId, incidentId, eventId: row.id,
    task: { ...task, eventVersion: row.version }, actions: [],
  });
  return status.success && status.data.available ? status.data : null;
}

export function commandTowerTicketBucketsV3(task: NonNullable<ReturnType<typeof projectCommandTowerTicketV3>>['task'], asOf: number) {
  const unattended = task.state === 'unclaimed' || task.state === 'assigned';
  const due = unattended ? task.acceptanceDueAt : task.state === 'accepted' ? task.attendanceDueAt : undefined;
  return {
    unattended,
    sla_breached: due !== undefined && due <= asOf,
    in_progress: task.state === 'accepted' || task.state === 'attended',
    pending_verify: task.state === 'resolved' && task.verificationRequired,
    resolved: task.state === 'verified' || (task.state === 'resolved' && !task.verificationRequired),
  };
}
