import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { ResponsePolicyTopologyScope } from './response-policy.topology-scope';
import { policy } from './response-policy.test-fixtures';

jest.mock('../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));

describe('response policy Topology scope', () => {
  const previous = process.env.INTERNAL_SERVICE_TOKEN, previousFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const hash = `sha256:${'a'.repeat(64)}`, at = '2026-10-02T00:00:00.000Z';
  const camera = { tenantId: 'tenant', siteId: 'site', registryId: 'camera-a', cameraId: 'local-a', calibrationVersion: 1 };
  const geometry = { ...camera, geometryId: 'drawing-a', geometryRevisionId: 'geometry-rev', geometryHash: hash,
    geometryType: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], createdBy: 'test', createdAt: at };
  const binding = { ...camera, geometryId: 'drawing-a', measurementBindingId: 'queue', measurementKind: 'queue_depth',
    intent: 'queue_zone', objectClass: 'person', requiredCapabilities: [], currentAnalyticsEnabled: true,
    historyAnalyticsEnabled: false, siteOccupancyContribution: false, freshnessThresholdSeconds: 60, enabled: true,
    bindingRevisionId: 'binding-rev', bindingHash: hash, createdBy: 'test', createdAt: at, updatedBy: 'test', updatedAt: at };
  const { siteId: _site, ...ruleScope } = camera;
  const rule = { ...ruleScope, ruleId: 'queue-rule', ruleRevisionId: 'rule-rev', ruleHash: hash, name: 'queue',
    geometryId: 'drawing-a', measurementBindingIds: ['queue'], condition: { operator: 'all', predicates: [{ predicate: 'queue_depth', comparison: 'gte', value: 5 }] },
    schedule: { mode: 'always_active', timezone: 'UTC', windows: [] }, alertTypeKey: 'type',
    episodePolicy: { clearDurationSeconds: 0, cooldownSeconds: 0, evidenceLossGraceSeconds: 0 },
    enabled: true, active: true, reviewStatus: 'approved', updatedBy: 'test', updatedAt: at };
  const projection = () => ({ ...camera, projectionSeq: 1, projectedAt: at, geometries: [geometry], bindings: [binding],
    rules: [rule], geometryRevisionIdByMeasurementBindingId: { queue: 'geometry-rev' },
    geometryRevisionIdByRuleId: { 'queue-rule': 'geometry-rev' } });
  const draft = () => ({ ...policy(), state: 'draft' as const,
    location: { kind: 'drawing' as const, id: 'drawing-a', siteId: 'site', revision: 'geometry-rev' },
    selectors: [{ ...policy().selectors[0], sourceId: 'queue-rule', registryIds: ['camera-a'], ruleRevisions: ['rule-rev'] }],
    stages: policy().stages.map(stage => ({ ...stage, routeRefs: [] })) });

  beforeEach(() => { delete process.env.INTERNAL_SERVICE_TOKEN_FILE; process.env.INTERNAL_SERVICE_TOKEN = 'test-token'; });
  afterAll(() => {
    if (previous === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = previous;
    if (previousFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = previousFile;
  });

  it('uses the current owner projection and rejects scope, revision and unsupported references', async () => {
    const send = jest.fn(() => of({ data: projection() }));
    jest.mocked(createInternalTcpClient).mockReturnValue({ send, close: jest.fn() } as never);
    const scope = new ResponsePolicyTopologyScope(), p = draft();
    await expect(scope.allows(p, new Set(['camera-a']))).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith({ cmd: 'measurement-config-projection.read' }, expect.objectContaining({ tenantId: 'tenant', registryId: 'camera-a' }));
    await expect(scope.allows(p, new Set(['camera-b']))).resolves.toBe(false);
    await expect(scope.allows({ ...p, location: { ...p.location, revision: 'stale' } }, new Set(['camera-a']))).resolves.toBe(false);
    await expect(scope.allows({ ...p, selectors: [{ ...p.selectors[0], ruleRevisions: ['stale'] }] }, new Set(['camera-a']))).resolves.toBe(false);
    await expect(scope.allows({ ...p, selectors: [{ ...p.selectors[0], predicateIndex: 0 }] }, new Set(['camera-a']))).resolves.toBe(true);
    await expect(scope.allows({ ...p, selectors: [{ ...p.selectors[0], predicateIndex: 1 }] }, new Set(['camera-a']))).resolves.toBe(false);
    await expect(scope.allows({ ...p, tenantId: 'other' }, new Set(['camera-a']))).resolves.toBe(false);
    await expect(scope.allows({ ...p, location: { ...p.location, siteId: 'other' } }, new Set(['camera-a']))).resolves.toBe(false);
    await expect(scope.allows({ ...p, selectors: [{ ...p.selectors[0], kind: 'external_alert' }] }, new Set(['camera-a']))).resolves.toBe(false);
    await expect(scope.allows({ ...p, stages: [{ ...p.stages[0], routeRefs: ['unverified'] }] }, new Set(['camera-a']))).resolves.toBe(false);
    await expect(scope.allows({ ...p, location: { ...p.location, kind: 'floor' } }, new Set(['camera-a']))).resolves.toBe(false);
    send.mockReturnValueOnce(of({ data: { ...projection(), rules: [{ ...rule, active: false }] } }));
    await expect(scope.allows(p, new Set(['camera-a']))).resolves.toBe(false);
  });

  it('fails closed when Topology cannot provide a current projection', async () => {
    jest.mocked(createInternalTcpClient).mockReturnValue({ send: () => throwError(() => new Error('offline')), close: jest.fn() } as never);
    await expect(new ResponsePolicyTopologyScope().allows(draft(), new Set(['camera-a']))).rejects.toThrow('response_policy_unavailable');
  });
});
