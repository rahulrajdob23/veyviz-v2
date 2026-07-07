import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'perimeters', versionKey: false, timestamps: true })
export class PerimeterEntity {
    @Prop({ required: true, index: true })
    id!: string; // Constructed as `cameraId_slug` or UUID

    @Prop({ required: true, index: true })
    slug!: string; // The raw key from Redis (e.g., 'stall_1', 'main_entrance')

    @Prop({ required: true })
    label!: string; // The display name (defaults to slug, editable)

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

    // ─── Common (used by perimeter type, and as tally for footfall) ───
    @Prop({ default: 0 })
    latestCount!: number; // perimeter: current occupancy; footfall: tally (totalIn - totalOut)

    // ─── Footfall-specific fields ────────────────────────────────────
    /** Latest delta in from the most recent message */
    @Prop({ default: 0 })
    latestIn?: number;

    /** Latest delta out from the most recent message */
    @Prop({ default: 0 })
    latestOut?: number;

    /** Cumulative total people in (sum of all in deltas) */
    @Prop({ default: 0 })
    totalIn?: number;

    /** Cumulative total people out (sum of all out deltas) */
    @Prop({ default: 0 })
    totalOut?: number;

    // ─── Truthful Flags (from Redis stream, default false) ────────
    /** footfall + perimeter: true for building exterior entry points */
    @Prop({ default: false })
    is_mall_entry?: boolean;

    /** footfall: true for floor-level connectors (escalators/elevators) */
    @Prop({ default: false })
    is_floor_entry?: boolean;

    /** footfall: true for retail store entrances (line-crossing at stall door) */
    @Prop({ default: false })
    is_stall_entry?: boolean;

    /** footfall: true for hallway / corridor checkpoints */
    @Prop({ default: false })
    is_passage?: boolean;

    /** perimeter: true when the polygon covers a retail store (box sensor inside stall) */
    @Prop({ default: false })
    is_stall?: boolean;

    // ─── Category classification (derived from stream flags) ─────
    /**
     * 'store'  → is_stall (perimeter) or is_stall_entry (footfall)
     * 'entry'  → is_mall_entry (footfall) — building exterior door
     * 'common' → everything else (corridors, hallways, atriums)
     */
    @Prop({ default: 'common', enum: ['store', 'entry', 'common'], required: true })
    category!: string;

    @Prop()
    registryId?: string;

    @Prop()
    calibrationVersion?: number;

    @Prop()
    topologyCursor?: string;

    @Prop()
    lineId?: string;

    @Prop()
    lineCalibrationId?: string;

    @Prop()
    polygonId?: string;

    @Prop()
    polygonCalibrationId?: string;

    @Prop({ type: [String], default: undefined })
    matchedPolygonCalibrationIds?: string[];

    @Prop()
    primaryPolygonCalibrationId?: string;

    @Prop({ type: [String], default: undefined })
    ignoreRegionIds?: string[];

    @Prop()
    sourceEventId?: string;

    @Prop()
    eventId?: string;

    @Prop()
    lastUpdated?: number;
}

export type PerimeterDocument = HydratedDocument<PerimeterEntity>;
export const PerimeterSchema = SchemaFactory.createForClass(PerimeterEntity);

PerimeterSchema.index({ tenantId: 1, agentId: 1 });
PerimeterSchema.index({ tenantId: 1, cameraId: 1 });
PerimeterSchema.index({ tenantId: 1, id: 1 }, { unique: true });
