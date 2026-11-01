import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { InternalServiceGuard } from '../../auth/internal-service.guard';
import { ReportGenerationAuthorityInternalController, reportGenerationAuthorityRequestSchema } from './report-generation-authority.internal.controller';

const context = (token?: string) => ({ switchToHttp: () => ({ getRequest: () => ({ headers: { 'x-internal-token': token } }) }) }) as never;

describe('internal report generation authority', () => {
  const prior = process.env.INTERNAL_SERVICE_TOKEN;
  beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'internal-fixture'; });
  afterAll(() => { if (prior === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = prior; });
  it('requires the existing internal service guard and strict subject-only input', async () => {
    expect(Reflect.getMetadata(PATH_METADATA, ReportGenerationAuthorityInternalController)).toBe('/api/internal/reports/generation-authority');
    expect(Reflect.getMetadata(GUARDS_METADATA, ReportGenerationAuthorityInternalController.prototype.resolve)).toEqual([InternalServiceGuard]);
    expect(() => new InternalServiceGuard().canActivate(context())).toThrow(ForbiddenException);
    expect(() => new InternalServiceGuard().canActivate(context('wrong'))).toThrow(ForbiddenException);
    expect(new InternalServiceGuard().canActivate(context('internal-fixture'))).toBe(true);
    const input = { tenantId: 'tenant-a', principalId: 'user-a' };
    for (const forged of [{ ...input, principalIds: ['admin'] }, { ...input, sourceIp: '127.0.0.1' },
      { ...input, allowedCameraIds: ['camera'] }, { ...input, tenantWideAuthority: true }, { ...input, roles: ['admin'] }])
      expect(reportGenerationAuthorityRequestSchema.safeParse(forged).success).toBe(false);
    const scope = { ...input, allowedCameraIds: ['camera-a'], tenantWideAuthority: false };
    const reports = { generationAuthority: jest.fn().mockResolvedValue(scope) };
    const controller = new ReportGenerationAuthorityInternalController(reports as never);
    await expect(controller.resolve(reportGenerationAuthorityRequestSchema.parse(input))).resolves.toEqual(scope);
    expect(reports.generationAuthority).toHaveBeenCalledWith('tenant-a', 'user-a');
    reports.generationAuthority.mockResolvedValue({ ...scope, extra: true });
    await expect(controller.resolve(input)).rejects.toThrow();
  });
  it('does not convert unavailable authority into an allowed scope', async () => {
    const reports = { generationAuthority: jest.fn().mockRejectedValue(new Error('IAM unavailable')) };
    const controller = new ReportGenerationAuthorityInternalController(reports as never);
    await expect(controller.resolve({ tenantId: 'tenant-a', principalId: 'user-a' })).rejects.toThrow('IAM unavailable');
  });
});
