/**
 * Close a websocket when the ticket that opened it expires.
 *
 * WHY THIS IS SHARED RATHER THAN WRITTEN THREE TIMES. Three separate processes accept a short-lived
 * websocket ticket and then hold the socket open indefinitely afterwards unless something closes it:
 * the api-gateway (`/ws/alerts`), signalling (`/signaling/events` and its own `/ws/alerts`) and the
 * mqtt bridge (`/ws/sd`, `/ws/state`). The gateway had this timer inline and the other two did not,
 * which is exactly what divergence looks like: an operator suspension bounded human access to five
 * minutes on one door and not at all on the other four, and the difference was invisible because
 * each process was read on its own. One function, three call sites, one place to be wrong.
 *
 * A MISSING OR UNREADABLE EXPIRY CLOSES, and that is the deciding rule rather than a detail. The
 * alternative — no expiry means no timer — is what the gateway did, and it makes a malformed ticket
 * the one credential that never expires. `activePrincipalPermissions` in signalling already states
 * the same rule for the permission claim carried by these very tickets: "a missing or unreadable
 * expiry reads as already stale, never as never expires."
 *
 * The socket type is structural on purpose: `ws` is a dependency of all three services but this
 * module is in `libs/shared`, which stays free of Node and package-specific types so it can be
 * imported by anything.
 */

/** Matches `ws`'s own close code for an expired credential, already used by the api-gateway. */
export const WS_TICKET_EXPIRED_CLOSE_CODE = 4001;

/** The smallest delay used, so an already-expired ticket does not schedule a zero-millisecond timer. */
const MINIMUM_CLOSE_DELAY_MS = 1_000;

type ExpirableSocket = {
  close(code?: number, reason?: string): void;
  on(event: 'close', listener: () => void): unknown;
};

export function closeSocketWhenTicketExpires(
  socket: ExpirableSocket,
  expiresAtMs: unknown,
  now: number = Date.now(),
  // Returned so a caller can cancel it; typed as the return of `setTimeout` rather than
  // `NodeJS.Timeout`, because this module must not reach for Node's ambient types.
): ReturnType<typeof setTimeout> {
  const readable =
    typeof expiresAtMs === 'number' && Number.isFinite(expiresAtMs) ? expiresAtMs : now;
  const timer = setTimeout(
    () => socket.close(WS_TICKET_EXPIRED_CLOSE_CODE, 'ticket expired'),
    Math.max(MINIMUM_CLOSE_DELAY_MS, readable - now),
  );
  socket.on('close', () => clearTimeout(timer));
  return timer;
}
