import {deliveryStorageIdempotencyKey} from '@veyviz/shared/dist/domain/delivery-outbox-hash';

describe('native delivery storage identity',()=>{
  const input={tenantId:'tenant-a',sourceDomain:'alerts' as const,sourceId:'b'.repeat(64),channel:'email' as const,recipientHash:'sha256:'+'c'.repeat(64)};
  it('preserves the existing canonical storage key instead of using the decision key directly',()=>{
    expect(deliveryStorageIdempotencyKey(input)).toBe('sha256:ded55fddd0acb82c88c5b0e43e61e1ffa721f20c63d016dd62f059546ae9e199');
    expect(deliveryStorageIdempotencyKey(input)).not.toBe(input.sourceId);
  });
  it('keeps tenant, native source, channel and recipient identities distinct',()=>{
    const keys=[input,{...input,tenantId:'tenant-b'},{...input,sourceDomain:'reports' as const},
      {...input,sourceId:'d'.repeat(64)},{...input,channel:'whatsapp' as const},{...input,recipientHash:'sha256:'+'e'.repeat(64)}]
      .map(deliveryStorageIdempotencyKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
