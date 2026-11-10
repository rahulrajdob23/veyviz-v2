import {z} from 'zod';
import {CameraMeasurementWorkSnapshotSchema} from './ai-measurement-work-v1';
const id=z.string().trim().min(1).max(200);
const revision=z.number().int().positive().safe();
export const MEASUREMENT_CURRENT_OUTPUT_COMMAND='analytics.measurements.current-output.read.v1';
export const MeasurementCurrentOutputRequestSchema=z.object({version:z.literal(1),snapshot:CameraMeasurementWorkSnapshotSchema,projection:z.unknown().refine(value=>{try{const encoded=JSON.stringify(value);return typeof encoded==='string'&&new TextEncoder().encode(encoded).length<=2*1024*1024;}catch{return false;}},'bounded issued projection required'),internalToken:z.string().optional()}).strict();
const binding=z.discriminatedUnion('status',[
  z.object({measurementBindingId:id,status:z.literal('observed'),observedAt:z.string().datetime({offset:true})}).strict(),
  z.object({measurementBindingId:id,status:z.literal('unavailable')}).strict(),
]);
export const MeasurementCurrentOutputResultSchema=z.object({data:z.object({version:z.literal(1),tenantId:id,registryId:id,
  calibrationVersion:revision,projectionSeq:revision,bindings:z.array(binding).max(256)}).strict()}).strict().superRefine(({data},ctx)=>{
  if(new Set(data.bindings.map(row=>row.measurementBindingId)).size!==data.bindings.length)ctx.addIssue({code:'custom',message:'duplicate binding'});
});
export type MeasurementCurrentOutputRequest=z.infer<typeof MeasurementCurrentOutputRequestSchema>;
export type MeasurementCurrentOutputResult=z.infer<typeof MeasurementCurrentOutputResultSchema>;
