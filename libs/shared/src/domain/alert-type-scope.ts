// Per-site alert type resolution. One tenant can configure the same alert type differently per
// site / floor / zone / camera; this file is the single implementation of which configured row
// wins for a given context. Any service that raises an alert must use it rather than taking
// whichever row the database returned first.
//
// Deliberately NOT re-exported from `../index.ts`: that barrel is `export *` CommonJS, so taking
// one symbol off it loads all 46 modules. Import by path instead:
//   '@veyviz/shared/dist/domain/alert-type-scope'
// Keep this file dependency-free (no zod, no Node builtins) so both browser and service callers
// can take it cheaply.

export type AlertTypeScopeSelector = {
  siteIds?: string[];
  agentIds?: string[];
  floorIds?: string[];
  zoneIds?: string[];
  cameraIds?: string[];
};

export type AlertTypeScopeContext = {
  cameraId?: string;
  agentId?: string;
  siteId?: string;
  floorId?: string;
  zoneId?: string;
};

// An absent or empty list is a wildcard. A non-empty list with no context value to test rejects:
// a row scoped to named cameras must not be applied to an alert with no camera.
const matchList = (list?: string[], value?: string) =>
  !list || list.length === 0 || (value !== undefined && list.includes(value));

/**
 * -1 when the scope does not apply to the context. Otherwise a specificity score: narrower scopes
 * score higher, an unscoped row scores 0 and so loses to any matching scoped row.
 */
export function scoreAlertTypeScope(
  scope: AlertTypeScopeSelector | undefined,
  ctx: AlertTypeScopeContext,
): number {
  const s = scope ?? {};

  if (!matchList(s.cameraIds, ctx.cameraId)) return -1;
  if (!matchList(s.zoneIds, ctx.zoneId)) return -1;
  if (!matchList(s.floorIds, ctx.floorId)) return -1;
  if (!matchList(s.agentIds, ctx.agentId)) return -1;
  if (!matchList(s.siteIds, ctx.siteId)) return -1;

  let score = 0;
  if (s.cameraIds?.length) score += 16;
  if (s.zoneIds?.length) score += 8;
  if (s.floorIds?.length) score += 4;
  if (s.agentIds?.length) score += 2;
  if (s.siteIds?.length) score += 1;
  return score;
}

/**
 * The configured row that applies to this context, or null when none does. Highest specificity
 * wins; ties keep the earlier row, so the caller's query order decides and the result is stable.
 */
export function selectAlertTypeForScope<
  TRow extends { scope?: AlertTypeScopeSelector | null },
>(rows: readonly TRow[], ctx: AlertTypeScopeContext): TRow | null {
  let best: TRow | null = null;
  let bestScore = -1;

  for (const row of rows) {
    const score = scoreAlertTypeScope(row.scope ?? undefined, ctx);
    if (score > bestScore) {
      best = row;
      bestScore = score;
    }
  }

  return best;
}
