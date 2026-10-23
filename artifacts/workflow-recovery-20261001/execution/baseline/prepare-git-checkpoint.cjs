'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const root=process.cwd(),base='artifacts/workflow-recovery-20261001',out=base+'/execution/baseline';
const git=(args)=>execFileSync('git',['-c','core.longpaths=true',...args],{cwd:root,encoding:'utf8',maxBuffer:16*1024*1024});
const changed=[...new Set(git(['ls-files','-m','-d','--others','--exclude-standard','-z']).split('\0').filter(Boolean))];
const files=new Set(changed),excluded=[],findings=[];
const skipDirs=new Set(['node_modules','.git','.next','.cache','.pnpm-store','.archex','.tokensave','dependency-workspace','e2e-db-mongo']);
const allowed=/\.(?:md|json|cjs|mjs|js|ts|tsx|ps1|psm1|yaml|yml|sql|html|css|py|csv|txt|diff|patch|log|xml|png|jpe?g|webp|mp4)$/i;
const sensitive=/\.(?:key|pem|dpapi|pfx|p12|rdb|bson|db|sqlite|zip)$/i;
function walk(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const full=path.join(dir,entry.name),rel=path.relative(root,full).replace(/\\/g,'/');if(entry.isSymbolicLink())continue;if(entry.isDirectory()){if(!skipDirs.has(entry.name))walk(full);continue;}if(!entry.isFile())continue;const stat=fs.statSync(full);if(sensitive.test(rel)||!allowed.test(rel)||stat.size>10*1024*1024){excluded.push({path:rel,reason:'credential, runtime/binary dependency, raw trace, or oversized artifact'});continue;}files.add(rel);}}
walk(path.join(root,base));
const patterns=[['private_key',/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]{30,}?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g],['api_key',/\b(?:AIza[0-9A-Za-z_-]{35}|sk-(?:proj-|or-v1-)?[A-Za-z0-9_-]{30,})\b/g],['jwt',/\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/g],['credential_literal',/(?:access_token|refresh_token|client_secret|password|authorization)["']?\s*[:=]\s*["'](?:Bearer )?([^"'\s]{24,})/gi]];
let bytes=0;
for(const rel of [...files]){const full=path.join(root,rel);if(!fs.existsSync(full))continue;const stat=fs.statSync(full);if(!stat.isFile())continue;bytes+=stat.size;if(/\.(?:png|jpe?g|webp|mp4)$/i.test(rel))continue;const text=fs.readFileSync(full,'utf8');for(const [rule,re]of patterns){re.lastIndex=0;let match;while((match=re.exec(text))){if(rule==='credential_literal'&&(/(?:test|mock|fake|dummy|example|placeholder|redact|\$\{)/i.test(match[1])||/^local-e2e-access-token-[A-Za-z-]+$/.test(match[1])))continue;findings.push({path:rel,rule,line:text.slice(0,match.index).split('\n').length});files.delete(rel);break;}}}
const selected=[...files].sort();fs.writeFileSync(path.join(root,out,'git-checkpoint-paths.nul'),selected.join('\0')+'\0');
const report={scope:'Current implementation, tests, plans and recovery evidence; excludes credentials/runtime data/dependencies/raw traces',changedPaths:changed.length,selectedPaths:selected.length,selectedMiB:+(bytes/1048576).toFixed(2),findings,excluded,selected};
fs.writeFileSync(path.join(root,out,'git-checkpoint-manifest.json'),JSON.stringify(report,null,2)+'\n');
process.stdout.write(JSON.stringify({changedPaths:changed.length,selectedPaths:selected.length,selectedMiB:report.selectedMiB,findings,excludedCount:excluded.length})+'\n');
