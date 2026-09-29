import { AppService } from './app.service';

/**
 * An alert could be saved and then never sent, permanently: anything between
 * the save and handleAlert could throw, and both duplicate paths returned the
 * same { id } shape as a real create without ever notifying. No delivery job
 * row was written, so the outbox poller had nothing to retry.
 */
describe('AppService.create re-drives notification for an already-stored alert', () => {
  const TS = 1_700_000_000_000;

  const leanExec = (value: unknown) => ({
    lean: () => ({ exec: async () => value }),
  });

  const storedAlert = (overrides: Record<string, unknown> = {}) => ({
    _id: { toString: () => 'mongo-1' },
    id: 'alert-1',
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    cameraName: 'Front Door',
    ts: TS,
    type: 'intrusion',
    category: 'suspicious',
    severity: 'high',
    payload: { note: 'stored payload' },
    alertTags: ['stored-tag'],
    notifications: { email: ['owner@example.com'] },
    ...overrides,
  });

  const buildService = (options: {
    findOneResults: unknown[];
    saveError?: unknown;
  }) => {
    const dailyUpdateOne = jest.fn(async () => undefined);
    const findOne = jest.fn(() => leanExec(options.findOneResults.shift()));
    const saved: Record<string, unknown>[] = [];

    function AlertModel(this: Record<string, unknown>, doc: any) {
      Object.assign(this, doc);
      this._id = { toString: () => 'mongo-1' };
      this.save = jest.fn(async () => {
        if (options.saveError) throw options.saveError;
        saved.push(doc);
      });
    }
    (AlertModel as any).findOne = findOne;
    (AlertModel as any).db = {
      collection: jest.fn(() => ({ updateOne: dailyUpdateOne })),
    };

    const cameraModel = {
      findOne: () => ({
        lean: async () => ({ id: 'cam-1', name: 'Front Door' }),
      }),
    };
    const emptyModel = { findOne: () => ({ lean: async () => null }) };
    const alertTypes = {
      resolve: async () => ({
        category: 'suspicious',
        alertTags: [],
        thresholds: {},
        defaultSeverity: 'high',
        notifications: { email: ['taxonomy-today@example.com'] },
      }),
      resolveSeverity: jest.fn(() => 'high'),
      loadDefaults: async () => undefined,
    };
    const storage = { isEnabled: () => false };
    const notifier = { notify: jest.fn(async () => undefined) };

    const service = new AppService(
      AlertModel as any,
      cameraModel as any,
      emptyModel as any,
      emptyModel as any,
      alertTypes as any,
      storage as any,
      notifier as any,
      {} as any,
    );

    const handleAlert = jest
      .spyOn(service, 'handleAlert')
      .mockResolvedValue({ acknowledged: true, alertId: 'alert-1' } as never);

    return {
      service,
      handleAlert,
      dailyUpdateOne,
      findOne,
      saved,
      alertTypes,
    };
  };

  const dto = () =>
    ({
      id: 'alert-1',
      cameraId: 'cam-1',
      ts: TS,
      type: 'intrusion',
      payload: { note: 'incoming payload' },
    }) as never;

  beforeEach(() => {
    process.env.WATCHLIST_REDIS_URL = '';
    process.env.NODE_ENV = 'test';
  });

  it('notifies an alert that was stored but never sent, using the stored row', async () => {
    const { service, handleAlert } = buildService({
      findOneResults: [storedAlert()],
    });

    const result = await service.create(dto(), 'tenant-a');

    expect(result).toEqual({ id: 'alert-1' });
    expect(handleAlert).toHaveBeenCalledTimes(1);
    const event = handleAlert.mock.calls[0][0] as Record<string, any>;
    expect(event.tenantId).toBe('tenant-a');
    expect(event.id).toBe('alert-1');
    // Routing replays what was persisted with the alert, not what the taxonomy
    // says today ('taxonomy-today@example.com').
    expect(event.notifications).toEqual({ email: ['owner@example.com'] });
    expect(event.alertTags).toEqual(['stored-tag']);
    expect(event.severity).toBe('high');
    expect(event.payload.note).toBe('stored payload');
  });

  it('uses the saved Alert Type severity and returns persisted facts for mapped rules', async () => {
    const saved = storedAlert({
      type: 'queue_alert',
      category: 'operational',
      severity: 'critical',
    });
    const { service, alertTypes } = buildService({ findOneResults: [saved] });
    const mappedDto = {
      id: 'alert-1',
      cameraId: 'cam-1',
      ts: TS,
      type: 'queue_alert',
      alertTypeKey: 'queue_alert',
      severity: 'low',
      payload: {
        aiRule: {
          alertTypeKey: 'queue_alert',
        },
      },
    } as never;

    await expect(service.create(mappedDto, 'tenant-a')).resolves.toEqual({
      id: 'alert-1',
      type: 'queue_alert',
      category: 'operational',
      severity: 'critical',
    });
    expect(alertTypes.resolveSeverity).toHaveBeenCalledWith(
      {},
      undefined,
      expect.objectContaining({ aiRule: { alertTypeKey: 'queue_alert' } }),
      'high',
    );
  });

  it('does not move the alerts_daily counter when the alert already exists', async () => {
    const { service, handleAlert, dailyUpdateOne } = buildService({
      findOneResults: [null, storedAlert()],
    });

    await service.create(dto(), 'tenant-a');
    await service.create(dto(), 'tenant-a');

    expect(handleAlert).toHaveBeenCalledTimes(2);
    expect(dailyUpdateOne).toHaveBeenCalledTimes(1);
  });

  it('notifies after losing the duplicate-key insert race without counting twice', async () => {
    const duplicateKeyError = Object.assign(new Error('E11000'), {
      name: 'MongoServerError',
      code: 11000,
    });
    const { service, handleAlert, dailyUpdateOne } = buildService({
      findOneResults: [null, storedAlert()],
      saveError: duplicateKeyError,
    });

    const result = await service.create(dto(), 'tenant-a');

    expect(result).toEqual({ id: 'alert-1' });
    expect(handleAlert).toHaveBeenCalledTimes(1);
    expect(dailyUpdateOne).not.toHaveBeenCalled();
  });
});
