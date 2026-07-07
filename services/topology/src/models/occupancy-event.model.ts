import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'occupancy_events', versionKey: false })
export class OccupancyEventEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  cameraId!: string;

  @Prop({ required: true })
  floorId!: string;

  @Prop()
  zoneId?: string;

  @Prop()
  zoneName?: string;

  @Prop({ required: true })
  peopleCount!: number;

  @Prop({ required: true })
  ts!: number;

  @Prop({ type: Date, required: true })
  tsDate!: Date;
}

export type OccupancyEventDocument = HydratedDocument<OccupancyEventEntity>;

export const OccupancyEventSchema =
  SchemaFactory.createForClass(OccupancyEventEntity);

OccupancyEventSchema.index(
  { tsDate: 1 },
  { expireAfterSeconds: 60 * 60 * 24 * 30 },
);
OccupancyEventSchema.index({ tenantId: 1, ts: -1 });
