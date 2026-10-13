/**
 * Which route a live session actually took.
 *
 * `relay` costs us internet egress on every byte; `host` and `srflx` cost us
 * nothing. Without this the product cannot tell the difference, so no claim
 * about the video path can be checked. `unknown` is deliberate and must never
 * be collapsed into a direct answer: an unsettled negotiation reported as
 * `host` would make any change look successful.
 *
 * The argument is `unknown` rather than a stats type because the only caller
 * hands it whatever `getStats()` returned, and that is `Promise<unknown>` in
 * this app's peer adapter. Narrowing happens here, once.
 */
export type WhepRouteKind = 'host' | 'srflx' | 'relay' | 'unknown';

export type WhepRoute = {
  kind: WhepRouteKind;
  localCandidateType: string;
  remoteCandidateType: string;
};

type StatsEntry = Record<string, unknown>;

const UNKNOWN_ROUTE: WhepRoute = {
  kind: 'unknown',
  localCandidateType: '',
  remoteCandidateType: '',
};

export function resolveWhepRoute(stats: unknown): WhepRoute {
  const entries = collectEntries(stats);
  // The last succeeded pair, matching what the report lists as current. An
  // in-progress or failed pair is never read: guessing from one is how an
  // unsettled negotiation would be recorded as a direct connection.
  const pair = entries
    .filter((entry) => entry.type === 'candidate-pair' && entry.state === 'succeeded')
    .at(-1);
  if (!pair) return UNKNOWN_ROUTE;

  const localType = candidateTypeOf(entries, pair.localCandidateId);
  const remoteType = candidateTypeOf(entries, pair.remoteCandidateId);
  if (!localType || !remoteType) return UNKNOWN_ROUTE;

  // Either end relaying means the whole session is relayed and billed.
  const kind: WhepRouteKind =
    localType === 'relay' || remoteType === 'relay'
      ? 'relay'
      : localType === 'host' && remoteType === 'host'
        ? 'host'
        : 'srflx';

  return { kind, localCandidateType: localType, remoteCandidateType: remoteType };
}

function collectEntries(stats: unknown): StatsEntry[] {
  const entries: StatsEntry[] = [];
  const collect = (entry: unknown) => {
    if (entry && typeof entry === 'object') entries.push(entry as StatsEntry);
  };
  if (Array.isArray(stats)) {
    stats.forEach(collect);
    return entries;
  }
  const collection = stats as { forEach?: (listener: (entry: unknown) => void) => void } | null;
  if (typeof collection?.forEach === 'function') collection.forEach(collect);
  return entries;
}

function candidateTypeOf(entries: StatsEntry[], candidateId: unknown) {
  const id = String(candidateId ?? '');
  if (!id) return '';
  const candidate = entries.find((entry) => String(entry.id ?? '') === id);
  return typeof candidate?.candidateType === 'string' ? candidate.candidateType : '';
}
