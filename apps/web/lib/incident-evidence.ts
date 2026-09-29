export function isIncomingEvidenceNewer(
  incomingAt: number | undefined,
  currentAt: number | undefined,
) {
  return (
    incomingAt !== undefined &&
    Number.isFinite(incomingAt) &&
    (currentAt === undefined || !Number.isFinite(currentAt) || incomingAt >= currentAt)
  );
}

export function pickNewestEvidence<T extends { url: string; capturedAt?: number }>(
  current: T | undefined,
  incoming: T | undefined,
) {
  if (!incoming) return current;
  if (!current) return incoming;
  return (incoming.capturedAt ?? Number.NEGATIVE_INFINITY) >
    (current.capturedAt ?? Number.NEGATIVE_INFINITY)
    ? incoming
    : current;
}
