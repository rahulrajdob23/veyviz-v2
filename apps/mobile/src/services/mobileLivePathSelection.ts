/**
 * Which peer to play from.
 *
 * Deliberately tiny and deliberately not a retry loop: WebRTC already tries
 * local, then hole-punched, then relayed candidates in that order once real
 * candidates exist. This only decides which PEER to negotiate with, and falls
 * back once. Retrying the connector after it has just failed stalls playback on
 * every attempt, which an operator reads as a broken camera.
 *
 * `connectorAttemptFailed` deliberately outranks `connectorPeerAvailable`: a
 * connector that answered and then failed is still "available", so reading
 * availability first would put the phone straight back into the attempt that
 * just failed.
 */
export type LivePath = 'connector' | 'cloud';

export function selectLivePath(input: {
  connectorPeerAvailable: boolean;
  connectorAttemptFailed: boolean;
}): LivePath {
  if (!input.connectorPeerAvailable) return 'cloud';
  if (input.connectorAttemptFailed) return 'cloud';
  return 'connector';
}
