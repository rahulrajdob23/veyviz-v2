import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { describe, it } from 'node:test';
import { PublisherControlService } from './publisher-control.ts';

function privateKeyPem() {
  return generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ format: 'pem', type: 'pkcs8' })
    .toString();
}

function pkcs1PrivateKeyPem() {
  return generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ format: 'pem', type: 'pkcs1' })
    .toString();
}

describe('PublisherControlService', () => {
  it('accepts Terraform RSA PKCS#1 signing keys', async () => {
    const service = new PublisherControlService({ privateKeyPem: pkcs1PrivateKeyPem() });
    const result = await service.issueTickets({
      tenantId: 'tenant-a',
      deviceId: 'device-a',
      streams: [
        {
          tenantId: 'tenant-a',
          deviceId: 'device-a',
          agentId: 'agent-a',
          cameraId: 'cam-a',
          variant: 'hd_ai',
          path: 'tenants/tenant-a/agents/agent-a/cam-a/hd_ai',
        },
      ],
    });

    assert.equal(result.streams.length, 1);
    assert.equal(typeof result.streams[0]?.token, 'string');
  });

  it('rejects a cross-tenant or malformed grant before signing', async () => {
    const service = new PublisherControlService({ privateKeyPem: privateKeyPem() });
    await assert.rejects(
      service.issueTickets({
        tenantId: 'tenant-a',
        deviceId: 'device-a',
        streams: [
          {
            tenantId: 'tenant-b',
            deviceId: 'device-a',
            agentId: 'agent-a',
            cameraId: 'cam-a',
            variant: 'hd_ai',
            path: 'tenants/tenant-b/agents/agent-a/cam-a/hd_ai',
          },
        ],
      }),
      { status: 403, code: 'publish_grant_mismatch' },
    );
  });

  it('disconnects only matching publisher sessions', async () => {
    const calls: string[] = [];
    const service = new PublisherControlService({
      privateKeyPem: privateKeyPem(),
      fetch: async (input) => {
        const url = String(input);
        calls.push(url);
        if (url.endsWith('/v3/rtspsessions/list')) {
          return new Response(
            JSON.stringify({
              items: [
                { id: 'pub-a', state: 'publish', path: 'tenants/a/agents/x/cam/sd' },
                { id: 'reader-a', state: 'read', path: 'tenants/a/agents/x/cam/sd' },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response('', { status: 200 });
      },
    });
    const result = await service.kickPublishers({
      tenantId: 'a',
      deviceId: 'device-a',
      paths: ['tenants/a/agents/x/cam/sd'],
    });
    assert.equal(result.kickedPublishers, 1);
    assert.equal(
      calls.some((url) => url.endsWith('/v3/rtspsessions/kick/pub-a')),
      true,
    );
    assert.equal(
      calls.some((url) => url.includes('reader-a')),
      false,
    );
  });

  it('rejects cross-tenant publisher teardown paths', async () => {
    const service = new PublisherControlService({ privateKeyPem: privateKeyPem() });
    await assert.rejects(
      service.kickPublishers({
        tenantId: 'tenant-a',
        deviceId: 'device-a',
        paths: ['tenants/tenant-b/agents/x/cam/sd'],
      }),
      { status: 403, code: 'publisher_teardown_tenant_mismatch' },
    );
  });
});
