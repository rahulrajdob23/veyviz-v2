import { issueForensicsDependencyJwt, verifyForensicsDependencyJwt } from './dependency-auth';

describe('forensics dependency jwt', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.FORENSICS_DEPENDENCY_JWT_SECRET = 'focused-test-secret';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('binds the token to exact command and tenant', async () => {
    const token = await issueForensicsDependencyJwt('watchlist.get', 'tenant-a');
    await expect(
      verifyForensicsDependencyJwt({ token, command: 'watchlist.get', tenantId: 'tenant-a' }),
    ).resolves.toMatchObject({
      purpose: 'forensics.dependency.watchlist.get',
      tenantId: 'tenant-a',
    });
    await expect(
      verifyForensicsDependencyJwt({ token, command: 'recordings.get', tenantId: 'tenant-a' }),
    ).rejects.toThrow();
    await expect(
      verifyForensicsDependencyJwt({ token, command: 'watchlist.get', tenantId: 'tenant-b' }),
    ).rejects.toThrow();
  });
});
