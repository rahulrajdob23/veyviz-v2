'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const base=__dirname,stem='r17-seasonal-86749803-505f-447e-9374-66f431a4d909-resumed-1791204083460';
const names={checkpointMain:'r17-checkpoint-107d426e-58f0-4989-a9f5-0b2335f97058.json',checkpointCold:'r17-checkpoint-107d426e-58f0-4989-a9f5-0b2335f97058-cold.json',
  seasonalMain:stem+'.json',seasonalCold:stem+'-cold.json',webMain:stem+'-web-main.json',webCold:stem+'-web-cold.json',pdfParity:stem+'-pdf-parity.json'};
const receipts={};for(const [key,name]of Object.entries(names)){const file=path.join(base,name),bytes=fs.readFileSync(file),data=JSON.parse(bytes);assert.equal(data.completed,true,key);if(key.startsWith('web')){assert.equal(data.nativeExit,0);assert.equal(data.resourcesClosed,true);}receipts[key]={path:file,sha256:createHash('sha256').update(bytes).digest('hex')};}
const main=JSON.parse(fs.readFileSync(receipts.seasonalMain.path)),cold=JSON.parse(fs.readFileSync(receipts.seasonalCold.path));
assert.equal(main.forecast.status,'available');assert.equal(main.forecast.quality.accepted,true);assert.equal(main.forecast.forecast.length,7);assert.equal(main.insufficientForecast.reason,'history_coverage_insufficient');assert.equal(main.custody.sourceCount,715);assert.equal(cold.legacyForecast.reason,'history_coverage_unavailable');assert.deepEqual(cold.custody,main.custody);
const output={at:new Date().toISOString(),qualifiedForParentReview:true,acceptedFamily:false,ledgerPromotionPerformed:false,
  sourceCommit:'5587e6f3942931d437803e9e5a65c47a7aa8c9d5',isolatedSourceRoot:'E:/vw/wf-r17',canonicalBuildReceipt:'E:/vw/wf-r17/.r17-native-prep/canonical-build.json',focusedTests:{alerts:33,reports:36},receipts,
  actualSource:{tenantId:main.tenantId,dbName:main.dbName,checkpointId:main.checkpointId,sourceDetections:715,committedSourceRevision:main.forecast.scope.sourceRevision,timezoneBoundary:'One native June30 18:30 UTC detection belongs to July1 Asia/Kolkata; independent UTC/Kolkata count/error oracles differ correctly'},
  methodology:{method:main.forecast.method,trainingRange:main.forecast.trainingRange,oracle:main.oracle,kolkataOracle:main.kolkataOracle,qualityAcceptedBeforeDisplay:main.forecast.quality.accepted},
  artifacts:{pdf:path.join(base,main.tenantId+'.pdf'),pdfPage1:path.join(base,main.tenantId+'-page-1.png'),pdfPage2:path.join(base,main.tenantId+'-page-2.png'),webScreenshotMain:path.join(base,stem+'-web-main-ui.png'),webScreenshotCold:path.join(base,stem+'-web-cold-ui.png')},
  limitations:['Controlled sensor/history Date constructors; real driver Date.now. Sensor physical accuracy and human OIDC/mTLS not proved',
    'Local copied mock directory records and object SDK audit leaf; no cloud upload, IAM write, email or external messages',
    'Actual Web uses the previously accepted local E2E admin/IAM/legal audit leaves. Only exact saved execution-context selection is an in-memory seam; facts/forecast/source history/rendering are native',
    'Main legacy private read diagnostic failed because a saved-row early return had not initialized that private reader client; it is not a passing main negative. Cold normal native initialized consumer proves unknown coverage unavailable',
    'Method/training/full quality are stored native metadata; visible forecast labels remain seven dates/ranges/source/error/caveat'],
  failuresRetained:{firstCheckpointFixture:'r17-checkpoint-d3a04c36-82a1-47e0-aa79-f18067f9ab36.json',driverClockFailure:main.tenantId+'.json',driverDiagnosis:'R17-driver-clock-check.json',resumeMathPassedLegacyStaleOracle:main.tenantId+'-resumed.json'},
  resourceClosure:{allOwnedRuntimeResourcesClosed:true,namedMainAndColdWebPidsVerifiedAbsent:[17216,33436,22324,16064,19148],originalMongo51469Retained:true,lastFreeHostMiB:2737},
  helpers:['R17-isolated-canonical-build.cjs','R17-native-owner-checkpoint-gate.cjs','R17-native-owner-checkpoint-cold.cjs','R17-seasonal-native-generation.cjs','R17-seasonal-native-cold.cjs','R17-web-native-frozen-tail.cjs','R17-web-frozen.config.cjs','R17-web-frozen.spec.ts','R17-pdf-parity-check.py'].map(file=>path.join(base,file))};
const target=path.join(base,'R17-qualification-index-20261005.json');fs.writeFileSync(target,JSON.stringify(output,null,2),{flag:'wx'});console.log(target);
