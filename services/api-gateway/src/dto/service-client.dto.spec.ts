import {
  ServiceClientRegistryCreateSchema,
  ServiceClientRegistryUpdateSchema,
} from './service-client.dto';

describe('service-client registry schemas', () => {
  it('carries the tailnet address through to the owner instead of stripping it', () => {
    const created = ServiceClientRegistryCreateSchema.parse({
      clientId: 'vendor-face-ai-prod',
      displayName: 'Vendor Face AI Prod',
      tailnetAddress: ' 100.101.1.7 ',
    });

    expect(created.tailnetAddress).toBe('100.101.1.7');
  });

  it('accepts an empty tailnet address so an admin can revoke direct-feed authorization', () => {
    const updated = ServiceClientRegistryUpdateSchema.parse({
      tailnetAddress: '',
    });

    expect(updated.tailnetAddress).toBe('');
  });

  it('leaves the stored tailnet address alone when the field is absent', () => {
    const updated = ServiceClientRegistryUpdateSchema.parse({
      displayName: 'Renamed',
    });

    expect('tailnetAddress' in updated).toBe(false);
  });
});
