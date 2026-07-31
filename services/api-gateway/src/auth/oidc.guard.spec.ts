describe('OidcGuard', () => {
  const originalApiClientId = process.env.KEYCLOAK_CLIENT_ID_API;
  const originalIssuer = process.env.KEYCLOAK_ISSUER;
  const originalJwksUrl = process.env.KEYCLOAK_JWKS_URL;
  const originalAllowedTenants = process.env.KEYCLOAK_ALLOWED_TENANTS;
  const originalKeycloakBaseUrl = process.env.KEYCLOAK_BASE_URL;
  const originalWsTicketSecret = process.env.WS_TICKET_SECRET;
  const originalTenantHostSuffix = process.env.TENANT_HOST_SUFFIX;
  const originalIngestApiBase = process.env.INGEST_API_BASE;
  const originalIngestEdgeProof = process.env.INGEST_EDGE_PROOF;

  afterEach(() => {
    process.env.KEYCLOAK_CLIENT_ID_API = originalApiClientId;
    process.env.KEYCLOAK_ISSUER = originalIssuer;
    process.env.KEYCLOAK_JWKS_URL = originalJwksUrl;
    process.env.KEYCLOAK_ALLOWED_TENANTS = originalAllowedTenants;
    process.env.KEYCLOAK_BASE_URL = originalKeycloakBaseUrl;
    process.env.WS_TICKET_SECRET = originalWsTicketSecret;
    process.env.TENANT_HOST_SUFFIX = originalTenantHostSuffix;
    process.env.INGEST_API_BASE = originalIngestApiBase;
    process.env.INGEST_EDGE_PROOF = originalIngestEdgeProof;
    jest.resetModules();
    jest.clearAllMocks();
  });

  async function createGuard() {
    process.env.WS_TICKET_SECRET = 'test-ws-ticket-secret';
    const { OidcGuard } = await import('./oidc.guard');
    const revocations: any = {
      isRevoked: jest.fn().mockResolvedValue(false),
    };
    const audit: any = {
      recordAuditEvent: jest.fn().mockResolvedValue(undefined),
    };
    const verifier: any = {
      verifyAssertion: jest.fn().mockResolvedValue({
        ok: true,
        payload: {},
        protectedHeaderAlg: 'RS256',
      }),
    };
    return new OidcGuard(revocations, audit, verifier);
  }

  async function createGuardWithVerifierMock(payload: Record<string, unknown>) {
    process.env.WS_TICKET_SECRET = 'test-ws-ticket-secret';
    const { OidcGuard } = await import('./oidc.guard');
    const revocations: any = {
      isRevoked: jest.fn().mockResolvedValue(false),
    };
    const audit: any = {
      recordAuditEvent: jest.fn().mockResolvedValue(undefined),
    };
    const verifier: any = {
      verifyAssertion: jest.fn().mockResolvedValue({
        ok: true,
        payload,
        protectedHeaderAlg: 'RS256',
      }),
    };
    const guard = new OidcGuard(revocations, audit, verifier);
    return { guard, verifier, revocations, audit };
  }

  function createContext(req: Record<string, unknown>) {
    return {
      switchToHttp: () => ({
        getRequest: () => req,
      }),
    };
  }

  function bearerTokenWithClaims(claims: Record<string, unknown>) {
    const encode = (value: Record<string, unknown>) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(claims)}.signature`;
  }

  it('only includes realm roles and API client roles', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    const guard = await createGuard();

    const roles = (guard as any).resolveRoles({
      realm_access: { roles: ['admin'] },
      resource_access: {
        'hub-api': { roles: ['api-operator'] },
        'other-client': { roles: ['foreign-admin'] },
      },
    });

    expect(roles).toEqual(['admin', 'api-operator']);
  });

  it('falls back to realm roles when no API client is configured', async () => {
    delete process.env.KEYCLOAK_CLIENT_ID_API;
    const guard = await createGuard();

    const roles = (guard as any).resolveRoles({
      realm_access: { roles: ['viewer'] },
      resource_access: {
        'other-client': { roles: ['foreign-admin'] },
      },
    });

    expect(roles).toEqual(['viewer']);
  });

  it('verifies bearer tokens against issuer, audience, and RS256', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER = 'https://issuer.example/realms/demo';
    process.env.KEYCLOAK_JWKS_URL =
      'https://issuer.example/realms/demo/protocol/openid-connect/certs';

    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/iam/roles',
      headers: {
        authorization: 'Bearer header.payload.signature',
      },
    };

    const { guard, verifier } = await createGuardWithVerifierMock({
      iss: process.env.KEYCLOAK_ISSUER,
      aud: 'hub-api',
      sub: 'user-1',
      tenant_id: 'demo',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(verifier.verifyAssertion).toHaveBeenCalledWith({
      token: 'header.payload.signature',
      issuer: process.env.KEYCLOAK_ISSUER,
      audience: 'hub-api',
      jwksUrl: process.env.KEYCLOAK_JWKS_URL,
      allowedAlgorithms: ['RS256'],
      expectedTokenUse: 'access',
    });
    expect(request.user).toMatchObject({
      sub: 'user-1',
      tenantId: 'demo',
    });
  });

  it('verifies bearer tokens from allowlisted extra Keycloak realms', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER =
      'https://hub.veyviz.com/keycloak/realms/veyviz-prod';
    process.env.KEYCLOAK_JWKS_URL =
      'http://keycloak:8080/keycloak/realms/veyviz-prod/protocol/openid-connect/certs';
    process.env.KEYCLOAK_BASE_URL = 'http://keycloak:8080/keycloak';
    process.env.KEYCLOAK_ALLOWED_TENANTS = 'veyviz-prod,veyviz-prod-b';

    const tenantBIssuer =
      'https://hub.veyviz.com/keycloak/realms/veyviz-prod-b';
    const token = bearerTokenWithClaims({
      iss: tenantBIssuer,
      aud: 'hub-api',
      sub: 'user-b',
    });
    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/legal/me',
      headers: {
        authorization: `Bearer ${token}`,
      },
    };

    const { guard, verifier } = await createGuardWithVerifierMock({
      iss: tenantBIssuer,
      aud: 'hub-api',
      sub: 'user-b',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(verifier.verifyAssertion).toHaveBeenCalledWith({
      token,
      issuer: tenantBIssuer,
      audience: 'hub-api',
      jwksUrl:
        'http://keycloak:8080/keycloak/realms/veyviz-prod-b/protocol/openid-connect/certs',
      allowedAlgorithms: ['RS256'],
      expectedTokenUse: 'access',
    });
    expect(request.user).toMatchObject({
      sub: 'user-b',
      tenantId: 'veyviz-prod-b',
    });
  });

  it('rejects tokens when the tenant_id claim disagrees with the verified issuer realm', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER =
      'https://hub.veyviz.com/keycloak/realms/veyviz-prod';
    process.env.KEYCLOAK_JWKS_URL =
      'http://keycloak:8080/keycloak/realms/veyviz-prod/protocol/openid-connect/certs';
    process.env.KEYCLOAK_BASE_URL = 'http://keycloak:8080/keycloak';
    process.env.KEYCLOAK_ALLOWED_TENANTS = 'veyviz-prod,veyviz-prod-b';

    const tenantBIssuer =
      'https://hub.veyviz.com/keycloak/realms/veyviz-prod-b';
    const token = bearerTokenWithClaims({
      iss: tenantBIssuer,
      aud: 'hub-api',
      sub: 'user-b',
      tenant_id: 'veyviz-prod',
    });
    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/legal/me',
      headers: {
        authorization: `Bearer ${token}`,
      },
    };

    const { guard } = await createGuardWithVerifierMock({
      iss: tenantBIssuer,
      aud: 'hub-api',
      sub: 'user-b',
      tenant_id: 'veyviz-prod',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'ForbiddenException' });
  });

  it('fails closed when the Keycloak tenant allowlist contains unsafe realm names', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER =
      'https://hub.veyviz.com/keycloak/realms/veyviz-prod';
    process.env.KEYCLOAK_JWKS_URL =
      'http://keycloak:8080/keycloak/realms/veyviz-prod/protocol/openid-connect/certs';
    process.env.KEYCLOAK_ALLOWED_TENANTS = 'veyviz-prod,../master';

    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/legal/me',
      headers: {
        authorization: 'Bearer header.payload.signature',
      },
    };

    const { guard, verifier } = await createGuardWithVerifierMock({
      iss: process.env.KEYCLOAK_ISSUER,
      aud: 'hub-api',
      sub: 'user-1',
      tenant_id: 'veyviz-prod',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
    expect(verifier.verifyAssertion).not.toHaveBeenCalled();
  });

  it('allows only explicit internal bypass routes without bearer auth', async () => {
    const guard = await createGuard();

    await expect(
      guard.canActivate(
        createContext({
          method: 'POST',
          url: '/api/internal/live-transcoder/ready-sources',
          headers: {},
        }) as never,
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        createContext({
          method: 'POST',
          url: '/api/internal/live-transcoder/read-ticket',
          headers: {},
        }) as never,
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        createContext({
          method: 'GET',
          url: '/api/internal/rtsp-auth/jwks.json',
          headers: {},
        }) as never,
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        createContext({
          method: 'GET',
          url: '/api/internal/rtsp-auth/unknown',
          headers: {},
        }) as never,
      ),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('keeps public bypass routes exact and exposes only the read-only legal document endpoint', async () => {
    const guard = await createGuard();

    await expect(
      guard.canActivate(
        createContext({
          method: 'GET',
          url: '/api/health',
          headers: {},
        }) as never,
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        createContext({
          method: 'GET',
          url: '/api/legal/public/current?locale=en',
          headers: {},
        }) as never,
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        createContext({
          method: 'GET',
          url: '/api/healthz/extra',
          headers: {},
        }) as never,
      ),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });

    await expect(
      guard.canActivate(
        createContext({
          method: 'GET',
          url: '/api/legal/current',
          headers: {},
        }) as never,
      ),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('derives tenant context from the issuer realm when tenant_id is absent', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER = 'https://issuer.example/realms/demo';
    process.env.KEYCLOAK_JWKS_URL =
      'https://issuer.example/realms/demo/protocol/openid-connect/certs';

    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/alerts',
      headers: {
        authorization: 'Bearer header.payload.signature',
      },
    };

    const { guard } = await createGuardWithVerifierMock({
      iss: process.env.KEYCLOAK_ISSUER,
      aud: 'hub-api',
      sub: 'service-account-1',
      email: 'Service.Account@example.com',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(request.user).toMatchObject({
      sub: 'service-account-1',
      principalType: 'client',
      tenantId: 'demo',
      principalIds: ['service-account-1', 'service.account@example.com'],
    });
  });

  it('classifies client-credentials service accounts as client principals', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER = 'https://issuer.example/realms/demo';
    process.env.KEYCLOAK_JWKS_URL =
      'https://issuer.example/realms/demo/protocol/openid-connect/certs';

    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/alerts',
      headers: {
        authorization: 'Bearer header.payload.signature',
      },
    };

    const { guard } = await createGuardWithVerifierMock({
      iss: process.env.KEYCLOAK_ISSUER,
      aud: 'hub-api',
      sub: 'service-account-sub',
      preferred_username: 'service-account-ai-service',
      azp: 'ai-service',
      tenant_id: 'demo',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(request.user).toMatchObject({
      principalType: 'client',
      principalIds: ['service-account-sub', 'ai-service'],
    });
  });

  it('classifies client-credentials tokens without service-account prefixes as client principals', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER = 'https://issuer.example/realms/demo';
    process.env.KEYCLOAK_JWKS_URL =
      'https://issuer.example/realms/demo/protocol/openid-connect/certs';

    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/live/stream-access',
      headers: {
        authorization: 'Bearer header.payload.signature',
      },
    };

    const { guard } = await createGuardWithVerifierMock({
      iss: process.env.KEYCLOAK_ISSUER,
      aud: 'hub-api',
      sub: '6caf6e86-2b78-4683-a51c-409385465360',
      azp: 'ai-live-reader',
      client_id: 'ai-live-reader',
      tenant_id: 'demo',
      scope: 'openid profile hub-api-audience email roles',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(request.user).toMatchObject({
      principalType: 'client',
      principalIds: ['6caf6e86-2b78-4683-a51c-409385465360', 'ai-live-reader'],
    });
  });

  it('rejects tokens when TENANT_HOST_SUFFIX is set and the tenant subdomain mismatches', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER = 'https://issuer.example/realms/acme';
    process.env.KEYCLOAK_JWKS_URL =
      'https://issuer.example/realms/acme/protocol/openid-connect/certs';
    process.env.TENANT_HOST_SUFFIX = 'hub.veyviz.com';

    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/alerts',
      headers: {
        host: 'globex.hub.veyviz.com',
        authorization: 'Bearer header.payload.signature',
      },
    };

    const { guard } = await createGuardWithVerifierMock({
      iss: process.env.KEYCLOAK_ISSUER,
      aud: 'hub-api',
      sub: 'user-1',
      tenant_id: 'acme',
    });

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'ForbiddenException' });
  });

  it('accepts service-client ingest requests when mTLS identity headers are present', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/media/alerts',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-service,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(request.user).toMatchObject({
      sub: 'ai-service',
      principalType: 'client',
      tenantId: 'tenant-a',
      principalIds: ['ai-service'],
    });
  });

  it('accepts service-client alert media upload-url requests when mTLS identity headers are present', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/media/alerts/upload-url',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-service,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(request.user).toMatchObject({
      sub: 'ai-service',
      principalType: 'client',
      tenantId: 'tenant-a',
      principalIds: ['ai-service'],
    });
  });

  it('rejects service-client ingest requests from the configured ingest host when the edge proof is absent', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/lpr/recognitions',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-lpr-worker,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('does not trust spoofed service-client mTLS headers on the browser host without the ingress marker', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/lpr/recognitions',
      headers: {
        host: 'hub.veyviz.com',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-lpr-worker,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('does not trust a spoofed service-client ingress marker on the browser host', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/lpr/recognitions',
      headers: {
        host: 'hub.veyviz.com',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-lpr-worker,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('accepts topology sync mTLS requests when service-client identity headers are present', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/topology/snapshot',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=sync-reader,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(request.user).toMatchObject({
      sub: 'sync-reader',
      principalType: 'client',
      tenantId: 'tenant-a',
      principalIds: ['sync-reader'],
    });
  });

  it('accepts live RTSP ticket mTLS requests as service-client principals for IAM-scoped authorization', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/live/rtsp-access?agentId=agent-1&cameraId=cam-1&variant=hd_ai',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'kgf-studio',
        'x-client-cert-subject': 'CN=kgf-ai-vendor,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(request.user).toMatchObject({
      sub: 'kgf-ai-vendor',
      principalType: 'client',
      tenantId: 'kgf-studio',
      principalIds: ['kgf-ai-vendor'],
    });
  });

  it('rejects spoofed live RTSP service-client mTLS headers on the browser host', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/live/rtsp-access?agentId=agent-1&cameraId=cam-1&variant=hd_ai',
      headers: {
        host: 'hub.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'kgf-studio',
        'x-client-cert-subject': 'CN=kgf-ai-vendor,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('rejects live RTSP service-client mTLS requests from ingest without the edge proof', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'GET',
      url: '/api/live/rtsp-access?agentId=agent-1&cameraId=cam-1&variant=hd_ai',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'kgf-studio',
        'x-client-cert-subject': 'CN=kgf-ai-vendor,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });

  it('accepts calibration readiness mTLS reports when service-client identity headers are present', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/topology/calibration-readiness',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-calibration-worker,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);

    expect(request.user).toMatchObject({
      sub: 'ai-calibration-worker',
      principalType: 'client',
      tenantId: 'tenant-a',
      principalIds: ['ai-calibration-worker'],
    });
  });

  it('attaches Device Identity runtime capabilities to an authenticated service client', async () => {
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const { OidcGuard } = await import('./oidc.guard');
    const certificateStatus: any = {
      assertServiceClientCertificateActive: jest
        .fn()
        .mockResolvedValue(['topology.calibration_readiness.write']),
    };
    const guard = new OidcGuard(
      { isRevoked: jest.fn() } as any,
      { recordAuditEvent: jest.fn() } as any,
      { verifyAssertion: jest.fn() } as any,
      certificateStatus,
    );
    const request: Record<string, any> = {
      method: 'POST',
      url: '/api/topology/calibration-readiness',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=ai-calibration-worker,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).resolves.toBe(true);
    expect(request.user.permissions).toEqual([
      'topology.calibration_readiness.write',
    ]);
  });

  it('rejects service-client ingest requests without verified mTLS headers', async () => {
    const guard = await createGuard();
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/media/alerts',
      headers: {
        'x-machine-ingress-kind': 'service-client',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
  });
  it('reports incomplete device mTLS identity instead of falling back to bearer auth', async () => {
    process.env.DEVICE_MTLS_ENFORCE = 'true';
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const { guard, verifier } = await createGuardWithVerifierMock({});
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/device/publish-ticket',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-veyviz-ingest-edge-proof': 'edge-proof-test',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-subject': 'CN=rpi-studio,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toThrow('verified device mTLS certificate is required');
    expect(verifier.verifyAssertion).not.toHaveBeenCalled();
  });

  it('rejects device mTLS headers from the ingest host when the edge proof is absent', async () => {
    process.env.DEVICE_MTLS_ENFORCE = 'true';
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    process.env.INGEST_EDGE_PROOF = 'edge-proof-test';
    const { guard, verifier } = await createGuardWithVerifierMock({});
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/device/publish-ticket',
      headers: {
        host: 'hubingest.veyviz.com',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-uri-sans': 'urn:veyviz:device:tenant-a:rpi-studio',
        'x-client-cert-subject': 'CN=rpi-studio,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
    expect(verifier.verifyAssertion).not.toHaveBeenCalled();
  });

  it('does not trust spoofed device mTLS headers on the browser host', async () => {
    process.env.DEVICE_MTLS_ENFORCE = 'true';
    process.env.INGEST_API_BASE = 'https://hubingest.veyviz.com/ingest-api';
    const { guard, verifier } = await createGuardWithVerifierMock({});
    const request: Record<string, unknown> = {
      method: 'POST',
      url: '/api/device/publish-ticket',
      headers: {
        host: 'hub.veyviz.com',
        'x-machine-ingress-kind': 'service-client',
        'x-client-cert-verified': 'SUCCESS',
        'x-client-cert-fingerprint': 'AA:BB:CC',
        'x-client-cert-tenant': 'tenant-a',
        'x-client-cert-subject': 'CN=rpi-studio,O=Veyviz',
      },
    };

    await expect(
      guard.canActivate(createContext(request) as never),
    ).rejects.toMatchObject({ name: 'UnauthorizedException' });
    expect(verifier.verifyAssertion).not.toHaveBeenCalled();
  });
});
