import type { AuthSession } from '../../services/veyvizPorts';
import { useSyncExternalStore } from 'react';

// In-memory More references belong to the authenticated session that saw them.
let reference: { scope: string; id: string } | null = null;
const subscribers = new Set<() => void>();
function subscribe(subscriber: () => void) {
  subscribers.add(subscriber);
  return () => { subscribers.delete(subscriber); };
}

function sessionScope(session?: AuthSession): string | null {
  if (!session?.tenantId || !session.principalId || !session.sessionId) return null;
  return JSON.stringify([session.tenantId, session.principalId, session.sessionId]);
}

export function setLastRequestId(id: string | undefined, session?: AuthSession): void {
  const scope = sessionScope(session);
  if (scope && id?.trim()) {
    reference = { scope, id: id.trim() };
    subscribers.forEach((subscriber) => subscriber());
  }
}

export function getLastRequestId(session?: AuthSession): string | null {
  const scope = sessionScope(session);
  return scope && reference?.scope === scope ? reference.id : null;
}

export function useSupportReference(session: AuthSession): string | null {
  return useSyncExternalStore(subscribe, () => getLastRequestId(session), () => null);
}
