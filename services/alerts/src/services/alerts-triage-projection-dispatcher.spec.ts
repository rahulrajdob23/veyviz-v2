import { of, throwError } from 'rxjs';
import { ALERT_TRIAGE_EVENT } from '@veyviz/contracts';
import { AlertsTriageProjectionDispatcher } from './alerts-triage-projection-dispatcher';

const payload = {
  tenantId: 'tenant-a', incidentId: 'incident-a', transitionId: 'transition-a',
  cameraId: 'camera-a', triageStatus: 'resolved', previousTriageStatus: 'new',
  triageVersion: 1, actorId: 'operator-a', occurredAt: 1000,
};
const row = {
  _id: 'row-a', tenantId: 'tenant-a', aggregateId: 'incident-a', eventType: ALERT_TRIAGE_EVENT,
  payload, claimToken: 'claim-a', status: 'claimed', attemptCount: 1, maxAttempts: 8,
};
function fixture(response: unknown = { accepted: true, ...payload }, input = row) {
  const outbox = {
    recoverStaleClaimsByEventType: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
    claimDueByEventType: jest.fn().mockResolvedValue([input]),
    markPublished: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    markFailed: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
  };
  const send = jest.fn().mockReturnValue(of(response));
  const dispatcher = new AlertsTriageProjectionDispatcher(outbox as never);
  Object.assign(dispatcher, { client: { send } });
  return { dispatcher, outbox, send };
}
describe('AlertsTriageProjectionDispatcher', () => {
  const saved = { ...process.env };
  beforeEach(() => { delete process.env.INTERNAL_SERVICE_TOKEN_FILE; process.env.INTERNAL_SERVICE_TOKEN = 'test-token'; });
  afterEach(() => { process.env = { ...saved }; });

  it('acknowledges only the matching durable Ledger receipt', async () => {
    const f = fixture();
    expect(await f.dispatcher.dispatchDue()).toEqual({ claimedCount: 1, publishedCount: 1, failedCount: 0 });
    expect(f.send).toHaveBeenCalledWith({ cmd: 'operations.ledger.alert-triage.project.v1' }, { tenantId: 'tenant-a', internalToken: 'test-token', body: payload });
    expect(f.outbox.claimDueByEventType).toHaveBeenCalledWith(ALERT_TRIAGE_EVENT, 5, expect.any(Date));
    expect(f.outbox.markFailed).not.toHaveBeenCalled();
  });

  it.each([null, { accepted: true }, { accepted: true, ...payload, transitionId: 'other' }])('retries malformed or mismatched receipt %p without publishing', async response => {
    const f = fixture(response);
    expect((await f.dispatcher.dispatchDue()).failedCount).toBe(1);
    expect(f.outbox.markPublished).not.toHaveBeenCalled();
    expect(f.outbox.markFailed).toHaveBeenCalledWith(row, expect.objectContaining({ message: 'alert_triage_projection_failed' }), expect.any(Date));
  });

  it('keeps transport failure details out of durable error records and delegates bounded retry', async () => {
    const f = fixture();
    f.send.mockReturnValue(throwError(() => new Error('sensitive response')));
    await f.dispatcher.dispatchDue();
    expect(f.outbox.markPublished).not.toHaveBeenCalled();
    expect(JSON.stringify(f.outbox.markFailed.mock.calls)).not.toContain('sensitive response');
  });

  it('terminally acknowledges only the exact purged-tenant receipt and refuses unknown ignore reasons', async () => {
    const f = fixture({ accepted: true, ...payload, ignored: 'tenant_purged' });
    expect((await f.dispatcher.dispatchDue()).publishedCount).toBe(1);
    expect(f.outbox.markFailed).not.toHaveBeenCalled();
    const invalid = fixture({ accepted: true, ...payload, ignored: 'anything_else' });
    expect((await invalid.dispatcher.dispatchDue()).failedCount).toBe(1);
    expect(invalid.outbox.markPublished).not.toHaveBeenCalled();
  });

  it('refuses cross-tenant payload before RPC and retries a lost outbox acknowledgement', async () => {
    const invalid = fixture(undefined, { ...row, tenantId: 'tenant-b' });
    await invalid.dispatcher.dispatchDue();
    expect(invalid.send).not.toHaveBeenCalled();
    const f = fixture();
    f.outbox.markPublished.mockResolvedValue({ modifiedCount: 0 });
    expect((await f.dispatcher.dispatchDue()).failedCount).toBe(1);
    expect(f.outbox.markFailed).toHaveBeenCalled();
  });
});
