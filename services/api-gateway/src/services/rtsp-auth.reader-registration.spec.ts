import {
  ConflictException,
  ForbiddenException,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, generateKeyPairSync } from 'crypto';
import { decodeJwt, importPKCS8, SignJWT } from 'jose';
import { mediamtx1155WebrtcAuthContract } from './fixtures/mediamtx-1.15.5-webrtc-auth-callback';
import { RtspAuthService } from './rtsp-auth.service';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privateKeyPem = privateKey
  .export({ format: 'pem', type: 'pkcs8' })
  .toString();

const permissionAuthority = (cameraIds = ['camera-a']) => ({
  resolveAllowedCameraIds: jest.fn().mockResolvedValue(cameraIds),
});

const registrationAuthority = () => ({
  registerReader: jest.fn(async (input: { readerId: string }) => ({
    registered: true,
    readerId: input.readerId,
  })),
});

async function issueWebrtcTicket(service: RtspAuthService) {
  return await service.issueReadTicket({
    tenantId: 'tenant-a',
    subject: 'user-a',
    principalType: 'user',
    principalIds: ['user-a', 'role-viewer'],
    parentSid: 'raw-parent-session',
    parentJti: 'raw-parent-token',
    authorizationRevision: 7,
    protocol: 'webrtc',
    agentId: 'agent-a',
    cameraId: 'camera-a',
    variant: 'sd',
    path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
  });
}

function callback(password: string) {
  return {
    ...mediamtx1155WebrtcAuthContract.callback,
    password,
  };
}

const previewGrant = () => ({
  tenantId: 'tenant-a', subject: 'veyviz-processor', principalType: 'client' as const,
  clientSurface: 'machine' as const, workloadKind: 'sd-preview' as const, protocol: 'rtsp' as const,
  agentId: 'agent-a', cameraId: 'camera-a', variant: 'sd' as const,
  path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
});

function previewAuthority() {
  const row = { tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'camera-a', permitted: true };
  const cameras = { registry: jest.fn().mockResolvedValue({ tenantId: 'tenant-a', items: [row] }) };
  const registrations = {
    ...registrationAuthority(),
    sdDemand: jest.fn().mockResolvedValue({ entries: [{ ...row, fallbackClients: 1, demand: 100 }] }),
  };
  const permissions = permissionAuthority();
  const service = new RtspAuthService(permissions as never, registrations as never, cameras as never);
  const read = (token: string) => service.authorizeMediamtxHttpCallback({
    action: 'read', protocol: 'rtsp', id: mediamtx1155WebrtcAuthContract.callback.id,
    path: previewGrant().path, user: 'jwt', password: token,
  });
  return { row, cameras, registrations, permissions, service, read };
}

