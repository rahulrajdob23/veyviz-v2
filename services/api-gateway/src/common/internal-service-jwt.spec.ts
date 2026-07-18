import { issueInternalServiceJwt } from './internal-service-jwt';

describe('Forensics internal service JWT key isolation', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('does not use generic platform credentials when the Forensics key is absent', async () => {
    delete process.env.FORENSICS_SERVICE_JWT_SECRET;
    delete process.env.FORENSICS_SERVICE_JWT_SECRETS;
    process.env.INTERNAL_SERVICE_JWT_SECRET = 'generic-jwt-secret';
    process.env.INTERNAL_SERVICE_TOKEN = 'generic-platform-token';

    await expect(
      issueInternalServiceJwt({
        audience: 'veyviz-forensics-service',
        purpose: 'forensics.searches.start',
      }),
    ).rejects.toThrow(
      /FORENSICS_SERVICE_JWT_SECRETS or FORENSICS_SERVICE_JWT_SECRET is required/,
    );
  });
});
