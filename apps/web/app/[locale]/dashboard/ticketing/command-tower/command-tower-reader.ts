import { z } from 'zod';
import {
  COMMAND_TOWER_ESCALATION_REASONS_HEADER, IncidentTaskStatusV3ResultSchema, TicketCommandTowerDetailV3Schema,
  TicketCommandTowerFilterChoicesV3Schema, TicketDrilldownQuerySchema, TicketTaskActionV3BodySchema,
  TicketTransitionV3Schema, type TicketTaskActionV3Body,
} from '@veyviz/contracts/dist/incident-task-context-v3';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { TicketDetailRequestError } from '@/components/operations-ledger/ticket-command-tower';
import { SiteRowSchema } from '@/components/operations-ledger/ticket-command-tower-portfolio';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import type { CommandTowerReader } from './live-command-tower';

const availableStatus = IncidentTaskStatusV3ResultSchema.options[1];
const ticketsPage = z.object({
  tenantId: ref,
  status: z.literal('tickets'),
  query: TicketDrilldownQuerySchema,
  tickets: z.array(availableStatus).max(50),
  nextCursor: z.string().regex(/^[A-Za-z0-9_-]{1,1024}$/).optional(),
}).strict();
const siteSummary = z.object({
  tenantId: ref,
  status: z.literal('sites'),
  query: TicketDrilldownQuerySchema,
  sites: z.array(SiteRowSchema).length(1),
  filterChoices: TicketCommandTowerFilterChoicesV3Schema.optional(),
}).strict();

function isLiveTicketAction(action: TicketTaskActionV3Body['action']) {
  return action === 'claim' || action === 'release' || action === 'attend' || action === 'resolve' || action === 'verify';
}

async function requestOwner(scope: string, operation: 'site-summary' | 'site-tickets' | 'ticket' | 'ticket-actions',
  params: URLSearchParams, signal: AbortSignal, command?: TicketTaskActionV3Body) {
  signal.throwIfAborted();
  const response = await authenticatedFetch(scope, `/web-api/ticketing/command-tower/v3/${operation}?${params}`, {
    cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal,
    ...(operation === 'ticket' && { headers: { [COMMAND_TOWER_ESCALATION_REASONS_HEADER]: '1' } }),
    ...(command && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command) }),
  });
  if (!response.ok) throw new TicketDetailRequestError(response.status);
  if (command && response.status !== 200) throw new TicketDetailRequestError(502);
  const payload: unknown = await response.json();
  signal.throwIfAborted();
  return payload;
}

export function createCommandTowerReader(scope: string, tenantId: string, actionsEnabled = false): CommandTowerReader {
  const reader: CommandTowerReader = {
    async readDrilldown(query, signal) {
      if ((query.level !== 'tickets' && query.level !== 'site') || !query.siteId || query.limit > 50 ||
          (query.level === 'site' && (query.cursor !== undefined || query.areaId !== undefined || query.staffGroupId !== undefined)) ||
          (query.includeFilterChoices !== undefined && (query.level !== 'site' || query.state !== 'all' || query.severity !== undefined)))
        throw new TicketDetailRequestError(400);
      const { siteId, from, to, state, severity, cursor, limit, areaId, staffGroupId, includeFilterChoices } = query;
      const params = new URLSearchParams({ siteId, from: String(from), to: String(to), state, limit: String(limit) });
      if (severity !== undefined) params.set('severity', severity);
      if (query.level === 'site') {
        let sentQuery = query;
        if (includeFilterChoices) params.set('includeFilterChoices', includeFilterChoices);
        const raw = await requestOwner(scope, 'site-summary', params, signal).catch(error => {
          if (!includeFilterChoices || !(error instanceof TicketDetailRequestError) || ![400, 404].includes(error.status)) throw error;
          params.delete('includeFilterChoices');
          sentQuery = { ...query, includeFilterChoices: undefined };
          return requestOwner(scope, 'site-summary', params, signal);
        }).catch(error => {
          if (error instanceof TicketDetailRequestError && error.status === 404) return null;
          throw error;
        });
        if (raw === null) return { tenantId, query, status: 'unavailable' };
        const value = siteSummary.parse(raw);
        if (value.tenantId !== tenantId || JSON.stringify(value.query) !== JSON.stringify(TicketDrilldownQuerySchema.parse(sentQuery)) ||
            value.sites[0]?.siteId !== siteId || (value.filterChoices !== undefined && sentQuery.includeFilterChoices !== '1'))
          throw new TicketDetailRequestError(403);
        return { ...value, query };
      }
      if (areaId !== undefined) params.set('areaId', areaId);
      if (staffGroupId !== undefined) params.set('staffGroupId', staffGroupId);
      if (cursor !== undefined) params.set('cursor', cursor);
      const value = ticketsPage.parse(await requestOwner(scope, 'site-tickets', params, signal));
      if (value.tenantId !== tenantId || JSON.stringify(value.query) !== JSON.stringify(TicketDrilldownQuerySchema.parse(query)) ||
          value.tickets.length > limit || value.tickets.some(ticket => ticket.tenantId !== tenantId || ticket.siteId !== siteId ||
            (staffGroupId !== undefined && ticket.task.assignedGroupId !== staffGroupId)) ||
          (value.nextCursor !== undefined && (value.nextCursor === cursor || value.tickets.length !== limit))) {
        throw new TicketDetailRequestError(403);
      }
      return { ...value, query };
    },
    async read(selection, signal) {
      const { tenantId: selectedTenant, siteId, registryId, incidentId, eventId, cycleId } = selection;
      if (selectedTenant !== tenantId) throw new TicketDetailRequestError(403);
      const params = new URLSearchParams({ siteId, registryId, incidentId, eventId, cycleId });
      const value = TicketCommandTowerDetailV3Schema.parse(await requestOwner(scope, 'ticket', params, signal));
      const { status } = value;
      if (status.tenantId !== tenantId || status.siteId !== siteId || status.registryId !== registryId ||
          status.incidentId !== incidentId || status.eventId !== eventId || status.task.cycleId !== cycleId) {
        throw new TicketDetailRequestError(403);
      }
      return actionsEnabled
        ? { ...value, status: { ...status, actions: status.actions.filter(({ action }) => isLiveTicketAction(action)) } }
        : value;
    },
  };
  if (actionsEnabled) reader.transition = async (selection, command, signal) => {
    const { tenantId: selectedTenant, siteId, registryId, incidentId, eventId, cycleId } = selection;
    if (selectedTenant !== tenantId) throw new TicketDetailRequestError(403);
    const parsed = TicketTaskActionV3BodySchema.safeParse(command);
    if (!parsed.success || !isLiveTicketAction(parsed.data.action) ||
        parsed.data.eventId !== eventId || parsed.data.cycleId !== cycleId) throw new TicketDetailRequestError(400);
    const params = new URLSearchParams({ siteId, registryId, incidentId, eventId, cycleId });
    return TicketTransitionV3Schema.parse(await requestOwner(scope, 'ticket-actions', params, signal, parsed.data));
  };
  return reader;
}
