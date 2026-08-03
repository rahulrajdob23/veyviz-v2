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
