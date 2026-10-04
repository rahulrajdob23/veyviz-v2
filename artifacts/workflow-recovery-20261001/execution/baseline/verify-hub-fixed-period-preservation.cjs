'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const base='artifacts/workflow-recovery-20261001/execution/';
const file='apps/web/components/dashboard/hub-dashboard.tsx';
const original=fs.readFileSync(base+'analytics/A01-fixed-period-source-before/apps__web__components__dashboard__hub-dashboard.tsx','utf8');
const current=fs.readFileSync(file,'utf8');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const manifest=JSON.parse(fs.readFileSync(base+'analytics/A01-fixed-period-source-current.json','utf8')).find(x=>x.file===file);
assert.equal(hash(original),manifest.beforeSha256);assert.equal(hash(current),manifest.afterSha256);
const lines=fs.readFileSync(base+'analytics/A01-fixed-period-hub-dashboard.tsx.diff','utf8').replaceAll('\r\n','\n').split('\n');
const edits=[];
for(let i=0;i<lines.length;i++){
  if(!lines[i].startsWith('@@ '))continue;
  const [,beforeLine,afterLine]=/^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(lines[i]);
  let before='',after='';
  for(i++;i<lines.length&&!lines[i].startsWith('@@ ');i++){
    const line=lines[i];
    if(line.startsWith(' ')){before+=line.slice(1)+'\n';after+=line.slice(1)+'\n';}
    else if(line.startsWith('-'))before+=line.slice(1)+'\n';
    else if(line.startsWith('+'))after+=line.slice(1)+'\n';
    else if(line==='')break;
    else throw Error('Unreviewed diff marker');
  }
  edits.push({before,after,beforeLine:Number(beforeLine),afterLine:Number(afterLine)});i--;
}
assert.equal(edits.length,8,'Exactly eight reviewed Hub period hunks');
let forward=original;
const offset=(text,line)=>text.split('\n').slice(0,line-1).join('\n').length+(line>1?1:0);
for(const edit of [...edits].reverse()){
  const at=offset(original,edit.beforeLine);assert.equal(forward.slice(at,at+edit.before.length),edit.before);
  forward=forward.slice(0,at)+edit.after+forward.slice(at+edit.before.length);
}
assert.equal(forward,current,'Only reviewed period edits occurred');
let reversed=current;
for(const edit of [...edits].reverse()){
  const at=offset(current,edit.afterLine);assert.equal(reversed.slice(at,at+edit.after.length),edit.after);
  reversed=reversed.slice(0,at)+edit.before+reversed.slice(at+edit.after.length);
}
assert.equal(reversed,original);
const initial=JSON.parse(fs.readFileSync(base+'baseline/hub-dashboard-additive-preservation.json','utf8'));
for(const addition of initial.additions){assert.equal(reversed.split(addition).length,2);reversed=reversed.replace(addition,'');}
assert.equal(hash(reversed),initial.originalSha256,'Exact original dirty bytes retained');
fs.writeFileSync(base+'baseline/hub-dashboard-fixed-period-preservation.json',JSON.stringify({file,beforeSha256:manifest.beforeSha256,afterSha256:manifest.afterSha256,originalDirtySha256:initial.originalSha256,edits,verifiedAt:new Date().toISOString()},null,2)+'\n');
console.log(JSON.stringify({reviewedPeriodHunks:edits.length,originalDirtyBytesPreserved:true}));
