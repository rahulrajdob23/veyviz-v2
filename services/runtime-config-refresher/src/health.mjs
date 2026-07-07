function toDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function buildRefreshHealth(state, options = {}) {
  const now = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const maxPendingMs = Number.isFinite(options.maxPendingMs) && options.maxPendingMs > 0
    ? options.maxPendingMs
    : 60000;

  const pendingTargets = [
    ...(state?.aclPending ? ['acl'] : []),
    ...(state?.processorPending ? ['processor'] : []),
    ...(state?.transcoderPending ? ['transcoder'] : []),
  ];

  const requestedAt = toDate(state?.requestedAt);
  const pendingAgeMs = requestedAt ? Math.max(0, now - requestedAt.getTime()) : 0;
  const generation = Number.isFinite(state?.generation) ? state.generation : 0;
  const appliedGeneration = Number.isFinite(state?.appliedGeneration)
    ? state.appliedGeneration
    : 0;
  const lagGenerations = Math.max(0, generation - appliedGeneration);
  const lastFailureReason =
    typeof state?.lastFailureReason === 'string' ? state.lastFailureReason.trim() : '';

  let ok = true;
  let reason = '';

  if (!state) {
    ok = false;
    reason = 'state-missing';
  } else if (lastFailureReason) {
    ok = false;
    reason = 'last-failure';
  } else if (pendingTargets.length && pendingAgeMs > maxPendingMs) {
    ok = false;
    reason = 'pending-refresh-stale';
  }

  return {
    ok,
    reason,
    pendingTargets,
    requestedAt: requestedAt?.toISOString() ?? null,
    pendingAgeMs,
    generation,
    appliedGeneration,
    lagGenerations,
    inProgress: Boolean(state?.inProgress),
    lastSuccessAt: state?.lastSuccessAt ? new Date(state.lastSuccessAt).toISOString() : null,
    lastFailureAt: state?.lastFailureAt ? new Date(state.lastFailureAt).toISOString() : null,
    lastFailureReason: lastFailureReason || null,
    maxPendingMs,
  };
}
