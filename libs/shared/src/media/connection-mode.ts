export type MediaOrigin = 'connector' | 'cloud';
export type IceRoute = 'direct' | 'relay' | 'unknown';
export type ConnectionMode =
  | 'P2P · Direct'
  | 'P2P · TURN relay'
  | 'Cloud relay'
  | 'Cloud relay · TURN'
  | 'Preview fallback'
  | 'Connecting'
  | 'Connection mode unknown';

/** Only the selected pair proves the route; succeeded alternatives do not. */
export function selectedIceRoute(stats: unknown): IceRoute {
  const entries: Record<string, unknown>[] = [];
  const report = stats as { forEach?: (fn: (value: unknown) => void) => void } | null;
  report?.forEach?.((value) => {
    if (value && typeof value === 'object') entries.push(value as Record<string, unknown>);
  });
  const selectedIds = entries
    .filter((entry) => entry.type === 'transport' && entry.selectedCandidatePairId)
    .map((entry) => entry.selectedCandidatePairId);
  const pairs = entries.filter((entry) => entry.type === 'candidate-pair');
  const selected = selectedIds.length
    ? pairs.filter((pair) => selectedIds.includes(pair.id))
    : pairs.filter((pair) => pair.selected === true);
  // Older native implementations expose nominated rather than transport stats.
  const candidates =
    selected.length || selectedIds.length
      ? selected
      : pairs.filter((pair) => pair.nominated === true && pair.state === 'succeeded');
  if (candidates.length !== 1 || candidates[0].state !== 'succeeded') return 'unknown';
  const pair = candidates[0];
  const localCandidate = entries.find((entry) => entry.id === pair.localCandidateId);
  const remoteCandidate = entries.find((entry) => entry.id === pair.remoteCandidateId);
  const local = localCandidate?.candidateType;
  const remote = remoteCandidate?.candidateType;
  const known = ['host', 'srflx', 'prflx', 'relay'];
  if (!known.includes(String(local)) || !known.includes(String(remote))) return 'unknown';
  const turnDerived = (candidate: Record<string, unknown> | undefined) =>
    typeof candidate?.relayProtocol === 'string' && /^turns?:/i.test(String(candidate.url ?? ''));
  return local === 'relay' ||
    remote === 'relay' ||
    turnDerived(localCandidate) ||
    turnDerived(remoteCandidate)
    ? 'relay'
    : 'direct';
}

export function connectionMode(origin: MediaOrigin, stats: unknown): ConnectionMode {
  const route = selectedIceRoute(stats);
  if (route === 'unknown') return 'Connection mode unknown';
  if (origin === 'connector') return route === 'relay' ? 'P2P · TURN relay' : 'P2P · Direct';
  return route === 'relay' ? 'Cloud relay · TURN' : 'Cloud relay';
}

export const CONNECTION_MODE_EXPLANATIONS: Record<ConnectionMode, string> = {
  'P2P · Direct': 'Video travels directly from your connector to this device.',
  'P2P · TURN relay': 'Video travels from your connector through a network relay to this device.',
  'Cloud relay': 'Video travels through the Veyviz cloud media service to this device.',
  'Cloud relay · TURN': 'Video travels through the Veyviz cloud media service and a network relay.',
  'Preview fallback': 'Showing preview images while live video is unavailable.',
  Connecting: 'Waiting for a verified media connection.',
  'Connection mode unknown': 'The active network route cannot currently be verified.',
};