describe('RtspAuthService active WebRTC reader registration', () => {
  beforeEach(() => {
    process.env.RTSP_PUBLISH_JWT_PRIVATE_KEY_PEM = privateKeyPem;
    process.env.MEDIA_MTX_STATIC_VIEWER_CREDENTIALS_ENABLED = 'false';
    process.env.MEDIA_MTX_INTERNAL_READ_BYPASS_ENABLED = 'false';
    jest
      .spyOn(RtspAuthService.prototype as any, 'fetchFromMediamtx')
      .mockImplementation(async (path: unknown) => ({
        response: { json: async () => ({ id: String(path).split('/').pop() }) },
        failures: [],
      }));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('maps MediaMTX 1.19 SETUP to the same connection grant as DESCRIBE', async () => {
    const service = new RtspAuthService(
      permissionAuthority() as never,
      registrationAuthority() as never,
    );
    const conn = mediamtx1155WebrtcAuthContract.callback.id;
    const session = '12345678-1234-4234-8234-123456789012';
    let reverseSession: string | null = session;
    const read = jest.spyOn(service as any, 'fetchFromMediamtx');
    read.mockImplementation(async (path: unknown) => {
      const value = String(path).includes('/rtspconns/get/' + conn)
        ? { id: conn, session: reverseSession }
        : String(path).includes('/rtspsessions/get/' + session)
          ? { id: session, conns: [conn], state: 'idle' }
          : null;
      return {
        response: value ? { json: async () => value } : undefined,
        failures: [],
      };
    });
    await expect((service as any).resolveRtspConnectionId(conn)).resolves.toBe(
      conn,
    );
    await expect(
      (service as any).resolveRtspConnectionId(session),
    ).resolves.toBe(conn);
    reverseSession = null;
    await expect(
      (service as any).resolveRtspConnectionId(session),
    ).resolves.toBe(conn);
    reverseSession = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    await expect(
      (service as any).resolveRtspConnectionId(session),
    ).rejects.toThrow('could not be verified');
    read.mockResolvedValue({
      response: { json: async () => ({ id: session, conns: [conn, session] }) },
      failures: [],
    });
    await expect(
      (service as any).resolveRtspConnectionId(conn),
    ).rejects.toThrow('could not be verified');
  });

  it('pins MediaMTX 1.15.5 callback ID to the same WebRTC session UUID', async () => {
    expect(mediamtx1155WebrtcAuthContract).toMatchObject({
      image: 'bluenviron/mediamtx:1.15.5',
      sourceCommit: 'f1e3b373',
      sourceFile: 'internal/servers/webrtc/session.go',
    });
    expect(mediamtx1155WebrtcAuthContract.callbackIdSource).toContain('s.uuid');
    expect(mediamtx1155WebrtcAuthContract.controlApiIdSource).toContain(
      'same s.uuid',
    );

    const permissions = permissionAuthority();
    const registrations = registrationAuthority();
    const service = new RtspAuthService(
      permissions as never,
      registrations as never,
    );
    const issued = await issueWebrtcTicket(service);

    await expect(
      service.authorizeMediamtxHttpCallback(callback(issued.token)),
    ).resolves.toMatchObject({
      ok: true,
      readerId: mediamtx1155WebrtcAuthContract.callback.id,
    });
    expect(registrations.registerReader).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        subjectHash: createHash('sha256').update('user-a').digest('hex'),
        principalType: 'user',
        parentSidHash: createHash('sha256')
          .update('raw-parent-session')
          .digest('hex'),
        parentJtiHash: createHash('sha256')
          .update('raw-parent-token')
          .digest('hex'),
        authorizationRevision: 7,
        expiresAt: expect.any(String),
        agentId: 'agent-a',
        cameraId: 'camera-a',
        variant: 'sd',
        readerId: mediamtx1155WebrtcAuthContract.callback.id,
        protocol: 'webrtc',
        path: mediamtx1155WebrtcAuthContract.callback.path,
      }),
    );
  });

  it('registers mTLS machine RTSP readers with their protocol, surface, and enrollment quota', async () => {
    const permissions = permissionAuthority();
    const registrations = registrationAuthority();
    const service = new RtspAuthService(
      permissions as never,
      registrations as never,
    );
    const issued = await service.issueReadTicket({
      tenantId: 'tenant-a',
      subject: 'machine-a',
      principalType: 'client',
      principalIds: ['machine-a'],
      parentJti: 'machine-session',
      authorizationRevision: 9,
      protocol: 'rtsp',
      clientSurface: 'machine',
      readerQuota: 25,
      agentId: 'agent-a',
      cameraId: 'camera-a',
      variant: 'hd_ai',
      path: 'tenants/tenant-a/agents/agent-a/camera-a/hd_ai',
    });

    await expect(
      service.authorizeMediamtxHttpCallback({
        action: 'read',
        protocol: 'rtsp',
        id: mediamtx1155WebrtcAuthContract.callback.id,
        path: 'tenants/tenant-a/agents/agent-a/camera-a/hd_ai',
        user: 'jwt',
        password: issued.token,
      }),
    ).resolves.toMatchObject({
      ok: true,
      readerId: mediamtx1155WebrtcAuthContract.callback.id,
    });
    expect(registrations.registerReader).toHaveBeenCalledWith(
      expect.objectContaining({
        principalType: 'client',
        protocol: 'rtsp',
        clientSurface: 'machine',
        readerQuota: 25,
        variant: 'hd_ai',
      }),
    );
  });

  it('binds an internal machine reader to an opaque one-time grant when it has no browser session', async () => {
    const permissions = permissionAuthority();
    const registrations = {
      ...registrationAuthority(),
      demand: jest.fn(
        async (_kind, entries: Array<{ sourcePath: string }>) => ({
          paths: entries.map((entry) => entry.sourcePath),
        }),
      ),
    };
    const service = new RtspAuthService(
      permissions as never,
      registrations as never,
    );
    const issued = await service.issueReadTicket({
      tenantId: 'tenant-a',
      subject: 'veyviz-live-transcoder',
      principalType: 'client',
      clientSurface: 'machine',
      workloadKind: 'live-transcoder',
      workloadTargetVariant: 'sd_h264',
      protocol: 'rtsp',
      agentId: 'agent-a',
      cameraId: 'camera-a',
      variant: 'sd',
      path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
    });
    await service.authorizeMediamtxHttpCallback({
      action: 'read',
      protocol: 'rtsp',
      id: mediamtx1155WebrtcAuthContract.callback.id,
      path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
      user: 'jwt',
      password: issued.token,
    });
    expect(registrations.registerReader).toHaveBeenCalledWith(
      expect.objectContaining({
        principalType: 'client',
        parentJtiHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    );
    expect(registrations.demand).toHaveBeenCalledWith('sd_h264', [
      {
        tenantId: 'tenant-a',
        agentId: 'agent-a',
        cameraId: 'camera-a',
        sourcePath: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
      },
    ]);
    expect(permissions.resolveAllowedCameraIds).not.toHaveBeenCalled();
  });

  it('rejects a transcoder ticket when exact demand is revoked before connection', async () => {
    const permissions = permissionAuthority();
    const registrations = {
      ...registrationAuthority(),
      demand: jest.fn().mockResolvedValue({ paths: [] }),
    };
    const service = new RtspAuthService(
      permissions as never,
      registrations as never,
    );
    const issued = await service.issueReadTicket({
      tenantId: 'tenant-a',
      subject: 'veyviz-live-transcoder',
      principalType: 'client',
      clientSurface: 'machine',
      workloadKind: 'live-transcoder',
      workloadTargetVariant: 'sd_h264',
      protocol: 'rtsp',
      agentId: 'agent-a',
      cameraId: 'camera-a',
      variant: 'sd',
      path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
    });

    await expect(
      service.authorizeMediamtxHttpCallback({
        action: 'read',
        protocol: 'rtsp',
        id: mediamtx1155WebrtcAuthContract.callback.id,
        path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
        user: 'jwt',
        password: issued.token,
      }),
    ).rejects.toThrow('transcoder demand is no longer active');
    expect(registrations.registerReader).not.toHaveBeenCalled();
    expect(permissions.resolveAllowedCameraIds).not.toHaveBeenCalled();
  });

  it('does not let an ordinary client opt into the transcoder workload authority', async () => {
    const service = new RtspAuthService();
    await expect(
      service.issueReadTicket({
        tenantId: 'tenant-a',
        subject: 'machine-a',
        principalType: 'client',
        clientSurface: 'machine',
        workloadKind: 'live-transcoder',
        workloadTargetVariant: 'sd_h264',
        agentId: 'agent-a',
        cameraId: 'camera-a',
        variant: 'sd',
        path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
      }),
    ).rejects.toThrow('invalid live transcoder workload grant');
  });

  it('registers the real SD processor RTSP reader only after owner and fallback demand checks at mint and callback', async () => {
    const { service, read, cameras, registrations, permissions } = previewAuthority();
    const issued = await service.issueReadTicket(previewGrant());
    expect(decodeJwt(issued.token)).toMatchObject({
      sub: 'veyviz-processor', tenant: 'tenant-a', principalType: 'client', clientSurface: 'machine',
      workloadKind: 'sd-preview', ticketKind: 'read', aud: 'mediamtx-read', grantProtocol: 'rtsp',
      agentId: 'agent-a', cameraId: 'camera-a', variant: 'sd',
      parentJtiHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      mediamtx_permissions: [{ action: 'read', path: previewGrant().path }],
    });
    expect(decodeJwt(issued.token)).not.toHaveProperty('workloadTargetVariant');
    await expect(read(issued.token)).resolves.toMatchObject({
      ok: true, subject: 'veyviz-processor', readerId: mediamtx1155WebrtcAuthContract.callback.id,
    });
    expect(cameras.registry).toHaveBeenCalledTimes(2);
    expect(cameras.registry).toHaveBeenCalledWith('tenant-a');
    expect(registrations.sdDemand).toHaveBeenCalledTimes(2);
    expect(registrations.sdDemand).toHaveBeenCalledWith([
      { tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'camera-a' },
    ]);
    expect(registrations.registerReader).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'camera-a',
      principalType: 'client', clientSurface: 'machine', protocol: 'rtsp', variant: 'sd',
      subjectHash: createHash('sha256').update('veyviz-processor').digest('hex'),
      parentJtiHash: expect.stringMatching(/^[a-f0-9]{64}$/), path: previewGrant().path,
    }));
    expect(permissions.resolveAllowedCameraIds).not.toHaveBeenCalled();
    await expect(service.authorizeMediamtxHttpCallback({
      action: 'publish', protocol: 'rtsp', path: issued.path, user: 'jwt', password: issued.token,
    })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it.each([
    { subject: 'other-workload' }, { workloadKind: 'unknown' }, { workloadKind: undefined },
    { principalType: 'user' }, { principalType: 'device' }, { clientSurface: 'web' },
    { protocol: 'webrtc' }, { workloadTargetVariant: 'sd_h264' },
    { variant: 'hd_source', path: 'tenants/tenant-a/agents/agent-a/camera-a/hd_source' },
    { variant: 'sd_h264', path: 'tenants/tenant-a/agents/agent-a/camera-a/sd_h264' },
  ])('never mints a malformed processor workload grant %p', async override => {
    const { service, cameras, registrations } = previewAuthority();
    await expect(service.issueReadTicket({ ...previewGrant(), ...override } as never))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(cameras.registry).not.toHaveBeenCalled();
    expect(registrations.sdDemand).not.toHaveBeenCalled();
  });

  it.each([
    { tenantId: 'tenant-b' }, { agentId: 'agent-b' }, { cameraId: 'camera-b' }, { permitted: false },
  ])('rejects a processor ticket without the current exact permitted topology owner %p', async override => {
    const { service, row, cameras, registrations } = previewAuthority();
    cameras.registry.mockResolvedValue({ tenantId: 'tenant-a', items: [{ ...row, ...override }] });
    await expect(service.issueReadTicket(previewGrant())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(registrations.sdDemand).not.toHaveBeenCalled();
  });

  it.each([0, -1, '1', undefined])('does not use aggregate demand when fallbackClients is %p', async fallbackClients => {
    const { service, row, registrations } = previewAuthority();
    registrations.sdDemand.mockResolvedValue({ entries: [{ ...row, fallbackClients, demand: 100, viewers: 50, sdH264Leases: 50 }] });
    await expect(service.issueReadTicket(previewGrant())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(registrations.registerReader).not.toHaveBeenCalled();
  });

  it.each(['topology', 'fallback'])('fails closed if the %s authority fails at mint or callback', async authority => {
    const { service, read, cameras, registrations } = previewAuthority();
    const issued = await service.issueReadTicket(previewGrant());
    const lookup = authority === 'topology' ? cameras.registry : registrations.sdDemand;
    lookup.mockRejectedValue(new ServiceUnavailableException('authority unavailable'));
    await expect(service.issueReadTicket(previewGrant())).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(read(issued.token)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(registrations.registerReader).not.toHaveBeenCalled();
  });

  it.each([
    { tenantId: 'tenant-b', items: [] }, { tenantId: 'tenant-a', items: null },
  ])('rejects an invalid or cross-tenant registry response at mint and callback %p', async registry => {
    const { service, read, cameras, registrations } = previewAuthority();
    const issued = await service.issueReadTicket(previewGrant());
    cameras.registry.mockResolvedValue(registry);
    await expect(service.issueReadTicket(previewGrant())).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(read(issued.token)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(registrations.registerReader).not.toHaveBeenCalled();
  });

  it.each(['demand-ended', 'camera-deleted', 'camera-reassigned'])('rechecks %s before admitting the processor reader', async state => {
    const { service, read, row, cameras, registrations } = previewAuthority();
    const issued = await service.issueReadTicket(previewGrant());
    if (state === 'demand-ended') registrations.sdDemand.mockResolvedValue({ entries: [{ ...row, fallbackClients: 0, demand: 100 }] });
    else cameras.registry.mockResolvedValue({ tenantId: 'tenant-a', items: state === 'camera-deleted' ? [] : [{ ...row, agentId: 'new-agent' }] });
    await expect(read(issued.token)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(registrations.registerReader).not.toHaveBeenCalled();
  });

  it.each([
    { sub: 'other-workload' }, { workloadKind: 'unknown' }, { workloadKind: undefined },
    { tenant: 'tenant-b' }, { cameraId: 'camera-b' }, { variant: 'hd_source' },
    { workloadTargetVariant: 'sd_h264' }, { exp: 1 },
  ])('rejects signed invalid or expired preview claims %p before registration', async override => {
    const { service, read, registrations } = previewAuthority();
    const issued = await service.issueReadTicket(previewGrant());
    const token = await new SignJWT({ ...decodeJwt(issued.token), ...override })
      .setProtectedHeader({ alg: 'RS256' }).sign(await importPKCS8(privateKeyPem, 'RS256'));
    await expect(read(token)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(registrations.registerReader).not.toHaveBeenCalled();
  });

  it('fails closed when the preview authorities are not injected', async () => {
    await expect(new RtspAuthService().issueReadTicket(previewGrant()))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('never issues an HD_AI admission grant to a human principal', async () => {
    const service = new RtspAuthService();
    await expect(
      service.issueReadTicket({
        tenantId: 'tenant-a',
        subject: 'user-a',
        principalType: 'user',
        protocol: 'webrtc',
        agentId: 'agent-a',
        cameraId: 'camera-a',
        variant: 'hd_ai',
        path: 'tenants/tenant-a/agents/agent-a/camera-a/hd_ai',
      }),
    ).rejects.toThrow(
      'HD_AI viewing requires an authorized machine service client',
    );
  });

  it('signs unique grants with only hashed parent identifiers and numeric revision', async () => {
    const service = new RtspAuthService();
    const first = await issueWebrtcTicket(service);
    const second = await issueWebrtcTicket(service);
    const firstClaims = decodeJwt(first.token);
    const secondClaims = decodeJwt(second.token);
    const sha = (value: string) =>
      createHash('sha256').update(value).digest('hex');

    expect(firstClaims).toMatchObject({
      sub: 'user-a',
      aud: 'mediamtx-read',
      ticketKind: 'read',
      grantProtocol: 'webrtc',
      tenant: 'tenant-a',
      agentId: 'agent-a',
      cameraId: 'camera-a',
      variant: 'sd',
      parentSidHash: sha('raw-parent-session'),
      parentJtiHash: sha('raw-parent-token'),
      authorizationRevision: 7,
      exp: expect.any(Number),
      mediamtx_permissions: [
        {
          action: 'read',
          path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
        },
      ],
    });
    expect(firstClaims.jti).not.toBe(secondClaims.jti);
    expect(JSON.stringify(firstClaims)).not.toContain('raw-parent');
  });

  it.each([
    [
      'cross tenant path',
      { path: 'tenants/tenant-b/agents/agent-a/camera-a/sd' },
    ],
    [
      'wrong stream path',
      { path: 'tenants/tenant-a/agents/agent-a/camera-b/sd' },
    ],
    ['wrong protocol', { protocol: 'rtsp' }],
    ['malformed reader UUID', { id: 'reader-not-a-uuid' }],
  ])('denies %s before registering a reader', async (_label, override) => {
    const permissions = permissionAuthority();
    const registrations = registrationAuthority();
    const service = new RtspAuthService(
      permissions as never,
      registrations as never,
    );
    const issued = await issueWebrtcTicket(service);

    await expect(
      service.authorizeMediamtxHttpCallback({
        ...callback(issued.token),
        ...override,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(registrations.registerReader).not.toHaveBeenCalled();
  });

  it('fails closed when current camera authority no longer permits the camera', async () => {
    const registrations = registrationAuthority();
    const service = new RtspAuthService(
      permissionAuthority([]) as never,
      registrations as never,
    );
    const issued = await issueWebrtcTicket(service);

    await expect(
      service.authorizeMediamtxHttpCallback(callback(issued.token)),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(registrations.registerReader).not.toHaveBeenCalled();
  });

  it('denies stale or revoked grants when Signaling rejects registration', async () => {
    const registrations = {
      registerReader: jest
        .fn()
        .mockRejectedValue(new UnauthorizedException('grant revoked')),
    };
    const service = new RtspAuthService(
      permissionAuthority() as never,
      registrations as never,
    );
    const issued = await issueWebrtcTicket(service);

    await expect(
      service.authorizeMediamtxHttpCallback(callback(issued.token)),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('allows only one atomic claim across gateway replicas', async () => {
    const claimed = new Set<string>();
    const authority = {
      registerReader: jest.fn(
        async (input: { grantJti: string; readerId: string }) => {
          if (claimed.has(input.grantJti)) {
            throw new ConflictException('grant already claimed');
          }
          claimed.add(input.grantJti);
          return { registered: true, readerId: input.readerId };
        },
      ),
    };
    const permissions = permissionAuthority();
    const issuer = new RtspAuthService(
      permissions as never,
      authority as never,
    );
    const issued = await issueWebrtcTicket(issuer);
    const replicaA = new RtspAuthService(
      permissions as never,
      authority as never,
    );
    const replicaB = new RtspAuthService(
      permissions as never,
      authority as never,
    );

    const results = await Promise.allSettled([
      replicaA.authorizeMediamtxHttpCallback(callback(issued.token)),
      replicaB.authorizeMediamtxHttpCallback(callback(issued.token)),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
    expect(authority.registerReader).toHaveBeenCalledTimes(2);
  });

  it('never logs the raw grant or parent session secrets on denial', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const service = new RtspAuthService(
      permissionAuthority() as never,
      registrationAuthority() as never,
    );
    const issued = await issueWebrtcTicket(service);

    await expect(
      service.authorizeMediamtxHttpCallback({
        ...callback(issued.token),
        path: 'tenants/tenant-b/agents/agent-a/camera-a/sd',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain(issued.token);
    expect(logged).not.toContain('raw-parent-session');
    expect(logged).not.toContain('raw-parent-token');
  });
});
