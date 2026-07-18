import { PolicyAuditController } from './policy-audit.controller';
import type { PolicyAuditRuntimeService } from './policy-audit-runtime.service';

type PolicyAuditRuntimeMock = Pick<
  PolicyAuditRuntimeService,
  'list' | 'listByAction' | 'listByActions' | 'record' | 'verifyChain'
>;

describe('PolicyAuditController', () => {
  const previousEnv = { ...process.env };

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  afterEach(() => {
    process.env = { ...previousEnv };
    jest.resetAllMocks();
  });

  it('accepts legacy iam.audit.record and delegates to native persistence service', async () => {
    const runtime: Pick<PolicyAuditRuntimeMock, 'record'> = {
      record: jest.fn().mockResolvedValue({ ok: true }),
    };
    const controller = new PolicyAuditController(runtime as PolicyAuditRuntimeService);

    await expect(
      controller.recordLegacy({
        internalToken: 'test-internal-token',
        tenantId: 'tenant-a',
        body: {
          actorId: 'user-1',
          action: 'iam.permission.enforce',
          decision: 'allow',
          context: { permissionId: 'iam.audit.read' },
        },
        requestId: 'req-1',
      }),
    ).resolves.toEqual({ ok: true });

    expect(runtime.record).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      actorId: 'user-1',
      action: 'iam.permission.enforce',
      decision: 'allow',
      context: { permissionId: 'iam.audit.read' },
      requestId: 'req-1',
      reason: undefined,
      sourceIp: undefined,
      userAgent: undefined,
      writeSource: undefined,
    });
  });

  it('accepts legacy iam.audit.list and preserves tenant scoping', async () => {
    const runtime: Pick<PolicyAuditRuntimeMock, 'list'> = {
      list: jest.fn().mockResolvedValue({ data: [] }),
    };
    const controller = new PolicyAuditController(runtime as PolicyAuditRuntimeService);

    await expect(
      controller.listLegacy({
        internalToken: 'test-internal-token',
        tenantId: 'tenant-a',
        query: { limit: 25 },
      }),
    ).resolves.toEqual({ data: [] });

    expect(runtime.list).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      limit: 25,
    });
  });

  it('rejects requests without the internal token', async () => {
    const runtime: Pick<PolicyAuditRuntimeMock, 'list'> = {
      list: jest.fn(),
    };
    const controller = new PolicyAuditController(runtime as PolicyAuditRuntimeService);

    expect(() =>
      controller.list({
        tenantId: 'tenant-a',
      }),
    ).toThrow('invalid internal token');
    expect(runtime.list).not.toHaveBeenCalled();
  });

  it('rejects blank tenant before policy-audit list delegation', () => {
    const runtime: Pick<PolicyAuditRuntimeMock, 'list'> = {
      list: jest.fn(),
    };
    const controller = new PolicyAuditController(runtime as PolicyAuditRuntimeService);

    expect(() =>
      controller.list({
        internalToken: 'test-internal-token',
        tenantId: '   ',
      }),
    ).toThrow('tenantId is required');
    expect(runtime.list).not.toHaveBeenCalled();
  });

  it('preserves tenant scoping for policy-audit list-by-action delegation', async () => {
    const runtime: Pick<PolicyAuditRuntimeMock, 'listByAction'> = {
      listByAction: jest.fn().mockResolvedValue({ data: [] }),
    };
    const controller = new PolicyAuditController(runtime as PolicyAuditRuntimeService);

    await expect(
      controller.listByAction({
        internalToken: 'test-internal-token',
        tenantId: ' tenant-a ',
        actionPrefix: 'iam.',
        query: { limit: '10' },
      }),
    ).resolves.toEqual({ data: [] });

    expect(runtime.listByAction).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      actionPrefix: 'iam.',
      limit: 10,
    });
  });

  it('preserves tenant scoping for policy-audit list-by-actions delegation', async () => {
    const runtime: Pick<PolicyAuditRuntimeMock, 'listByActions'> = {
      listByActions: jest.fn().mockResolvedValue({ data: [] }),
    };
    const controller = new PolicyAuditController(runtime as PolicyAuditRuntimeService);

    await expect(
      controller.listByActions({
        internalToken: 'test-internal-token',
        tenantId: ' tenant-b ',
        actionPrefixes: ['iam.', 'legal.'],
        actorId: ' user-1 ',
      }),
    ).resolves.toEqual({ data: [] });

    expect(runtime.listByActions).toHaveBeenCalledWith({
      tenantId: 'tenant-b',
      actionPrefixes: ['iam.', 'legal.'],
      limit: undefined,
      actorId: 'user-1',
    });
  });

  it('authenticates and delegates tenant-scoped chain verification without exposing rows', async () => {
    const aggregate = { status: 'valid' as const, entriesChecked: 4, invalidEntries: 0 };
    const runtime: Pick<PolicyAuditRuntimeMock, 'verifyChain'> = {
      verifyChain: jest.fn().mockResolvedValue(aggregate),
    };
    const controller = new PolicyAuditController(runtime as PolicyAuditRuntimeService);

    await expect(
      controller.verifyChain({
        internalToken: 'test-internal-token',
        tenantId: ' tenant-a ',
      }),
    ).resolves.toEqual(aggregate);

    expect(runtime.verifyChain).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
    expect(aggregate).not.toHaveProperty('rows');
  });
});
