/**
 * The ICE server list handed to every viewer.
 *
 * STUN comes from our own coturn rather than Google's public server: that
 * service has no SLA, and every viewer's IP address would otherwise be
 * disclosed to a third party for no benefit. coturn already answers STUN on
 * the same port it answers TURN (deploy/k8s/base/live-video/turn/workload.yaml
 * sets no `no-stun` flag and publishes 3478 on both UDP and TCP), so this
 * costs nothing to run.
 */
export type IceServerInput = {
  turnExternalIp: string;
  username: string;
  credential: string;
};

export function buildIceServers(input: IceServerInput): RTCIceServer[] {
  const host = input.turnExternalIp?.trim();
  if (!host) {
    throw new Error('buildIceServers requires a TURN host');
  }
  if (!input.credential?.trim() || !input.username?.trim()) {
    // Failing here is loud. Emitting the entry anyway produces a generic ICE
    // failure at connection time that reads as a bad customer network.
    throw new Error('buildIceServers requires a TURN username and credential');
  }

  return [
    { urls: [`stun:${host}:3478`] },
    {
      urls: [`turn:${host}:3478?transport=udp`, `turn:${host}:3478?transport=tcp`],
      username: input.username,
      credential: input.credential,
    },
  ];
}
