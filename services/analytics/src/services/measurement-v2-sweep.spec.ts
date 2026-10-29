import { MeasurementV2Service } from './measurement-v2.service';
import { Types } from 'mongoose';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

function setup(count = 105) {
  const rows = Array.from({ length: count }, (_, index) => ({ _id: index + 1 }));
  const find = jest.fn((filter: { _id?: { $gt: number } }) => {
    const query = {
      select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn(async () => rows.filter(row => row._id > (filter._id?.$gt ?? 0)).slice(0, 100)),
    };
    return query;
  });
  const findOne = jest.fn(() => ({ session: () => ({ lean: async () => null }) }));
  const session = { withTransaction: jest.fn(async (action: () => Promise<void>) => action()),
    endSession: jest.fn(async () => undefined) };
  const startSession = jest.fn(async () => session);
  const service = new MeasurementV2Service({ model: () => ({ find, findOne }), startSession } as never);
  return { service, find, findOne, startSession, session };
}

describe('bounded Measurement V2 episode sweep', () => {
  it('scans stable batches of 100, continues fairly and wraps after the last page', async () => {
    const s = setup();
    await s.service.sweepEpisodes();
    expect(s.startSession).toHaveBeenCalledTimes(100);
    await s.service.sweepEpisodes();
    expect(s.startSession).toHaveBeenCalledTimes(105);
    expect(s.find).toHaveBeenNthCalledWith(2, { active: true, _id: { $gt: 100 } });
    await s.service.sweepEpisodes();
    expect(s.find).toHaveBeenNthCalledWith(3, { active: true });
    expect(s.find.mock.results[0].value.select).toHaveBeenCalledWith({ _id: 1 });
    expect(s.find.mock.results[0].value.limit).toHaveBeenCalledWith(100);
  });

  it('does not overlap a slow local sweep', async () => {
    const s = setup(1), gate = deferred();
    s.session.withTransaction.mockImplementation(async action => { await gate.promise; await action(); });
    const first = s.service.sweepEpisodes();
    await Promise.resolve(); await Promise.resolve();
    const second = s.service.sweepEpisodes();
    gate.resolve(); await Promise.all([first, second]);
    expect(s.find).toHaveBeenCalledTimes(1);
    expect(s.startSession).toHaveBeenCalledTimes(1);
  });

  it('stops before starting another transaction when distributed ownership is lost', async () => {
    const s = setup(3);
    const owner = jest.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    await s.service.sweepEpisodes(Date.now(), owner);
    expect(s.startSession).toHaveBeenCalledTimes(1);
    await s.service.sweepEpisodes();
    expect(s.find).toHaveBeenLastCalledWith({ active: true, _id: { $gt: 1 } });
    expect(s.startSession).toHaveBeenCalledTimes(3);
  });

  it('retries the same episode after transaction failure and releases local ownership', async () => {
    const s = setup(2);
    s.session.withTransaction.mockRejectedValueOnce(new Error('interruption'));
    await expect(s.service.sweepEpisodes()).rejects.toThrow('interruption');
    await s.service.sweepEpisodes();
    expect(s.find).toHaveBeenNthCalledWith(2, { active: true });
    expect(s.session.endSession).toHaveBeenCalledTimes(3);
  });

  it('allows only one scheduled owner across replicas and releases the token after work', async () => {
    let token: string | null = null;
    const redis = {
      get: jest.fn(async () => null),
      set: jest.fn(async (_key: string, next: string) => { if (token) return null; token = next; return 'OK'; }),
      eval: jest.fn(async (script: string, keys: number, _key: string, ...args: string[]) => {
        const owner = args[keys - 1];
        if (token !== owner) return 0;
        if (keys === 1 && script.includes("'DEL'")) token = null;
        return 1;
      }),
    };
    const first = setup(0).service, second = setup(0).service, gate = deferred();
    Object.assign(first, { sweepRedis: redis }); Object.assign(second, { sweepRedis: redis });
    const firstSweep = jest.spyOn(first, 'sweepEpisodes').mockImplementation(async () => gate.promise);
    const secondSweep = jest.spyOn(second, 'sweepEpisodes');
    const scheduled = (service: MeasurementV2Service) =>
      (service as unknown as { runScheduledSweep(): Promise<void> }).runScheduledSweep();
    const running = scheduled(first);
    await Promise.resolve(); await Promise.resolve();
    await scheduled(second);
    expect(firstSweep).toHaveBeenCalledTimes(1); expect(secondSweep).not.toHaveBeenCalled();
    gate.resolve(); await running;
    await scheduled(second);
    expect(secondSweep).toHaveBeenCalledTimes(1); expect(token).toBeNull();
    expect(second.episodeSweepHealth().lastCompletedAt).not.toBeNull();
  });

  it('resumes the shared cursor after owner replacement and retries after Redis interruption', async () => {
    const cursor = new Types.ObjectId().toHexString();
    let saved: string | null = null;
    const redis = {
      set: jest.fn(async () => 'OK'),
      get: jest.fn(async () => saved),
      eval: jest.fn(async (_script: string, keys: number, ...args: string[]) => {
        if (keys === 2) saved = args[3] || null;
        return 1;
      }),
    };
    const first = setup(0).service;
    Object.assign(first, { sweepRedis: redis });
    jest.spyOn(first, 'sweepEpisodes').mockImplementation(async () => {
      Object.assign(first, { sweepCursor: new Types.ObjectId(cursor) });
    });
    const scheduled = (service: MeasurementV2Service) =>
      (service as unknown as { runScheduledSweep(): Promise<void> }).runScheduledSweep();
    await scheduled(first); expect(saved).toBe(cursor);
    const restarted = setup(0).service;
    Object.assign(restarted, { sweepRedis: redis });
    const resumed = jest.spyOn(restarted, 'sweepEpisodes').mockImplementation(async () => {
      expect(String((restarted as unknown as { sweepCursor: unknown }).sweepCursor)).toBe(cursor);
    });
    redis.get.mockRejectedValueOnce(new Error('Redis unavailable'));
    await expect(scheduled(restarted)).rejects.toThrow('Redis unavailable');
    expect(resumed).not.toHaveBeenCalled();
    await scheduled(restarted); expect(resumed).toHaveBeenCalledTimes(1);
    expect(saved).toBe(cursor);
  });
});
