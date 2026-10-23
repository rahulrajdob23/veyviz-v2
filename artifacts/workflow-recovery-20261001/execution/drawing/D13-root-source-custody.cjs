const fs=require('fs'),path=require('path'),crypto=require('crypto');
const base=path.join(__dirname,'D13-root-source-before');
if(fs.existsSync(base))throw new Error('Do not overwrite original D13 source custody');
fs.mkdirSync(base);
const files=['services/topology/src/services/camera-calibrations.service.ts','services/topology/src/models/camera-calibration.model.ts','services/topology/src/services/ai-rule-criteria.service.ts','services/topology/src/services/camera-calibrations.service.spec.ts','services/topology/src/services/ai-rule-criteria.service.spec.ts'];
const rows=files.map(file=>{const bytes=fs.readFileSync(file),copy=path.join(base,file.replaceAll('/','__'));fs.writeFileSync(copy,bytes);return{path:file,copy,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};});
fs.writeFileSync(path.join(base,'manifest.json'),JSON.stringify({capturedAt:new Date().toISOString(),rows},null,2)+'\n');
console.log(JSON.stringify({retained:rows.length}));
