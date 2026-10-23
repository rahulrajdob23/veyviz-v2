'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=process.cwd(),dir=__dirname,sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const parent=path.join(dir,'W06-nav-probe-freeze-20261005.json'),freeze=JSON.parse(fs.readFileSync(parent,'utf8').replace(/^\uFEFF/,''));
const changed='artifacts/workflow-recovery-20261001/execution/lpr-watchlist/W06-one-operator-nav-probe-20261005.cjs';
let unchanged=0;for(const [file,hash]of Object.entries(freeze.sourcePins)){if(file===changed)continue;assert.equal(sha(path.join(root,file)),hash,file);unchanged++;}
const check=spawnSync(process.execPath,['--check',path.join(root,changed)],{encoding:'utf8'});assert.equal(check.status,0,check.stderr);
const source=fs.readFileSync(path.join(root,changed),'utf8');assert(source.includes('const receipt={planId:c.packet().planId,freeze,'));assert.equal((source.match(/checks\.login\(/g)||[]).length,1);
freeze.sourcePins[changed]=sha(path.join(root,changed));freeze.navigationProbe.receiptRepair={parentFreeze:path.relative(root,parent).replaceAll('\\','/'),parentSha256:sha(parent),reason:'Carry admitted freeze on the receipt, as existing native owner prepare requires.',onlyChangedPin:changed,unchangedPins:unchanged,noProductChange:true};
const target=path.join(dir,'W06-nav-probe-receipt-repaired-freeze-20261005.json');assert(!fs.existsSync(target),'new_freeze_only');fs.writeFileSync(target,JSON.stringify(freeze,null,2)+'\n');
const packet=JSON.parse(fs.readFileSync(path.join(dir,'W06-ONE-operator-navigation-launch-packet-20261005.json'),'utf8').replace(/^\uFEFF/,''));
const oldFreeze=packet.freeze,oldSha=packet.freezeSHA,newSha=sha(target);packet.freeze=target;packet.freezeSHA=newSha;packet.entrySha256=sha(path.join(root,changed));packet.receiptRepair=freeze.navigationProbe.receiptRepair;
for(const key of ['monitor','business'])packet[key].command=packet[key].command.replaceAll(oldFreeze,target).replaceAll(oldSha,newSha).replaceAll('W06-business-ONE-operator-navigation-20261005','W06-business-ONE-operator-navigation-receipt-repaired-20261005');
const packetPath=path.join(dir,'W06-ONE-operator-navigation-receipt-repaired-packet-20261005.json');assert(!fs.existsSync(packetPath));fs.writeFileSync(packetPath,JSON.stringify(packet,null,2)+'\n');
console.log(JSON.stringify({prepared:true,syntaxExit:check.status,unchangedPins:unchanged,changedPin:changed,freezeSHA:newSha,packet:packetPath,noRuntime:true}));
