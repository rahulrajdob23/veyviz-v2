import { of } from 'rxjs';
import { OperationsLedgerService } from './operations-ledger.service';

describe('OperationsLedgerService owner client', () => {
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
  });

  afterAll(() => {
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  });

  it('publishes analytics facts to the Operations Ledger owner service', async () => {
    const client = { send: jest.fn(() => of({ accepted: 1 })) };
    const service = new OperationsLedgerService(client as never);

    await expect(
      service.publishAnalyticsEvents([{ tenantId: 'tenant-a', eventId: 'event-1' }]),
    ).resolves.toEqual({ accepted: 1 });

    expect(client.send).toHaveBeenCalledWith(
      { cmd: 'operations.ledger.analytics_events.publish' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-token',
        events: [expect.objectContaining({ eventId: 'event-1' })],
      }),
    );
  });

  it('routes replay to the owner command instead of Analytics', async () => {
    const client = { send: jest.fn(() => of({ processed: 2 })) };
    const service = new OperationsLedgerService(client as never);

    await service.replayOperationsLedgerOutbox({ tenantId: 'tenant-a', limit: 2 });

    expect(client.send).toHaveBeenCalledWith(
      { cmd: 'operations.ledger.outbox.replay' },
      expect.objectContaining({ tenantId: 'tenant-a', limit: 2, internalToken: 'test-token' }),
    );
  });
});
