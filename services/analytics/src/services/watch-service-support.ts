/**
 * The three things both background watchers here need and had a copy of each:
 * the camera-offline watcher and the publish-ticket watcher.
 *
 * They are separate watchers with separate reasons to exist, but these three
 * pieces are not their reason to exist — they are how any watcher in this
 * service reads its tuning, words a duration to an operator, and authenticates
 * an internal call. Two copies of `describeDuration` meant one watcher's alert
 * text could start saying "90 minutes" while the other still said "2 hours".
 */

/** A positive numeric env override, or the built-in default. */
export function envNumber(key: string, fallback: number) {
  const parsed = Number(process.env[key]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** A span of time as an operator would say it, for the body of an alert. */
export function describeDuration(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60) {
    return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  }
  const hours = Math.round(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

/**
 * Which cameras count as one place, for a rule that alerts per site.
 *
 * The registry's site is used when it has one. Both watchers need the fallback
 * for the same reason: the camera projection only fills when something reads it,
 * so a cold or empty registry would otherwise collapse every site in the tenant
 * into one bucket, where one dead site out of three dilutes to 33 % and never
 * fires — the exact event the rules exist for.
 *
 * The fallback is keyed on `deviceId`, the connector, and NOT on `agentId`:
 * despite the name that field is the floor, stated outright by the camera model's
 * own validator ("agentId (floorId) is required"). Grouping by floor splits a
 * site into one group per floor, and a two-floor site with one camera each
 * becomes two one-camera groups that both fall under the minimum and stay silent
 * through a total outage.
 *
 * A camera with no site and no reporting connector is pooled into one
 * tenant-level group rather than dropped — a tenant that has never filled in
 * sites still has cameras that can all go dark at once.
 */
export function resolveGroupKey(siteId: string, deviceId: string) {
  if (siteId) return siteId;
  return deviceId ? `__connector__:${deviceId}` : '__unassigned__';
}

/**
 * Tenant discovery, not a cross-tenant read: `distinct` under this filter yields
 * the list of tenant ids and nothing else. Every row the watchers actually look
 * at is fetched under a `{ tenantId }` filter, one tenant at a time.
 */
export const TENANT_OWNED_STATE_FILTER = { tenantId: { $type: 'string', $ne: '' } } as const;

/** Fails closed: a watcher with no internal token must not call out at all. */
export function withInternalToken<T extends Record<string, unknown>>(payload: T) {
  const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!internalToken) {
    throw new Error('INTERNAL_SERVICE_TOKEN is required for internal service calls.');
  }
  return { ...payload, internalToken };
}
