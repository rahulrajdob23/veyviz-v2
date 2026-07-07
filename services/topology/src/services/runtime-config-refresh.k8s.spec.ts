import { ServiceUnavailableException } from '@nestjs/common';
import { RuntimeConfigRefreshK8sBackend } from './runtime-config-refresh.k8s';
import type { RuntimeConfigK8sConfigMapClient } from './runtime-config-refresh.types';

class MemoryConfigMapClient implements RuntimeConfigK8sConfigMapClient {
  readonly maps = new Map<string, Record<string, string>>();

  async readConfigMap(name: string) {
    const data = this.maps.get(name);
    return data ? { data } : undefined;
  }

  async upsertConfigMapData(name: string, _namespace: string, data: Record<string, string>) {
    this.maps.set(name, data);
  }
}

describe('RuntimeConfigRefreshK8sBackend', () => {
  it('increments the request ConfigMap generation for ACL refreshes', async () => {
    const client = new MemoryConfigMapClient();
    client.maps.set('runtime-config-request', {
      'request.json': JSON.stringify({
        generation: 4,
        targets: ['processor'],
        requestedAt: '2026-04-24T00:00:00.000Z',
        requestedByActions: ['previous'],
        mode: 'enforce',
      }),
    });
    client.maps.set('runtime-config-status', {
      'status.json': JSON.stringify({
        observedGeneration: 4,
        appliedGeneration: 4,
        mode: 'enforce',
        targets: {
          processor: {
            state: 'Applied',
            lastAppliedAt: '2026-04-24T00:00:05.000Z',
          },
        },
      }),
    });
    const backend = new RuntimeConfigRefreshK8sBackend({
      client,
      namespace: 'tenant-demo',
      now: () => new Date('2026-04-24T01:02:03.000Z'),
    });

    const state = await backend.requestRefresh(['acl'], 'device.enroll');

    const request = JSON.parse(client.maps.get('runtime-config-request')?.['request.json'] ?? '{}');
    expect(request).toEqual({
      generation: 5,
      targets: ['acl'],
      requestedAt: '2026-04-24T01:02:03.000Z',
      requestedByActions: ['device.enroll'],
      mode: 'enforce',
    });
    expect(state).toEqual(
      expect.objectContaining({
        generation: 5,
        appliedGeneration: 4,
        aclPending: true,
      }),
    );
  });

  it('keeps existing pending targets when a new request bumps generation', async () => {
    const client = new MemoryConfigMapClient();
    client.maps.set('runtime-config-request', {
      'request.json': JSON.stringify({
        generation: 4,
        targets: ['processor'],
        requestedAt: '2026-04-24T00:00:00.000Z',
        requestedByActions: ['cameras.upsert'],
        mode: 'enforce',
      }),
    });
    client.maps.set('runtime-config-status', {
      'status.json': JSON.stringify({
        observedGeneration: 4,
        appliedGeneration: 3,
        mode: 'enforce',
        targets: {
          processor: {
            state: 'Pending',
          },
        },
      }),
    });
    const backend = new RuntimeConfigRefreshK8sBackend({
      client,
      namespace: 'tenant-demo',
      now: () => new Date('2026-04-24T01:02:03.000Z'),
    });

    await backend.requestRefresh(['acl'], 'device.enroll');

    const request = JSON.parse(client.maps.get('runtime-config-request')?.['request.json'] ?? '{}');
    expect(request).toEqual({
      generation: 5,
      targets: ['processor', 'acl'],
      requestedAt: '2026-04-24T01:02:03.000Z',
      requestedByActions: ['cameras.upsert', 'device.enroll'],
      mode: 'enforce',
    });
  });

  it('waits for the status ConfigMap to report the requested target Applied', async () => {
    const client = new MemoryConfigMapClient();
    client.maps.set('runtime-config-request', {
      'request.json': JSON.stringify({
        generation: 7,
        targets: ['acl'],
        requestedAt: '2026-04-24T01:02:03.000Z',
        requestedByActions: ['device.enroll'],
        mode: 'enforce',
      }),
    });
    client.maps.set('runtime-config-status', {
      'status.json': JSON.stringify({
        observedGeneration: 7,
        appliedGeneration: 7,
        mode: 'enforce',
        targets: {
          acl: {
            state: 'Applied',
            hash: 'sha256:abc',
            lastAppliedAt: '2026-04-24T01:02:05.000Z',
          },
        },
        conditions: [{ type: 'Ready', status: 'True', reason: 'AllTargetsApplied' }],
      }),
    });
    const backend = new RuntimeConfigRefreshK8sBackend({
      client,
      namespace: 'tenant-demo',
      waitPollMs: 1,
      waitTimeoutMs: 20,
    });

    await expect(backend.waitForAppliedGeneration(['acl'], 7)).resolves.toEqual(
      expect.objectContaining({
        generation: 7,
        appliedGeneration: 7,
        aclPending: false,
      }),
    );
  });

  it('does not release a wait on stale Applied status from before the current request', async () => {
    const client = new MemoryConfigMapClient();
    client.maps.set('runtime-config-request', {
      'request.json': JSON.stringify({
        generation: 7,
        targets: ['acl'],
        requestedAt: '2026-04-24T01:02:10.000Z',
        requestedByActions: ['device.bootstrap-token.issue'],
        mode: 'enforce',
      }),
    });
    client.maps.set('runtime-config-status', {
      'status.json': JSON.stringify({
        observedGeneration: 7,
        appliedGeneration: 7,
        mode: 'enforce',
        targets: {
          acl: {
            state: 'Applied',
            hash: 'sha256:old',
            lastAppliedAt: '2026-04-24T01:02:05.000Z',
          },
        },
        conditions: [{ type: 'Ready', status: 'True', reason: 'AllTargetsApplied' }],
      }),
    });
    setTimeout(() => {
      client.maps.set('runtime-config-status', {
        'status.json': JSON.stringify({
          observedGeneration: 7,
          appliedGeneration: 7,
          mode: 'enforce',
          targets: {
            acl: {
              state: 'Applied',
              hash: 'sha256:new',
              lastAppliedAt: '2026-04-24T01:02:11.000Z',
            },
          },
          conditions: [{ type: 'Ready', status: 'True', reason: 'AllTargetsApplied' }],
        }),
      });
    }, 5);
    const backend = new RuntimeConfigRefreshK8sBackend({
      client,
      namespace: 'tenant-demo',
      waitPollMs: 1,
      waitTimeoutMs: 250,
    });

    const state = await backend.waitForAppliedGeneration(['acl'], 7);

    expect(state.lastSuccessAt?.toISOString()).toBe('2026-04-24T01:02:11.000Z');
  });

  it('throws service unavailable when status reports a target Degraded', async () => {
    const client = new MemoryConfigMapClient();
    client.maps.set('runtime-config-request', {
      'request.json': JSON.stringify({
        generation: 8,
        targets: ['acl'],
        requestedAt: '2026-04-24T01:02:03.000Z',
        requestedByActions: ['device.enroll'],
        mode: 'enforce',
      }),
    });
    client.maps.set('runtime-config-status', {
      'status.json': JSON.stringify({
        observedGeneration: 8,
        appliedGeneration: 7,
        mode: 'enforce',
        targets: {
          acl: {
            state: 'Degraded',
            message: 'render failed',
          },
        },
        conditions: [
          {
            type: 'Ready',
            status: 'False',
            reason: 'RenderFailed',
            message: 'render failed',
          },
        ],
      }),
    });
    const backend = new RuntimeConfigRefreshK8sBackend({
      client,
      namespace: 'tenant-demo',
      waitPollMs: 1,
      waitTimeoutMs: 20,
    });

    await expect(backend.waitForAppliedGeneration(['acl'], 8)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
