import { ArgumentMetadata, Injectable, PipeTransform } from '@nestjs/common';
import { ZodSchema, ZodTypeDef } from 'zod';

type SupportedSchema<T> = ZodSchema<T, ZodTypeDef, unknown>;

@Injectable()
export class ZodValidationPipe<T = unknown> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: SupportedSchema<T>) {}

  transform(value: unknown, metadata: ArgumentMetadata): T {
    // For query parameters Nest passes undefined when none are provided.
    const payload =
      metadata.type === 'query' && value === undefined ? {} : value;

    return this.schema.parse(payload);
  }
}
