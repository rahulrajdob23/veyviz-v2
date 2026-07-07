import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { CallbackWithoutResultAndOptionalError, HydratedDocument } from 'mongoose';

@Schema({ collection: 'runtime_config_refresh_states', versionKey: false })
export class RuntimeConfigRefreshStateEntity {
  @Prop({ required: true, default: 'global' })
  _id!: string;

  @Prop({ default: false })
  aclPending!: boolean;

  @Prop({ default: false })
  processorPending!: boolean;

  @Prop({ default: false })
  transcoderPending!: boolean;

  @Prop()
  requestedAt?: Date;

  @Prop({ type: [String], default: [] })
  requestedByActions!: string[];

  @Prop({ default: 0 })
  generation!: number;

  @Prop({ default: 0 })
  appliedGeneration!: number;

  @Prop({ default: false })
  inProgress!: boolean;

  @Prop()
  lastSuccessAt?: Date;

  @Prop()
  lastFailureAt?: Date;

  @Prop()
  lastFailureReason?: string;
}

export type RuntimeConfigRefreshStateDocument = HydratedDocument<RuntimeConfigRefreshStateEntity>;

export const RuntimeConfigRefreshStateSchema = SchemaFactory.createForClass(
  RuntimeConfigRefreshStateEntity,
);

RuntimeConfigRefreshStateSchema.pre(
  'validate',
  function normalizeState(
    this: RuntimeConfigRefreshStateDocument,
    next: CallbackWithoutResultAndOptionalError,
  ) {
    this._id = 'global';
    this.requestedByActions = Array.from(
      new Set(
        (this.requestedByActions ?? [])
          .map((value) => (typeof value === 'string' ? value.trim() : ''))
          .filter(Boolean),
      ),
    );
    next();
  },
);
