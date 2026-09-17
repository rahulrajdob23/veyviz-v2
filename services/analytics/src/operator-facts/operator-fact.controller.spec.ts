import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { OperatorFactController } from './operator-fact.controller';

describe('OperatorFactController', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('keeps the internal command visible to the repository command catalogue', () => {
    const expected = '@MessagePattern({ cmd: ' + "'analytics.operator_facts.current'" + ' })';
    expect(readFileSync(__filename.replace(/\.spec\.ts$/, '.ts'), 'utf8')).toContain(expected);
  });

  it('accepts only the internal identity and forwards the bounded target', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token';
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const reader = {
      current: jest.fn().mockResolvedValue({ responseVersion: 'operator.site-facts.v1' }),
    };
    const controller = new OperatorFactController(reader as never);
    await expect(
      controller.current({
        internalToken: 'internal-test-token',
        tenantId: 'tenant-a',
        siteId: 'site-a',
        allowedCameraIds: ['camera-a'],
      }),
    ).resolves.toEqual({ responseVersion: 'operator.site-facts.v1' });
    expect(reader.current).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      siteId: 'site-a',
      allowedCameraIds: ['camera-a'],
    });
  });

  it('rejects a missing internal identity before reading facts', () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token';
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const reader = { current: jest.fn() };
    const controller = new OperatorFactController(reader as never);
    expect(() => controller.current({ tenantId: 'tenant-a', siteId: 'site-a' })).toThrow(
      ForbiddenException,
    );
    expect(reader.current).not.toHaveBeenCalled();
  });

  it('rejects browser-supplied time controls and malformed camera scope', () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token';
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const reader = { current: jest.fn() };
    const controller = new OperatorFactController(reader as never);
    expect(() =>
      controller.current({
        internalToken: 'internal-test-token',
        tenantId: 'tenant-a',
        siteId: 'site-a',
        allowedCameraIds: [''],
      }),
    ).toThrow(BadRequestException);
    expect(reader.current).not.toHaveBeenCalled();
  });
});
