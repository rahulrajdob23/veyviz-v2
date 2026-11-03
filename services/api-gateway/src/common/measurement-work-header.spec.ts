import {readMeasurementWorkHeader,writeMeasurementWorkHeader} from './measurement-work-header';
const claim={version:1 as const,assignmentId:'queue',workGeneration:3,installationRef:'installation',sessionEpoch:2,sourceInstanceId:'process'};
describe('compact measurement work claim header',()=>{
 it('roundtrips canonical claims and preserves absent legacy headers',()=>{
  expect(readMeasurementWorkHeader(writeMeasurementWorkHeader(claim))).toEqual(claim);
  expect(readMeasurementWorkHeader(undefined)).toBeUndefined();
 });
 it('rejects duplicate/noncanonical/oversized/unknown claims rather than using machine fields',()=>{
  const encode=(text:string)=>Buffer.from(text).toString('base64url');
  for(const value of [[writeMeasurementWorkHeader(claim),writeMeasurementWorkHeader(claim)],'',writeMeasurementWorkHeader(claim)+'=',
   encode(JSON.stringify(claim)),encode(JSON.stringify({...claim,tenantId:'forged'})),encode(JSON.stringify({...claim,workGeneration:0})),
   'a'.repeat(4097),Buffer.from([0xff]).toString('base64url')]) expect(()=>readMeasurementWorkHeader(value)).toThrow();
 });
});
