'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const base='artifacts/workflow-recovery-20261001/execution',sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const paths=['services/reports/src/services/report-enterprise-html.renderer.ts','services/reports/src/services/report-html.renderer.spec.ts','context/CURRENT_TASK.md',base+'/coverage-ledger.json',base+'/baseline/prepare-git-checkpoint.cjs',base+'/baseline/checkpoint-r08-followup.cjs',base+'/native-device/customer-native-manifest-publication.json'];
function add(dir,filter){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name).replaceAll('\\','/');if(entry.isDirectory()&&filter(entry.name))add(file,()=>true);else if(entry.isFile()&&filter(entry.name))paths.push(file);}}
add(base+'/reports',name=>name.startsWith('R08'));
add(base+'/lpr-watchlist',name=>name.startsWith('W06-current-build-reports-2026-10-04T15-05-02.')||name.startsWith('W06-current-build-monitor-reports-2026-10-04T15-05-02.'));
const repair=JSON.parse(fs.readFileSync(base+'/reports/R08-verified-repair.json'));
for(const row of repair.files)assert.equal(sha(fs.readFileSync(row.path)),row.currentSHA256);
const patterns=[/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,/\b(?:AIza[0-9A-Za-z_-]{35}|sk-(?:proj-|or-v1-)?[A-Za-z0-9_-]{30,})\b/,/\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/,/(?:access_token|refresh_token|client_secret|password|authorization)["']?\s*[:=]\s*["'](?:Bearer )?([^"'\s]{24,})/gi];
const rows=[];
for(const file of [...new Set(paths)].sort()){assert(!/\.(?:key|pem|dpapi|pfx|p12|rdb|bson|db|sqlite|zip)$/i.test(file));const bytes=fs.readFileSync(file),text=bytes.toString('utf8');for(const pattern of patterns){pattern.lastIndex=0;let match;while((match=pattern.exec(text))){if(pattern.global&&(/(?:test|mock|fake|dummy|example|placeholder|redact|\$\{)/i.test(match[1])||/^local-e2e-access-token-[A-Za-z-]+$/.test(match[1])))continue;throw Error('secret_scan_refusal:'+file);}}rows.push({path:file,sha256:sha(bytes),bytes:bytes.length});}
const manifest=base+'/baseline/checkpoint-r08-followup-manifest.json',pathspec=base+'/baseline/checkpoint-r08-followup-paths.nul';
fs.writeFileSync(manifest,JSON.stringify({scope:'Verified R08 source repair, all retained R08 evidence, actual canonical Reports build, current partial state, approved native manifest publication; no D07 in-progress files',accepted:93,fullR08:false,secretScan:'pass',rows},null,2)+'\n');
fs.writeFileSync(pathspec,[...rows.map(x=>x.path),manifest].join('\0')+'\0');
console.log(JSON.stringify({selected:rows.length,bytes:rows.reduce((n,x)=>n+x.bytes,0),secretScan:'pass',pathspec,accepted:93}));
