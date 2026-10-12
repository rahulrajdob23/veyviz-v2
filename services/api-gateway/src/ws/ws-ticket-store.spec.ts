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

  it('cannot consume an Analytics ticket as a dashboard ticket', async () => {
    const issued = await issueWsTicket(user(), 'analytics');
    expect(await consumeWsTicket(issued.ticket, 'dashboard')).toBeNull();
  });

  it.each<WsTicketScope>(['alerts', 'dashboard', 'analytics', 'lnpr', 'dashboard-stats', 'forensics'])(
    'retains signed group principals and issuance source IP for %s',
    async (scope) => {
      const issued = await issueWsTicket(
        { ...user(), principalIds: ['user-1', 'group-a'] },
        scope,
        60_000,
        ' 192.0.2.17 ',
      );
      expect(await consumeWsTicket(issued.ticket, scope)).toMatchObject({
        sub: 'user-1',
        principalIds: ['user-1', 'group-a'],
        sourceIp: '192.0.2.17',
        sid: 'sid-1',
        jti: 'session-jti-1',
      });
      expect(await consumeWsTicket(issued.ticket, scope)).toBeNull();
    },
  );

  it('bounds and normalizes signed authority inputs without inventing missing metadata', async () => {
    const issued = await issueWsTicket(
      {
        ...user(),
        principalIds: [
          ' group-a ',
          '',
          '   ',
          'group-a',
          'x'.repeat(129),
          7,
        ] as any,
      },
      SCOPE,
      60_000,
      'x'.repeat(129),
    );
    expect(await consumeWsTicket(issued.ticket, SCOPE)).toMatchObject({
      principalIds: ['group-a'],
      sourceIp: undefined,
    });
    const missing = await issueWsTicket(user(), SCOPE);
    expect(await consumeWsTicket(missing.ticket, SCOPE)).toMatchObject({
      principalIds: [],
      sourceIp: undefined,
    });
  });

  it.each<WsTicketScope>(['alerts', 'analytics', 'forensics'])('rejects %s ticket consumed after its expiry', async (scope) => {
    jest.useFakeTimers();
    try {
      const issued = await issueWsTicket(user(), scope, 5_000);
      jest.setSystemTime(Date.now() + 6_000);
      expect(await consumeWsTicket(issued.ticket, scope)).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});
