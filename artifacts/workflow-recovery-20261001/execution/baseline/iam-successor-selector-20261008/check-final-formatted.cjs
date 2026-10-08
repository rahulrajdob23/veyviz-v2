async function main(){
'use strict';
// Artifact-only component checks. --tests runs the two existing test files;
// all authority/build/signing fixtures are synthetic and prove no live custody.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process'),assert=require('node:assert/strict');
const dir=__dirname,base=JSON.parse(fs.readFileSync(path.join(dir,'base.actual.json')));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=(side,p)=>fs.readFileSync(path.join(dir,side,p),'utf8');
function mask(source,names) {
  for(const name of names) {
    const start=source.indexOf('function '+name+(name.startsWith('Get-')?' {':'('));
    assert(start>=0,'function missing: '+name);
    const end=source.indexOf('\nfunction ',start+1);
    assert(end>=0,'function boundary missing: '+name);
    source=source.slice(0,start)+'FUNCTION_'+name+source.slice(end);
  }
  return source;
}
const files=base.files.map(f=>{
  const original=fs.readFileSync(path.join(dir,'original',f.path)),patched=fs.readFileSync(path.join(dir,'patched',f.path));
  assert.equal(sha(original),f.originalSha256,'original hash: '+f.path);
  return {...f,patchedSha256:sha(patched)};
});
const controller='tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1',core='tools/deploy/signing-validator-native-20261006.cjs',wrapper='tools/deploy/signing-validator-authenticated-byte-reuse-20261007.ps1';
assert.equal(mask(read('original',controller),['Get-SigningContinuationFinalCandidate','Get-SigningContinuationImportedSelection']),mask(read('patched',controller),['Get-SigningContinuationFinalCandidate','Get-SigningContinuationImportedSelection']),'controller scope');
const prettier=require('prettier'),repo=path.resolve(dir,'../../../../..'),formatOptions={...(await prettier.resolveConfig(path.join(repo,core))),filepath:path.join(repo,core)};
const originalFormatted=await prettier.format(read('original',core),formatOptions),patchedFormatted=await prettier.format(read('patched',core),formatOptions);
assert.equal(mask(originalFormatted,['candidateSelection','importedSelection']),mask(patchedFormatted,['candidateSelection','importedSelection']),'validator formatting-normalized scope');
const native5=s=>s.match(/  if \(s.schema === 5\)[\s\S]*?(?=\n  if \()/)?.[0];
assert(native5(originalFormatted),'historical native guard missing');
assert.equal(native5(originalFormatted),native5(patchedFormatted),'historical schema 5 native binding formatting-normalized');
for(const p of [core,'tools/deploy/signing-validator-native-20261006.test.mjs',controller.replace('.ps1','.test.mjs')])assert(await prettier.check(read('patched',p),{...formatOptions,filepath:path.join(repo,p)}),'repository Prettier check: '+p);
const schema5=s=>s.match(/if \(\$selection.schema -eq 5 -and [\s\S]*?throw 'Imported IAM exact source\/origin\/config required\.' \}/)?.[0];
assert(schema5(read('original',controller)),'historical controller guard missing');
assert.equal(schema5(read('original',controller)),schema5(read('patched',controller)),'historical schema 5 controller binding');
const pin=s=>s.match(/\$expectedCoreSha256='([a-f0-9]{64})'/)?.[1];
assert.equal(pin(read('patched',wrapper)),sha(Buffer.from(read('patched',core))),'authenticated core pin');
assert.equal(read('original',wrapper).replace(pin(read('original',wrapper)),'CORE_HASH'),read('patched',wrapper).replace(pin(read('patched',wrapper)),'CORE_HASH'),'wrapper changes only core hash');
const results=[];
if((process.argv.includes('--tests')||process.argv.includes('--controller'))) {
  for(const args of [['--test','tools/deploy/signing-validator-native-20261006.test.mjs'],['--test','--test-name-pattern=LPR import changes only|legacy selected jobs retain','tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs']]) {
    if(process.argv.includes('--controller')&&!args[1].startsWith('--test-name-pattern='))continue;
    const r=cp.spawnSync(process.execPath,args,{cwd:path.join(dir,'patched'),encoding:'utf8',windowsHide:true,timeout:150000,maxBuffer:1024*1024});
    results.push({args,status:r.status,stdout:r.stdout,stderr:r.stderr,error:r.error?.message});
    assert.equal(r.status,0,r.stdout+'\n'+r.stderr);
  }
}
const receipt={kind:'isolated-IAM-successor-component-check',passed:true,baseCommit:base.baseCommit,scopePassed:true,historicalSchema5FormattingNormalizedExact:true,wrapperOnlyCoreHash:true,files,tests:results,componentOnly:true,externalCalls:0,builds:0,signers:0,runtimeEffects:0};
if((process.argv.includes('--tests')||process.argv.includes('--controller')))fs.writeFileSync(path.join(dir,'check-controller-formatted.actual.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({passed:true,scopePassed:true,historicalSchema5FormattingNormalizedExact:true,coreSha256:pin(read('patched',wrapper)),testSuites:results.length}));

}
main().catch(e=>{console.error(e);process.exitCode=1;});
