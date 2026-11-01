import { ExactCrossingConsumer, validExactConsumerConfig } from './exact-crossing-consumer';
import { ExactCrossingMetrics } from './exact-crossing-metrics';

const config = {
  group: 'veyviz-r1a-exact-run-20260909',
  startId: '0-0',
  readCount: 2,
  blockMs: 10,
  reclaimIdleMs: 1000,
  reclaimCount: 1,
  maxReclaimPages: 1,
  retryBackoffMs: 100,
};
const stream = 'analytics:footfall';

it('reuses durable transport without attributing legacy traffic to the exact-crossing reporter', async () => {
  const commands: string[] = [];
  const redis = { call: jest.fn(async (cmd: string): Promise<unknown> => {
    commands.push(cmd);
    if (cmd === 'XGROUP') return 'OK';
    if (cmd === 'XAUTOCLAIM') return ['0-0', []];
    if (cmd === 'XREADGROUP') return [[stream, [['1000-1', ['meta', '{}']]]]];
    if (cmd === 'XACK') return 1;
    throw new Error('Unexpected command');
  }) };
  const accept = jest.fn(async () => { expect(commands).not.toContain('XACK'); });
  const worker = new ExactCrossingConsumer(redis, stream, 'legacy-worker',
    { ...config, group: 'veyviz-legacy-cutover', startId: '999-9' }, accept, jest.fn(), null);
  expect(await worker.pollOnce()).toBe(true);
  expect(accept).toHaveBeenCalledTimes(1);
  expect(commands.at(-1)).toBe('XACK');
});

describe('ExactCrossingMetrics metadata bounds', () => {
  const fields = (tenant: string, ts: unknown = 9000) => [
    'meta',
    JSON.stringify({ tenant_id: tenant, ts }),
  ];

  it('bounds tenant tracking, exposes anonymous delay spread and reports incomplete coverage', () => {
    const metrics = new ExactCrossingMetrics(
      () => 10000,
      () => 0,
    );
    for (let index = 0; index < 1000; index++)
      metrics.accepted(fields(`private-customer-${index}`), index);
    const result = metrics.snapshot();
    expect(result.tenantDelaySpread).toMatchObject({
      tracked: 32,
      limit: 32,
      minMeanMs: 0,
      maxMeanMs: 31,
    });
    expect(result.counters.untrackedTenantAttempts).toBe(968);
    expect(JSON.stringify(result)).not.toContain('private-customer');
    expect(JSON.stringify(result).length).toBeLessThan(4096);
    metrics.accepted(fields('private-customer-0'), 100);
    expect(metrics.snapshot().tenantDelaySpread.maxMeanMs).toBe(50);
  });

  it('skips ambiguous, malformed and oversized metadata without creating tenant labels or fabricated lag', () => {
    const metrics = new ExactCrossingMetrics(
      () => 10000,
      () => 0,
    );
    for (const value of [
      ['meta', '{'],
      ['meta', 'null'],
      ['meta', '[]'],
      ['meta', 'x'.repeat(65537)],
      [...fields('one'), ...fields('two')],
      ['meta'],
      fields(''),
      fields(' padded '),
      fields('x'.repeat(257)),
      fields('control\u0001'),
      [...fields('one'), ...Array(128).fill('extra')],
    ])
      metrics.accepted(value, 100);
    expect(metrics.snapshot().counters.metadataSkipped).toBe(11);
    expect(metrics.snapshot().tenantDelaySpread.tracked).toBe(0);
    expect(metrics.snapshot().timings.observationLagMs).toMatchObject({
      count: 0,
      meanMs: null,
      maxMs: null,
    });
  });

  it('leaves missing/future device clocks and invalid delivery timestamps unknown', () => {
    const metrics = new ExactCrossingMetrics(
      () => 10000,
      () => 0,
    );
    for (const ts of [undefined, null, '9000', -1, 10001, Number.MAX_SAFE_INTEGER]) {
      metrics.accepted(['meta', JSON.stringify({ tenant_id: 'accepted-tenant', ts })], null);
    }
    for (const id of ['0-0', '10001-0', '999999999999999999999-0']) metrics.delivery(id, false);
    expect(metrics.snapshot().counters).toMatchObject({
      invalidObservationClock: 6,
      invalidDeliveryClock: 3,
    });
    expect(metrics.snapshot().timings.observationLagMs.meanMs).toBeNull();
    expect(metrics.snapshot().timings.deliveryAgeMs.meanMs).toBeNull();
    expect(metrics.snapshot().pressure).toMatchObject({
      lastReadBatchSize: null,
      lastReclaimBatchSize: null,
      reclaimScanRemaining: null,
      totalBacklog: 'not-measured',
    });
  });

  it('uses monotonic duration across wall-clock changes, saturates counters, and returns detached snapshots', () => {
    let wall = 10000,
      monotonic = 1;
    const metrics = new ExactCrossingMetrics(
      () => wall,
      () => monotonic,
    );
    const started = metrics.start();
    wall = 1;
    monotonic = 26;
    metrics.finish('acceptanceBatchMs', started);
    expect(metrics.snapshot().timings.acceptanceBatchMs.meanMs).toBe(25);
    metrics.count('deliveryAttempts', Number.MAX_SAFE_INTEGER);
    metrics.count('deliveryAttempts');
    const result = metrics.snapshot();
    expect(result.saturated).toBe(true);
    expect(result.counters.deliveryAttempts).toBe(Number.MAX_SAFE_INTEGER);
    expect(result.timings.acceptanceBatchMs.meanMs).toBeNull();
    result.counters.deliveryAttempts = 0;
    result.timings.acceptanceBatchMs.totalMs = 0;
    expect(metrics.snapshot().counters.deliveryAttempts).toBe(Number.MAX_SAFE_INTEGER);
    expect(metrics.snapshot().timings.acceptanceBatchMs.totalMs).toBe(25);
  });
});

