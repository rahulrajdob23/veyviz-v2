import { buildTenantScopedObjectKey } from './storage.service';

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
