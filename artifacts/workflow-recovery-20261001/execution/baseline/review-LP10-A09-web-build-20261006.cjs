const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path'),assert=require('node:assert/strict');
const root=process.cwd(),base='artifacts/workflow-recovery-20261001/execution/baseline/';
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(path.resolve(root,p))).digest('hex');
const read=p=>JSON.parse(fs.readFileSync(path.resolve(root,p),'utf8').replace(/^\uFEFF/,''));
const old=read(base+'LP10-A09-web-preimage-pins-20261006.json');
const sources={
 'apps/web/app/[locale]/lnpr/page.tsx':base+'LP10-focus-before-lnpr-page.tsx',
 'apps/web/hooks/use-lnpr.ts':base+'A09-counter-before-use-lnpr.ts',
 'apps/web/i18n/messages/lnpr.ts':base+'A09-counter-before-lnpr-messages.ts'
};
const changes=Object.entries(sources).map(([p,b])=>({path:p,beforeSha256:hash(b),afterSha256:hash(p),preimage:{path:b,sha256:hash(b)}}));
for(const [p,v] of Object.entries(old)){assert.equal(hash(v.preimage),v.sha256);changes.push({path:p,beforeSha256:v.sha256,afterSha256:hash(p),preimage:{path:v.preimage,sha256:v.sha256}});}
const priorPath=base+'LP10-visit-post-root-reviewed-delta-20261006.json',prior=read(priorPath),unchangedPins={};
for(const [p,h] of Object.entries({...prior.sourcePins,...prior.compiledGatewayPins,...prior.unchangedPins})){if(p.startsWith('apps/web/.next/'))continue;assert.equal(hash(p),h,p);unchangedPins[p]=h;}
const log=base+'LP10-A09-web-build02-20261006.log',text=fs.readFileSync(log,'utf8');assert.match(text,/Compiled successfully/);const pageCount=text.match(/Generating static pages \((\d+)\/(\d+)\)/g)?.at(-1)?.match(/\((\d+)\/(\d+)\)/);assert.ok(pageCount,'Missing final page count');assert.equal(pageCount[1],pageCount[2],'Static generation incomplete');assert.doesNotMatch(text,/Failed to compile|Type error:|ERR_PNPM/);
const page=fs.readFileSync('apps/web/app/[locale]/lnpr/page.tsx','utf8');assert.match(page,/lpr-policy-inventory/);assert.match(page,/useRef<HTMLButtonElement \| null>\(null\)/);assert.match(page,/onCloseAutoFocus/);
const tests=base+'LP10-A09-web-focused-20261006.log';assert.match(fs.readFileSync(tests,'utf8'),/Tests:\s+27 passed, 27 total/);
const receipt={kind:'LP10-A09-root-reviewed-Web-focus-and-tenant-inventory-build',at:new Date().toISOString(),completed:true,rootReviewed:true,finalWebBuildReady:true,changes,sourcePins:Object.fromEntries(changes.filter(c=>!c.path.includes('/.next/')).map(c=>[c.path,c.afterSha256])),compiledWebPins:Object.fromEntries(changes.filter(c=>c.path.includes('/.next/')).map(c=>[c.path,c.afterSha256])),unchangedPins,priorReview:{path:priorPath,sha256:hash(priorPath)},test:{exitCode:0,suites:2,tests:27,log:tests,sha256:hash(tests),limitation:'Focused tests alone do not close acceptance'},build:{exitCode:0,log,sha256:hash(log),buildId:fs.readFileSync('apps/web/.next/BUILD_ID','utf8').trim()},connectedAcceptance:'Pending actual main and independent cold; ledger unchanged'};
const out=base+'LP10-A09-Web-root-reviewed-delta-20261006.json';fs.writeFileSync(out,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({path:out,sha256:hash(out),changes:changes.length,unchanged:Object.keys(unchangedPins).length,buildId:receipt.build.buildId}));
