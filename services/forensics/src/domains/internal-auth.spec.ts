describe('internal service jwt', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.resetModules();
    jest.clearAllMocks();
  });

  async function loadJwtVerifier(options: {
    decodeHeader?: (token: string) => { alg?: string; kid?: string };
    verifyImpl?: (
      token: string,
      key: Uint8Array,
      input: Record<string, unknown>,
    ) => Promise<{ payload: Record<string, unknown> }>;
  }) {
    class MockJwtClaimValidationFailed extends Error {}
    class MockJwtExpired extends Error {}
    class MockJwtInvalid extends Error {}
    class MockSignatureFailed extends Error {}

    jest.doMock(
      'jose',
      () => ({
        decodeProtectedHeader: jest
          .fn()
          .mockImplementation(options.decodeHeader ?? (() => ({ alg: 'HS256', kid: 'current' }))),
        jwtVerify: jest.fn().mockImplementation(
          options.verifyImpl ??
            (async (_token, _key, input) => ({
              payload: {
                iss: input.issuer,
                aud: input.audience,
                sub: input.subject,
                purpose: 'forensics.searches.start',
                tenantId: 'tenant-a',
                tokenUse: 'internal_service',
                requestedBy: { sub: 'user-1', principalType: 'user' },
              },
            })),
        ),
        errors: {
          JWTClaimValidationFailed: MockJwtClaimValidationFailed,
          JWTExpired: MockJwtExpired,
          JWTInvalid: MockJwtInvalid,
          JWSSignatureVerificationFailed: MockSignatureFailed,
        },
      }),
      { virtual: true },
    );

    process.env = {
      ...originalEnv,
      FORENSICS_SERVICE_JWT_ISSUER: 'veyviz-api-gateway',
      FORENSICS_SERVICE_JWT_AUDIENCE: 'veyviz-forensics-service',
      FORENSICS_SERVICE_JWT_SUBJECT: 'api-gateway',
      FORENSICS_SERVICE_JWT_SECRETS: 'current=current-secret-value,previous=previous-secret-value',
      FORENSICS_SERVICE_JWT_ACTIVE_KID: 'current',
      FORENSICS_SERVICE_JWT_CLOCK_SKEW_SEC: '10',
    };

    return {
      ...(await import('./internal-service-jwt')),
      errors: {
        JWTClaimValidationFailed: MockJwtClaimValidationFailed,
        JWTExpired: MockJwtExpired,
      },
    };
  }

  it('verifies issuer, audience, subject, purpose, and tenant binding', async () => {
    const { requireInternalServiceJwt } = await loadJwtVerifier({});

    await expect(
      requireInternalServiceJwt(
        {
          tenantId: 'tenant-a',
          internalToken: 'header.payload.signature',
        },
        {
          expectedPurpose: 'forensics.searches.start',
        },
      ),
    ).resolves.toMatchObject({
      iss: 'veyviz-api-gateway',
      aud: 'veyviz-forensics-service',
      sub: 'api-gateway',
      tenantId: 'tenant-a',
      purpose: 'forensics.searches.start',
      tokenUse: 'internal_service',
    });
  });

  it('accepts previously rotated keys while the new key stays active', async () => {
    const { requireInternalServiceJwt } = await loadJwtVerifier({
      decodeHeader: () => ({ alg: 'HS256', kid: 'previous' }),
      verifyImpl: async (_token, key, input) => {
        const secret = Buffer.from(key).toString('utf8');
        if (secret !== 'previous-secret-value') {
          throw new Error('unexpected key');
        }
        return {
          payload: {
            iss: input.issuer,
            aud: input.audience,
            sub: input.subject,
            purpose: 'forensics.searches.get',
            tenantId: 'tenant-a',
            tokenUse: 'internal_service',
            requestedBy: { sub: 'user-1', principalType: 'user' },
          },
        };
      },
    });

    await expect(
      requireInternalServiceJwt(
        {
          tenantId: 'tenant-a',
          internalToken: 'header.payload.signature',
        },
        {
          expectedPurpose: 'forensics.searches.get',
        },
      ),
    ).resolves.toMatchObject({
      purpose: 'forensics.searches.get',
    });
  });

  it('rejects a token with the wrong audience', async () => {
    const { requireInternalServiceJwt, errors } = await loadJwtVerifier({
      verifyImpl: async () => {
        throw new errors.JWTClaimValidationFailed('claims validation failed');
      },
    });

    await expect(
      requireInternalServiceJwt(
        {
          tenantId: 'tenant-a',
          internalToken: 'header.payload.signature',
        },
        {
          expectedPurpose: 'forensics.searches.start',
        },
      ),
    ).rejects.toThrow(/claims validation failed/i);
  });

  it('passes configured clock skew into verification', async () => {
    const { requireInternalServiceJwt } = await loadJwtVerifier({
      verifyImpl: async (_token, _key, input) => {
        expect(input.clockTolerance).toBe(10);
        return {
          payload: {
            iss: input.issuer,
            aud: input.audience,
            sub: input.subject,
            purpose: 'forensics.callbacks.ingest',
            tenantId: 'tenant-a',
            tokenUse: 'internal_service',
            requestedBy: { sub: 'processor-client', principalType: 'client' },
          },
        };
      },
    });

    await expect(
      requireInternalServiceJwt(
        {
          tenantId: 'tenant-a',
          internalToken: 'header.payload.signature',
        },
        {
          expectedPurpose: 'forensics.callbacks.ingest',
        },
      ),
    ).resolves.toMatchObject({
      purpose: 'forensics.callbacks.ingest',
    });
  });

  it('rejects a tenant mismatch between the message and the token', async () => {
    const { requireInternalServiceJwt } = await loadJwtVerifier({
      verifyImpl: async (_token, _key, input) => ({
        payload: {
          iss: input.issuer,
          aud: input.audience,
          sub: input.subject,
          purpose: 'forensics.searches.start',
          tenantId: 'tenant-a',
          tokenUse: 'internal_service',
          requestedBy: { sub: 'user-1', principalType: 'user' },
        },
      }),
    });

    await expect(
      requireInternalServiceJwt(
        {
          tenantId: 'tenant-b',
          internalToken: 'header.payload.signature',
        },
        {
          expectedPurpose: 'forensics.searches.start',
        },
      ),
    ).rejects.toThrow(/tenantId claim does not match/i);
  });

  it('does not accept a generic platform JWT secret when the Forensics key is absent', async () => {
    const { assertInternalServiceJwtConfig } = await loadJwtVerifier({});
    delete process.env.FORENSICS_SERVICE_JWT_SECRET;
    delete process.env.FORENSICS_SERVICE_JWT_SECRET_FILE;
    delete process.env.FORENSICS_SERVICE_JWT_SECRETS;
    delete process.env.FORENSICS_SERVICE_JWT_SECRETS_FILE;
    delete process.env.FORENSICS_INTERNAL_JWT_SECRET;
    delete process.env.FORENSICS_INTERNAL_JWT_SECRET_FILE;
    delete process.env.FORENSICS_INTERNAL_JWT_SECRETS;
    delete process.env.FORENSICS_INTERNAL_JWT_SECRETS_FILE;
    process.env.INTERNAL_SERVICE_JWT_SECRET = 'generic-jwt-secret';

    expect(() => assertInternalServiceJwtConfig()).toThrow(
      /FORENSICS_SERVICE_JWT_SECRETS or FORENSICS_SERVICE_JWT_SECRET is required/,
    );
  });
});
