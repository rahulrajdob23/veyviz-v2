import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'perimeter_events', versionKey: false })
export class PerimeterEventEntity {
    @Prop({ required: true, index: true })
    tenantId!: string;

    @Prop({ required: true, index: true })
    perimeterId!: string;

    @Prop({ required: true })
    slug!: string;

    @Prop({ required: true, index: true, enum: ['perimeter', 'footfall'] })
    type!: string;

    @Prop({ required: true })
    agentId!: string;

    @Prop({ required: true })
    cameraId!: string;

    /** Occupancy count for perimeters; net tally for footfall events. */
    @Prop({ required: true })
    count!: number;

    /** Inbound delta from this footfall update. */
    @Prop()
    countIn?: number;

    /** Outbound delta from this footfall update. */
    @Prop()
    countOut?: number;

    /** Cumulative inbound total at event time. */
    @Prop()
    totalIn?: number;

    /** Cumulative outbound total at event time. */
    @Prop()
    totalOut?: number;

    @Prop({ required: true })
    ts!: number;

    @Prop({ type: Date, required: true })
    tsDate!: Date;
}

export type PerimeterEventDocument = HydratedDocument<PerimeterEventEntity>;
export const PerimeterEventSchema =
    SchemaFactory.createForClass(PerimeterEventEntity);

// Keep the event collection bounded; reports aggregate only recent operational windows.
PerimeterEventSchema.index(
    { tsDate: 1 },
    { expireAfterSeconds: 60 * 60 * 24 * 30 },
);
PerimeterEventSchema.index({ tenantId: 1, perimeterId: 1, ts: -1 });
