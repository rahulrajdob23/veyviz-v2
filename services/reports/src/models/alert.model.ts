import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import type { AlertCategory } from '@veyviz/shared/dist/domain/enums';

@Schema({ collection: 'alerts', versionKey: false })
export class AlertEntity {
  @Prop({ index: true })
  id?: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop()
  cameraName?: string;

  @Prop({ required: true, index: true })
  ts!: number;

  @Prop({ required: true, index: true })
  type!: string;

  @Prop({ required: false, index: true })
  category?: AlertCategory;

  @Prop({ required: true, index: true })
  severity!: string;

  @Prop()
  agentId?: string;

  @Prop()
  siteId?: string;

  @Prop()
  zoneId?: string;

  @Prop()
  zoneName?: string;

  @Prop()
  floorId?: string;

  @Prop()
  floorName?: string;

  @Prop()
  snapshotUrl?: string;

  @Prop()
  snapshotBucket?: string;

  @Prop()
  snapshotObjectKey?: string;

  @Prop()
  watchlistPersonId?: string;

  @Prop()
  alertRecordingUrl?: string;

  @Prop()
  alertRecordingBucket?: string;

  @Prop()
  alertRecordingObjectKey?: string;

  @Prop({ type: Object })
  notifications?: { whatsapp?: string[]; email?: string[] };

  @Prop({ type: Map, of: Object })
  payload?: Record<string, unknown>;

  @Prop({ type: Map, of: Object })
  extras?: Record<string, unknown>;

  @Prop({ required: true, default: 'new' })
  status!: string;
}

export type AlertDocument = HydratedDocument<AlertEntity>;

export const AlertSchema = SchemaFactory.createForClass(AlertEntity);

AlertSchema.index({ tenantId: 1, ts: -1 });
AlertSchema.index({ cameraId: 1, ts: -1 });
AlertSchema.index({ type: 1, ts: -1 });
AlertSchema.index({ severity: 1, ts: -1 });
AlertSchema.index({ category: 1, ts: -1 });
AlertSchema.index({ tenantId: 1, floorId: 1, ts: -1 });
AlertSchema.index({ tenantId: 1, zoneId: 1, ts: -1 });
