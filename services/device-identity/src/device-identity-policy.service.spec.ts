import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DeviceIdentityPolicyService } from './device-identity-policy.service';

function createService(authority: Record<string, unknown>) {
  return new DeviceIdentityPolicyService(authority as never);
}

test('owns bootstrap mapping eligibility and response enrichment', async () => {
  const calls: unknown[][] = [];
  const service = createService({
    issueDeviceBootstrapToken: async (...args: unknown[]) => {
      calls.push(args);
      return {
        data: {
          deviceId: 'device-01',
          mqttServerCaCertificateFingerprint: 'mqtt-ca',
        },
      };
    },
  });

  const result = await service.issueBootstrapToken({
    internalToken: 'token',
    tenantId: 'tenant-01',
    actorId: 'admin',
    body: { deviceId: 'device-01' },
    responseConfig: {
      connectorApiBase: 'https://ingest.example.com/connector-api',
      connectorBootstrapBase: 'https://ingest.example.com/connector-bootstrap',
      mqttPublicUrl: ' ',
      fallbackMqttPublicUrl: 'machine.example.com:8883/path?secret=no',
      deviceBootstrapCertEndpoint: 'https://hub.example.com/api/device/bootstrap-cert?ignored=true',
    },
  });

  assert.deepEqual(result, {
    data: {
      deviceId: 'device-01',
      mqttServerCaCertificateFingerprint: 'mqtt-ca',
      tenantId: 'tenant-01',
      bootstrapEndpoint: 'https://hub.example.com/api/device/bootstrap-cert',
      publishTicketEndpoint: 'https://ingest.example.com/connector-api/api/device/publish-ticket',
      mqttEndpoint: 'mqtts://machine.example.com:8883',
      mqttUri: 'mqtts://machine.example.com:8883',
    },
  });
  assert.deepEqual(calls, [['tenant-01', { deviceId: 'device-01' }, 'admin']]);
  assert.equal('topologyClient' in (service as unknown as Record<string, unknown>), false);
});

test('rejects bootstrap before issue when the device has no mappings', async () => {
  const service = createService({
    issueDeviceBootstrapToken: async () => {
      throw new BadRequestException('device has no camera or agent mappings');
    },
  });

  await assert.rejects(
    service.issueBootstrapToken({
      tenantId: 'tenant-01',
      body: { deviceId: 'device-01' },
    }),
    /device has no camera or agent mappings/,
  );
});

test('preserves the local authority active-certificate bootstrap policy', async () => {
  const service = createService({
    issueDeviceBootstrapToken: async () => {
      throw new BadRequestException('active certificate already exists; use rotate-cert');
    },
  });

  await assert.rejects(
    service.issueBootstrapToken({
      tenantId: 'tenant-01',
      body: { deviceId: 'device-01' },
    }),
    /active certificate already exists; use rotate-cert/,
  );
});

test('reads the active certificate from the local authority', async () => {
  const calls: unknown[][] = [];
  const service = createService({
    deviceActiveCertificate: async (...args: unknown[]) => {
      calls.push(args);
      return { data: { serial: 'active', revokedAt: null } };
    },
  });

  await assert.doesNotReject(async () => {
    const result = await service.getActiveCertificate({
      tenantId: 'tenant-01',
      id: 'device-01',
    });
    assert.deepEqual(result, { data: { serial: 'active', revokedAt: null } });
  });
  assert.deepEqual(calls, [['tenant-01', 'device-01']]);
});

test('returns deterministic not found when no active certificate exists', async () => {
  const service = createService({
    deviceActiveCertificate: async () => {
      throw new NotFoundException('active certificate not found');
    },
  });

  await assert.rejects(
    service.getActiveCertificate({ tenantId: 'tenant-01', id: 'device-01' }),
    /active certificate not found/,
  );
});

test('redacts mapping violation context before returning tenant data', async () => {
  const calls: unknown[][] = [];
  const service = createService({
    mappingViolations: async (...args: unknown[]) => {
      calls.push(args);
      return {
        data: [
          {
            id: 'audit-01',
            reason: 'unknown_device',
            context: {
              agentId: 'other-tenant-agent',
              cameraId: 'cam-01',
              originProducerPrincipal: 'urn:other-tenant:device-01',
            },
          },
        ],
      };
    },
  });

  const result = await service.listMappingViolations({
    tenantId: 'tenant-01',
    query: { limit: 100 },
  });
  assert.equal(JSON.stringify(result).includes('other-tenant'), false);
  assert.deepEqual(result, {
    data: [
      {
        id: 'audit-01',
        reason: 'unknown_device',
        context: {
          redacted: true,
          redactionReason: 'raw_device_mapping_context_hidden',
          fieldCount: 3,
        },
      },
    ],
  });
  assert.deepEqual(calls, [['tenant-01']]);
});
