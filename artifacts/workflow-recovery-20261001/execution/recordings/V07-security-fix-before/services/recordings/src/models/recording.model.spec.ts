import { RecordingSchema } from './recording.model';

describe('RecordingSchema (recordings)', () => {
  it('enforces uniqueness by tenantId + id and not by id alone', () => {
    const indexes = RecordingSchema.indexes();

    const tenantScopedUnique = indexes.find(([fields]) => {
      const keys = fields as Record<string, number>;
      return keys.tenantId === 1 && keys.id === 1;
    });

    const globalIdUnique = indexes.find(([fields, options]) => {
      const keys = fields as Record<string, number>;
      const opts = options as Record<string, unknown> | undefined;
      return keys.id === 1 && Object.keys(keys).length === 1 && opts?.unique === true;
    });

    expect(tenantScopedUnique).toBeDefined();
    expect((tenantScopedUnique?.[1] as Record<string, unknown> | undefined)?.unique).toBe(true);
    expect(globalIdUnique).toBeUndefined();
  });
});
