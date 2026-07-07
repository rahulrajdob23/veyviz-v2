import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type {
  CallbackWithoutResultAndOptionalError,
  HydratedDocument,
} from 'mongoose';

export type ZoneBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

@Schema({ collection: 'zones', versionKey: false })
export class ZoneEntity {
  @Prop({ required: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  floorId!: string;

  @Prop({ required: true })
  name!: string;

  @Prop({
    required: true,
    type: {
      x: { type: Number, min: 0, max: 1 },
      y: { type: Number, min: 0, max: 1 },
      width: { type: Number, min: 0, max: 1 },
      height: { type: Number, min: 0, max: 1 },
    },
  })
  bounds!: ZoneBounds;
}

export type ZoneDocument = HydratedDocument<ZoneEntity>;
export const ZoneSchema = SchemaFactory.createForClass(ZoneEntity);

ZoneSchema.pre(
  'validate',
  function normalize(
    this: ZoneDocument,
    next: CallbackWithoutResultAndOptionalError,
  ) {
    const normalizedId =
      this.id?.trim() || `${this.floorId}-${this.name}`.replace(/\s+/g, '-');
    this.id = normalizedId.toLowerCase();
    this.floorId = this.floorId?.trim();
    this.name = this.name?.trim();
    const clamp = (value: number, min = 0, max = 1) =>
      Math.min(Math.max(value, min), max);
    this.bounds.x = clamp(this.bounds.x);
    this.bounds.y = clamp(this.bounds.y);
    this.bounds.width = clamp(this.bounds.width, 0.01, 1 - this.bounds.x || 1);
    this.bounds.height = clamp(
      this.bounds.height,
      0.01,
      1 - this.bounds.y || 1,
    );
    next();
  },
);

ZoneSchema.index({ tenantId: 1, floorId: 1, name: 1 }, { unique: true });
ZoneSchema.index({ tenantId: 1, id: 1 }, { unique: true });