// Stateful transport double: PEL ownership, idle time, group cursor and ACK outcomes survive workers.
function broker() {
  const entries = new Map<string, string[]>();
  const pending = new Map<string, { consumer: string; claimedAt: number }>();
  let exists = false,
    last = '0-0',
    now = 0,
    failAck = false;
  const call = jest.fn(async (...args: string[]): Promise<unknown> => {
    const command = args[0];
    if (command === 'XGROUP') {
      if (exists) throw new Error('BUSYGROUP');
      exists = true;
      last = args[4];
      return 'OK';
    }
    if (!exists) throw new Error('NOGROUP');
    if (command === 'XPENDING') {
      if (args.length > 3) {
        const id = args[3];
        const row = pending.get(id);
        return row ? [[id, row.consumer, now - row.claimedAt, 1]] : [];
      }
      const ids = [...pending.keys()];
      return [ids.length, ids[0] ?? null, ids[ids.length - 1] ?? null, []];
    }
    if (command === 'XACK') {
      if (failAck) {
        failAck = false;
        throw new Error('ack connection lost');
      }
      return Number(pending.delete(args[3]));
    }
    if (command === 'XREADGROUP') {
      const found = [...entries].filter(([id]) => id > last).slice(0, Number(args[5]));
      found.forEach(([id]) => {
        last = id;
        pending.set(id, { consumer: args[3], claimedAt: now });
      });
      return found.length ? [[stream, found]] : null;
    }
    if (command === 'XAUTOCLAIM') {
      const ids = [...pending.keys()].filter((id) => id >= args[5]);
      const scanned = ids.slice(0, Number(args[7]));
      const claimed = scanned.filter((id) => now - pending.get(id)!.claimedAt >= Number(args[4]));
      claimed.forEach((id) => pending.set(id, { consumer: args[3], claimedAt: now }));
      return [
        ids.length > scanned.length ? ids[scanned.length] : '0-0',
        claimed.map((id) => [id, entries.get(id)]),
      ];
    }
    throw new Error('Unexpected command');
  });
  return {
    entries,
    pending,
    call,
    advance: (ms: number) => {
      now += ms;
    },
    failNextAck: () => {
      failAck = true;
    },
    loseGroup: () => {
      exists = false;
      pending.clear();
    },
  };
}

