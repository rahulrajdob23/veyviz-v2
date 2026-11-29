import {
  ForensicsProcessorAdapterService,
  assertApprovedSourceUrl,
  assertRecordingSourceUrl,
} from './processor-adapter.service';

describe('processor adapter helpers', () => {
  it('rejects unapproved source urls', () => {
    expect(() =>
      assertApprovedSourceUrl('https://example.com/video.mp4', ['allowed.example.com']),
    ).toThrow(/allowlist/i);
  });

  it('allows signed recording urls on approved hosts', () => {
    expect(() =>
      assertRecordingSourceUrl('https://allowed.example.com/video.mp4?Expires=123&Signature=abc', [
        'allowed.example.com',
      ]),
    ).not.toThrow();
  });
});

describe('ForensicsProcessorAdapterService', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      FORENSICS_ALLOWED_SOURCE_HOSTS: 'allowed.example.com',
      FORENSICS_ENFORCE_ALLOWED_PROCESSOR_BASE_URLS: 'true',
      FORENSICS_ALLOWED_PROCESSOR_BASE_URLS: 'https://processor.example.com/api',
      FORENSICS_PROCESSOR_BASE_URL: 'https://processor.example.com/api',
      FORENSICS_PROCESSOR_CALLBACK_BASE_URL: 'https://hub.example.com',
      FORENSICS_PROCESSOR_TIMEOUT_MS: '100',
      FORENSICS_PROCESSOR_RETRIES: '0',
    };
    global.fetch = jest.fn(
      async () =>
        new Response(JSON.stringify({ job_id: 'job-1' }), {
          status: 202,
          headers: { 'content-type': 'application/json' },
        }),
    ) as typeof fetch;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it('builds the callback url and submits tasks', async () => {
    const adapter = new ForensicsProcessorAdapterService();
    expect(adapter.isEnabled()).toBe(true);
    expect(adapter.buildCallbackUrl()).toBe(
      'https://hub.example.com/ingest-api/api/forensics/callbacks/search-results',
    );

    const result = await adapter.submitSearchTask({
      searchId: 'search-1',
      taskId: 'task-1',
      tenantId: 'tenant-a',
      source: {
        type: 'approvedUrl',
        url: 'https://allowed.example.com/video.mp4',
      },
      person: {
        personId: 'person-1',
        personName: 'Person 1',
        faceUrl: 'https://allowed.example.com/face.jpg',
      },
      callbackUrl: adapter.buildCallbackUrl(),
    });

    expect(result.accepted).toBe(true);
    expect(result.externalJobId).toBe('job-1');
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith(
      'https://processor.example.com/api/forensics/searches',
      expect.objectContaining({
        headers: expect.objectContaining({
          'x-veyviz-tenant-id': 'tenant-a',
        }),
      }),
    );
  });

  it('preserves additive face refs on the processor request body', async () => {
    const adapter = new ForensicsProcessorAdapterService();

    await adapter.submitSearchTask({
      searchId: 'search-face-ref',
      taskId: 'task-face-ref',
      tenantId: 'tenant-a',
      source: {
        type: 'approvedUrl',
        url: 'https://allowed.example.com/video.mp4',
      },
      person: {
        personId: 'person-face-ref',
        personName: 'Person Face Ref',
        faceUrl: 'https://allowed.example.com/face.jpg',
        faceRef: 'face-ref-123',
      },
      callbackUrl: adapter.buildCallbackUrl(),
    });

    const fetchMock = global.fetch as unknown as { mock: { calls: unknown[][] } };
    const init = fetchMock.mock.calls[0][1] as { body?: string };
    const parsed = JSON.parse(init.body ?? '{}');
    expect(parsed.person.faceRef).toBe('face-ref-123');
    expect(parsed.person.faceUrl).toBe('https://allowed.example.com/face.jpg');
  });

  it('does not start an expired delivery or fall back to a default endpoint for a leased send', async () => {
    const adapter = new ForensicsProcessorAdapterService();
    const input = {
      searchId: 'search-a', taskId: 'task-a', tenantId: 'tenant-a',
      source: { type: 'approvedUrl' as const, url: 'https://allowed.example.com/video.mp4' },
      person: { personId: 'person-a', personName: 'Person', faceUrl: 'https://allowed.example.com/face.jpg' },
      callbackUrl: adapter.buildCallbackUrl(),
    };
    await expect(adapter.submitSearchTask({ ...input, deliveryLeaseExpiresAt: Date.now() + 1000 }))
      .rejects.toThrow(/destination is unavailable/);
    await expect(adapter.submitSearchTask({
      ...input, processorEndpointUrl: 'https://processor.example.com/api/forensics/searches',
      deliveryLeaseExpiresAt: Date.now(),
    })).rejects.toThrow(/deadline elapsed/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('continues enforcing the delivery lease after response headers while the processor body stalls', async () => {
    jest.useFakeTimers();
    try {
      const stalledBody = jest.fn();
      jest.mocked(global.fetch).mockImplementation(async (_url, init) => {
        stalledBody.mockImplementation(() => new Promise<never>((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
        ));
        return { ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: stalledBody } as unknown as Response;
      });
      const adapter = new ForensicsProcessorAdapterService();
      const pending = adapter.submitSearchTask({
        searchId: 'search-a', taskId: 'task-a', tenantId: 'tenant-a',
        source: { type: 'approvedUrl', url: 'https://allowed.example.com/video.mp4' },
        person: { personId: 'person-a', personName: 'Person', faceUrl: 'https://allowed.example.com/face.jpg' },
        callbackUrl: adapter.buildCallbackUrl(), processorEndpointUrl: 'https://processor.example.com/api/forensics/searches',
        deliveryLeaseExpiresAt: Date.now() + 20,
      });
      const outcome = expect(pending).rejects.toThrow(/deadline elapsed/);
      await jest.advanceTimersByTimeAsync(19);
      expect(stalledBody).toHaveBeenCalledTimes(1);
      const init = jest.mocked(global.fetch).mock.calls[0][1];
      expect(init?.signal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await outcome;
      expect(init?.signal?.aborted).toBe(true);
      expect(global.fetch).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('submits to a tenant-configured processor endpoint under the allowlist', async () => {
    const adapter = new ForensicsProcessorAdapterService();

    await adapter.submitSearchTask({
      searchId: 'search-tenant-endpoint',
      taskId: 'task-tenant-endpoint',
      tenantId: 'tenant-a',
      processorEndpointUrl: 'https://processor.example.com/api/tenant-a/forensics/process',
      source: {
        type: 'approvedUrl',
        url: 'https://allowed.example.com/video.mp4',
      },
      person: {
        personId: 'person-tenant-endpoint',
        personName: 'Tenant Endpoint Person',
        faceUrl: 'https://allowed.example.com/face.jpg',
      },
      callbackUrl: adapter.buildCallbackUrl(),
    });

    expect(global.fetch).toHaveBeenCalledWith(
      'https://processor.example.com/api/tenant-a/forensics/process',
      expect.objectContaining({
        method: 'POST',
      }),
    );
  });

  it('rejects a tenant-configured processor endpoint outside the allowlist', async () => {
    const adapter = new ForensicsProcessorAdapterService();

    await expect(
      adapter.submitSearchTask({
        searchId: 'search-bad-endpoint',
        taskId: 'task-bad-endpoint',
        tenantId: 'tenant-a',
        processorEndpointUrl: 'https://evil.example.com/api/forensics/process',
        source: {
          type: 'approvedUrl',
          url: 'https://allowed.example.com/video.mp4',
        },
        person: {
          personId: 'person-bad-endpoint',
          personName: 'Bad Endpoint Person',
          faceUrl: 'https://allowed.example.com/face.jpg',
        },
        callbackUrl: adapter.buildCallbackUrl(),
      }),
    ).rejects.toThrow(/outbound allowlist/i);
  });

  it('submits recording tasks with signed source urls', async () => {
    const adapter = new ForensicsProcessorAdapterService();

    const result = await adapter.submitSearchTask({
      searchId: 'search-3',
      taskId: 'task-3',
      tenantId: 'tenant-a',
      source: {
        type: 'recording',
        recordingId: 'recording-1',
        url: 'https://allowed.example.com/video.mp4?Expires=123&Signature=abc',
      },
      person: {
        personId: 'person-3',
        personName: 'Person 3',
        faceUrl: 'https://allowed.example.com/face.jpg',
      },
      callbackUrl: adapter.buildCallbackUrl(),
    });

    expect(result.accepted).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('allows direct processor base url when allowlist enforcement is disabled', async () => {
    process.env.FORENSICS_ENFORCE_ALLOWED_PROCESSOR_BASE_URLS = 'false';
    delete process.env.FORENSICS_ALLOWED_PROCESSOR_BASE_URLS;
    process.env.FORENSICS_PROCESSOR_BASE_URL = 'https://processor-direct.example.com/api';

    const adapter = new ForensicsProcessorAdapterService();
    const result = await adapter.submitSearchTask({
      searchId: 'search-2',
      taskId: 'task-2',
      tenantId: 'tenant-a',
      source: {
        type: 'approvedUrl',
        url: 'https://allowed.example.com/video.mp4',
      },
      person: {
        personId: 'person-2',
        personName: 'Person 2',
        faceUrl: 'https://allowed.example.com/face.jpg',
      },
      callbackUrl: adapter.buildCallbackUrl(),
    });

    expect(result.accepted).toBe(true);
    expect(global.fetch).toHaveBeenCalledWith(
      'https://processor-direct.example.com/api/forensics/searches',
      expect.objectContaining({
        method: 'POST',
      }),
    );
  });

  it('allows an allowlisted internal http processor base url when explicitly enabled', async () => {
    process.env.FORENSICS_ALLOW_INTERNAL_HTTP_PROCESSOR_URLS = 'true';
    process.env.FORENSICS_ALLOWED_PROCESSOR_BASE_URLS = 'http://10.20.30.40:8080/api';
    process.env.FORENSICS_PROCESSOR_BASE_URL = 'http://10.20.30.40:8080/api';

    const adapter = new ForensicsProcessorAdapterService();
    const result = await adapter.submitSearchTask({
      searchId: 'search-internal-1',
      taskId: 'task-internal-1',
      tenantId: 'tenant-a',
      source: {
        type: 'approvedUrl',
        url: 'https://allowed.example.com/video.mp4',
      },
      person: {
        personId: 'person-internal-1',
        personName: 'Internal Processor Person',
        faceUrl: 'https://allowed.example.com/face.jpg',
      },
      callbackUrl: adapter.buildCallbackUrl(),
    });

    expect(result.accepted).toBe(true);
    expect(global.fetch).toHaveBeenCalledWith(
      'http://10.20.30.40:8080/api/forensics/searches',
      expect.objectContaining({
        method: 'POST',
      }),
    );
  });

  it('allows a direct internal http processor base url when explicitly enabled', async () => {
    process.env.FORENSICS_ENFORCE_ALLOWED_PROCESSOR_BASE_URLS = 'false';
    delete process.env.FORENSICS_ALLOWED_PROCESSOR_BASE_URLS;
    process.env.FORENSICS_ALLOW_INTERNAL_HTTP_PROCESSOR_URLS = 'true';
    process.env.FORENSICS_PROCESSOR_BASE_URL = 'http://10.20.30.40:8080/api';

    const adapter = new ForensicsProcessorAdapterService();
    const result = await adapter.submitSearchTask({
      searchId: 'search-internal-2',
      taskId: 'task-internal-2',
      tenantId: 'tenant-a',
      source: {
        type: 'approvedUrl',
        url: 'https://allowed.example.com/video.mp4',
      },
      person: {
        personId: 'person-internal-2',
        personName: 'Internal Direct Person',
        faceUrl: 'https://allowed.example.com/face.jpg',
      },
      callbackUrl: adapter.buildCallbackUrl(),
    });

    expect(result.accepted).toBe(true);
    expect(global.fetch).toHaveBeenCalledWith(
      'http://10.20.30.40:8080/api/forensics/searches',
      expect.objectContaining({
        method: 'POST',
      }),
    );
  });

  it('does not repeat a processor POST after an ambiguous server response', async () => {
    global.fetch = jest.fn(async () => new Response('unavailable', { status: 503 })) as typeof fetch;
    const adapter = new ForensicsProcessorAdapterService();
    await expect(adapter.submitSearchTask({
      tenantId: 'tenant-a', searchId: 'search-1', taskId: 'task-1', callbackUrl: 'https://hub.example.com/callback',
      source: { type: 'approvedUrl', url: 'https://allowed.example.com/video.mp4' },
      person: { personId: 'person-1', personName: 'Person 1', faceUrl: 'https://allowed.example.com/face.jpg' },
    })).rejects.toThrow();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('still requires processor base url when allowlist enforcement is disabled', () => {
    process.env.FORENSICS_ENFORCE_ALLOWED_PROCESSOR_BASE_URLS = 'false';
    delete process.env.FORENSICS_ALLOWED_PROCESSOR_BASE_URLS;
    delete process.env.FORENSICS_PROCESSOR_BASE_URL;

    expect(() => new ForensicsProcessorAdapterService()).toThrow(
      /FORENSICS_PROCESSOR_BASE_URL is required/i,
    );
  });

  it('starts in disabled mode without processor endpoint values', () => {
    process.env.FORENSICS_PROCESSOR_ENABLED = 'false';
    delete process.env.FORENSICS_ALLOWED_SOURCE_HOSTS;
    delete process.env.FORENSICS_ALLOWED_PROCESSOR_BASE_URLS;
    delete process.env.FORENSICS_PROCESSOR_BASE_URL;
    delete process.env.FORENSICS_PROCESSOR_CALLBACK_BASE_URL;

    const adapter = new ForensicsProcessorAdapterService();

    expect(adapter.isEnabled()).toBe(false);
    expect(() => adapter.buildCallbackUrl()).toThrow(/disabled/i);
  });

  it('rejects private processor targets even when allowlist enforcement is disabled', () => {
    process.env.FORENSICS_ENFORCE_ALLOWED_PROCESSOR_BASE_URLS = 'false';
    delete process.env.FORENSICS_ALLOWED_PROCESSOR_BASE_URLS;
    process.env.FORENSICS_PROCESSOR_BASE_URL = 'https://processor.internal/api';

    expect(() => new ForensicsProcessorAdapterService()).toThrow(/private hostnames/i);
  });

  it('rejects public http processor targets even when internal http mode is enabled', () => {
    process.env.FORENSICS_ENFORCE_ALLOWED_PROCESSOR_BASE_URLS = 'false';
    delete process.env.FORENSICS_ALLOWED_PROCESSOR_BASE_URLS;
    process.env.FORENSICS_ALLOW_INTERNAL_HTTP_PROCESSOR_URLS = 'true';
    process.env.FORENSICS_PROCESSOR_BASE_URL = 'http://processor.example.com/api';

    expect(() => new ForensicsProcessorAdapterService()).toThrow(
      /http only for private\/internal targets/i,
    );
  });
});
