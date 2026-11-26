import { NEVER, of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { ResponsePolicyTopologyScope } from './response-policy.topology-scope';
import { ResponsePolicyConfigAuthority } from './response-policy.config-authority';
import { ResponsePolicyService } from './response-policy.service';
import { evaluateResponsePolicy } from './response-policy-evaluator';
import { type CaseState, type PolicyFact, type ResponsePolicyV1 } from './response-policy.contract';
import { MemoryPolicyStore, T0, externalFact, fixture, milestone, policy } from './response-policy.test-fixtures';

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
  const twoPredicates = [
    { predicate: 'queue_depth', comparison: 'gte', value: 5, purpose: 'operational' },
    { predicate: 'occupancy_count', comparison: 'gte', value: 2, purpose: 'security' },
  ] as const;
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

  it('proves two independently selected rules on the same current drawing and refuses ambiguous or out-of-scope source rows', async () => {
    const first = { ...rule, condition: { ...rule.condition, predicates: [{ ...rule.condition.predicates[0], purpose: 'operational' }] } };
    const second = { ...first, ruleId: 'second-rule', ruleRevisionId: 'second-rev', name: 'Second rule' };
    let current = { ...projection(), rules: [first, second], geometryRevisionIdByRuleId: { 'queue-rule': 'geometry-rev', 'second-rule': 'geometry-rev' } };
    jest.mocked(createInternalTcpClient).mockReturnValue({ send: () => of({ data: current }), close: jest.fn() } as never);
    const scope = new ResponsePolicyTopologyScope(), base = draft();
    const selected = { ...base, selectors: [
      { ...base.selectors[0], predicateIndex: 0, domainClass: 'operational' as const },
      { ...base.selectors[0], id: 'selector-second', sourceId: 'second-rule', ruleRevisions: ['second-rev'], predicateIndex: 0, domainClass: 'operational' as const },
    ] };
    const permitted = new Set(['camera-a']);
    await expect(scope.allows(selected, permitted, true)).resolves.toBe(true);
    await expect(scope.allows(selected, new Set(['camera-b']), true)).resolves.toBe(false);
    await expect(scope.allows({ ...selected, selectors: [selected.selectors[0], { ...selected.selectors[1], ruleRevisions: ['stale'] }] }, permitted, true)).resolves.toBe(false);
    current = { ...current, rules: [first, { ...second, cameraId: 'foreign-local-camera' }] };
    await expect(scope.allows(selected, permitted, true)).resolves.toBe(false);
    current = { ...current, rules: [first, second], geometries: [{ ...geometry, cameraId: 'foreign-local-camera' }] };
    await expect(scope.allows(selected, permitted, true)).resolves.toBe(false);
    current = { ...current, geometries: [geometry], rules: [first, second, { ...second, ruleRevisionId: 'other-revision' }] };
    await expect(scope.allows(selected, permitted, true)).resolves.toBe(false);
    current = { ...current, rules: [first, second], geometries: [geometry, geometry] };
    await expect(scope.allows(selected, permitted, true)).resolves.toBe(false);
  });

  it('requires owner-classified purpose only for publication and checks the current scoped revision', async () => {
    const classified = { ...rule, condition: { ...rule.condition,
      predicates: [{ ...rule.condition.predicates[0], purpose: 'operational' }] } };
    let current = projection();
    current = { ...current, rules: [classified] };
    jest.mocked(createInternalTcpClient).mockReturnValue({ send: () => of({ data: current }), close: jest.fn() } as never);
    const scope = new ResponsePolicyTopologyScope(), base = draft(), p = { ...base,
      selectors: [{ ...base.selectors[0], predicateIndex: 0 }] }, ids = new Set(['camera-a']);
    await expect(scope.allows(p, ids, true)).resolves.toBe(true);
    await expect(scope.allows({ ...p, selectors: [{ ...p.selectors[0], domainClass: 'security' }] }, ids, true)).resolves.toBe(false);
    await expect(scope.allows(p, new Set(['camera-b']), true)).resolves.toBe(false);
    current = { ...projection(), rules: [{ ...classified, ruleRevisionId: 'new-revision' }] };
    await expect(scope.allows(p, ids, true)).resolves.toBe(false);
    current = projection();
    await expect(scope.allows(p, ids)).resolves.toBe(true);
    await expect(scope.allows(p, ids, true)).resolves.toBe(false);
  });

  it('publishes a valid classified selector and writes no revision for missing, forged, stale or wrong-camera variants', async () => {
    const classified = { ...rule, condition: { ...rule.condition,
      predicates: [{ ...rule.condition.predicates[0], purpose: 'operational' }] } };
    let current = projection();
    current = { ...current, rules: [classified] };
    jest.mocked(createInternalTcpClient).mockReturnValue({ send: () => of({ data: current }), close: jest.fn() } as never);
    const base = draft(), scope = new ResponsePolicyTopologyScope(), selected = { ...base, state: 'published' as const,
      selectors: [{ ...base.selectors[0], predicateIndex: 0 }] };
    const check = async (candidate: typeof selected, allowed: Set<string>, shouldPass: boolean) => {
      const f = fixture();
      jest.mocked(f.authority.validatePublication!).mockImplementation(async (_tx, _actor, item) => scope.allows(item, allowed, true));
      const operation = f.service.savePolicy(candidate, 0, 'admin', 'publish');
      if (shouldPass) await expect(operation).resolves.toBeDefined();
      else await expect(operation).rejects.toThrow('response_policy_unavailable');
      expect(f.store.values('revision')).toHaveLength(shouldPass ? 1 : 0);
    };
    await check(selected, new Set(['camera-a']), true);
    await check({ ...selected, selectors: [{ ...selected.selectors[0], domainClass: 'security' }] }, new Set(['camera-a']), false);
    await check({ ...selected, selectors: [{ ...selected.selectors[0], ruleRevisions: ['stale'] }] }, new Set(['camera-a']), false);
    await check(selected, new Set(['camera-b']), false);
    current = projection();
    await check(selected, new Set(['camera-a']), false);
  });

  it('requires an explicit owner-classified predicate for new publication through the real configuration authority', async () => {
    const ownerRule = { ...rule, condition: { ...rule.condition, predicates: [...twoPredicates] } };
    const current = { ...projection(), rules: [ownerRule] };
    jest.mocked(createInternalTcpClient).mockReturnValue({ send: () => of({ data: current }), close: jest.fn() } as never);
    const scope = new ResponsePolicyTopologyScope();
    const selected = { ...draft(), state: 'published' as const,
      selectors: [{ ...draft().selectors[0], predicateIndex: 1, domainClass: 'security' as const }],
      stages: [{ ...draft().stages[0], condition: { kind: 'occurrence' as const, selectorId: 'crowd' } }] };
    const check = async (candidate: ResponsePolicyV1, cameras: string[], expected: 'ok' | 'response_policy_unavailable' | 'response_policy_denied') => {
      const store = new MemoryPolicyStore(), runtime = { current: jest.fn(async () => true) }, authority = new ResponsePolicyConfigAuthority({ tenantId: 'tenant', actorRef: 'admin', allowedCameraIds: new Set(cameras) }, scope, runtime as never);
      const service = new ResponsePolicyService(store, authority, undefined, undefined, () => T0);
      const attempt = service.savePolicy(candidate, 0, 'admin', 'publish');
      if (expected === 'ok') await expect(attempt).resolves.toMatchObject({ revision: 1 });
      else await expect(attempt).rejects.toThrow(expected);
      for (const kind of ['revision', 'head', 'command']) expect(store.values(kind)).toHaveLength(expected === 'ok' ? 1 : 0);
      return { store, service };
    };
    const good = await check(selected, ['camera-a'], 'ok');
    await expect(good.service.savePolicy(selected, 0, 'admin', 'publish')).resolves.toMatchObject({ revision: 1 });
    for (const kind of ['revision', 'head', 'command']) expect(good.store.values(kind)).toHaveLength(1);
    const unavailableStore = new MemoryPolicyStore(), unavailableAuthority = new ResponsePolicyConfigAuthority(
      { tenantId: 'tenant', actorRef: 'admin', allowedCameraIds: new Set(['camera-a']) }, scope);
    await expect(new ResponsePolicyService(unavailableStore, unavailableAuthority, undefined, undefined, () => T0)
      .savePolicy(selected, 0, 'admin', 'publish')).rejects.toThrow('response_policy_unavailable');
    expect(unavailableStore.values('revision')).toHaveLength(0);
    const { predicateIndex: _omitted, ...withoutIndex } = selected.selectors[0];
    await check({ ...selected, selectors: [withoutIndex] }, ['camera-a'], 'response_policy_unavailable');
    await check({ ...selected, selectors: [{ ...selected.selectors[0], domainClass: 'operational' }] }, ['camera-a'], 'response_policy_unavailable');
    await check({ ...selected, selectors: [{ ...selected.selectors[0], ruleRevisions: ['stale'] }] }, ['camera-a'], 'response_policy_denied');
    await check(selected, ['camera-b'], 'response_policy_denied');
    expect(await scope.allows({ ...selected, selectors: [withoutIndex] }, new Set(['camera-a']))).toBe(true);
    const legacyStore = new MemoryPolicyStore(), legacyAuthority = new ResponsePolicyConfigAuthority(
      { tenantId: 'tenant', actorRef: 'admin', allowedCameraIds: new Set(['camera-a']) }, scope);
    const legacyService = new ResponsePolicyService(legacyStore, legacyAuthority, undefined, undefined, () => T0);
    await expect(legacyService.savePolicy({ ...selected, state: 'draft', selectors: [withoutIndex] }, 0, 'admin', 'draft')).resolves.toMatchObject({ revision: 1 });
    const held = await good.service.acceptMilestone(selected.policyId, milestone(), T0);
    expect(held.data).toMatchObject({ status: 'held', reason: 'current_owner_authority_unavailable' });
    expect(good.store.values('case')).toEqual([]); expect(good.store.values('actionable')).toEqual([]);
    expect(good.store.values<{ applied: number }>('checkpoint')[0].applied).toBe(0);
  });

  it('matches occurrence facts only for the explicitly selected predicate and owner purpose', () => {
    const selected = { ...draft(), state: 'published' as const,
      selectors: [{ ...draft().selectors[0], predicateIndex: 1, domainClass: 'security' as const }],
      stages: [{ ...draft().stages[0], condition: { kind: 'occurrence' as const, selectorId: 'crowd' } }] };
    const fact = externalFact({ kind: 'rule', sourceId: 'queue-rule', registryId: 'camera-a', ruleRevisionId: 'rule-rev',
      location: selected.location, domainClass: twoPredicates[1].purpose, predicateIndex: 1, predicateTrue: true, occurredAt: T0, firstSeenAt: T0, qualifiedAtOpen: true });
    const evaluate = (input: PolicyFact) => {
      const state: CaseState = { id: 'case', tenantId: 'tenant', policyId: selected.policyId, revision: 1, locationKey: 'location',
        openedAt: T0, updatedAt: T0, status: 'active', version: 0, facts: [input], registryIds: ['camera-a'], stages: {}, acknowledged: false, timerGeneration: 0 };
      return evaluateResponsePolicy(selected, state, T0).decisions;
    };
    expect(evaluate(fact)).toHaveLength(1);
    expect(evaluate({ ...fact, predicateIndex: 0 })).toEqual([]);
    expect(evaluate({ ...fact, domainClass: 'operational' })).toEqual([]);
  });

  it('fails closed when Topology cannot provide a current projection', async () => {
    jest.mocked(createInternalTcpClient).mockReturnValue({ send: () => throwError(() => new Error('offline')), close: jest.fn() } as never);
    await expect(new ResponsePolicyTopologyScope().allows(draft(), new Set(['camera-a']))).rejects.toThrow('response_policy_unavailable');
  });

  it('reads only the bounded selected cameras and requires current matching owner metadata', async () => {
    const rows: Record<string, unknown[]> = {
      'camera-a': [{ id: 'camera-a', tenantId: 'tenant', siteId: 'site', cameraId: 'local-a', name: 'Entrance', secret: 'not-returned' }],
      'camera-b': [{ id: 'camera-b', tenantId: 'tenant', siteId: 'site', cameraId: 'local-b', name: 'Gate' }],
    };
    let items = ['camera-a', 'camera-b'].map(registryId => ({ registryId, siteId: 'site', rules: [], geometries: [] }));
    const send = jest.fn((message: { cmd: string }, payload: any) => of(message.cmd === 'cameras.list'
      ? { data: rows[payload.query.cameraRef] } : { tenantId: 'tenant', items }));
    jest.mocked(createInternalTcpClient).mockReturnValue({ send, close: jest.fn() } as never);
    const scope = new ResponsePolicyTopologyScope();
    await expect(scope.cameraChoices('tenant', [])).resolves.toEqual([]);
    expect(send).not.toHaveBeenCalled();
    await expect(scope.cameraChoices('tenant', ['camera-a', 'camera-b'])).resolves.toEqual([
      { registryId: 'camera-a', name: 'Entrance', siteId: 'site' }, { registryId: 'camera-b', name: 'Gate', siteId: 'site' },
    ]);
    expect(send).toHaveBeenCalledTimes(3);
    expect(send).toHaveBeenCalledWith({ cmd: 'cameras.list' }, expect.objectContaining({ tenantId: 'tenant', query: { cameraRef: 'camera-a', limit: 2 } }));
    expect(send).toHaveBeenCalledWith({ cmd: 'drawing-presentation.list' }, expect.objectContaining({ tenantId: 'tenant', registryIds: ['camera-a', 'camera-b'] }));
    items = [items[0]];
    await expect(scope.cameraChoices('tenant', ['camera-a'])).resolves.toEqual([{ registryId: 'camera-a', name: 'Entrance', siteId: 'site' }]);
    rows['camera-a'] = [];
    await expect(scope.cameraChoices('tenant', ['camera-a'])).rejects.toThrow('response_policy_unavailable');
    rows['camera-a'] = [null];
    await expect(scope.cameraChoices('tenant', ['camera-a'])).rejects.toThrow('response_policy_unavailable');
    rows['camera-a'] = [{ id: 'camera-a', tenantId: 'tenant', siteId: 'site', cameraId: 'local-a', name: 'Entrance' },
      { id: 'other', tenantId: 'tenant', siteId: 'site', cameraId: 'camera-a', name: 'Other' }];
    await expect(scope.cameraChoices('tenant', ['camera-a'])).rejects.toThrow('response_policy_unavailable');
    rows['camera-a'] = [{ id: 'camera-a', tenantId: 'other', siteId: 'site', cameraId: 'local-a', name: 'Entrance' }];
    await expect(scope.cameraChoices('tenant', ['camera-a'])).rejects.toThrow('response_policy_unavailable');
    rows['camera-a'] = [{ id: 'camera-a', tenantId: 'tenant', siteId: 'site', cameraId: 'local-a', name: ' ' }];
    await expect(scope.cameraChoices('tenant', ['camera-a'])).rejects.toThrow('response_policy_unavailable');
    rows['camera-a'] = [{ id: 'camera-a', tenantId: 'tenant', siteId: 'site', cameraId: 'local-a', name: 'Entrance' }];
    items = [{ ...items[0], siteId: 'other' }];
    await expect(scope.cameraChoices('tenant', ['camera-a'])).rejects.toThrow('response_policy_unavailable');
    items = []; // Presentation omits missing or archived cameras and sites.
    await expect(scope.cameraChoices('tenant', ['camera-a'])).rejects.toThrow('response_policy_unavailable');
    await expect(scope.cameraChoices('tenant', Array(11).fill('camera-a'))).rejects.toThrow('response_policy_unavailable');
  });

  it('intersects the selected site with authorized cameras before paging choices', async () => {
    const cameras = Array.from({length: 200}, (_, index) => ({id: `camera-${index}`, tenantId: 'tenant', siteId: 'site'}));
    let lastSite = 'site';
    const send = jest.fn((_message, payload: {query: {page: number}}) => of({data: payload.query.page === 1
      ? cameras : [{id: 'target', tenantId: 'tenant', siteId: lastSite}]}));
    jest.mocked(createInternalTcpClient).mockReturnValue({send, close: jest.fn()} as never);
    const scope = new ResponsePolicyTopologyScope();
    const allowed = new Set(['target', 'outside-the-site']);
    await expect(scope.cameraIdsForSite('tenant', 'site', allowed)).resolves.toEqual(['target']);
    expect(send).toHaveBeenNthCalledWith(1, {cmd: 'cameras.list'},
      expect.objectContaining({tenantId: 'tenant', query: {siteId: 'site', page: 1, limit: 200}}));
    expect(send).toHaveBeenNthCalledWith(2, {cmd: 'cameras.list'},
      expect.objectContaining({tenantId: 'tenant', query: {siteId: 'site', page: 2, limit: 200}}));
    lastSite = 'foreign';
    await expect(scope.cameraIdsForSite('tenant', 'site', allowed)).rejects.toThrow('response_policy_unavailable');
  });

  it('returns only owner-labelled current choices for the exact camera and checks projection drift', async () => {
    const presentation = { tenantId: 'tenant', items: [{ registryId: 'camera-a', siteId: 'site', rules: [],
      geometries: [{ geometryId: 'drawing-a', name: 'Queue drawing' }] }] };
    const cameraRecord = { tenantId: 'tenant', id: 'camera-a', cameraId: 'local-a', siteId: 'site', name: 'Entrance' };
    let latestProjection: ReturnType<typeof projection> | null = projection();
    let cameraData: unknown[] = [cameraRecord];
    let names = presentation;
    let observationTime = Date.parse(at);
    const send = jest.fn(({ cmd }: { cmd: string }) => of(cmd === 'measurement-config-projection.read' ?
      { data: latestProjection && { ...latestProjection, projectedAt: new Date(observationTime++).toISOString() } } :
      cmd === 'cameras.list' ? { data: cameraData } : names));
    jest.mocked(createInternalTcpClient).mockReturnValue({ send, close: jest.fn() } as never);
    const scope = new ResponsePolicyTopologyScope();
    const result = await scope.catalog('tenant', 'camera-a');
    expect(result).toMatchObject({ camera: { registryId: 'camera-a', name: 'Entrance', siteId: 'site' }, drawings: [{
      geometryId: 'drawing-a', geometryRevisionId: 'geometry-rev',geometryHash:hash, calibrationVersion: 1, name: 'Queue drawing',
      rules: [{ ruleId: 'queue-rule', ruleRevisionId: 'rule-rev', name: 'queue', alertTypeKey: 'type',
        predicates: [{ predicateIndex: 0, predicate: { predicate: 'queue_depth', comparison: 'gte', value: 5 } }] }],
    }] });
    expect(send).toHaveBeenCalledWith({ cmd: 'cameras.list' }, expect.objectContaining({ tenantId: 'tenant', query: { cameraRef: 'camera-a', limit: 2 } }));
    latestProjection = { ...projection(), calibrationVersion: 2 };
    expect(await scope.catalog('tenant', 'camera-a')).toMatchObject({ drawings: [{ calibrationVersion: 2 }] });
    latestProjection = null;
    await expect(scope.catalog('tenant', 'camera-a')).rejects.toThrow('response_policy_unavailable');
    latestProjection = { ...projection(), calibrationVersion: 0 };
    await expect(scope.catalog('tenant', 'camera-a')).rejects.toThrow('response_policy_unavailable');
    latestProjection = projection();
    const classifiedRule = { ...rule, condition: { ...rule.condition,
      predicates: [{ ...rule.condition.predicates[0], purpose: 'security' }] } };
    latestProjection = { ...projection(), rules: [classifiedRule] };
    expect(await scope.catalog('tenant', 'camera-a')).toMatchObject({ drawings: [{ rules: [{
      ruleRevisionId: 'rule-rev', predicates: [{ predicateIndex: 0, predicate: { purpose: 'security' } }],
    }] }] });
    latestProjection = projection();
    cameraData = [];
    await expect(scope.catalog('tenant', 'camera-a')).rejects.toThrow('response_policy_unavailable');
    cameraData = [cameraRecord, cameraRecord];
    await expect(scope.catalog('tenant', 'camera-a')).rejects.toThrow('response_policy_unavailable');
    cameraData = [null];
    await expect(scope.catalog('tenant', 'camera-a')).rejects.toThrow('response_policy_unavailable');
    cameraData = [{ ...cameraRecord, name: ' ' }];
    await expect(scope.catalog('tenant', 'camera-a')).rejects.toThrow('response_policy_unavailable');
    cameraData = [{ ...cameraRecord, tenantId: 'other' }];
    await expect(scope.catalog('tenant', 'camera-a')).rejects.toThrow('response_policy_unavailable');
    cameraData = [{ ...cameraRecord, siteId: 'other' }];
    await expect(scope.catalog('tenant', 'camera-a')).rejects.toThrow('response_policy_unavailable');
    cameraData = [cameraRecord]; names = { ...presentation, items: [{ ...presentation.items[0], geometries: [] }] };
    await expect(scope.catalog('tenant', 'camera-a')).rejects.toThrow('response_policy_unavailable');
    names = presentation;
    latestProjection = { ...projection(), rules: [{ ...rule, name: ' ' }] };
    await expect(scope.catalog('tenant', 'camera-a')).rejects.toThrow('response_policy_unavailable');
    latestProjection = { ...projection(), rules: [rule, rule] };
    await expect(scope.catalog('tenant', 'camera-a')).rejects.toThrow('response_policy_unavailable');
    latestProjection = projection();
    let reads = 0;
    send.mockImplementation(({ cmd }: { cmd: string }) => {
      if (cmd === 'measurement-config-projection.read') return of({ data: ++reads === 1 ? projection() : { ...projection(), projectionSeq: 2 } });
      return of(cmd === 'cameras.list' ? { data: cameraData } : names);
    });
    await expect(scope.catalog('tenant', 'camera-a')).rejects.toThrow('response_policy_unavailable');
    send.mockImplementation(() => throwError(() => new Error('timeout')));
    await expect(scope.catalog('tenant', 'camera-a')).rejects.toThrow('response_policy_unavailable');
  });

  it('fails closed when an owner read exceeds its timeout', async () => {
    jest.useFakeTimers();
    try {
      jest.mocked(createInternalTcpClient).mockReturnValue({ send: () => NEVER, close: jest.fn() } as never);
      const result = new ResponsePolicyTopologyScope().catalog('tenant', 'camera-a');
      const assertion = expect(result).rejects.toThrow('response_policy_unavailable');
      await jest.advanceTimersByTimeAsync(5_001);
      await assertion;
      const choices = new ResponsePolicyTopologyScope().cameraChoices('tenant', ['camera-a']);
      const choicesAssertion = expect(choices).rejects.toThrow('response_policy_unavailable');
      await jest.advanceTimersByTimeAsync(5_001);
      await choicesAssertion;
    } finally { jest.useRealTimers(); }
  });

  it('maps an unreadable internal token file to owner unavailability', async () => {
    process.env.INTERNAL_SERVICE_TOKEN_FILE = 'nonexistent-response-policy-test-token';
    await expect(new ResponsePolicyTopologyScope().catalog('tenant', 'camera-a')).rejects.toThrow('response_policy_unavailable');
    await expect(new ResponsePolicyTopologyScope().allows(draft(), new Set(['camera-a']))).rejects.toThrow('response_policy_unavailable');
  });
});
