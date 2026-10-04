const fs=require('node:fs');
const ts=require('../../../../node_modules/typescript');
const assert=require('node:assert/strict');
const source=fs.readFileSync('services/reports/src/services/report-forecast.ts','utf8');
function load(text){
  const compiled=ts.transpileModule(text,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const exports={};new Function('exports',compiled)(exports);return exports;
}
const day=index=>new Date(Date.UTC(2026,0,1+index)).toISOString().slice(0,10);
const input={metric:'daily_detection_count',unit:'detections',siteId:'isolated',timezone:'UTC',sourceRevision:'r1',watermark:'cursor84',capturedAt:'2026-03-26T12:00:00.000Z',completeness:{status:'complete',fromDay:day(0),throughDay:day(83),sourceRevision:'r1',watermark:'cursor84'},days:Array.from({length:84},(_,index)=>({day:day(index),count:index%7*10+Math.floor(index/7)%2*2,sourceRevision:'r1'}))};
const goldenPoints=[1,11,21,31,41,51,61],goldenSamples=[49,48,47,46,45,44,43];
const baseline=load(source).buildDailyDetectionForecast(input);
assert.deepEqual(baseline.forecast.map(row=>row.point),goldenPoints);
assert.deepEqual(baseline.calibration.map(row=>row.sampleCount),goldenSamples);
const candidate=source.replace('candidate: mean(sameWeekday),','candidate: values[target - 7],');
const boundary=source.replace('origin + horizon - 1 < 56','origin + horizon - 1 < 84');
assert.notEqual(candidate,source);assert.notEqual(boundary,source);
const lag=load(candidate).buildDailyDetectionForecast(input);
const leaked=load(boundary).buildDailyDetectionForecast(input);
assert.notDeepEqual(lag.forecast.map(row=>row.point),goldenPoints);
assert.notDeepEqual(leaked.calibration.map(row=>row.sampleCount),goldenSamples);
process.stdout.write(JSON.stringify({baseline:'golden_pass',lagMutation:'detected',trainingBoundaryMutation:'detected',mutatedPoints:lag.forecast.map(row=>row.point),mutatedSampleCounts:leaked.calibration.map(row=>row.sampleCount)},null,2)+'\n');
