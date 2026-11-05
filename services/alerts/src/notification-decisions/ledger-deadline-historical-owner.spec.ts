const mockTx: any = { session: { inTransaction: () => true }, get: jest.fn(), append: jest.fn() };
jest.mock('../response-policy/response-policy.store', () => ({ MongoResponsePolicyStore: jest.fn().mockImplementation(() => ({ transaction: async (_tenant: string, _policy: string, work: (tx: unknown) => Promise<unknown>) => work(mockTx) })) }));
jest.mock('./health-policy-location', () => ({ healthPolicyLocationInSession: jest.fn(async () => true) }));
import { LedgerDeadlineHistoricalOwner } from './ledger-deadline-historical-owner';
import { policy, T0 } from '../response-policy/response-policy.test-fixtures';

const bootId = '11111111-2222-4333-8444-555555555555';
const sample = (at: number, delta: number) => ({ version: 1, state: 'synchronized', bootId, realtimeNs: String(BigInt(at + delta) * 1000000n),
  monotonicBeforeNs: String(BigInt(1000 + delta) * 1000000n), monotonicAfterNs: String(BigInt(1000 + delta) * 1000000n + 1000n), maxErrorUs: 500, precisionUs: 1, resolutionNs: 1000 });
function fixture() {
  const p = policy(); p.selectors = [{ id: 'miss', kind: 'ledger_overdue', sourceId: 'ledger-deadline:acceptance', domainClass: 'operational', registryIds: ['camera-b'] }];
  p.stages[0].condition = { kind: 'occurrence', selectorId: 'miss' };
  const body = { tenantId: p.tenantId, factId: 'fact', incidentId: 'incident', cameraId: 'camera-b', eventId: 'event', opening: { ruleId: 'rule', episodeId: 'episode', openingAlertId: 'alert', sourceEventId: 'source' }, taskVersion: 3,
    occurredAt: T0, deadline: { kind: 'acceptance', taskPolicyRevision: 'r1', taskCycleId: 'cycle', deadlineAt: T0 - 1000,
      clockProof: { before: sample(T0, -10), after: sample(T0, 10) } } };
  const read = { receipt: { body }, siteId: p.location.siteId, reference: { id: 'source' }, original: { eventId: 'alert', severity: 'high', sourceRevision: 1 } };
  const reader = { read: jest.fn(async () => read) };
  const native = { id: 'native', kind: 'rule', tenantId: p.tenantId, registryId: 'camera-b', incidentId: 'incident', sourceId: 'rule', episodeId: 'episode',
    openingSourceId: 'source', sourceRevision: '1', originalSeverity: 'high', status: 'active', qualifiedAtOpen: true, clockVerified: true, simulation: false, roots: ['native-checkpoint-root'] };
  mockTx.get.mockReset().mockImplementation(async (kind: string) => kind === 'head' ? { enabled: true, publishedRevision: p.revision } : kind === 'revision' ? p : kind === 'case' ? { id: 'case', status: 'active', tenantId: p.tenantId, policyId: p.policyId, revision: p.revision, facts: [native] } : null);
  mockTx.append.mockReset();
  return { owner: new LedgerDeadlineHistoricalOwner({ model: () => ({ create: jest.fn(async () => []) }) } as never, reader as never), reader, read, p };
}
describe('Ledger historical registration', () => {
  const old = process.env.I3_LEDGER_PATH_QUALIFIED;
  beforeEach(() => { process.env.I3_LEDGER_PATH_QUALIFIED = 'true'; });
  afterAll(() => { if (old === undefined) delete process.env.I3_LEDGER_PATH_QUALIFIED; else process.env.I3_LEDGER_PATH_QUALIFIED = old; });
  it('registers a bounded past occurrence using the actual source root and owner receipt', async () => {
    const f = fixture();
    await expect(f.owner.register({ tenantId: f.p.tenantId, policyId: f.p.policyId, selectorId: 'miss', factId: 'fact', caseId: 'case' })).resolves.toMatchObject({ status: 'registered' });
    expect(mockTx.append).toHaveBeenCalledWith('i3.ledger-historical-evidence', expect.any(String), expect.objectContaining({ fact: expect.objectContaining({
      status: 'observed_occurrence', roots: ['source', 'native-checkpoint-root'], taskCycleId: 'cycle', clockVerified: true, originalSeverity: 'high' }) }));
  });
  it('holds when the conservative clock interval straddles the deadline', async () => {
    const f = fixture(); f.read.receipt.body.deadline.deadlineAt = T0 - 1;
    await expect(f.owner.register({ tenantId: f.p.tenantId, policyId: f.p.policyId, selectorId: 'miss', factId: 'fact', caseId: 'case' })).resolves.toBeNull();
    expect(mockTx.append).not.toHaveBeenCalled();
  });
  it('holds missing clock and a withdrawn policy', async () => {
    const f = fixture(); (f.read.receipt.body.deadline as any).clockProof = undefined;
    await expect(f.owner.register({ tenantId: f.p.tenantId, policyId: f.p.policyId, selectorId: 'miss', factId: 'fact', caseId: 'case' })).resolves.toBeNull();
    expect(mockTx.append).not.toHaveBeenCalled();
    mockTx.get.mockImplementation(async (kind: string) => kind === 'head' ? { enabled: false, publishedRevision: 1 } : f.p);
    await expect(f.owner.register({ tenantId: f.p.tenantId, policyId: f.p.policyId, selectorId: 'miss', factId: 'fact', caseId: 'case' })).resolves.toBeNull();
  });
});
