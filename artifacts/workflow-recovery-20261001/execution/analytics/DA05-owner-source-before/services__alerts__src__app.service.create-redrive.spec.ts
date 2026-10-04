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
    saveErrors?: unknown[];
    session?: any;
    connection?: any;
    incidentModel?: any;
    incidentJournal?: any;
  }) => {
    const dailyUpdateOne = jest.fn(async () => undefined);
    const findOne = jest.fn(() => leanExec(options.findOneResults.shift()));
    const saved: Record<string, unknown>[] = [];
    const saveOptions: unknown[] = [];
    const saveOperations: string[] = [];
    const saveDocuments: Array<Record<string, any>> = [];

    function AlertModel(this: Record<string, unknown>, doc: any) {
      Object.assign(this, doc);
      this._id = { toString: () => 'mongo-1' };
      this.isNew = true;
      this.toObject = () => ({ ...doc });
      this.save = jest.fn(async (saveOption?: unknown) => {
        saveOptions.push(saveOption);
        const nextSaveError = options.saveErrors?.shift();
        if (nextSaveError) throw nextSaveError;
        if (options.saveError) throw options.saveError;
        saveOperations.push(this.isNew ? 'insert' : 'update');
        saveDocuments.push(this);
        saved.push(this);
        this.isNew = false;
      });
    }
    (AlertModel as any).findOne = findOne;
    (AlertModel as any).db = Object.assign(
      {
        collection: jest.fn(() => ({ updateOne: dailyUpdateOne })),
        ...(options.session
          ? { startSession: jest.fn(async () => options.session) }
          : {}),
      },
      options.connection,
    );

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
      undefined,
      options.incidentModel,
      options.incidentJournal,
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
      saveOptions,
      saveOperations,
      saveDocuments,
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
    (service as any).linkAlertToIncident = jest
      .fn()
      .mockResolvedValue({ id: 'incident-1' });

    const result = await service.create(dto(), 'tenant-a');

    expect(result).toEqual({ id: 'alert-1', incidentId: 'incident-1' });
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

  it('continues through success after retrying E11000 when no duplicate alert exists', async () => {
    const duplicateKeyError = Object.assign(new Error('E11000'), {
      name: 'MongoServerError',
      code: 11000,
    });
    const session = {};
    const connection = {
      transaction: jest.fn(
        async (operation: (value: unknown) => Promise<unknown>) =>
          operation(session),
      ),
    };
    const { service, handleAlert, findOne, saveOperations } = buildService({
      findOneResults: [null, null],
      saveErrors: [duplicateKeyError],
      connection,
    });
    const ensureEvents = jest
      .spyOn(service as any, 'ensureAlertWorkflowEvents')
      .mockResolvedValue(undefined);

    await expect(service.create(dto(), 'tenant-a')).resolves.toEqual({
      id: 'alert-1',
    });

    expect(connection.transaction).toHaveBeenCalledTimes(2);
    expect(findOne).toHaveBeenCalledTimes(2);
    expect(saveOperations).toEqual(['insert']);
    expect(ensureEvents).toHaveBeenCalledTimes(1);
    expect(handleAlert).toHaveBeenCalledTimes(1);
  });

  it('aborts source, daily, incident, link, and journal writes together on a journal failure', async () => {
    const trace: Array<{ operation: string; session?: unknown }> = [];
    let transactionCommitted = false;
    let transactionAborted = false;
    const session = {
      withTransaction: jest.fn(async (operation: () => Promise<unknown>) => {
        try {
          const result = await operation();
          transactionCommitted = true;
          return result;
        } catch (error) {
          transactionAborted = true;
          throw error;
        }
      }),
      endSession: jest.fn(async () => undefined),
    };
    const query = (value: unknown) => {
      const chain: any = {
        session: jest.fn().mockReturnThis(),
        sort: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn(async () => value),
      };
      return chain;
    };
    const updateOne = jest.fn((_filter, _update, options) => {
      trace.push({ operation: 'alert-link', session: options?.session });
      return query({});
    });
    class IncidentModel {
      id: string;
      save = jest.fn(async (options?: { session?: unknown }) => {
        trace.push({ operation: 'incident-save', session: options?.session });
      });
      constructor(value: { id: string }) {
        this.id = value.id;
      }
      static findOne = jest.fn(() => query(null));
      static updateMany = jest.fn((_filter, _update, options) => {
        trace.push({ operation: 'close-stale', session: options?.session });
        return query({});
      });
    }
    const journalFailure = new Error('simulated journal write failure');
    const incidentJournal = {
      appendInSession: jest.fn(async (...[, transactionSession]) => {
        trace.push({
          operation: 'journal-append',
          session: transactionSession,
        });
        throw journalFailure;
      }),
    };
    const { service, dailyUpdateOne, saveOptions, handleAlert } = buildService({
      findOneResults: [null],
      session,
      incidentModel: IncidentModel,
      incidentJournal,
    });
    (service as any).alertModel.updateOne = updateOne;
    dailyUpdateOne.mockImplementation(async (...args: unknown[]) => {
      const options = args[2] as { session?: unknown } | undefined;
      trace.push({ operation: 'daily-count', session: options?.session });
    });

    await expect(service.create(dto(), 'tenant-a')).rejects.toBe(
      journalFailure,
    );

    expect(transactionAborted).toBe(true);
    expect(transactionCommitted).toBe(false);
    expect(saveOptions[0]).toEqual({ session });
    expect(trace.map(({ operation }) => operation)).toEqual([
      'daily-count',
      'close-stale',
      'incident-save',
      'journal-append',
    ]);
    expect(trace.every((write) => write.session === session)).toBe(true);
    expect(updateOne).not.toHaveBeenCalled();
    expect(handleAlert).not.toHaveBeenCalled();
  });

  it('retries an aborted create as one committed insert with Mongoose transaction state reset', async () => {
    const transientError = Object.assign(new Error('retry transaction'), {
      errorLabels: ['TransientTransactionError'],
      hasErrorLabel(label: string) {
        return this.errorLabels.includes(label);
      },
    });
    const session = {
      withTransaction: jest.fn(async (operation: () => Promise<unknown>) => {
        try {
          return await operation();
        } catch (error) {
          if (
            (
              error as { hasErrorLabel?: (label: string) => boolean }
            ).hasErrorLabel?.('TransientTransactionError')
          ) {
            return operation();
          }
          throw error;
        }
      }),
      endSession: jest.fn(async () => undefined),
    };
    let saveOperations: string[] = [];
    let saveDocuments: Array<Record<string, any>> = [];
    let committedAlertInserts = 0;
    const connection = {
      startSession: jest.fn(async () => session),
      transaction: jest.fn(
        async (operation: (session: any) => Promise<unknown>) =>
          session.withTransaction(async () => {
            const saveStart = saveOperations.length;
            const documentStart = saveDocuments.length;
            try {
              const result = await operation(session);
              committedAlertInserts += saveOperations
                .slice(saveStart)
                .filter((kind) => kind === 'insert').length;
              return result;
            } catch (error) {
              // Mirrors Mongoose Connection.transaction() restoring the state of
              // documents saved in an aborted callback before driver retry.
              for (const document of saveDocuments.slice(documentStart)) {
                document.isNew = true;
              }
              throw error;
            }
          }),
      ),
    };
    const fixture = buildService({
      findOneResults: [null],
      connection,
    });
    const { service, dailyUpdateOne, handleAlert } = fixture;
    saveOperations = fixture.saveOperations;
    saveDocuments = fixture.saveDocuments;
    let dailyAttempts = 0;
    dailyUpdateOne.mockImplementation(async () => {
      dailyAttempts += 1;
      if (dailyAttempts === 1) throw transientError;
    });
    const result = await service.create(dto(), 'tenant-a');

    expect(result).toEqual({ id: 'alert-1' });
    expect(connection.transaction).toHaveBeenCalledTimes(1);
    expect(session.withTransaction).toHaveBeenCalledTimes(1);
    expect(dailyUpdateOne).toHaveBeenCalledTimes(2);
    expect(saveOperations).toEqual(['insert', 'insert']);
    expect(committedAlertInserts).toBe(1);
    expect(handleAlert).toHaveBeenCalledTimes(1);
  });
});
