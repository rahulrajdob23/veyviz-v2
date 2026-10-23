import { buildTenantScopedObjectKey, StorageService } from './storage.service';
import { createHash } from 'node:crypto';

describe('buildTenantScopedObjectKey', () => {
  it('creates deterministic tenant-scoped keys with explicit object id', () => {
    const key = buildTenantScopedObjectKey({
      prefix: 'reports',
      tenantId: 'Tenant-01',
      ext: 'pdf',
      originalName: 'Daily Report.pdf',
      objectId: 'fixed-id-123',
    });

    expect(key).toBe('reports/tenant-01/daily-report-fixed-id-123.pdf');
  });

  it('prevents collisions for same tenant and filename by appending object id', () => {
    const keyA = buildTenantScopedObjectKey({
      prefix: 'reports',
      tenantId: 'tenant-alpha',
      ext: 'pdf',
      originalName: 'summary.pdf',
      objectId: 'id-a',
    });
    const keyB = buildTenantScopedObjectKey({
      prefix: 'reports',
      tenantId: 'tenant-alpha',
      ext: 'pdf',
      originalName: 'summary.pdf',
      objectId: 'id-b',
    });

    expect(keyA).toBe('reports/tenant-alpha/summary-id-a.pdf');
    expect(keyB).toBe('reports/tenant-alpha/summary-id-b.pdf');
    expect(keyA).not.toBe(keyB);
  });

  it('sanitizes unsafe path characters in prefix, tenant, and name', () => {
    const key = buildTenantScopedObjectKey({
      prefix: '/reports//',
      tenantId: '../Tenant 42',
      ext: 'pdf',
      originalName: '../folder/weekly.pdf',
      objectId: 'obj/007',
    });

    expect(key).toBe('reports/tenant-42/folder-weekly-obj-007.pdf');
  });
});

it('adopts the first conditional PDF generation, hashes its bytes, and rejects replacement or tampering', async () => {
  let saved: {buffer:Buffer;metadata:Record<string,any>} | undefined;
  let uploads = 0;
  const file = (options?: {generation?:string}) => ({
    save: async (buffer:Buffer, input:Record<string,any>) => {
      expect(input.preconditionOpts).toEqual({ifGenerationMatch:0});
      uploads++;
      if (saved) throw Object.assign(new Error('already exists'),{code:412});
      saved = {buffer:Buffer.from(buffer),metadata:{generation:'18446744073709551610',size:String(buffer.length),
        contentType:input.contentType,timeCreated:'2026-10-01T00:00:00.000Z',metadata:input.metadata.metadata}};
    },
    getMetadata: async () => {
      if (!saved) throw Object.assign(new Error('missing'),{code:404});
      if (options?.generation && options.generation !== saved.metadata.generation) throw Object.assign(new Error('missing generation'),{code:404});
      return [saved.metadata];
    },
    download: async () => {
      expect(options?.generation).toBe(saved!.metadata.generation);
      return [saved!.buffer];
    },
    getSignedUrl: async (config:Record<string,any>) => {
      expect(config.queryParams.generation).toBe(saved!.metadata.generation);
      expect(options?.generation).toBe(saved!.metadata.generation);
      return ['https://fixture.example/access'];
    },
  });
  const service = Object.create(StorageService.prototype) as StorageService;
  Object.assign(service,{storage:{bucket:()=>({file:(_key:string,options?:{generation?:string})=>file(options)})},defaultSignedTtlSeconds:60});
  const binding = (version:string) => createHash('sha256').update(`frozen-${version}`).digest('hex');
  const input = {bucket:'fixture',objectKey:'reports/tenant/run.pdf',filename:'report.pdf',rendererVersion:'v1',binding};
  const results = await Promise.all([service.createReportArtifact({...input,buffer:Buffer.from('%PDF-first')}),
    service.createReportArtifact({...input,buffer:Buffer.from('%PDF-loser-different-metadata')})]);
  expect(results[0]).toEqual(results[1]);
  expect(results[1].buffer.toString()).toBe('%PDF-first');
  expect(uploads).toBe(2);
  expect(await service.signReportArtifact(results[0].artifact)).toBe('https://fixture.example/access');
  await expect(service.inspectReportArtifact('fixture',input.objectKey,()=> '0'.repeat(64),results[0].artifact)).rejects.toThrow('identity mismatch');
  saved!.buffer = Buffer.from('%PDF-tampered');
  await expect(service.inspectReportArtifact('fixture',input.objectKey,binding,results[0].artifact)).rejects.toThrow('bytes do not match');
  saved = undefined;
  await expect(service.inspectReportArtifact('fixture',input.objectKey,binding,results[0].artifact)).rejects.toThrow('missing');
  expect(uploads).toBe(2);
});
