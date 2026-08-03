const redisInstances: FakeRedis[] = [];

class FakeRedis {
  status = 'wait';
  readonly handlers = new Map<string, ((value?: unknown) => void)[]>();
  readonly xread = jest.fn();
  connect = jest.fn(async () => {
    this.status = 'ready';
  });

  constructor() {
    redisInstances.push(this);
  }

  on(event: string, handler: (value?: unknown) => void) {
    const existing = this.handlers.get(event) ?? [];
    existing.push(handler);
    this.handlers.set(event, existing);
    return this;
  }

  emit(event: string, value?: unknown) {
    for (const handler of this.handlers.get(event) ?? []) handler(value);
  }

  disconnect() {
    this.status = 'end';
  }
}

jest.mock('ioredis', () => ({
  __esModule: true,
  default: jest.fn(() => new FakeRedis()),
}));

import {
  IamAuthorizationRevocationSubscriber,
  iamAuthorizationRevocationStreamHealthy,
} from './iam-authorization-revocation-subscriber.service';

function permissionsStub() {
  return {
    setAuthorizationRevocationStreamHealthy: jest.fn(),
    applySignedAuthorizationRevocation: jest.fn().mockReturnValue(true),
  };
}

/** Stands in for a real BLOCK-ing XREAD so the consumer loop does not spin. */
function blockingEmpty() {
  return new Promise((resolve) => setTimeout(() => resolve(null), 20));
}

async function waitFor(predicate: () => boolean, timeoutMs = 6_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('condition not met before timeout');
}

describe('IamAuthorizationRevocationSubscriber', () => {
  const originalEnv = { ...process.env };
  let subscriber: IamAuthorizationRevocationSubscriber | undefined;

  beforeEach(() => {
    redisInstances.length = 0;
    process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED = 'true';
    process.env.IAM_AUTHORIZATION_REVOCATION_REDIS_URL = 'redis://stub:6379';
    delete process.env.IAM_AUTHORIZATION_REVOCATION_REDIS_URL_FILE;
    delete process.env.REDIS_URL_FILE;
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    await subscriber?.onModuleDestroy();
    subscriber = undefined;
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it('keeps consuming the revocation stream after a read failure instead of dying while health reports pass', async () => {
    const permissions = permissionsStub();
    subscriber = new IamAuthorizationRevocationSubscriber(permissions as never);
    subscriber.onModuleInit();

    const redis = redisInstances[0];
    expect(redis).toBeDefined();

    // First read blows up the way a Redis blip does. Before the fix this ended
    // the consumer permanently while ioredis reconnected and the 'ready'
    // handler re-advertised the stream as healthy.
    redis.xread
      .mockRejectedValueOnce(new Error('Connection is closed.'))
      .mockImplementation(blockingEmpty);

    await waitFor(() => redis.xread.mock.calls.length >= 2);

    expect(
      permissions.setAuthorizationRevocationStreamHealthy,
    ).toHaveBeenCalledWith(false);
    expect(redis.xread.mock.calls.length).toBeGreaterThan(1);
  }, 15_000);

  it('reports the stream unhealthy once the consumer has stopped, even if the connection later goes ready', async () => {
    const permissions = permissionsStub();
    subscriber = new IamAuthorizationRevocationSubscriber(permissions as never);
    subscriber.onModuleInit();

    const redis = redisInstances[0];
    redis.xread.mockImplementation(blockingEmpty);
    await waitFor(() => redis.xread.mock.calls.length >= 1);

    await subscriber.onModuleDestroy();
    subscriber = undefined;
    await waitFor(() => iamAuthorizationRevocationStreamHealthy() === false);

    expect(iamAuthorizationRevocationStreamHealthy()).toBe(false);
  }, 15_000);
});
