const fs=require('node:fs'),{spawnSync}=require('node:child_process'),path=require('node:path');
const log=fs.openSync(path.join(__dirname,'v2-faults-counters.log'),'w');
const result=spawnSync(process.execPath,['node_modules/jest/bin/jest.js','--config','services/analytics/package.json','--runInBand','--runTestsByPath','services/analytics/src/services/measurement-v2.service.spec.ts'],{env:{...process.env,ANALYTICS_V2_MONGO_URI:'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal'},stdio:['ignore',log,log]});fs.closeSync(log);
if(result.error)throw result.error;process.exitCode=result.status??1;
