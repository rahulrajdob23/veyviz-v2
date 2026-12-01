import { randomUUID } from 'node:crypto';
import { createConnection, type Connection, type Model } from 'mongoose';
import Redis from 'ioredis';
import { defer, of, throwError } from 'rxjs';
import { WatchlistRecognitionSchema } from '@veyviz/contracts/dist/watchlist-recognition-v1';
import { WatchlistMatchEntity, WatchlistMatchSchema } from '../models/watchlist-match.model';
import { WatchlistPersonEntity, WatchlistPersonSchema } from '../models/watchlist-person.model';
import { WatchlistRecognitionsService } from './watchlist-recognitions.service';
import { WatchlistStore } from './watchlist.store';

const uri = process.env.WATCHLIST_INTEGRATION_MONGO_URI;
const redisUri = process.env.WATCHLIST_INTEGRATION_REDIS_URI;
(uri ? describe : describe.skip)('direct Watchlist recognition history in Cloud Mongo', () => {
  const name = `watchlist_direct_${randomUUID().replaceAll('-', '')}`;
  const camera = { id: 'floor-cam-a', tenantId: 'customer-a', name: 'Entrance', siteId: 'site-a', agentId: 'floor' };
  let connection: Connection;
  let matches: Model<WatchlistMatchEntity>;
  let people: Model<WatchlistPersonEntity>;
  let service: WatchlistRecognitionsService;
  let history: WatchlistStore;
  let send: jest.Mock;

  const recognition = (overrides = {}) => WatchlistRecognitionSchema.parse({
    contractVersion: 'watchlist.recognition.v1',
    recognitionId: 'sighting-a',
    tenantId: camera.tenantId,
    registryId: camera.id,
    personId: 'person-a',
    observedAt: new Date().toISOString(),
    similarity: 0.62,
    source: { instanceId: 'run-1', modelVersion: 'test' },
    ...overrides,
  });

  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName: name, autoIndex: false }).asPromise();
    matches = connection.model(WatchlistMatchEntity.name, WatchlistMatchSchema);
    people = connection.model(WatchlistPersonEntity.name, WatchlistPersonSchema);
    await matches.createIndexes();
    await people.createIndexes();
  });

  beforeEach(async () => {
    await matches.deleteMany({});
    await people.deleteMany({});
    await people.create({ tenantId: camera.tenantId, personId: 'person-a', person: { enabled: true } });
    service = new WatchlistRecognitionsService(matches, people);
    history = new WatchlistStore(people, matches);
    send = jest.fn();
    Object.assign(service, { alerts: { send, close: jest.fn() } });
  });

  afterEach(() => service?.onModuleDestroy());
  afterAll(async () => {
    if (!connection) return;
    if (connection.name !== name || !/^watchlist_direct_[a-f0-9]{32}$/.test(name))
      throw new Error('Unexpected Watchlist test database');
    try {
      await connection.dropDatabase();
    } finally {
      await connection.close();
    }
  });

  it('shows a saved low-score recognition in camera-scoped history without any alert', async () => {
    const input = recognition();
    const first = await service.save(input, camera);
    expect(first.data).toMatchObject({ result: 'saved', alert: { state: 'pending' } });
    expect(send).not.toHaveBeenCalled();
    expect(await history.listMatches(camera.tenantId, 100, [camera.id])).toMatchObject([
      { recognitionId: input.recognitionId, matchScore: 0.62, alertState: 'pending', thresholdApplied: null, thresholdSource: 'unknown' },
    ]);

    send.mockImplementation((_pattern, request) => of({
      id: request.body.id, suppressed: true, reason: 'watchlist_match_below_threshold',
    }));
    expect(await service.dispatchNext()).toBe(true);
    const visible = await history.listMatches(camera.tenantId, 100, [camera.id], input.personId);
    expect(visible).toHaveLength(1);
    expect(visible[0]).toMatchObject({ recognitionId: input.recognitionId, alertState: 'not_required' });
    expect(visible[0]).not.toHaveProperty('alertId');
    expect(await history.listMatches(camera.tenantId, 100, ['another-camera'])).toEqual([]);
    expect(await history.listMatches('other-customer', 100, [camera.id])).toEqual([]);
    expect(await history.listMatches(camera.tenantId, 100, [camera.id], 'another-person')).toEqual([]);
    expect(send).toHaveBeenCalledTimes(1);

    const replay = await service.save(input, camera);
    expect(replay.data).toEqual({ ...first.data, result: 'duplicate', alert: { state: 'not_required' } });
    await expect(service.save({ ...input, similarity: 0.63 }, camera)).rejects.toThrow('recognition_identity_conflict');
    expect(await service.dispatchNext()).toBe(false);
    expect(await matches.countDocuments()).toBe(1);
  });

  it.each([0, 0.8, 1])('retains the submitted cutoff %s in scoped history across profile changes and replay', async thresholdUsed => {
    const input = recognition({ thresholdUsed });
    await service.save(input, camera);
    expect((await matches.findOne({ tenantId: camera.tenantId }).lean().exec())?.match)
      .not.toHaveProperty('thresholdApplied');
    await people.updateOne({ tenantId: camera.tenantId, personId: input.personId },
      { $set: { 'person.similarityThreshold': 0.95 } });
    expect((await service.save(input, camera)).data.result).toBe('duplicate');
    const visible = await history.listMatches(camera.tenantId, 100, [camera.id], input.personId);
    expect(visible).toHaveLength(1);
    expect(visible[0]).toMatchObject({ thresholdApplied: thresholdUsed, thresholdSource: 'vendor' });
    await expect(service.save({ ...input, thresholdUsed: thresholdUsed === 0.8 ? 0.7 : 0.8 }, camera))
      .rejects.toThrow('recognition_identity_conflict');
    expect(await matches.countDocuments()).toBe(1);
  });

  it('recovers an unavailable alert decision and links the one alert to the original sighting', async () => {
    const input = recognition({ similarity: 0.98 });
    await service.save(input, camera);
    send.mockReturnValueOnce(throwError(() => new Error('temporary failure')));
    await expect(service.dispatchNext()).rejects.toThrow('temporary failure');
    expect(await history.listMatches(camera.tenantId)).toMatchObject([{ alertState: 'pending' }]);
    const alertId = send.mock.calls[0][1].body.id;
    await matches.updateOne({ tenantId: camera.tenantId }, { $set: { 'directRecognition.nextAttemptAt': new Date(0) } });
    send.mockReturnValueOnce(of({ id: alertId }));
    expect(await service.dispatchNext()).toBe(true);
    expect(send.mock.calls[1][1].body.id).toBe(alertId);
    expect(await history.listMatches(camera.tenantId)).toMatchObject([{ recognitionId: input.recognitionId, alertState: 'created', alertId }]);
  });

  (redisUri ? it : it.skip)('applies synced cutoff changes in a mock AI and keeps history with alerts off and on', async () => {
    const redis = new Redis(redisUri!, { maxRetriesPerRequest: 1 });
    Object.assign(history, { redis, ready: true });
    try {
      const tenant = camera.tenantId;
      const personId = 'person-a';
      await history.updatePerson(tenant, personId, {
        name: 'Synthetic person', similarityThreshold: 0.7, alertPolicy: { enabled: false },
      });
      const snapshot = await history.getSnapshot(tenant);
      let profile = snapshot.people.find((person) => person.id === personId);
      let cursor = snapshot.nextCursor;
      expect(profile?.similarityThreshold).toBe(0.7);
      expect(cursor).toBeDefined();

      const syncMockAi = async () => {
        const changes = await history.listChanges(tenant, cursor);
        expect(changes.changes).toHaveLength(1);
        expect(changes.changes[0]).toMatchObject({ type: 'watchlist.person.upsert', personId });
        profile = changes.changes[0].person;
        cursor = changes.nextCursor;
      };
      const sendIfRecognized = (recognitionId: string, similarity: number) => {
        if (!profile?.enabled || similarity < profile.similarityThreshold) return;
        return service.save(recognition({
          recognitionId, similarity, thresholdUsed: profile.similarityThreshold,
        }), camera);
      };
      send.mockImplementation((_pattern, request) => defer(async () => {
        const person = await history.getPerson(tenant, personId);
        const id = request.body.id;
        return person?.alertPolicy?.enabled === false
          ? { id, suppressed: true, reason: 'watchlist_person_policy_disabled' }
          : { id };
      }));

      await history.updatePerson(tenant, personId, { similarityThreshold: 0.8 });
      await syncMockAi();
      expect(profile?.similarityThreshold).toBe(0.8);
      expect(sendIfRecognized('below-cutoff', 0.78)).toBeUndefined();
      expect(await history.listMatches(tenant)).toEqual([]);
      expect((await sendIfRecognized('with-alerts-off', 0.8))?.data.result).toBe('saved');
      expect(await service.dispatchNext()).toBe(true);

      await history.updatePerson(tenant, personId, { alertPolicy: { enabled: true } });
      await syncMockAi();
      expect(profile?.alertPolicy?.enabled).toBe(true);
      expect((await sendIfRecognized('with-alerts-on', 0.85))?.data.result).toBe('saved');
      expect(await service.dispatchNext()).toBe(true);
      const sightings = await history.listMatches(tenant, 100, [camera.id], personId);
      expect(sightings).toHaveLength(2);
      const withoutAlert = sightings.find((match) => match.recognitionId === 'with-alerts-off');
      expect(withoutAlert).toMatchObject({
        alertState: 'not_required', alertReason: 'watchlist_person_policy_disabled',
      });
      expect(withoutAlert).not.toHaveProperty('alertId');
      expect(sightings.find((match) => match.recognitionId === 'with-alerts-on')).toMatchObject({
        alertState: 'created', alertId: send.mock.calls[1][1].body.id,
      });
    } finally {
      await redis.quit();
    }
  });

  it('keeps historical observations without requesting any alert and rejects foreign people or cameras', async () => {
    const input = recognition({ observedAt: new Date(Date.now() - 10 * 60_000).toISOString() });
    expect((await service.save(input, camera)).data.alert).toEqual({ state: 'not_required' });
    expect(await history.listMatches(camera.tenantId)).toHaveLength(1);
    expect(await service.dispatchNext()).toBe(false);
    expect(send).not.toHaveBeenCalled();
    await expect(service.save(recognition({ recognitionId: 'other', personId: 'foreign' }), camera)).rejects.toThrow('Watchlist person unavailable');
    await expect(service.save(recognition(), { ...camera, tenantId: 'other-customer' })).rejects.toThrow('Watchlist camera access denied');
    expect(await matches.countDocuments()).toBe(1);
  });
});
