describe('JwtAssertionVerifierService', () => {
  afterEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    jest.unmock('jose');
  });

  async function createServiceWithJoseMock(options: {
    decodeHeader?: (token: string) => { alg?: string };
    verifyImpl?: () => Promise<{ payload: Record<string, unknown> }>;
  }) {
    const createRemoteJWKSet = jest.fn().mockReturnValue(Symbol('jwks'));
    const decodeProtectedHeader = jest
      .fn()
      .mockImplementation(options.decodeHeader || (() => ({ alg: 'RS256' })));
    const jwtVerify = jest.fn().mockImplementation(
      options.verifyImpl ||
        (async () => ({
          payload: {
            sub: 'user-1',
            iss: 'https://issuer.example/realms/demo',
            typ: 'Bearer',
            scope: 'openid profile',
          },
        })),
    );

    jest.doMock('jose', () => ({
      createRemoteJWKSet,
      decodeProtectedHeader,
      jwtVerify,
      errors: {
        JWSSignatureVerificationFailed: class extends Error {},
        JWTExpired: class extends Error {},
        JWTClaimValidationFailed: class extends Error {},
        JWTInvalid: class extends Error {},
      },
    }));

    const { JwtAssertionVerifierService } = await import(
      './jwt-assertion-verifier.service'
    );

    return {
      service: new JwtAssertionVerifierService(),
      createRemoteJWKSet,
      decodeProtectedHeader,
      jwtVerify,
    };
  }

  const baseInput = {
    token: 'header.payload.signature',
    issuer: 'https://issuer.example/realms/demo',
    audience: 'hub-api',
    jwksUrl: 'https://issuer.example/realms/demo/protocol/openid-connect/certs',
    allowedAlgorithms: ['RS256'],
    expectedTokenUse: 'access' as const,
  };

  it('rejects malformed JWT structure', async () => {
    const { service } = await createServiceWithJoseMock({});
    await expect(
      service.verifyAssertion({ ...baseInput, token: 'malformed' }),
    ).resolves.toMatchObject({
      ok: false,
      reason: 'malformed_token',
    });
  });

  it('rejects unsigned JWT assertions', async () => {
    const { service } = await createServiceWithJoseMock({
      decodeHeader: () => ({ alg: 'none' }),
    });
    await expect(service.verifyAssertion(baseInput)).resolves.toMatchObject({
      ok: false,
      reason: 'unsigned_token',
    });
  });

  it('rejects wrong algorithm JWT assertions', async () => {
    const { service } = await createServiceWithJoseMock({
      decodeHeader: () => ({ alg: 'HS256' }),
    });
    await expect(service.verifyAssertion(baseInput)).resolves.toMatchObject({
      ok: false,
      reason: 'wrong_algorithm',
      protectedHeaderAlg: 'HS256',
    });
  });

  it('rejects invalid signatures with typed reason', async () => {
    const { service } = await createServiceWithJoseMock({
      verifyImpl: async () => {
        throw new Error('signature verification failed');
      },
    });
    await expect(service.verifyAssertion(baseInput)).resolves.toMatchObject({
      ok: false,
      reason: 'invalid_signature',
    });
  });

  it('verifies valid JWT assertions and enforces issuer/audience/algorithm', async () => {
    const { service, jwtVerify } = await createServiceWithJoseMock({});
    const result = await service.verifyAssertion(baseInput);
    expect(result).toMatchObject({
      ok: true,
      protectedHeaderAlg: 'RS256',
    });
    expect(jwtVerify).toHaveBeenCalledWith(
      'header.payload.signature',
      expect.anything(),
      {
        issuer: baseInput.issuer,
        audience: baseInput.audience,
        algorithms: ['RS256'],
      },
    );
  });

  it('rejects ID tokens when an access token is required', async () => {
    const { service } = await createServiceWithJoseMock({
      verifyImpl: async () => ({
        payload: {
          sub: 'user-1',
          iss: 'https://issuer.example/realms/demo',
          typ: 'ID',
          nonce: 'nonce-1',
        },
      }),
    });
    await expect(service.verifyAssertion(baseInput)).resolves.toMatchObject({
      ok: false,
      reason: 'wrong_token_type',
    });
  });

  it('rejects tokens that lack access-token characteristics', async () => {
    const { service } = await createServiceWithJoseMock({
      verifyImpl: async () => ({
        payload: {
          sub: 'user-1',
          iss: 'https://issuer.example/realms/demo',
          typ: 'Bearer',
        },
      }),
    });
    await expect(service.verifyAssertion(baseInput)).resolves.toMatchObject({
      ok: false,
      reason: 'wrong_token_type',
    });
  });
});
