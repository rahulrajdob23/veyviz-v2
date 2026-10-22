import { createPublicKey, generateKeyPairSync } from 'crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeJwt, importPKCS8, SignJWT } from 'jose';
import { streamTicketJwk } from '@veyviz/contracts/dist/direct-feed-ticket';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PRIVATE_KEY_PEM = privateKey.export({
  format: 'pem',
  type: 'pkcs8',
});
const RSA_PRIVATE_KEY_PEM = privateKey.export({
  format: 'pem',
  type: 'pkcs1',
});

function toPem(value: string | Buffer) {
  return typeof value === 'string' ? value : value.toString('utf8');
}

describe('RtspAuthService', () => {
  jest.setTimeout(60_000);

  it('signs deterministic five-minute AI leases with short control admission and rejects longer leases', async () => {
    const service = await createService();
    const issuedAt = Math.floor(Date.now() / 1000);
    const grant = { tenantId: 'demo', subject: 'ai', agentId: 'agent', cameraId: 'cam',
      path: 'tenants/demo/agents/agent/cam/hd_ai', sessionId: 'session', revision: 1,
      issuedAt, leaseExpiresAt: issuedAt + 300, sessionAction: 'prepare' as const };
    const token = await service.issueAiSessionLease(grant);
    expect(await service.issueAiSessionLease(grant)).toBe(token);
    expect(decodeJwt(token)).toMatchObject({ ticketKind: 'lease', sessionAction: 'prepare',
      leaseExpiresAt: issuedAt + 300, exp: issuedAt + 30, iat: issuedAt,
      principalType: 'client', variant: 'hd_ai', sessionId: 'session', revision: 1 });
    await expect(service.issueAiSessionLease({ ...grant, leaseExpiresAt: issuedAt + 301 })).rejects.toThrow('invalid AI session lease');
    await expect(service.issueAiSessionLease({ ...grant, path: 'tenants/other/agents/agent/cam/hd_ai' })).rejects.toThrow();
  });

  it('issues a short camera/session-bound viewer assertion with a separate audience', async () => {
    const service = await createService();
    const issued = await service.issueViewerPeerTicket({
      variant: 'sd', route: 'p2p', policyRevision: 1,
      tenantId: 'demo', subject: 'viewer', agentId: 'agent', cameraId: 'cam',
      resourceId: 'canonical', sessionId: 'session',
    });
    const claims = decodeJwt(issued.ticket);
    expect(claims).toMatchObject({
      aud: 'veyviz-viewer-peer:demo:agent', sub: 'viewer', tenant: 'demo',
      agentId: 'agent', cameraId: 'cam', resourceId: 'canonical', sessionId: 'session',
      principalType: 'user', variant: 'sd', route: 'p2p', policyRevision: 1, ticketKind: 'viewer_peer',
    });
    expect(claims.exp! - claims.iat!).toBe(30);
    expect(claims.jti).toBeTruthy();
  });

  const originalViewerUsername = process.env.MEDIA_MTX_VIEWER_USERNAME;
  const originalViewerPassword = process.env.MEDIA_MTX_VIEWER_PASSWORD;
  const originalPrivateKey = process.env.RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM;
  const originalPrivateKeyAlt = process.env.RTSP_PUBLISH_JWT_PRIVATE_KEY;
  const originalPrivateKeyFile =
    process.env.RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM_FILE;
  const originalPrivateKeyAltFile =
    process.env.RTSP_PUBLISH_JWT_PRIVATE_KEY_FILE;
  const originalPublishTtl = process.env.RTSP_PUBLISH_JWT_TTL_SEC;
  const originalReadTtl = process.env.RTSP_READ_JWT_TTL_SEC;
  const originalDirectReadTtl = process.env.DIRECT_READ_JWT_TTL_SEC;
  const originalPublishBase = process.env.RTSP_PUBLISH_PUBLIC_BASE;
  const originalReadBase = process.env.MEDIA_MTX_RTSP_PUBLIC_BASE;
  const originalControlBase = process.env.MEDIA_MTX_CONTROL_API_BASE;
  const originalInternalReadCidrs = process.env.MEDIA_MTX_INTERNAL_READ_CIDRS;
  const originalInternalReadBypass =
    process.env.MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED;
  const originalStaticViewerCredentials =
    process.env.MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED;
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.MEDIA_MTX_VIEWER_USERNAME = originalViewerUsername;
    process.env.MEDIA_MTX_VIEWER_PASSWORD = originalViewerPassword;
    process.env.RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM = originalPrivateKey;
    process.env.RTSP_PUBLISH_JWT_PRIVATE_KEY = originalPrivateKeyAlt;
    process.env.RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM_FILE = originalPrivateKeyFile;
    process.env.RTSP_PUBLISH_JWT_PRIVATE_KEY_FILE = originalPrivateKeyAltFile;
    process.env.RTSP_PUBLISH_JWT_TTL_SEC = originalPublishTtl;
    process.env.RTSP_READ_JWT_TTL_SEC = originalReadTtl;
    process.env.DIRECT_READ_JWT_TTL_SEC = originalDirectReadTtl;
    process.env.RTSP_PUBLISH_PUBLIC_BASE = originalPublishBase;
    process.env.MEDIA_MTX_RTSP_PUBLIC_BASE = originalReadBase;
    process.env.MEDIA_MTX_CONTROL_API_BASE = originalControlBase;
    process.env.MEDIA_MTX_INTERNAL_READ_CIDRS = originalInternalReadCidrs;
    process.env.MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED =
      originalInternalReadBypass;
    process.env.MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED =
      originalStaticViewerCredentials;
    process.env.NODE_ENV = originalNodeEnv;
    jest.unmock('../common/internal-fetch');
    jest.resetModules();
    jest.clearAllMocks();
  });

  async function createService(
    overrides: Record<string, string | undefined> = {},
    liveControl?: { demand: jest.Mock },
  ) {
    process.env.MEDIA_MTX_VIEWER_USERNAME = 'viewer';
    process.env.MEDIA_MTX_VIEWER_PASSWORD = 'viewer-secret';
    process.env.MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED = 'false';
    process.env.RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM = toPem(PRIVATE_KEY_PEM);
    process.env.RTSP_PUBLISH_PUBLIC_BASE = 'rtsp://127.0.0.1:8554';
    process.env.MEDIA_MTX_RTSP_PUBLIC_BASE = 'rtsp://hub.tailnet.ts.net:8554';
    process.env.MEDIA_MTX_CONTROL_API_BASE = 'https://mediamtx:9997';

    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }

    const { RtspAuthService } = await import('./rtsp-auth.service');
    return new RtspAuthService(
      {
        resolveAllowedCameraIds: jest.fn(async () => ['camera-1']),
      } as never,
      liveControl as never,
    );
  }

  async function signExpiredReadTicket(path: string) {
    const key = await importPKCS8(toPem(PRIVATE_KEY_PEM), 'RS256');
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({
      tenant: 'demo',
      principalType: 'client',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'hd_ai',
      mediamtx_permissions: [{ action: 'read', path }],
    })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer('veyviz-hub')
      .setSubject('ai-reader')
      .setIssuedAt(now - 120)
      .setExpirationTime(now - 60)
      .sign(key);
  }

  it('issues publish URLs without embedding the JWT in the query string', async () => {
    const service = await createService();

    const issued = await service.issuePublishTicket({
      tenantId: 'demo',
      deviceId: 'device-1',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'sd',
      path: '/tenants/demo/agents/agent-1/camera-1/sd',
    });

    expect(issued.publishUrl).toBe(
      'rtsp://127.0.0.1:8554/tenants/demo/agents/agent-1/camera-1/sd',
    );
    expect(issued.publishUrl).not.toContain('jwt=');
    expect(issued.rtspTransport).toBe('tcp');
    expect(issued.token).toBeTruthy();
  });

  it('rejects tenantless publish ticket paths', async () => {
    const service = await createService();

    await expect(
      service.issuePublishTicket({
        tenantId: 'demo',
        deviceId: 'device-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'sd',
        path: 'agents/agent-1/camera-1/sd',
      }),
    ).rejects.toThrow(
      'RTSP grant path must match the authenticated tenant stream identity',
    );
  });

  it('rejects cross-tenant publish ticket paths', async () => {
    const service = await createService();

    await expect(
      service.issuePublishTicket({
        tenantId: 'tenant-a',
        deviceId: 'device-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'sd',
        path: 'tenants/tenant-b/agents/agent-1/camera-1/sd',
      }),
    ).rejects.toThrow(
      'RTSP grant path must match the authenticated tenant stream identity',
    );
  });

  it('accepts Terraform generated PKCS#1 RSA private keys', async () => {
    const service = await createService({
      RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM: toPem(RSA_PRIVATE_KEY_PEM),
    });

    const issued = await service.issuePublishTicket({
      tenantId: 'demo',
      deviceId: 'device-1',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'sd',
      path: '/tenants/demo/agents/agent-1/camera-1/sd',
    });

    expect(issued.token).toBeTruthy();
  });

  it('loads RTSP signing keys from file-backed secret env vars', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'veyviz-rtsp-key-'));
    const keyPath = join(dir, 'RTSP_PUBLISH_JWT_PRIVATE_KEY');
    writeFileSync(keyPath, toPem(PRIVATE_KEY_PEM), 'utf8');

    try {
      const service = await createService({
        RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM: undefined,
        RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM_FILE: keyPath,
      });

      const issued = await service.issuePublishTicket({
        tenantId: 'demo',
        deviceId: 'device-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'sd',
        path: '/tenants/demo/agents/agent-1/camera-1/sd',
      });

      expect(issued.token).toBeTruthy();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('loads RTSP signing keys from alternate file-backed secret env vars', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'veyviz-rtsp-key-alt-'));
    const keyPath = join(dir, 'RTSP_PUBLISH_JWT_PRIVATE_KEY');
    writeFileSync(keyPath, toPem(PRIVATE_KEY_PEM), 'utf8');

    try {
      const service = await createService({
        RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM: undefined,
        RTSP_PUBLISH_JWT_PRIVATE_KEY: undefined,
        RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM_FILE: undefined,
        RTSP_PUBLISH_JWT_PRIVATE_KEY_FILE: keyPath,
      });

      const issued = await service.issuePublishTicket({
        tenantId: 'demo',
        deviceId: 'device-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'sd',
        path: '/tenants/demo/agents/agent-1/camera-1/sd',
      });

      expect(issued.token).toBeTruthy();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('requires a stable RTSP signing key in production', async () => {
    await expect(
      createService({
        NODE_ENV: 'production',
        RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM: undefined,
        RTSP_PUBLISH_JWT_PRIVATE_KEY: undefined,
        RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM_FILE: undefined,
        RTSP_PUBLISH_JWT_PRIVATE_KEY_FILE: undefined,
      }),
    ).rejects.toThrow('RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM is required');
  });

  it('defaults connector publish tickets to a long publisher TTL', async () => {
    const service = await createService({
      RTSP_PUBLISH_JWT_TTL_SEC: undefined,
    });
    const before = Math.floor(Date.now() / 1000);

    const issued = await service.issuePublishTicket({
      tenantId: 'demo',
      deviceId: 'device-1',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'sd',
      path: '/tenants/demo/agents/agent-1/camera-1/sd',
    });

    const expiresAt = Math.floor(Date.parse(issued.expiresAt) / 1000);
    const refreshAt = Math.floor(Date.parse(issued.refreshAt) / 1000);
    expect(expiresAt - before).toBeGreaterThanOrEqual(21_595);
    expect(expiresAt - before).toBeLessThanOrEqual(21_605);
    expect(expiresAt - refreshAt).toBe(30);
  });

  it('allows production publish ticket TTLs up to 24 hours', async () => {
    const service = await createService({
      RTSP_PUBLISH_JWT_TTL_SEC: '86400',
    });
    const before = Math.floor(Date.now() / 1000);

    const issued = await service.issuePublishTicket({
      tenantId: 'demo',
      deviceId: 'device-1',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'sd',
      path: '/tenants/demo/agents/agent-1/camera-1/sd',
    });

    const expiresAt = Math.floor(Date.parse(issued.expiresAt) / 1000);
    expect(expiresAt - before).toBeGreaterThanOrEqual(86_395);
    expect(expiresAt - before).toBeLessThanOrEqual(86_405);
  });

  it('authorizes publish requests using the token, password field and query tokens', async () => {
    const service = await createService();

    const issued = await service.issuePublishTicket({
      tenantId: 'demo',
      deviceId: 'device-1',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'sd',
      path: '/tenants/demo/agents/agent-1/camera-1/sd',
    });

    await expect(
      service.authorizeMediamtxRequest({
        action: 'publish',
        path: '/tenants/demo/agents/agent-1/camera-1/sd',
        token: issued.token,
      }),
    ).resolves.toMatchObject({
      ok: true,
      tenantId: 'demo',
      deviceId: 'device-1',
      path: 'tenants/demo/agents/agent-1/camera-1/sd',
    });

    await expect(
      service.authorizeMediamtxRequest({
        action: 'publish',
        path: '/tenants/demo/agents/agent-1/camera-1/sd',
        password: issued.token,
      }),
    ).resolves.toMatchObject({
      ok: true,
      tenantId: 'demo',
      deviceId: 'device-1',
      path: 'tenants/demo/agents/agent-1/camera-1/sd',
    });

    await expect(
      service.authorizeMediamtxRequest({
        action: 'publish',
        path: '/tenants/demo/agents/agent-1/camera-1/sd',
        query: `jwt=${issued.token}`,
      }),
    ).resolves.toMatchObject({
      ok: true,
      tenantId: 'demo',
      deviceId: 'device-1',
      path: 'tenants/demo/agents/agent-1/camera-1/sd',
    });
  });

  it('issues short-lived RTSP read URLs for a single stream path', async () => {
    const service = await createService();

    const issued = await service.issueReadTicket({
      tenantId: 'demo',
      subject: 'ai-reader',
      principalType: 'client',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'hd_ai',
      path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
    });

    expect(issued.baseUrl).toBe('rtsp://hub.tailnet.ts.net:8554');
    expect(issued.readUrl).toBe(
      'rtsp://hub.tailnet.ts.net:8554/tenants/demo/agents/agent-1/camera-1/hd_ai',
    );
    expect(issued.username).toBe('jwt');
    expect(issued.password).toEqual(expect.any(String));
    expect(issued.path).toBe('tenants/demo/agents/agent-1/camera-1/hd_ai');
    expect(issued.delivery).toBe('cloud');
    expect(decodeJwt(issued.token).aud).toBe('mediamtx-read');
  });

  const directGrant = {
    tenantId: 'demo',
    subject: 'ai-reader',
    principalType: 'client' as const,
    agentId: 'agent-1',
    cameraId: 'camera-1',
    variant: 'hd_ai' as const,
    path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
  };

  it('mints a per-connector 30 second ticket bound to the reported direct listener', async () => {
    const service = await createService();

    const issued = await service.issueReadTicket({
      ...directGrant,
      directFeed: {
        delivery: 'direct',
        running: true,
        bindHost: '100.64.0.9',
        rtspPort: 8555,
      },
    });

    expect(issued.delivery).toBe('direct');
    expect(issued.baseUrl).toBe('rtsp://100.64.0.9:8555');
    expect(issued.readUrl).toBe(
      'rtsp://100.64.0.9:8555/tenants/demo/agents/agent-1/camera-1/hd_ai',
    );
    expect(issued.expiresInSec).toBe(30);
    expect(decodeJwt(issued.token).aud).toBe(
      'mediamtx-read-direct:demo:agent-1',
    );
  });

  it('refuses a direct camera rather than falling back to the cloud URL', async () => {
    const service = await createService();

    for (const directFeed of [
      {
        delivery: 'direct' as const,
        running: false,
        bindHost: '100.64.0.9',
        rtspPort: 8555,
      },
      {
        delivery: 'direct' as const,
        running: true,
        bindHost: '',
        rtspPort: 8555,
      },
      {
        delivery: 'direct' as const,
        running: true,
        bindHost: '100.64.0.9',
        rtspPort: 0,
      },
      {
        delivery: 'direct' as const,
        running: true,
        bindHost: 'evil host/x',
        rtspPort: 8555,
      },
      { delivery: 'direct' as const },
    ]) {
      await expect(
        service.issueReadTicket({ ...directGrant, directFeed }),
      ).rejects.toThrow('direct stream listener is not reporting ready');
    }
  });

  it('refuses a direct ticket at the cloud MediaMTX hook', async () => {
    const service = await createService();

    const issued = await service.issueReadTicket({
      ...directGrant,
      directFeed: {
        delivery: 'direct',
        running: true,
        bindHost: '100.64.0.9',
        rtspPort: 8555,
      },
    });

    await expect(
      service.authorizeMediamtxRequest({
        action: 'read',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
        token: issued.token,
      }),
    ).rejects.toThrow('invalid read ticket');
  });

  it('rejects tenantless and cross-tenant read ticket paths', async () => {
    const service = await createService();
    const baseGrant = {
      tenantId: 'tenant-a',
      subject: 'ai-reader',
      principalType: 'client' as const,
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'hd_ai' as const,
    };

    await expect(
      service.issueReadTicket({
        ...baseGrant,
        path: 'agents/agent-1/camera-1/hd_ai',
      }),
    ).rejects.toThrow(
      'RTSP grant path must match the authenticated tenant stream identity',
    );

    await expect(
      service.issueReadTicket({
        ...baseGrant,
        path: 'tenants/tenant-b/agents/agent-1/camera-1/hd_ai',
      }),
    ).rejects.toThrow(
      'RTSP grant path must match the authenticated tenant stream identity',
    );
  });

  it('authorizes read requests using a signed query ticket for the requested path', async () => {
    const service = await createService();

    const issued = await service.issueReadTicket({
      tenantId: 'demo',
      subject: 'ai-reader',
      principalType: 'client',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'hd_ai',
      path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
    });

    await expect(
      service.authorizeMediamtxRequest({
        action: 'read',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
        token: issued.token,
      }),
    ).resolves.toMatchObject({
      ok: true,
      action: 'read',
      tenantId: 'demo',
      principalType: 'client',
      path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
    });

    await expect(
      service.authorizeMediamtxRequest({
        action: 'read',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
        query: `jwt=${issued.token}`,
      }),
    ).resolves.toMatchObject({
      ok: true,
      action: 'read',
      tenantId: 'demo',
      principalType: 'client',
      path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
    });
  });

  it('authorizes read requests using a signed password ticket for jwt users', async () => {
    const service = await createService();

    const issued = await service.issueReadTicket({
      tenantId: 'demo',
      subject: 'ai-reader',
      principalType: 'client',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'hd_ai',
      path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
    });

    await expect(
      service.authorizeMediamtxRequest({
        action: 'read',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
        user: 'jwt',
        password: issued.password,
      }),
    ).resolves.toMatchObject({
      ok: true,
      action: 'read',
      tenantId: 'demo',
      principalType: 'client',
      path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
    });
  });

  it('denies static viewer credentials by default so reads require signed tickets', async () => {
    const service = await createService();

    await expect(
      service.authorizeMediamtxRequest({
        action: 'read',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
        user: 'viewer',
        password: 'viewer-secret',
      }),
    ).rejects.toThrow('invalid viewer credentials');
  });

  it('allows legacy static viewer credentials only when explicitly enabled outside production', async () => {
    const service = await createService({
      MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED: 'true',
    });

    await expect(
      service.authorizeMediamtxRequest({
        action: 'read',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
        user: 'viewer',
        password: 'viewer-secret',
      }),
    ).resolves.toMatchObject({
      ok: true,
      action: 'read',
    });
  });

  it('rejects legacy static viewer credentials in production', async () => {
    await expect(
      createService({
        NODE_ENV: 'production',
        MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED: 'true',
      }),
    ).rejects.toThrow(
      'MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED is not allowed in production',
    );
  });

  it('rejects read requests when the JWT lacks read permission', async () => {
    const service = await createService();

    const issued = await service.issuePublishTicket({
      tenantId: 'demo',
      deviceId: 'device-1',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'hd_ai',
      path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
    });

    await expect(
      service.authorizeMediamtxRequest({
        action: 'read',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
        token: issued.token,
      }),
    ).rejects.toThrow('invalid read ticket');
  });

  it('denies malformed read JWTs without falling through to viewer credentials', async () => {
    const service = await createService();

    await expect(
      service.authorizeMediamtxRequest({
        action: 'read',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
        token: 'not-a-jwt',
        user: 'viewer',
        password: 'viewer-secret',
      }),
    ).rejects.toThrow('invalid read ticket');
  });

  it('denies expired read JWTs without falling through to CIDR bypass', async () => {
    const service = await createService({
      MEDIA_MTX_INTERNAL_READ_CIDRS: '10.0.0.0/8',
      MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED: 'true',
    });

    const token = await signExpiredReadTicket(
      'tenants/demo/agents/agent-1/camera-1/hd_ai',
    );

    await expect(
      service.authorizeMediamtxRequest({
        action: 'read',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
        token,
        ip: '10.42.0.15',
      }),
    ).rejects.toThrow('invalid read ticket');
  });

  it('denies gateway pod IP reads by default even when CIDRs are configured', async () => {
    const service = await createService({
      MEDIA_MTX_INTERNAL_READ_CIDRS: '10.0.0.0/8',
      MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED: undefined,
    });

    await expect(
      service.authorizeMediamtxRequest({
        action: 'read',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
        ip: '10.42.0.15',
      }),
    ).rejects.toThrow('invalid viewer credentials');
  });

  it('allows CIDR read bypass only when explicitly enabled outside production', async () => {
    const service = await createService({
      MEDIA_MTX_INTERNAL_READ_CIDRS: '10.0.0.0/8',
      MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED: 'true',
    });

    await expect(
      service.authorizeMediamtxRequest({
        action: 'read',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
        ip: '10.42.0.15',
      }),
    ).resolves.toMatchObject({
      ok: true,
      action: 'read',
      internal: true,
    });
  });

  it('rejects CIDR read bypass in production', async () => {
    await expect(
      createService({
        NODE_ENV: 'production',
        MEDIA_MTX_INTERNAL_READ_CIDRS: '10.0.0.0/8',
        MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED: 'true',
      }),
    ).rejects.toThrow(
      'MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED is not allowed in production',
    );
  });

  it('fails closed when static viewer credentials are enabled without a password', async () => {
    await expect(
      createService({
        MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED: 'true',
        MEDIA_MTX_VIEWER_PASSWORD: undefined,
      }),
    ).rejects.toThrow(
      'MEDIA_MTX_VIEWER_PASSWORD is required when MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED=true',
    );
  });

  it('falls back to https MediaMTX control API when the configured http endpoint is rejected', async () => {
    const fetchWithTimeoutAndRetry = jest
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          items: [
            {
              name: 'agents/full_screen_cinemas_ground/Gate-cam-01/sd',
              ready: true,
              tracks: ['H265'],
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          items: [
            {
              name: 'agents/full_screen_cinemas_ground/Gate-cam-01/sd',
              ready: true,
              tracks: ['H265'],
            },
          ],
        }),
      });

    jest.doMock('../common/internal-fetch', () => ({
      fetchWithTimeoutAndRetry,
    }));

    const service = await createService({
      MEDIA_MTX_CONTROL_API_BASE: 'http://mediamtx:9997',
    });

    await expect(service.listReadyPublishPaths()).resolves.toEqual(
      new Set(['agents/full_screen_cinemas_ground/Gate-cam-01/sd']),
    );
    expect(fetchWithTimeoutAndRetry).toHaveBeenNthCalledWith(
      1,
      'http://mediamtx:9997/v3/paths/list',
      expect.any(Object),
    );
    expect(fetchWithTimeoutAndRetry).toHaveBeenNthCalledWith(
      2,
      'https://mediamtx:9997/v3/paths/list',
      expect.any(Object),
    );
    await expect(service.listReadyPublishPathDetails()).resolves.toEqual(
      new Map([
        [
          'agents/full_screen_cinemas_ground/Gate-cam-01/sd',
          { tracks: ['H265'] },
        ],
      ]),
    );
  });

  it('reports MediaMTX control unavailable instead of returning an empty ready set', async () => {
    const fetchWithTimeoutAndRetry = jest
      .fn()
      .mockRejectedValue(new Error('offline'));

    jest.doMock('../common/internal-fetch', () => ({
      fetchWithTimeoutAndRetry,
    }));

    const service = await createService({
      MEDIA_MTX_CONTROL_API_BASE: 'https://mediamtx:9997',
    });

    await expect(service.listReadyPublishPaths()).rejects.toThrow(
      'MediaMTX control API unavailable',
    );
  });

  it('rejects an unscoped internal transcoder publish grant', async () => {
    const service = await createService();

    await expect(
      service.issuePublishTicket({
        tenantId: 'demo',
        subject: 'veyviz-live-transcoder',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        variant: 'hd_hevc',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_hevc',
      }),
    ).rejects.toThrow('invalid live transcoder workload grant');
  });

  it('issues a 120-second scoped publish grant and rechecks exact demand', async () => {
    const demand = jest.fn(
      async (_kind, entries: Array<{ sourcePath: string }>) => ({
        paths: entries.map((entry) => entry.sourcePath),
      }),
    );
    const service = await createService(
      { RTSP_READ_JWT_TTL_SEC: undefined },
      { demand },
    );
    const before = Math.floor(Date.now() / 1000);
    const issued = await service.issuePublishTicket({
      tenantId: 'demo',
      subject: 'veyviz-live-transcoder',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'hd_hevc',
      path: 'tenants/demo/agents/agent-1/camera-1/hd_hevc',
      workloadKind: 'live-transcoder',
      workloadSourceVariant: 'hd_source',
    });
    const expiresAt = Math.floor(Date.parse(issued.expiresAt) / 1000);
    expect(expiresAt - before).toBeGreaterThanOrEqual(115);
    expect(expiresAt - before).toBeLessThanOrEqual(125);

    await expect(
      service.authorizeMediamtxRequest({
        action: 'publish',
        path: 'tenants/demo/agents/agent-1/camera-1/hd_hevc',
        query: `jwt=${issued.token}`,
      }),
    ).resolves.toMatchObject({
      ok: true,
      tenantId: 'demo',
      path: 'tenants/demo/agents/agent-1/camera-1/hd_hevc',
    });
    expect(demand).toHaveBeenCalledWith('hd', [
      {
        tenantId: 'demo',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        sourcePath: 'tenants/demo/agents/agent-1/camera-1/hd_source',
      },
    ]);
  });

  it('publishes the same key id device-identity ships to connectors, and names it in every ticket header', async () => {
    // The direct-feed chain joins on one string: api-gateway stamps `kid` into the ticket header,
    // device-identity ships the JWK carrying that `kid` to the connector, and the connector
    // selects its verification key by it. A previous attempt re-derived `kid` in device-identity
    // with the stamping order reversed and published a key id no ticket could name. Both sides now
    // call `streamTicketJwk`; this asserts the gateway's real, running derivation is that call and
    // that a real issued ticket names the published key.
    const service = await createService();
    const jwks = await service.getJwks();
    const publicKeyPem = createPublicKey(toPem(PRIVATE_KEY_PEM))
      .export({ format: 'pem', type: 'spki' })
      .toString();

    expect(jwks.keys).toEqual([streamTicketJwk(publicKeyPem)]);

    const issued = await service.issueReadTicket({
      tenantId: 'demo',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      variant: 'hd_ai',
      path: 'tenants/demo/agents/agent-1/camera-1/hd_ai',
      principalType: 'client',
      subject: 'ai-reader',
    });
    const header = JSON.parse(
      Buffer.from(issued.token.split('.')[0], 'base64url').toString('utf8'),
    );
    expect(header.kid).toBe(jwks.keys[0].kid);
  });
});
