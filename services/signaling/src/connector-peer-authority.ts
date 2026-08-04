/**
 * Decides whether a signed-in principal may be introduced to a camera's
 * connector.
 *
 * This is the check the vendors got wrong. Hikvision's rendezvous authenticated
 * a device serial; ours authenticates a logged-in human. Nothing here touches
 * media -- it only decides whether two peers may learn about each other.
 *
 * STATE THE GUARANTEE EXACTLY, because it is narrower than it reads: this admits
 * a signed-in principal OF THIS TENANT who holds camera.streams.read, to a
 * syntactically valid camera id. That permission is TENANT-WIDE. This function
 * does NOT ask whether the principal may see THAT PARTICULAR camera -- the
 * platform does model per-camera scope (resolveAllowedCameraIds, used across the
 * gateway's alerts and analytics routes) and it is not consulted here. So a
 * principal restricted to one site, who nonetheless holds this permission
 * tenant-wide, is introduced to any camera in their tenant. Passing the resolved
 * allowed-camera set in and refusing outside it is the work that closes this.
 *
 * The gap is no longer theoretical. Signalling now issues a permissions claim:
 * principal-permissions.ts resolves it from the api-gateway's /api/iam/me, which
 * is IAM's own answer, and it deliberately reads only the TENANT-WIDE grant set
 * -- a camera.streams.read held inside a single site scope arrives in a separate
 * field and is not read, so such a principal is refused here rather than widened
 * to the whole tenant. A principal who holds the permission tenant-wide is now
 * admitted to any camera in their tenant, exactly as described above.
 *
 * Every refusal is total: the caller must not create the room, must not join it
 * and must not report whether it already existed. Creating the room and then
 * rejecting the offer discloses whether that camera exists to a principal who is
 * not allowed to know.
 */
export type ConnectorPeerDecision =
  | { allowed: true; room: string }
  | { allowed: false; reason: ConnectorPeerRefusal };

export type ConnectorPeerRefusal =
  | 'tenant_required'
  | 'camera_required'
  | 'tenant_invalid'
  | 'camera_invalid'
  | 'tenant_mismatch'
  | 'camera_mismatch'
  | 'permission_denied';

/**
 * The canonical spelling from libs/shared/src/domain/permission-catalog.ts
 * (`camera: { streams: ['read'] }`). Exported so a test can pin it: a permission
 * this service invents on its own can never be granted to anyone, so the door
 * would be shut permanently with nothing naming why.
 */
export const CONNECTOR_PEER_READ_PERMISSION = 'camera.streams.read';

// Room names are colon-delimited, so an identifier carrying a colon or a glob
// could address another tenant's room.
const SAFE_IDENTIFIER = /^[A-Za-z0-9._-]+$/;

export function resolveConnectorPeer(input: {
  tenantId: string;
  cameraId: string;
  principalPermissions: string[];
}): ConnectorPeerDecision {
  const tenantId = (input.tenantId ?? '').trim();
  const cameraId = (input.cameraId ?? '').trim();

  if (!tenantId) return { allowed: false, reason: 'tenant_required' };
  if (!cameraId) return { allowed: false, reason: 'camera_required' };
  if (!SAFE_IDENTIFIER.test(tenantId)) return { allowed: false, reason: 'tenant_invalid' };
  if (!SAFE_IDENTIFIER.test(cameraId)) return { allowed: false, reason: 'camera_invalid' };

  // A missing or malformed permission list reads as "no permissions", never as
  // "check skipped".
  const permissions = Array.isArray(input.principalPermissions) ? input.principalPermissions : [];
  if (!permissions.includes(CONNECTOR_PEER_READ_PERMISSION)) {
    return { allowed: false, reason: 'permission_denied' };
  }

  return { allowed: true, room: `connector:${tenantId}:${cameraId}` };
}

/**
 * The room-name prefix a connector introduction lives under.
 *
 * Exported so the join path can tell a connector room apart from an ordinary
 * one without re-deriving the prefix and drifting from the authority above.
 */
export const CONNECTOR_ROOM_PREFIX = 'connector:';

export type ConnectorJoinOutcome =
  | { connector: false }
  | { connector: true; decision: ConnectorPeerDecision };

/**
 * Whether a websocket join is a connector introduction, and if so whether it is
 * allowed.
 *
 * Two things make this a separate function rather than a branch at the call
 * site, and both are the difference between a check and a decoy:
 *
 * 1. It triggers on the ROOM NAME as well as on `peerType`. If it triggered only
 *    on `peerType: 'connector'`, a client could omit that field, ask for the
 *    room `connector:<its own tenant>:<any camera>` by name, and be introduced
 *    to a camera it may not read. Room names are already tenant-scoped
 *    elsewhere, so the escape is to another CAMERA, which is exactly what the
 *    permission covers.
 * 2. It returns the room the authority computed, and refuses a join whose
 *    requested room and requested camera disagree. Quietly rewriting the room to
 *    the authorised one would hand the client a stream it did not ask for.
 *
 * `{ connector: false }` means "this is an ordinary room, decide it as before" —
 * it is not an approval.
 */
export function resolveConnectorJoin(input: {
  tenantId: string;
  room: string;
  peerType: string | undefined;
  cameraId: string | undefined;
  principalPermissions: string[];
}): ConnectorJoinOutcome {
  const tenantId = (input.tenantId ?? '').trim();
  const room = (input.room ?? '').trim();
  const askedAsConnector = (input.peerType ?? '').trim() === 'connector';
  const roomIsConnector = room.startsWith(CONNECTOR_ROOM_PREFIX);

  if (!askedAsConnector && !roomIsConnector) {
    return { connector: false };
  }

  const refuse = (reason: ConnectorPeerRefusal): ConnectorJoinOutcome => ({
    connector: true,
    decision: { allowed: false, reason },
  });

  let cameraId = (input.cameraId ?? '').trim();

  if (roomIsConnector) {
    // Exactly three segments. A looser parse would read "connector:cam-01" as a
    // tenant-less room that two tenants could both land in.
    const parts = room.split(':');
    if (parts.length !== 3) return refuse('camera_required');
    const roomTenantId = parts[1] ?? '';
    const roomCameraId = parts[2] ?? '';
    if (roomTenantId !== tenantId) return refuse('tenant_mismatch');
    if (!roomCameraId) return refuse('camera_required');
    if (cameraId && cameraId !== roomCameraId) return refuse('camera_mismatch');
    cameraId = roomCameraId;
  }

  return { connector: true, decision: resolveConnectorPeer({ ...input, tenantId, cameraId }) };
}
