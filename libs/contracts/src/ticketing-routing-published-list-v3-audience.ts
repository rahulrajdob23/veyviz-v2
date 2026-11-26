import { createHash } from 'node:crypto';
import type { z } from 'zod';
import { TicketingPublishedListCommandV3Schema } from './ticketing-routing-published-list-v3';

export function ticketingPublishedListV3Audience(raw: z.infer<typeof TicketingPublishedListCommandV3Schema>) {
  const command = TicketingPublishedListCommandV3Schema.parse(raw);
  const request = { ...command.request, registryIds: [...command.request.registryIds].sort() };
  return 'https://alerts-service.veyviz.internal/ticketing/published-list/v3/' +
    createHash('sha256').update(JSON.stringify({ ...command, request })).digest('hex');
}
