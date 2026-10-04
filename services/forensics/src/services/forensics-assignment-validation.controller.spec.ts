import { SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { ForensicsAssignmentValidationController } from './forensics-assignment-validation.controller';
import {
  FORENSICS_ASSIGNMENT_VALIDATION_ISSUER as issuer,
  FORENSICS_ASSIGNMENT_VALIDATION_SUBJECT as subject,
  FORENSICS_ASSIGNMENT_VALIDATION_AUDIENCE as audience,
  FORENSICS_ASSIGNMENT_VALIDATION_PURPOSE as purpose,
} from '@veyviz/contracts/dist/forensics-assignment-validation-v1';

describe('Forensics assignment validation internal identity', () => {
  const original = process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET;
  const originalFile = process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE;
  const secret = 'owned-focused-validation-secret-at-least-32-bytes';
  const body = { tenantId: 'tenant-a', serviceClientId: 'worker-a',
    requestedCapabilityVersions: { 'forensics.face_search.v1': '1' }, kinds: ['read_investigation'] };
  beforeEach(() => { process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET = secret;
    delete process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE; });
  afterEach(() => {
    if (original === undefined) delete process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET;
    else process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET = original;
    if (originalFile === undefined) delete process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE;
    else process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE = originalFile;
  });
  async function token(overrides: Record<string, unknown> = {}, tokenSecret = secret) {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ tokenUse: 'internal_service', purpose, tenantId: 'tenant-a', ...overrides })
      .setProtectedHeader({ alg: 'HS256' }).setIssuer(String(overrides.iss ?? issuer))
      .setSubject(String(overrides.sub ?? subject)).setAudience(String(overrides.aud ?? audience))
      .setIssuedAt(Number(overrides.iat ?? now)).setExpirationTime(Number(overrides.exp ?? now + 60))
      .setJti(String(overrides.jti ?? randomUUID())).sign(new TextEncoder().encode(tokenSecret));
  }
  it('accepts only the DeviceIdentity purpose-pinned identity and matching tenant', async () => {
    const validateAssignmentProfile = jest.fn().mockResolvedValue({ validationRevision: 'owner-revision' });
    const controller = new ForensicsAssignmentValidationController({ validateAssignmentProfile } as never);
    expect(await controller.validate({ tenantId: 'tenant-a', body, internalToken: await token() }))
      .toEqual({ data: { validationRevision: 'owner-revision' } });
    expect(validateAssignmentProfile).toHaveBeenCalledWith(body);
  });
  it.each([{ purpose: 'forensics.execute' }, { tenantId: 'tenant-b' },
    { sub: 'api-gateway' }, { iss: 'veyviz-api-gateway' }])('refuses another signed authority %j before owner read', async override => {
    const validateAssignmentProfile = jest.fn();
    const controller = new ForensicsAssignmentValidationController({ validateAssignmentProfile } as never);
    await expect(controller.validate({ tenantId: 'tenant-a', body, internalToken: await token(override) }))
      .rejects.toMatchObject({ error: { statusCode: 403 } });
    expect(validateAssignmentProfile).not.toHaveBeenCalled();
  });
  it('fails closed for missing configuration, wrong key and body tenant mismatch', async () => {
    const validateAssignmentProfile = jest.fn();
    const controller = new ForensicsAssignmentValidationController({ validateAssignmentProfile } as never);
    await expect(controller.validate({ tenantId: 'tenant-a', body, internalToken: await token({}, secret + '-wrong') }))
      .rejects.toMatchObject({ error: { statusCode: 403 } });
    await expect(controller.validate({ tenantId: 'tenant-a', body: { ...body, tenantId: 'tenant-b' }, internalToken: await token() }))
      .rejects.toMatchObject({ error: { statusCode: 403 } });
    delete process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET;
    await expect(controller.validate({ tenantId: 'tenant-a', body, internalToken: 'untrusted' }))
      .rejects.toMatchObject({ error: { statusCode: 503 } });
    expect(validateAssignmentProfile).not.toHaveBeenCalled();
  });
  it('rejects expired, long-lived and missing lifetime/nonce claims before owner access', async () => {
    const validateAssignmentProfile = jest.fn();
    const controller = new ForensicsAssignmentValidationController({ validateAssignmentProfile } as never);
    const now = Math.floor(Date.now() / 1000);
    const missing = await new SignJWT({ tokenUse: 'internal_service', purpose, tenantId: 'tenant-a' })
      .setProtectedHeader({ alg: 'HS256' }).setIssuer(issuer).setSubject(subject).setAudience(audience)
      .sign(new TextEncoder().encode(secret));
    for (const internalToken of [missing, await token({ exp: now - 30, iat: now - 90 }),
      await token({ exp: now + 600 }), await token({ jti: '' })])
      await expect(controller.validate({ tenantId: 'tenant-a', body, internalToken }))
        .rejects.toMatchObject({ error: { statusCode: 403 } });
    expect(validateAssignmentProfile).not.toHaveBeenCalled();
  });
});
