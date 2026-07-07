import 'reflect-metadata';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import {
  FORENSICS_HEALTH_DEEP_COMMAND,
  FORENSICS_HEALTH_LIVE_COMMAND,
  FORENSICS_HEALTH_READY_COMMAND,
  ForensicsHealthController,
} from './forensics-health.controller';

describe('ForensicsHealthController', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('returns metadata-only readiness without tenant data or secrets', () => {
    process.env.NODE_ENV = 'production';
    process.env.FORENSICS_DB_NAME = 'forensics';
    process.env.FORENSICS_DB_USER = 'forensics';
    process.env.FORENSICS_DB_PASSWORD_FILE = '/run/secrets/forensics-db-password';
    process.env.FORENSICS_ALLOWED_SOURCE_HOSTS = 'allowed.example.com';
    process.env.FORENSICS_PROCESSOR_BASE_URL = 'https://processor.example.com/api';
    process.env.FORENSICS_ALLOWED_PROCESSOR_BASE_URLS = 'https://processor.example.com/api';
    process.env.FORENSICS_PROCESSOR_CALLBACK_BASE_URL = 'https://app.veyviz.com';

    const response = new ForensicsHealthController().deep();
    const serialized = JSON.stringify(response);

    expect(response).toMatchObject({
      schemaVersion: 'veyviz.health.v1',
      serviceId: 'forensics',
      kind: 'deep',
      status: 'pass',
      tenantSafety: {
        probeMode: 'metadata-only',
        tenantDataExposed: false,
      },
    });
    expect(serialized).toContain('forensics.processor-callback');
    expect(serialized).not.toContain('/run/secrets/forensics-db-password');
    expect(serialized).not.toContain('processor.example.com');
  });

  it('warns when the external processor is explicitly disabled', () => {
    process.env.NODE_ENV = 'test';
    process.env.FORENSICS_PROCESSOR_ENABLED = 'false';

    expect(new ForensicsHealthController().ready()).toMatchObject({
      status: 'warn',
      checks: expect.arrayContaining([
        expect.objectContaining({
          name: 'forensics.processor',
          status: 'warn',
          reasonCode: 'forensics-processor-disabled',
        }),
      ]),
    });
  });

  it('declares canonical health commands and HTTP metadata', () => {
    expect(ForensicsHealthController.healthCommands).toEqual([
      FORENSICS_HEALTH_LIVE_COMMAND,
      FORENSICS_HEALTH_READY_COMMAND,
      FORENSICS_HEALTH_DEEP_COMMAND,
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, ForensicsHealthController.prototype.live)).toBe(
      '/health/live',
    );
    expect(Reflect.getMetadata(PATH_METADATA, ForensicsHealthController.prototype.ready)).toBe(
      '/health/ready',
    );
    expect(Reflect.getMetadata(PATH_METADATA, ForensicsHealthController.prototype.deep)).toBe(
      '/health/deep',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, ForensicsHealthController.prototype.live)).toBe(0);
  });
});
