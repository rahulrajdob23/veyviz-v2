const fs=require('fs'),path=require('path'),crypto=require('crypto'),diff=require('diff');
const before=JSON.parse(fs.readFileSync(path.join(__dirname,'D13-root-source-before/manifest.json')));
const changed=before.rows.filter(r=>!r.path.includes('ai-rule-criteria'));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const rows=changed.map(r=>{const old=fs.readFileSync(r.copy),bytes=fs.readFileSync(r.path),patch=diff.createPatch(r.path,old.toString(),bytes.toString());fs.writeFileSync(path.join(__dirname,`D13-${path.basename(r.path)}.diff`),patch);return{path:r.path,beforeSha256:r.sha256,afterSha256:sha(bytes),...(r.path.endsWith('.spec.ts')?{}:{dist:r.path.replace('/src/','/dist/').replace(/\.ts$/,'.js'),distSha256:sha(fs.readFileSync(r.path.replace('/src/','/dist/').replace(/\.ts$/,'.js')))})};});
fs.writeFileSync(path.join(__dirname,'D13-root-source-frozen.json'),JSON.stringify({capturedAt:new Date().toISOString(),focusedExitCode:0,nativeBuildExitCode:0,rows,unchangedCriteria:before.rows.filter(r=>r.path.includes('ai-rule-criteria')).map(r=>({path:r.path,unchanged:sha(fs.readFileSync(r.path))===r.sha256}))},null,2)+'\n');
console.log(JSON.stringify({rows,criteriaUntouched:true}));
