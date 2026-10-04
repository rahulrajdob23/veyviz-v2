const redisInstances: FakeRedis[] = [];
let connectBehaviour: (() => Promise<void>)[] = [];

class FakeRedis {
  status = 'wait';
  readonly store = new Map<string, string>();
  readonly connect = jest.fn(async () => {
    const next = connectBehaviour.shift();
    if (next) await next();
    this.status = 'ready';
  });

  constructor() {
    redisInstances.push(this);
  }

  on() {
    return this;
  }

  async set(key: string, value: string, _px: string, _ttl: number, nx: string) {
    if (nx === 'NX' && this.store.has(key)) return null;
    this.store.set(key, value);
    return 'OK';
  }
}

jest.mock('ioredis', () => ({
  __esModule: true,
  default: jest.fn(() => new FakeRedis()),
}));

process.env.WS_TICKET_SECRET = 'x'.repeat(48);
process.env.WS_TICKET_REDIS_URL = 'redis://stub:6379';

import {
  consumeWsTicket,
  issueWsTicket,
  type WsTicketScope,
} from './ws-ticket-store';
import type { RequestUser } from '../auth/types';

const SCOPE: WsTicketScope = 'alerts';

function user(): RequestUser {
  return {
    sub: 'user-1',
    tenantId: 'tenant-a',
    roles: ['viewer'],
    permissions: [],
    sid: 'sid-1',
    jti: 'session-jti-1',
    raw: {},
  } as unknown as RequestUser;
}

describe('ws ticket replay guard', () => {
  beforeEach(() => {
    redisInstances.length = 0;
    connectBehaviour = [];
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('retries Redis after a connect failure instead of rejecting every later ticket for the life of the pod', async () => {
    // One blip. The old code latched `ticketRedisInitFailed` here and every
    // websocket ticket issued afterwards was silently refused until restart.
    connectBehaviour = [
      async () => {
        throw new Error('ECONNREFUSED');
      },
    ];

    const first = await issueWsTicket(user(), SCOPE);
    expect(await consumeWsTicket(first.ticket, SCOPE)).toBeNull();

    const second = await issueWsTicket(user(), SCOPE);
    const accepted = await consumeWsTicket(second.ticket, SCOPE);

    expect(accepted).not.toBeNull();
    expect(accepted?.tenantId).toBe('tenant-a');
  });

  it('still rejects a replayed ticket', async () => {
    const issued = await issueWsTicket(user(), SCOPE);
    expect(await consumeWsTicket(issued.ticket, SCOPE)).not.toBeNull();
    expect(await consumeWsTicket(issued.ticket, SCOPE)).toBeNull();
  });
});
