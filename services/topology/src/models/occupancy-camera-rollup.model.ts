import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'occupancy_camera_rollups', versionKey: false })
export class OccupancyCameraRollupEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop({ required: true, index: true })
  floorId!: string;

  @Prop()
  zoneId?: string;

  @Prop()
  zoneName?: string;

  @Prop({ required: true })
  peopleCount!: number;

  @Prop({ required: true, index: true })
  bucketMs!: number;

  @Prop({ required: true, index: true })
  bucketTs!: number;

  @Prop({ required: true })
  sampleTs!: number;

  @Prop({ type: Date, required: true })
  tsDate!: Date;
}

export type OccupancyCameraRollupDocument =
  HydratedDocument<OccupancyCameraRollupEntity>;

export const OccupancyCameraRollupSchema = SchemaFactory.createForClass(
  OccupancyCameraRollupEntity,
);

OccupancyCameraRollupSchema.index(
  { tenantId: 1, cameraId: 1, bucketMs: 1, bucketTs: 1 },
  { unique: true },
);
OccupancyCameraRollupSchema.index({ tenantId: 1, bucketMs: 1, bucketTs: -1 });
OccupancyCameraRollupSchema.index(
  { tsDate: 1 },
  { expireAfterSeconds: 60 * 60 * 24 * 30 },
);
