import { createHmac } from 'node:crypto';
import { HistoricalTransportError, type HistoricalIceServer, type HistoricalTransportRequest } from './historical-transport.js';

/** Historical transport never discloses static TURN passwords or invents an external STUN fallback. */
export function historicalIceServers(request: HistoricalTransportRequest, options: { stuns: string[]; turns: string[]; turnSecret?: string }, now = Date.now()): HistoricalIceServer[] {
  const valid = (url: string, kind: 'stun' | 'turn') => {
    const match = new RegExp(`^${kind}s?:[A-Za-z0-9.-]+(?::([0-9]{1,5}))?(?:\\?transport=(?:udp|tcp))?$`).exec(url);
    return Boolean(match && (!match[1] || Number(match[1]) > 0 && Number(match[1]) <= 65535));
  };
  if (request.route === 'direct') {
    if (!options.stuns.every(url => valid(url, 'stun'))) throw new HistoricalTransportError(503, 'historical_ice_unavailable');
    return options.stuns.length ? [{ urls: options.stuns }] : [];
  }
  if (!options.turnSecret || !options.turns.length || !options.turns.every(url => valid(url, 'turn')))
    throw new HistoricalTransportError(503, 'historical_turn_unavailable');
  const expires = Math.floor(Math.min(now + 30_000, request.command.expiresAt, request.command.leaseExpiresAt) / 1000);
  if (expires <= Math.floor(now / 1000)) throw new HistoricalTransportError(403, 'historical_grant_expired');
  const username = `${expires}:historical:${request.command.sessionId}`;
  return [{ urls: options.turns, username, credential: createHmac('sha1', options.turnSecret).update(username).digest('base64') }];
}