describe('ExactCrossingConsumer durable recovery', () => {
  it('consumes a missing middle observation after a provisional later receipt', async () => {
    const redis = broker();
    for (const sequence of [1, 3, 2])
      redis.entries.set(`1000-${sequence === 1 ? 1 : sequence === 3 ? 2 : 3}`,
        ['sequence', String(sequence)]);
    const durable = new Set<number>();
    const accept = jest.fn(async (fields: string[]) => { durable.add(Number(fields[1])); });
    const worker = new ExactCrossingConsumer(redis, stream, 'worker',
      { ...config, readCount: 1 }, accept, jest.fn());
    expect(await worker.pollOnce()).toBe(true);
    expect(await worker.pollOnce()).toBe(true);
    expect([...durable].sort()).toEqual([1, 3]);
    expect(await worker.pollOnce()).toBe(true);
    expect([...durable].sort()).toEqual([1, 2, 3]);
    expect(redis.pending.size).toBe(0);
    expect(redis.call.mock.calls.filter(([command]) => command === 'XREADGROUP'))
      .toHaveLength(3);
  });
  it('measures actual callback duration and delivery/observation age without exposing accepted tenant or payload', async () => {
    let wall = 10000,
      monotonic = 0;
    const metrics = new ExactCrossingMetrics(
      () => wall,
      () => monotonic,
    );
    const redis = broker();
    redis.entries.set('9500-1', [
      'meta',
      JSON.stringify({
        tenant_id: 'private-tenant',
        ts: 9000,
        camera_id: 'private-camera',
        token: 'Bearer private-token',
      }),
    ]);
    const worker = new ExactCrossingConsumer(
      redis,
      stream,
      'worker',
      config,
      async () => {
        wall += 20;
        monotonic += 17;
      },
      jest.fn(),
      metrics,
    );
    await expect(worker.pollOnce()).resolves.toBe(true);
    const result = metrics.snapshot();
    expect(result.counters).toMatchObject({
      deliveryAttempts: 1,
      acceptedDeliveryAttempts: 1,
      acceptanceFailures: 0,
      acknowledgementAttempts: 1,
      acknowledgementsSucceeded: 1,
      reclaimCalls: 1,
    });
    expect(result.timings.deliveryAgeMs).toMatchObject({ count: 1, meanMs: 500, maxMs: 500 });
    expect(result.timings.observationLagMs).toMatchObject({ count: 1, meanMs: 1020 });
    expect(result.timings.acceptanceBatchMs).toMatchObject({ count: 1, meanMs: 17 });
    expect(result.timings.pollAttemptMs).toMatchObject({ count: 1, meanMs: 17 });
    expect(result.lastSuccessfulPollAt).toBe(10020);
    expect(result.timingScope).toContain('redis-stream-id-vs-analytics-wall-clock');
    expect(result.timingScope).toContain('accepted-source-ts-vs-analytics-wall-clock');
    expect(result.timingScope).toContain('poll:attempt-including-failures');
    expect(result.pressure).toMatchObject({ lastReadBatchSize: 1, totalBacklog: 'not-measured' });
    expect(result.tenantDelaySpread).toMatchObject({ tracked: 1, minMeanMs: 500, maxMeanMs: 500 });
    expect(JSON.stringify(result)).not.toMatch(
      /private-tenant|private-camera|private-token|Bearer/,
    );
  });

  it('counts failure and reclaimed retries without attributing a rejected forged tenant', async () => {
    const metrics = new ExactCrossingMetrics(
      () => 10000,
      () => 0,
    );
    const redis = broker();
    redis.entries.set('9000-1', ['meta', JSON.stringify({ tenant_id: 'forged-tenant', ts: 8000 })]);
    const accept = jest
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('private'), { code: 'invalid_item' }))
      .mockResolvedValue(undefined);
    const worker = new ExactCrossingConsumer(
      redis,
      stream,
      'worker',
      config,
      accept,
      jest.fn(),
      metrics,
    );
    await expect(worker.pollOnce()).resolves.toBe(false);
    expect(metrics.snapshot().counters).toMatchObject({
      deliveryAttempts: 1,
      acceptanceFailures: 1,
      acceptedDeliveryAttempts: 0,
      acknowledgementAttempts: 0,
    });
    expect(metrics.snapshot().tenantDelaySpread.tracked).toBe(0);
    redis.advance(1000);
    await expect(worker.pollOnce()).resolves.toBe(true);
    expect(metrics.snapshot().counters).toMatchObject({
      deliveryAttempts: 2,
      reclaimedDeliveryAttempts: 1,
      acceptanceFailures: 1,
      acceptedDeliveryAttempts: 1,
      acknowledgementsSucceeded: 1,
    });
    expect(metrics.snapshot().pressure.lastReclaimBatchSize).toBe(1);
  });

  it.each(['XGROUP', 'XAUTOCLAIM', 'XREADGROUP'])(
    'records %s failure without swallowing transport rejection',
    async (command) => {
      const metrics = new ExactCrossingMetrics(
        () => 10000,
        () => 0,
      );
      const redis = {
        call: jest.fn(async (name: string) => {
          if (name === command) throw new Error(`NOPERM ${command}`);
          return name === 'XGROUP' ? 'OK' : ['0-0', []];
        }),
      };
      const worker = new ExactCrossingConsumer(
        redis,
        stream,
        'worker',
        config,
        jest.fn(),
        jest.fn(),
        metrics,
      );
      await expect(worker.pollOnce()).rejects.toThrow(`NOPERM ${command}`);
      expect(metrics.snapshot().counters).toMatchObject({
        pollAttempts: 1,
        pollFailures: 1,
        groupFailures: command === 'XGROUP' ? 1 : 0,
        acceptedDeliveryAttempts: 0,
      });
      expect(metrics.snapshot().lastSuccessfulPollAt).toBeNull();
      expect(metrics.snapshot().timings.pollAttemptMs).toMatchObject({ count: 1, meanMs: 0 });
    },
  );

  it('rejects an invalid XACK reply without claiming an acknowledgement succeeded', async () => {
    const metrics = new ExactCrossingMetrics(
      () => 10000,
      () => 0,
    );
    let read = false;
    const redis = {
      call: jest.fn(async (name: string): Promise<unknown> => {
        if (name === 'XGROUP') return 'OK';
        if (name === 'XAUTOCLAIM') return ['0-0', []];
        if (name === 'XREADGROUP') {
          if (read) return null;
          read = true;
          return [[stream, [['9000-1', ['meta', 'message']]]]];
        }
        if (name === 'XACK') return 2;
        throw new Error('unexpected command');
      }),
    };
    const failed = jest.fn();
    const worker = new ExactCrossingConsumer(
      redis,
      stream,
      'worker',
      config,
      jest.fn(),
      failed,
      metrics,
    );

    await expect(worker.pollOnce()).resolves.toBe(false);
    expect(failed).toHaveBeenCalledWith('9000-1', 'ack_unavailable');
    expect(metrics.snapshot().counters).toMatchObject({
      acknowledgementAttempts: 1,
      acknowledgementFailures: 1,
      acknowledgementsSucceeded: 0,
      acknowledgementsAlreadyAbsent: 0,
    });
    expect(metrics.snapshot().lastSuccessfulPollAt).toBeNull();
  });

  it('does not report a successful poll when stopped during a blocking read', async () => {
    const metrics = new ExactCrossingMetrics(
      () => 10000,
      () => 0,
    );
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let readStarted!: () => void;
    const readStartedPromise = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    const redis = {
      call: jest.fn(async (name: string): Promise<unknown> => {
        if (name === 'XGROUP') return 'OK';
        if (name === 'XAUTOCLAIM') return ['0-0', []];
        if (name === 'XREADGROUP') {
          readStarted();
          await held;
          return null;
        }
        throw new Error('unexpected command');
      }),
    };
    const worker = new ExactCrossingConsumer(
      redis,
      stream,
      'worker',
      config,
      jest.fn(),
      jest.fn(),
      metrics,
    );

    const running = worker.pollOnce();
    await readStartedPromise;
    worker.stop();
    release();

    await expect(running).resolves.toBe(false);
    expect(metrics.snapshot().lastSuccessfulPollAt).toBeNull();
    expect(metrics.snapshot().timings.pollAttemptMs.count).toBe(1);
  });

  it('reports bounded reclaim exhaustion and missing retained payloads without pretending to know total backlog', async () => {
    const metrics = new ExactCrossingMetrics(
      () => 10000,
      () => 0,
    );
    const redis = {
      call: jest.fn(async (name: string) =>
        name === 'XGROUP' ? 'OK' : name === 'XAUTOCLAIM' ? ['9000-2', [], ['9000-1']] : null,
      ),
    };
    const worker = new ExactCrossingConsumer(
      redis,
      stream,
      'worker',
      config,
      jest.fn(),
      jest.fn(),
      metrics,
    );
    await expect(worker.pollOnce()).resolves.toBe(false);
    expect(metrics.snapshot().counters).toMatchObject({
      reclaimCalls: 1,
      reclaimPageLimitHits: 1,
      retainedPayloadsMissing: 1,
      deliveryAttempts: 0,
    });
    expect(metrics.snapshot().pressure).toMatchObject({
      reclaimScanRemaining: true,
      totalBacklog: 'not-measured',
    });
  });

  it('requires explicit numeric cutover and bounded work, never an implicit live tail', () => {
    expect(validExactConsumerConfig(config)).toBe(true);
    for (const change of [
      { startId: '$' },
      { startId: '' },
      { readCount: 0 },
      { reclaimCount: 1001 },
      { maxReclaimPages: 11 },
      { blockMs: 5001 },
      { retryBackoffMs: 60001 },
      { startId: undefined },
      { group: undefined },
      { group: 'veyviz-r1a-exact-UPPER' },
      { group: 'shared-old-group' },
      { group: `veyviz-r1a-exact-${'x'.repeat(97)}` },
    ])
      expect(validExactConsumerConfig({ ...config, ...change })).toBe(false);
  });

  it('uses a distinct deterministic group for each fixture run and reuses it only for restart', async () => {
    const groups = new Set<string>();
    const redis = {
      call: jest.fn(async (...args: string[]) => {
        if (args[0] !== 'XGROUP') throw new Error('unexpected command');
        const group = args[3];
        if (groups.has(group)) throw new Error('BUSYGROUP Consumer Group name already exists');
        groups.add(group);
        return 'OK';
      }),
    };
    const firstRun = { ...config, group: 'veyviz-r1a-exact-run-a', startId: '1000-1' };
    const secondRun = { ...config, group: 'veyviz-r1a-exact-run-b', startId: '2000-1' };
    await new ExactCrossingConsumer(
      redis,
      stream,
      'first-process',
      firstRun,
      jest.fn(),
      jest.fn(),
    ).initialize();
    await new ExactCrossingConsumer(
      redis,
      stream,
      'restarted-process',
      firstRun,
      jest.fn(),
      jest.fn(),
    ).initialize();
    await new ExactCrossingConsumer(
      redis,
      stream,
      'next-run',
      secondRun,
      jest.fn(),
      jest.fn(),
    ).initialize();
    expect(redis.call.mock.calls).toEqual([
      ['XGROUP', 'CREATE', stream, firstRun.group, firstRun.startId, 'MKSTREAM'],
      ['XGROUP', 'CREATE', stream, firstRun.group, firstRun.startId, 'MKSTREAM'],
      ['XGROUP', 'CREATE', stream, secondRun.group, secondRun.startId, 'MKSTREAM'],
    ]);
    expect(groups).toEqual(new Set([firstRun.group, secondRun.group]));
  });

  it('acknowledges ignored shared-stream traffic without counting it as exact acceptance', async () => {
    const redis = broker();
    redis.entries.set('1000-1', [
      'meta',
      JSON.stringify({ tenant_id: 'unrelated-tenant', ts: 9000 }),
    ]);
    const metrics = new ExactCrossingMetrics(
      () => 10000,
      () => 0,
    );
    const accept = jest.fn().mockResolvedValue('ignored');
    const worker = new ExactCrossingConsumer(
      redis,
      stream,
      'worker',
      config,
      accept,
      jest.fn(),
      metrics,
    );
    await expect(worker.pollOnce()).resolves.toBe(true);
    expect(redis.pending.size).toBe(0);
    expect(metrics.snapshot().counters).toMatchObject({
      deliveryAttempts: 1,
      acceptedDeliveryAttempts: 0,
      acceptanceFailures: 0,
      acknowledgementsSucceeded: 1,
    });
    expect(metrics.snapshot().tenantDelaySpread.tracked).toBe(0);
  });

  it('reports an ACK transport failure even when other commands succeed, preserving the pending delivery', async () => {
    const redis = broker();
    redis.entries.set('1000-1', ['meta', 'message']);
    redis.failNextAck();
    const failed = jest.fn();
    const metrics = new ExactCrossingMetrics();
    const worker = new ExactCrossingConsumer(
      redis,
      stream,
      'worker',
      config,
      jest.fn(),
      failed,
      metrics,
    );
    await expect(worker.pollOnce()).resolves.toBe(false);
    expect(failed).toHaveBeenCalledWith('1000-1', 'ack_unavailable');
    expect(redis.pending.size).toBe(1);
    // An idle read cannot prove that ACK permission/connectivity recovered.
    await expect(worker.pollOnce()).resolves.toBe(false);
    redis.advance(1000);
    await expect(worker.pollOnce()).resolves.toBe(true);
    expect(redis.pending.size).toBe(0);
    expect(metrics.snapshot().counters).toMatchObject({
      acceptedDeliveryAttempts: 2,
      acknowledgementAttempts: 2,
      acknowledgementFailures: 1,
      acknowledgementsSucceeded: 1,
      reclaimedDeliveryAttempts: 1,
    });
  });

  it('stops admitting new deliveries until a failed durable acceptance is recovered from pending', async () => {
    const redis = broker();
    redis.entries.set('1000-1', ['meta', 'first']);
    redis.entries.set('1000-2', ['meta', 'second']);
    const accept = jest.fn().mockRejectedValueOnce(new Error('owner unavailable'));
    const worker = new ExactCrossingConsumer(
      redis,
      stream,
      'worker',
      { ...config, readCount: 1 },
      accept,
      jest.fn(),
    );

    await expect(worker.pollOnce()).resolves.toBe(false);
    expect(accept.mock.calls.map((call) => call[1])).toEqual(['1000-1']);
    expect(redis.pending.size).toBe(1);

    // The failed delivery is not old enough to reclaim yet. A further poll must not pull
    // 1000-2 and grow the pending list while the durable owner is unavailable.
    await expect(worker.pollOnce()).resolves.toBe(false);
    expect(accept.mock.calls.map((call) => call[1])).toEqual(['1000-1']);
    expect(redis.call.mock.calls.filter(([cmd]) => cmd === 'XREADGROUP')).toHaveLength(1);
    expect(redis.pending.size).toBe(1);

    redis.advance(1000);
    await expect(worker.pollOnce()).resolves.toBe(true);
    expect(accept.mock.calls.map((call) => call[1])).toEqual(['1000-1', '1000-1']);
    expect(redis.pending.size).toBe(0);

    await expect(worker.pollOnce()).resolves.toBe(true);
    expect(accept.mock.calls.map((call) => call[1])).toEqual(['1000-1', '1000-1', '1000-2']);
  });

  it('clears failed-delivery back-pressure after another worker durably ACKs the pending item', async () => {
    const redis = broker();
    redis.entries.set('1000-1', ['meta', 'first']);
    const firstWorker = new ExactCrossingConsumer(
      redis,
      stream,
      'worker-a',
      config,
      jest.fn().mockRejectedValue(new Error('owner unavailable')),
      jest.fn(),
    );

    await expect(firstWorker.pollOnce()).resolves.toBe(false);
    expect(redis.pending.size).toBe(1);

    redis.advance(1000);
    const recoveringWorker = new ExactCrossingConsumer(
      redis,
      stream,
      'worker-b',
      config,
      jest.fn().mockResolvedValue(undefined),
      jest.fn(),
    );
    await expect(recoveringWorker.pollOnce()).resolves.toBe(true);
    expect(redis.pending.size).toBe(0);

    // worker-a did not perform the ACK. It observes the shared PEL is empty and recovers
    // readiness instead of remaining blocked on process-local memory forever.
    await expect(firstWorker.pollOnce()).resolves.toBe(true);
    expect(redis.call.mock.calls.some(([cmd]) => cmd === 'XPENDING')).toBe(true);
  });

  it('clears only its recovered delivery even when another worker still owns unrelated pending work', async () => {
    const redis = broker();
    redis.entries.set('1000-1', ['meta', 'first']);
    redis.entries.set('1000-2', ['meta', 'unrelated']);
    const firstWorker = new ExactCrossingConsumer(
      redis,
      stream,
      'worker-a',
      { ...config, readCount: 1 },
      jest.fn().mockRejectedValue(new Error('owner unavailable')),
      jest.fn(),
    );
    await firstWorker.pollOnce();

    redis.pending.delete('1000-1');
    redis.pending.set('1000-2', { consumer: 'worker-b', claimedAt: 0 });
    await expect(firstWorker.pollOnce()).resolves.toBe(true);
    expect(redis.pending.has('1000-2')).toBe(true);
    expect(redis.call).toHaveBeenCalledWith(
      'XPENDING',
      stream,
      config.group,
      '1000-1',
      '1000-1',
      '1',
    );
  });

  it('leaves a permanent validation failure pending and visible, then reclaims it after backoff eligibility', async () => {
    const redis = broker();
    redis.entries.set('1000-1', ['meta', 'invalid']);
    const accept = jest
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error(), { code: 'invalid_item' }))
      .mockResolvedValue(undefined);
    const failed = jest.fn();
    const worker = new ExactCrossingConsumer(redis, stream, 'worker-a', config, accept, failed);
    await worker.pollOnce();
    expect(redis.pending.size).toBe(1);
    expect(failed).toHaveBeenCalledWith('1000-1', 'invalid_item');
    expect(redis.call.mock.calls.filter(([cmd]) => cmd === 'XACK')).toHaveLength(0);
    await worker.pollOnce();
    expect(accept).toHaveBeenCalledTimes(1);
    redis.advance(1000);
    await worker.pollOnce();
    expect(accept).toHaveBeenCalledTimes(2);
    expect(redis.pending.size).toBe(0);
  });

  it.each(['after-write', 'before-ack'] as const)(
    'replays after restart when failure occurs %s',
    async (failure) => {
      const redis = broker();
      redis.entries.set('1000-1', ['meta', 'message']);
      const durable = new Set<string>();
      let first = true;
      const accept = jest.fn(async (_fields: string[], id: string) => {
        durable.add(id);
        if (first && failure === 'after-write') {
          first = false;
          throw new Error('lost commit response');
        }
      });
      if (failure === 'before-ack') redis.failNextAck();
      const failed = jest.fn();
      await new ExactCrossingConsumer(
        redis,
        stream,
        'old-process',
        config,
        accept,
        failed,
      ).pollOnce();
      expect(durable.size).toBe(1);
      expect(redis.pending.size).toBe(1);
      redis.advance(1000);
      await new ExactCrossingConsumer(
        redis,
        stream,
        'new-process',
        config,
        accept,
        failed,
      ).pollOnce();
      expect(durable.size).toBe(1);
      expect(redis.pending.size).toBe(0);
      expect(accept).toHaveBeenCalledTimes(2);
      expect(redis.call).toHaveBeenCalledWith(
        'XGROUP',
        'CREATE',
        stream,
        config.group,
        '0-0',
        'MKSTREAM',
      );
    },
  );

  it('does not let stale successful claims corrupt acceptance when another worker reclaims and ACKs', async () => {
    const redis = broker();
    const metrics = new ExactCrossingMetrics();
    redis.entries.set('1000-1', ['meta', 'message']);
    const durable = new Set<string>();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    const first = new ExactCrossingConsumer(
      redis,
      stream,
      'slow',
      config,
      async (_fields, id) => {
        durable.add(id);
        started();
        await held;
      },
      jest.fn(),
      metrics,
    );
    const running = first.pollOnce();
    await startedPromise;
    redis.advance(1000);
    await new ExactCrossingConsumer(
      redis,
      stream,
      'reclaimer',
      config,
      async (_fields, id) => {
        durable.add(id);
      },
      jest.fn(),
      metrics,
    ).pollOnce();
    release();
    await running;
    expect(durable.size).toBe(1);
    expect(redis.pending.size).toBe(0);
    expect(metrics.snapshot().counters).toMatchObject({
      acknowledgementAttempts: 2,
      acknowledgementFailures: 0,
      acknowledgementsSucceeded: 1,
      acknowledgementsAlreadyAbsent: 1,
    });
  });

  it('stops between durable acceptance and ACK without losing the pending delivery', async () => {
    const redis = broker();
    redis.entries.set('1000-1', ['meta', 'message']);
    const worker = new ExactCrossingConsumer(
      redis,
      stream,
      'stopping',
      config,
      async () => {
        worker.stop();
      },
      jest.fn(),
    );
    await worker.pollOnce();
    expect(redis.pending.size).toBe(1);
    expect(redis.call.mock.calls.filter(([cmd]) => cmd === 'XACK')).toHaveLength(0);
  });

  it('advances its bounded reclaim cursor so permanent failures do not starve a pending tail', async () => {
    const redis = broker();
    for (const id of ['1000-1', '1000-2']) redis.entries.set(id, ['meta', id]);
    const accept = jest.fn().mockRejectedValue(new Error('invalid'));
    const worker = new ExactCrossingConsumer(redis, stream, 'worker', config, accept, jest.fn());
    await worker.pollOnce();
    redis.advance(1000);
    await worker.pollOnce();
    await worker.pollOnce();
    expect(accept.mock.calls.map((call) => call[1])).toEqual([
      '1000-1',
      '1000-2',
      '1000-1',
      '1000-2',
    ]);
    expect(redis.pending.size).toBe(2);
  });

  it('recreates a lost group from the explicit cutover and replays retained messages', async () => {
    const redis = broker();
    redis.entries.set('1000-1', ['meta', 'message']);
    const durable = new Set<string>();
    const accept = jest.fn(async (_fields, id) => {
      durable.add(id);
    });
    const worker = new ExactCrossingConsumer(redis, stream, 'worker', config, accept, jest.fn());
    await worker.pollOnce();
    redis.loseGroup();
    await expect(worker.pollOnce()).rejects.toThrow('NOGROUP');
    await worker.pollOnce();
    expect(durable.size).toBe(1);
    expect(accept).toHaveBeenCalledTimes(2);
    expect(redis.call.mock.calls.some(([cmd]) => ['XTRIM', 'DEL', 'XDEL'].includes(cmd))).toBe(
      false,
    );
  });

  it('reports externally missing retained payloads instead of treating them as quiet traffic', async () => {
    const failed = jest.fn();
    const redis = {
      call: jest
        .fn()
        .mockResolvedValueOnce('OK')
        .mockResolvedValueOnce(['0-0', [], ['1000-1']])
        .mockResolvedValueOnce(null),
    };
    await new ExactCrossingConsumer(redis, stream, 'worker', config, jest.fn(), failed).pollOnce();
    expect(failed).toHaveBeenCalledWith('1000-1', 'retained_message_missing');
  });
});
