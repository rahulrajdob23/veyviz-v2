import { z } from 'zod';
import { ZodValidationPipe } from './zod.pipe';
import { TopologySyncSnapshotQuerySchema } from '../dto/topology-sync.dto';

describe('ZodValidationPipe', () => {
  it('validates and transforms strict boolean query input', () => {
    const pipe = new ZodValidationPipe(TopologySyncSnapshotQuerySchema);
    const metadata = { type: 'query' as const, metatype: Object, data: '' };

    expect(pipe.transform({ includeMeasurementConfig: 'true' }, metadata)).toEqual({
      includeMeasurementConfig: true,
    });
    expect(pipe.transform({ includeMeasurementConfig: 'false' }, metadata)).toEqual({
      includeMeasurementConfig: false,
    });
    expect(pipe.transform(undefined, metadata)).toEqual({});
    expect(() => pipe.transform({ includeMeasurementConfig: 'yes' }, metadata)).toThrow();
  });

  it('drops unexpected object fields so controllers only receive allowlisted input', () => {
    const pipe = new ZodValidationPipe(
      z.object({
        tenantId: z.string(),
        action: z.string(),
      }),
    );

    const result = pipe.transform(
      {
        tenantId: 'tenant-a',
        action: 'audit.record',
        role: 'admin',
        isSuperUser: true,
      } as never,
      {
        type: 'body',
        metatype: Object,
        data: '',
      },
    );

    expect(result).toEqual({
      tenantId: 'tenant-a',
      action: 'audit.record',
    });
  });

  it('normalizes missing query payloads to an empty object before validation', () => {
    const pipe = new ZodValidationPipe(
      z.object({
        limit: z.number().optional(),
      }),
    );

    const result = pipe.transform(undefined as never, {
      type: 'query',
      metatype: Object,
      data: '',
    });

    expect(result).toEqual({});
  });

  it('rejects invalid field types instead of silently coercing unsafe payloads', () => {
    const pipe = new ZodValidationPipe(
      z.object({
        tenantId: z.string().min(1),
        approved: z.boolean(),
      }),
    );

    expect(() =>
      pipe.transform(
        {
          tenantId: 'tenant-a',
          approved: 'yes',
        } as never,
        {
          type: 'body',
          metatype: Object,
          data: '',
        },
      ),
    ).toThrow();
  });
});
