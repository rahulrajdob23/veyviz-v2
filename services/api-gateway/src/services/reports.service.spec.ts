jest.mock('../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { of } from 'rxjs';
import { createHash } from 'node:crypto';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { ReportsService } from './reports.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('ReportsService original artifact access', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
  beforeEach(() => {process.env.INTERNAL_SERVICE_TOKEN = 'artifact-fixture-token';});
  afterAll(() => {
    if (originalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = originalToken;
  });
  const user = {sub: 'viewer-a', principalType: 'user', principalIds: ['group-a']} as never;
  function setup() {
    const bytes = Buffer.from('%PDF-1.7\noriginal');
    const metadata = {reportId: 'run-a', filename: 'original.pdf', contentType: 'application/pdf',
      version: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length,
      generatedAt: '2026-10-02T00:00:00.000Z'};
    const send = jest.fn().mockReturnValue(of({...metadata, bytesBase64: bytes.toString('base64')}));
    mockedCreateInternalTcpClient.mockReturnValue({send} as never);
    const resolver = {resolveAllowedCameraIds: jest.fn().mockResolvedValue(['registry-a'])};
    const service = new ReportsService({currentLocale: () => 'en'} as never, resolver as never);
    return {service, send, resolver, metadata, bytes};
  }
  it('reauthorizes every cold read/refresh using actual principal, permission and IP; public IDs cannot choose scope', async () => {
    const {service, send, resolver, metadata, bytes} = setup();
    const first = await service.artifactRead('tenant-a', 'run-a', true, user, '127.0.0.1');
    expect('bytes' in first && first.bytes).toEqual(bytes);
    send.mockReturnValue(of(metadata));
    await service.artifactRead('tenant-a', 'run-a', false, user, '127.0.0.1');
    expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledTimes(2);
    expect(resolver.resolveAllowedCameraIds).toHaveBeenLastCalledWith('tenant-a', 'user', ['viewer-a', 'group-a'],
      'report.summary.read', '127.0.0.1');
    expect(send).toHaveBeenLastCalledWith({cmd: 'reports.artifact.read'}, expect.objectContaining({
      tenantId: 'tenant-a', reportRunId: 'run-a', allowedCameraIds: ['registry-a'], includeBytes: false}));
    resolver.resolveAllowedCameraIds.mockResolvedValue([]);
    send.mockReturnValue(of({data: []}));
    expect(await service.artifactHistory('tenant-a', user, '127.0.0.1')).toEqual({data: []});
    expect(send).toHaveBeenLastCalledWith({cmd: 'reports.artifact.history'}, expect.objectContaining({allowedCameraIds: []}));
  });
  it('missing principal, resolver, or unavailable IAM never reaches Reports', async () => {
    const {service, send, resolver} = setup();
    await expect(service.artifactRead('tenant-a', 'run-a', false)).rejects.toThrow('Report access authority is unavailable');
    const missing = new ReportsService({currentLocale: () => 'en'} as never);
    await expect(missing.artifactRead('tenant-a', 'run-a', false, user)).rejects.toThrow('Report access authority is unavailable');
    resolver.resolveAllowedCameraIds.mockRejectedValue(new Error('IAM unavailable'));
    await expect(service.artifactHistory('tenant-a', user)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
  it('forwards the selected history site while reauthorizing cameras and keeps all-sites unfiltered', async () => {
    const {service, send, resolver} = setup();
    send.mockReturnValue(of({data: []}));
    await service.artifactHistory('tenant-a', user, '127.0.0.1', 'site-a');
    expect(send).toHaveBeenLastCalledWith({cmd: 'reports.artifact.history'}, expect.objectContaining({
      tenantId: 'tenant-a', site: 'site-a', allowedCameraIds: ['registry-a'],
    }));
    await service.artifactHistory('tenant-a', user, '127.0.0.1', 'all');
    expect(send.mock.calls.at(-1)?.[1]).toHaveProperty('site', 'all');
    expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledTimes(2);
  });
  it.each(['digest', 'size', 'identity', 'base64', 'storage'])('refuses %s corruption without exposing private receipt fields', async variant => {
    const {service, send, metadata, bytes} = setup();
    const value: any = {...metadata, bytesBase64: bytes.toString('base64')};
    if (variant === 'digest') value.version = 'a'.repeat(64);
    if (variant === 'size') value.sizeBytes++;
    if (variant === 'identity') value.reportId = 'another-run';
    if (variant === 'base64') value.bytesBase64 += '\n';
    if (variant === 'storage') value.objectKey = 'private-object';
    send.mockReturnValue(of(value));
    await expect(service.artifactRead('tenant-a', 'run-a', true, user)).rejects.toThrow('Report artifact is unavailable');
  });
});

describe('ReportsService delivery proofs', () => {
  const user = { sub: 'viewer-a', principalType: 'user' } as never;
  const sourceIp = '127.0.0.1';
  const createService = () => new ReportsService({ currentLocale: () => 'en' } as never, {
    resolveAllowedCameraIds: jest.fn().mockResolvedValue(['registry-a']),
    resolvePermissions: jest.fn().mockResolvedValue([]),
  } as never);
  it('preserves browser prepare/commit and the same retry key through the existing template command', async () => {
    const send = jest.fn().mockReturnValue(of({ data: {}, html: '<html></html>' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = createService();
    const selection = { phase: 'commit' as const, reportRunId: 'prepared-run', factIds: ['C-001', 'C-002'] };
    for (const browserSummary of [{ phase: 'prepare' as const }, selection]) {
      await service.templateData(60_000, 'site-a', 'tenant-a', 'browser-report-001', 'UTC', browserSummary, user, sourceIp);
      expect(send).toHaveBeenLastCalledWith({ cmd: 'reports.template_data' }, expect.objectContaining({
        tenantId: 'tenant-a', idempotencyKey: 'browser-report-001', windowMs: 60_000, site: 'site-a',
        timezone: 'UTC', locale: 'en', browserSummary,
      }));
    }
  });
  it('preserves the preview key through the internal template contract for data and HTML', async () => {
    const send = jest.fn().mockReturnValue(of({ data: {}, html: '<html></html>' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = createService();
    await service.templateData(60_000, 'site-a', 'tenant-a', 'preview-report-123', 'America/New_York', undefined, user, sourceIp);
    await service.templateHtml(60_000, 'site-a', 'tenant-a', 'preview-report-123', 'America/New_York', user, sourceIp);
    for (const command of ['reports.template_data', 'reports.template_html']) {
      expect(send).toHaveBeenCalledWith({ cmd: command }, expect.objectContaining({
        tenantId: 'tenant-a', site: 'site-a', windowMs: 60_000, locale: 'en',
        idempotencyKey: 'preview-report-123', timezone: 'America/New_York',
      }));
    }
  });
  it('forwards the report retry key to the owner without generating a new key', async () => {
    const send = jest.fn().mockReturnValue(of({ reportId: 'report-1' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = createService();
    await service.run('tenant-a', {
      idempotencyKey: 'retry-report-123',
      timezone: 'America/New_York',
      email: false,
    }, user, sourceIp);
    expect(send).toHaveBeenCalledWith(
      { cmd: 'reports.run' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        idempotencyKey: 'retry-report-123', timezone: 'America/New_York',
      }),
    );
  });
  it('forwards current authority through the legacy run and summary wrappers', async () => {
    const send = jest.fn().mockReturnValue(of({ data: {} }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = createService();
    await service.runFromGateway(60_000, 'site-a', 'tenant-a', false, undefined, undefined, undefined, user, sourceIp);
    await service.summaryData(60_000, 'site-a', 'tenant-a', user, sourceIp);
    for (const command of ['reports.run', 'reports.summary'])
      expect(send).toHaveBeenCalledWith({ cmd: command }, expect.objectContaining({ generationScope: {
        tenantId: 'tenant-a', principalId: 'viewer-a', allowedCameraIds: ['registry-a'], tenantWideAuthority: false,
      } }));
  });
  it('forwards an empty inventory only for a tenant-wide summary reader', async () => {
    const send = jest.fn().mockReturnValue(of({}));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const resolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue([]),
      resolvePermissions: jest.fn().mockResolvedValue([]),
    };
    const service = new ReportsService({ currentLocale: () => 'en' } as never, resolver as never);
    const input = { windowMs: 60_000, site: 'all' };
    await expect(service.summary('tenant-a', input, user, sourceIp)).rejects.toThrow('Report camera authority is unavailable');
    expect(send).not.toHaveBeenCalled();

    resolver.resolvePermissions.mockResolvedValue(['report.summary.read', 'report.jobs.execute']);
    resolver.resolveAllowedCameraIds.mockResolvedValueOnce(undefined);
    await expect(service.summary('tenant-a', input, user, sourceIp)).rejects.toThrow('Report camera authority is unavailable');
    expect(send).not.toHaveBeenCalled();

    await service.summary('tenant-a', input, user, sourceIp);
    expect(send).toHaveBeenCalledWith({ cmd: 'reports.summary' }, expect.objectContaining({
      generationScope: { tenantId: 'tenant-a', principalId: 'viewer-a', allowedCameraIds: [], tenantWideAuthority: true },
    }));
    await expect(service.run('tenant-a', { ...input, email: false }, user, sourceIp)).rejects.toThrow('Report camera authority is unavailable');
    expect(send).toHaveBeenCalledTimes(1);
  });
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  it('returns only sanitized, masked delivery proof fields', async () => {
    const recipientHash = `sha256:${'b'.repeat(64)}`;
    const send = jest.fn().mockReturnValue(
      of({
        data: [
          {
            id: 'job-1',
            tenantId: 'tenant-a',
            sourceDomain: 'reports',
            sourceId: 'report-run-1',
            recipient: 'Owner@example.com',
            recipientHash,
            recipientMasked: 'Owner@example.com',
            channel: 'email',
            provider: 'smtp',
            status: 'sent',
            providerMessageId: 'smtp-report-1',
            attemptCount: 1,
            acceptedAt: '2026-07-10T10:00:00.000Z',
            failureReason:
              'Previous error for Owner@example.com token="provider-token"',
            payload: {
              to: 'Owner@example.com',
              attachments: [{ contentBase64: 'large-pdf-payload' }],
            },
            payloadSummary: {
              signedUrl:
                'https://storage.googleapis.com/reports/file.pdf?GoogleAccessId=signer',
            },
            providerRawResponse: { apiKey: 'provider-secret' },
            smtpPassword: 'smtp-secret',
          },
        ],
      }),
    );
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new ReportsService({
      currentLocale: jest.fn().mockReturnValue('en'),
    } as never);

    const response = await service.listDeliveries('tenant-a', {
      sourceId: 'report-run-1',
    });

    expect(response).toEqual({
      data: [
        {
          id: 'job-1',
          tenantId: 'tenant-a',
          sourceDomain: 'reports',
          sourceId: 'report-run-1',
          channel: 'email',
          provider: 'smtp',
          status: 'sent',
          providerMessageId: 'smtp-report-1',
          attemptCount: 1,
          acceptedAt: '2026-07-10T10:00:00.000Z',
          recipientHash,
          recipientMasked: 'o***r@example.com',
          failureReason:
            'Previous error for [redacted-email] token=[redacted-secret]',
        },
      ],
    });
    const serialized = JSON.stringify(response);
    expect(serialized).not.toContain('Owner@example.com');
    expect(serialized).not.toContain('provider-token');
    expect(serialized).not.toContain('provider-secret');
    expect(serialized).not.toContain('smtp-secret');
    expect(serialized).not.toContain('GoogleAccessId');
    expect(serialized).not.toContain('large-pdf-payload');
    expect(serialized).not.toContain('payload');
    expect(send).toHaveBeenCalledWith(
      { cmd: 'notification-deliveries.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        sourceDomain: 'reports',
        sourceId: 'report-run-1',
        internalToken: 'test-internal-token',
      }),
    );
  });
});


describe('Reports generation current camera authority', () => {
  const previous = process.env.INTERNAL_SERVICE_TOKEN;
  beforeEach(() => {process.env.INTERNAL_SERVICE_TOKEN = 'generation-fixture-token';});
  afterAll(() => {if (previous === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = previous;});
  function setup() {
    const send = jest.fn().mockReturnValue(of({data: {}}));
    mockedCreateInternalTcpClient.mockReturnValue({send} as never);
    const resolver = {resolveAllowedCameraIds: jest.fn().mockResolvedValue(['registry-a']),
      resolvePermissions: jest.fn().mockResolvedValue([])};
    const service = new ReportsService({currentLocale: () => 'en'} as never, resolver as never);
    return {service, send, resolver};
  }
  const user = {sub:'viewer-a', principalType:'user', principalIds:['group-a']} as never;
  it('overwrites body authority and does not infer tenant authority from camera membership', async () => {
    const {service,send,resolver} = setup();
    await service.buildTemplateData('tenant-a', {site:'site-a', generationScope:{allowedCameraIds:['registry-b'],tenantWideAuthority:true}} as never, user, '127.0.0.1');
    expect(send).toHaveBeenLastCalledWith({cmd:'reports.template_data'}, expect.objectContaining({generationScope:{
      tenantId:'tenant-a',principalId:'viewer-a',allowedCameraIds:['registry-a'],tenantWideAuthority:false}}));
    expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a','user',['viewer-a','group-a'],'report.template_data.read','127.0.0.1');
    expect(resolver.resolvePermissions).toHaveBeenCalledWith('tenant-a','user','group-a',{sourceIp:'127.0.0.1'});
    resolver.resolveAllowedCameraIds.mockResolvedValue([]);
    await expect(service.buildTemplateData('tenant-a',{site:'site-a'},user)).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('uses each operation permission and repeats current resolution rather than token claims', async () => {
    const {service,send,resolver} = setup();
    resolver.resolvePermissions.mockResolvedValue(['report.jobs.execute']);
    await service.run('tenant-a',{site:'site-a'},user);
    expect(send.mock.calls.at(-1)?.[1].generationScope.tenantWideAuthority).toBe(true);
    await service.summary('tenant-a',{site:'site-a'},user);
    expect(send.mock.calls.at(-1)?.[1].generationScope.tenantWideAuthority).toBe(false);
    expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledTimes(2);
    await expect(service.run('tenant-a',{site:'site-a'})).rejects.toThrow();
    await expect(service.run('tenant-a',{site:'site-a'},{sub:'machine',principalType:'client'} as never)).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(2);
  });
});


describe('report generation request authority', () => {
  const oldToken = process.env.INTERNAL_SERVICE_TOKEN;
  const user = { sub: 'user-a', principalType: 'user', principalIds: ['group-a'] } as never;
  const input = { idempotencyKey: 'request-001', site: 'site-a', from: '2026-10-01T00:00:00.000Z',
    to: '2026-10-02T00:00:00.000Z', timezone: 'UTC', targetRevision: 4 };
  const setup = () => {
    const send = jest.fn().mockReturnValue(of({ reportRunId: 'run-a', status: 'queued' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const resolver = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera-b', 'camera-a', 'camera-a']),
      resolvePermissions: jest.fn().mockResolvedValue([]) };
    return { service: new ReportsService({ currentLocale: () => 'en' } as never, resolver as never), send, resolver };
  };
  beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token'; });
  afterAll(() => { if (oldToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = oldToken; });

  it('reauthorizes each queue/read under its own permission and passes only stamped owner authority', async () => {
    const { service, send, resolver } = setup();
    const queued = await service.generationRequest('tenant-a', { operation: 'queue', input }, user, '127.0.0.1');
    expect(queued).toEqual({ reportRunId: 'run-a', status: 'queued' });
    expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a', 'user', ['user-a', 'group-a'], 'report.jobs.execute', '127.0.0.1');
    expect(send).toHaveBeenLastCalledWith({ cmd: 'reports.template_data' }, expect.objectContaining({
      tenantId: 'tenant-a', locale: 'en', internalToken: 'test-internal-token', generationRequest: { operation: 'queue', input },
      generationScope: { tenantId: 'tenant-a', principalId: 'user-a', allowedCameraIds: ['camera-a', 'camera-b'], tenantWideAuthority: false },
    }));
    await service.generationRequest('tenant-a', { operation: 'read', reportRunId: 'run-a' }, user, '127.0.0.1');
    expect(resolver.resolveAllowedCameraIds).toHaveBeenLastCalledWith('tenant-a', 'user', ['user-a', 'group-a'], 'report.template_data.read', '127.0.0.1');
    expect(send.mock.calls[1][1].generationRequest).toEqual({ operation: 'read', reportRunId: 'run-a' });
    expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledTimes(2);
  });

  it('uses only the supplied subject and fresh IAM for internal authority, without source IP or carried groups', async () => {
    const { service, resolver } = setup();
    resolver.resolvePermissions.mockResolvedValue(['report.jobs.execute']);
    await expect(service.generationAuthority('tenant-a', 'user-a')).resolves.toEqual({
      tenantId: 'tenant-a', principalId: 'user-a', allowedCameraIds: ['camera-a', 'camera-b'], tenantWideAuthority: true,
    });
    expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a', 'user', ['user-a'], 'report.jobs.execute', undefined);
    expect(resolver.resolvePermissions).toHaveBeenCalledTimes(1);
    expect(resolver.resolvePermissions).toHaveBeenCalledWith('tenant-a', 'user', 'user-a', { sourceIp: undefined });
  });

  it('fails closed on missing or unavailable authority and rejects forged owner requests', async () => {
    const { service, send, resolver } = setup();
    await expect(service.generationRequest('tenant-a', { operation: 'queue', input }, undefined)).rejects.toThrow();
    resolver.resolveAllowedCameraIds.mockResolvedValueOnce([]);
    await expect(service.generationAuthority('tenant-a', 'user-a')).rejects.toThrow();
    resolver.resolveAllowedCameraIds.mockRejectedValueOnce(new Error('IAM unavailable'));
    await expect(service.generationAuthority('tenant-a', 'user-a')).rejects.toThrow();
    resolver.resolvePermissions.mockRejectedValueOnce(new Error('IAM unavailable'));
    await expect(service.generationAuthority('tenant-a', 'user-a')).rejects.toThrow();
    await expect(service.generationRequest('tenant-a', { operation: 'queue', input: { ...input, allowedCameraIds: ['other'] } } as never, user)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
});
