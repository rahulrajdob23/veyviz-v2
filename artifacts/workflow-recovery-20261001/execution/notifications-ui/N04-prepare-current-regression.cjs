'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const original=path.join(__dirname,'meta-callback-connected-owner.cjs'),after=path.join(__dirname,'N04-current-transaction-regression.cjs');
assert.ok(!fs.existsSync(after),'New immutable regression only');
let text=fs.readFileSync(original,'utf8');
function replace(before,next){assert.ok(text.includes(before),'Exact original anchor missing');text=text.replace(before,next);}
const n05=fs.readFileSync(path.join(__dirname,'N05-meta-callback-transaction-after.cjs'),'utf8');
const pinsFunction=n05.slice(n05.indexOf('function allPins() {'),n05.indexOf('\nconst pinPath'));
const closureStart=text.indexOf('  const allPins = () => {'),closureEnd=text.indexOf('  const check = async',closureStart);
assert.ok(closureStart>0&&closureEnd>closureStart);text=text.slice(0,closureStart)+text.slice(closureEnd);
replace('async function main() {',`const {HttpRpcExceptionFilter}=r.product('alerts','http-rpc-exception.filter');
${pinsFunction}
const pinPath=r.path.join(__dirname,'N04-current-transaction-regression-pins.json');
if(process.argv.includes('--prepare')){
  assert.ok(!r.fs.existsSync(pinPath),'Proof pins immutable');const pins=allPins();
  const prior=JSON.parse(r.fs.readFileSync(r.path.join(__dirname,'N05-meta-callback-transaction-after-pins.json'))).pins;
  for(const[file,sha]of Object.entries(prior)){
    if(file.endsWith('/N05-meta-callback-transaction-after.cjs'))continue;
    assert.equal(pins[file],sha,'Unreviewed dependency change: '+file);
  }
  r.fs.writeFileSync(pinPath,JSON.stringify({pins,originalSha:createHash('sha256').update(r.fs.readFileSync(r.path.join(__dirname,'meta-callback-connected-owner.cjs'))).digest('hex')},null,2)+'\\n',{flag:'wx'});
  console.log(JSON.stringify({prepared:true,pairs:(Object.keys(pins).length-3)/2,pinsSha:createHash('sha256').update(r.fs.readFileSync(pinPath)).digest('hex')}));process.exit(0);
}
async function main() {`);
replace('`workflow_meta_${run.replaceAll(\'-\', \'\')}`','`n04_current_${run.replaceAll(\'-\', \'\')}`');
replace('  let conn, cold, outbox, server, gateway, beforePins, failure;',`  let conn, cold, outbox, server, gateway, beforePins, failure;
  const timer=setTimeout(()=>{console.error('N04 native fixture deadline exceeded');process.exit(1);},60000);timer.unref();`);
replace('    conn = await r.connection(dbName);',`    const sealed=JSON.parse(r.fs.readFileSync(pinPath));assert.deepEqual(allPins(),sealed.pins);beforePins=sealed.pins;
    conn = await r.connection(dbName);`);
replace('    beforePins = allPins();','    assert.deepEqual(allPins(),beforePins);');
replace('provider.snapshots++; res.setHeader','provider.snapshots++; assert.ok(provider.snapshots<=2); res.setHeader');
replace('provider.media++; res.end','provider.media++; assert.ok(provider.media<=2); res.end');
replace('provider.messages++; const body','provider.messages++; assert.ok(provider.messages<=2); const body');
replace("catch (error) { checks.push({ name, status: 'failed', error: r.safeError(error) }); throw error; }","catch (error) { const safe=r.safeError(error);safe.message='Native N04 oracle failed; named check retained';checks.push({ name, status: 'failed', error:safe }); throw error; }");
replace('failure = r.safeError(error); process.exitCode = 1;','failure = r.safeError(error); failure.message=\'Native N04 oracle failed; named check retained\'; process.exitCode = 1;');
replace("    const capturedAt = new Date().toISOString(), file = `meta-callback-connected-owner-${capturedAt.replaceAll(':', '-')}-${run}.json`;","    clearTimeout(timer);const capturedAt = new Date().toISOString(), file = `N04-current-transaction-regression-${capturedAt.replaceAll(':', '-')}-${run}.json`;");
replace('dbName, tenantId, checks, provider, failure, sourcePins:', 'dbName, tenantId, checks, provider, failure, cleanupClosed:true, originalRunnerSha256:createHash(\'sha256\').update(r.fs.readFileSync(r.path.join(__dirname,\'meta-callback-connected-owner.cjs\'))).digest(\'hex\'), sourcePins:');
fs.writeFileSync(after,text,{flag:'wx'});console.log('Original five oracle blocks retained; new namespace/watchdog/dependency pins/capped leaf transport only.');
