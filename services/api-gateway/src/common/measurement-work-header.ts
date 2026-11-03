import {BadRequestException} from '@nestjs/common';
import {MeasurementWorkClaimSchema,measurementWorkCanonical,type MeasurementWorkClaim} from '@veyviz/contracts/dist/ai-measurement-work-v1';
export const MEASUREMENT_WORK_HEADER='x-veyviz-measurement-work';
const MAX_ENCODED_BYTES=4096,MAX_DECODED_BYTES=3072;
/** Header is a claim only. Fresh authenticated owner resolve must endorse every field before use. */
export function readMeasurementWorkHeader(raw:unknown):MeasurementWorkClaim|undefined {
 if(raw===undefined)return undefined;
 if(typeof raw!=='string'||!raw.length||Buffer.byteLength(raw,'ascii')>MAX_ENCODED_BYTES||!/^[A-Za-z0-9_-]+$/.test(raw))
  throw new BadRequestException('Invalid measurement work header');
 const bytes=Buffer.from(raw,'base64url');
 if(bytes.length>MAX_DECODED_BYTES||bytes.toString('base64url')!==raw)throw new BadRequestException('Noncanonical measurement work header');
 const text=bytes.toString('utf8');
 if(!Buffer.from(text,'utf8').equals(bytes))throw new BadRequestException('Invalid measurement work header encoding');
 let input:unknown;try{input=JSON.parse(text);}catch{throw new BadRequestException('Invalid measurement work header JSON');}
 const parsed=MeasurementWorkClaimSchema.safeParse(input);
 if(!parsed.success||measurementWorkCanonical(parsed.data)!==text)throw new BadRequestException('Noncanonical measurement work claim');
 return parsed.data;
}
export function writeMeasurementWorkHeader(input:MeasurementWorkClaim):string {
 const parsed=MeasurementWorkClaimSchema.parse(input),encoded=Buffer.from(measurementWorkCanonical(parsed),'utf8').toString('base64url');
 readMeasurementWorkHeader(encoded);return encoded;
}
