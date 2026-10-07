const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const roots = ['C:/secure','E:/Quadbridge/Veyviz/AI_MOCKS/testing_v2','E:/vw/veyviz-mobile-app-v2/AI_MOCKS/testing_v2'].filter(root=>fs.existsSync(root));
const paths = cp.execFileSync('rg',['--files','--hidden','--no-ignore',...roots],{encoding:'utf8',maxBuffer:8*1024*1024}).trim().split(/\r?\n/);
const matches = paths.filter(file=>/n100|gated|client|cert|key|pem|pfx/i.test(path.basename(file)))
  .sort((a,b)=>Number(/n100|gated/i.test(path.basename(b)))-Number(/n100|gated/i.test(path.basename(a)))||a.localeCompare(b));
const selected = matches.slice(0,40).map(file=>({path:file,kind:path.extname(file).toLowerCase(),exactTargetName:/n100|gated/i.test(path.basename(file)),pathSHA256:crypto.createHash('sha256').update(file).digest('hex')}));
const secureReceipt='C:/secure/recordings-independent-20261008-adjacent-custody-inventory.json';
fs.writeFileSync(secureReceipt,JSON.stringify({at:new Date().toISOString(),roots,indexedFilenameCount:paths.length,matchingFilenameCount:matches.length,selected},null,2)+'\n',{flag:'wx'});
const publicResult={at:new Date().toISOString(),filenameOnly:true,rootsSearched:roots.length,indexedFilenameCount:paths.length,matchingFilenameCount:matches.length,selected: selected.map(({path,...rest})=>rest),secureReceiptReference:path.basename(secureReceipt),secretContentsRead:false};
fs.writeFileSync(path.join(__dirname,'inventory.json'),JSON.stringify(publicResult,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(publicResult));
