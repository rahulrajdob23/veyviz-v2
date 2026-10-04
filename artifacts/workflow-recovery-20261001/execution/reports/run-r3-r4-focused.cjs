const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const files=['report-source-reconciliation','report-source-selection','report-forecast-owner-adapter','report-forecast-renderer','report-forecast','report-incident-projection.service','report-incident-facts','reports.service'].map(name=>`services/reports/src/services/${name}.spec.ts`);
const run=(name,args)=>{const log=fs.openSync(path.join(__dirname,name),'w');try{const result=spawnSync(process.execPath,args,{stdio:['ignore',log,log],env:process.env});if(result.error)throw result.error;return result.status??1;}finally{fs.closeSync(log);}};
let status=run('r3-r4-focused.log',['node_modules/jest/bin/jest.js','--config','services/reports/package.json','--runInBand','--runTestsByPath',...files]);
if(!status)status=run('r3-r4-build.log',['node_modules/typescript/bin/tsc','-p','services/reports/tsconfig.build.json']);
process.exitCode=status;
