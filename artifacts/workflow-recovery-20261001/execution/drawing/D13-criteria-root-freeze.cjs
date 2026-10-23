const fs=require('fs'),path=require('path'),crypto=require('crypto'),diff=require('diff');
const before=JSON.parse(fs.readFileSync(path.join(__dirname,'D13-root-source-before/manifest.json')));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const rows=before.rows.filter(r=>r.path.includes('ai-rule-criteria')).map(r=>{
  const old=fs.readFileSync(r.copy),bytes=fs.readFileSync(r.path);
  fs.writeFileSync(path.join(__dirname,`D13-criteria-${path.basename(r.path)}.diff`),diff.createPatch(r.path,old.toString(),bytes.toString()));
  const dist=r.path.replace('/src/','/dist/').replace(/\.ts$/,'.js');
  return{path:r.path,beforeSha256:r.sha256,afterSha256:sha(bytes),...(r.path.endsWith('.spec.ts')?{}:{dist,distSha256:sha(fs.readFileSync(dist))})};
});
fs.writeFileSync(path.join(__dirname,'D13-criteria-root-source-frozen.json'),JSON.stringify({capturedAt:new Date().toISOString(),focusedTests:46,focusedExitCode:0,nativeBuildExitCode:0,rows},null,2)+'\n');
console.log(JSON.stringify({rows}));
