import { ArgumentMetadata, Injectable, PipeTransform } from '@nestjs/common';
import { ZodSchema } from 'zod';

type SupportedSchema<T> = ZodSchema<T>;

@Injectable()
export class ZodValidationPipe<T = unknown> implements PipeTransform<T> {
  constructor(private readonly schema: SupportedSchema<T>) {}

  transform(value: T, metadata: ArgumentMetadata) {
    if (!this.schema) {
      return value;
    }

    // For query parameters Nest passes undefined when none are provided.
    const payload =
      metadata.type === 'query' && value === undefined ? {} : value;

    return this.schema.parse(payload);
  }
}
