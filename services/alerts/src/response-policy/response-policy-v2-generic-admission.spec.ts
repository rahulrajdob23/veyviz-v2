import {GENERIC_HTTP_TIME_CONTRACT,GenericEventAdmissionReceiptSchema,genericEventAdmissionReceipt,validateGenericHttpAdmission} from './response-policy-v2-generic-admission';

describe('generic HTTP event time admission',()=>{
  const value={tenantId:'tenant',registryId:'camera',eventId:'event',principalType:'client' as const,principalId:'producer',
    inputHash:'a'.repeat(64),cameraIdentityHash:'d'.repeat(64),occurredAtMs:1_700_000_000_000,receivedAtMs:1_700_000_000_100};
  const bounds={version:GENERIC_HTTP_TIME_CONTRACT,configId:'configured-producer',configRevision:'r1',unit:'unix_epoch_milliseconds' as const,precisionMs:1,clockErrorMs:10,maxFutureSkewMs:20,maxAdmissionAgeMs:500};
  it('retains safe producer-reported time without inventing clock accuracy',()=>{
    expect(validateGenericHttpAdmission(value,undefined)).toEqual({...value,contractVersion:GENERIC_HTTP_TIME_CONTRACT,
      unit:'unix_epoch_milliseconds',assurance:'unverified'});
  });
  it('uses only explicit owner assumptions to bound an admitted time',()=>{
    expect(validateGenericHttpAdmission(value,bounds)).toEqual(expect.objectContaining({assurance:'bounded',lowerAt:value.occurredAtMs-10,
      upperAt:value.occurredAtMs+10,receivedAtMs:value.receivedAtMs,clockErrorMs:10}));
  });
  it.each([
    {occurredAtMs:-1},{occurredAtMs:Number.MAX_SAFE_INTEGER},{occurredAtMs:1.5},{principalType:'user'},
    {principalId:' producer'},{registryId:'foreign\n'},{inputHash:'not-a-hash'},{arbitrary:'forged'},
    {occurredAtMs:1_700_000_000_500},{occurredAtMs:1_699_999_999_000},
  ])('rejects malformed or outside-contract event %p',change=>{
    expect(validateGenericHttpAdmission({...value,...change},bounds)).toBeNull();
  });
  it('does not accept malformed configuration as an unverified fallback',()=>{
    expect(validateGenericHttpAdmission(value,{...bounds,clockErrorMs:-1})).toBeNull();
    expect(validateGenericHttpAdmission(value,{...bounds,unit:'seconds'})).toBeNull();
  });
  it('rejects overflow and values inconsistent with the configured precision',()=>{
    expect(validateGenericHttpAdmission({...value,occurredAtMs:8_640_000_000_000_000,receivedAtMs:8_640_000_000_000_000},bounds)).toBeNull();
    expect(validateGenericHttpAdmission({...value,occurredAtMs:value.occurredAtMs+1},{...bounds,precisionMs:10})).toBeNull();
  });
  it('binds the owner SOURCE and catalog digest and rejects changes to the retained receipt',()=>{
    const reference={kind:'source_actionable',contractVersion:'alerts.source-actionable.v1',tenantId:'tenant',registryId:'camera',id:'source',hash:'b'.repeat(64)};
    const receipt=genericEventAdmissionReceipt(value,bounds,reference,'incident','catalog-id','c'.repeat(64));
    expect(receipt).not.toBeNull();expect(GenericEventAdmissionReceiptSchema.safeParse(receipt).success).toBe(true);
    expect(GenericEventAdmissionReceiptSchema.safeParse({...receipt!,incidentId:'other'}).success).toBe(false);
    expect(genericEventAdmissionReceipt(value,bounds,{...reference,tenantId:'foreign'},'incident','catalog-id','c'.repeat(64))).toBeNull();
    expect(genericEventAdmissionReceipt(value,bounds,{...reference,originKind:'watchlist_classification'},'incident','catalog-id','c'.repeat(64))).toBeNull();
  });
});
