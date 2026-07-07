import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'perimeters', versionKey: false, timestamps: true })
export class PerimeterEntity {
    /** Stable identifier from ingest, usually `cameraId_slug` or a UUID. */
    @Prop({ required: true, index: true })
    id!: string;

    /** Raw perimeter key from Redis, such as `stall_1` or `main_entrance`. */
    @Prop({ required: true, index: true })
    slug!: string;

    /** Operator-facing display name; defaults to the slug until edited. */
    @Prop({ required: true })
    label!: string;

    @Prop({ required: true, index: true })
    tenantId!: string;

    @Prop({ required: true, index: true })
    agentId!: string;

    @Prop({ required: true, index: true })
    cameraId!: string;

    @Prop()
    zoneId?: string;

    @Prop()
    zoneName?: string;

    @Prop({ required: true, index: true, enum: ['perimeter', 'footfall'] })
    type!: string;

    /** Current occupancy for perimeters; net tally for footfall lines. */
    @Prop({ default: 0 })
    latestCount!: number;

    /** Latest inbound delta from the most recent footfall message. */
    @Prop({ default: 0 })
    latestIn?: number;

    /** Latest outbound delta from the most recent footfall message. */
    @Prop({ default: 0 })
    latestOut?: number;

    /** Cumulative inbound total across footfall messages. */
    @Prop({ default: 0 })
    totalIn?: number;

    /** Cumulative outbound total across footfall messages. */
    @Prop({ default: 0 })
    totalOut?: number;

    /** True for building exterior entry points. */
    @Prop({ default: false })
    is_mall_entry?: boolean;

    /** True for floor-level connectors such as escalators or elevators. */
    @Prop({ default: false })
    is_floor_entry?: boolean;

    /** True for retail store entrance line-crossing sensors. */
    @Prop({ default: false })
    is_stall_entry?: boolean;

    /** True for hallway or corridor checkpoints. */
    @Prop({ default: false })
    is_passage?: boolean;

    /** True when a perimeter polygon covers a retail store. */
    @Prop({ default: false })
    is_stall?: boolean;

    /**
     * Derived display category:
     * - `store`: retail-store perimeter or store-entry footfall line.
     * - `entry`: building exterior entry.
     * - `common`: corridors, hallways, atriums, and other shared spaces.
     */
    @Prop({ default: 'common', enum: ['store', 'entry', 'common'], required: true })
    category!: string;

    @Prop()
    lastUpdated?: number;
}

export type PerimeterDocument = HydratedDocument<PerimeterEntity>;
export const PerimeterSchema = SchemaFactory.createForClass(PerimeterEntity);

PerimeterSchema.index({ tenantId: 1, agentId: 1 });
PerimeterSchema.index({ tenantId: 1, cameraId: 1 });
PerimeterSchema.index({ tenantId: 1, id: 1 }, { unique: true });
