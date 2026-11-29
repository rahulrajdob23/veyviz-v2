import { ForensicsProcessorConfigService } from './processor-config.service';

describe('ForensicsProcessorConfigService', () => {
  const build = (send: (...args: unknown[]) => Promise<unknown>) =>
    new ForensicsProcessorConfigService({ send } as never);

  it('returns the tenant processor endpoint when the subscription is active', async () => {
    const send = jest.fn().mockResolvedValue({
      data: { enabled: true, processorEndpointUrl: 'https://tenant-processor.example/api' },
    });

    await expect(build(send).resolveProcessorEndpointUrl('tenant-a')).resolves.toBe(
      'https://tenant-processor.example/api',
    );
  });

  it('returns undefined when the tenant genuinely has no active subscription', async () => {
    const send = jest.fn().mockResolvedValue({ data: { enabled: false } });

    await expect(build(send).resolveProcessorEndpointUrl('tenant-a')).resolves.toBeUndefined();
  });

  it('requires the exact assigned and unchanged processor subscription before dispatch', async () => {
    const route = { enabled: true, clientId: 'worker-a', domain: 'forensics',
      updatedAt: '2026-11-29T00:00:00.000Z', processorEndpointUrl: 'https://approved.example.com/search' };
    const send = jest.fn().mockResolvedValue({ data: route });
    const config = build(send);
    await expect(config.requireAssignedEndpoint('tenant-a', 'worker-a', route.updatedAt)).resolves.toEqual({
      endpoint: route.processorEndpointUrl, version: route.updatedAt,
    });
    expect(send).toHaveBeenCalledWith('service-client.integration-subscription.get',
      { tenantId: 'tenant-a', clientId: 'worker-a', domain: 'forensics' });
    for (const data of [
      null, { ...route, enabled: false }, { ...route, clientId: 'worker-b' },
      { ...route, updatedAt: '2026-11-29T00:01:00.000Z' },
    ]) {
      send.mockResolvedValueOnce({ data });
      await expect(config.requireAssignedEndpoint('tenant-a', 'worker-a', route.updatedAt)).rejects.toThrow(/destination changed/);
    }
    expect(send.mock.calls.every(([command]) => command === 'service-client.integration-subscription.get')).toBe(true);
  });

  it('acquires and releases the exact assigned delivery lease and rejects a missing lease', async () => {
    const at = '2026-11-29T00:00:00.000Z';
    const send = jest.fn().mockResolvedValueOnce({ data: { id: 'lease-1', expiresAt: at } })
      .mockResolvedValueOnce({ released: true }).mockResolvedValueOnce({ data: null });
    const config = build(send);
    const body = { routeVersion: 2, associationVersion: 3, endpointVersion: at };
    await expect(config.acquireDeliveryLease('tenant-a', 'worker-a', body)).resolves.toEqual({
      id: 'lease-1', expiresAt: Date.parse(at),
    });
    await config.releaseDeliveryLease('tenant-a', 'worker-a', 'lease-1');
    expect(send.mock.calls).toEqual([
      ['integration.subscriptions.forensics-delivery.acquire', { tenantId: 'tenant-a', clientId: 'worker-a', body }],
      ['integration.subscriptions.forensics-delivery.release', { tenantId: 'tenant-a', clientId: 'worker-a', body: { leaseId: 'lease-1' } }],
    ]);
    await expect(config.acquireDeliveryLease('tenant-a', 'worker-a', body)).rejects.toThrow(/lease is unavailable/);
  });

  // The regression that matters: a failed lookup used to return undefined, which the
  // adapter reads as "no tenant endpoint" and answers with the shared default processor.
  // A tenant's face image would then be posted to another tenant's vendor.
  it('raises a lookup failure instead of falling back to the default processor', async () => {
    const send = jest.fn().mockRejectedValue(new Error('facade unreachable'));

    await expect(build(send).resolveProcessorEndpointUrl('tenant-a')).rejects.toThrow(
      /forensics processor subscription lookup failed/,
    );
  });
});
