'use strict';
// Executes actual attachment controls only: no browser, process owner, auth or database.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const helper=require('./P05-R18-attached-keyboard-successor-20261007.cjs'),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
async function main(){
 const previous=[process.env.ROOT_P01_EXCLUSIVE_LEASE,process.env.ROOT_P02_EXCLUSIVE_LEASE];let ownerTouches=0;
 const state={get sessions(){ownerTouches++;throw Error('owner accessed by preparation control');}};
 try{delete process.env.ROOT_P01_EXCLUSIVE_LEASE;delete process.env.ROOT_P02_EXCLUSIVE_LEASE;await assert.rejects(helper.run({state,lease:{},receipt:{},cleanup:[]}),/qualified live/);assert.equal(ownerTouches,0);
 process.env.ROOT_P02_EXCLUSIVE_LEASE='ready';await assert.rejects(helper.run({state,lease:{},receipt:{p02:{mainPassed:false}},cleanup:[]}),/qualified live/);assert.equal(ownerTouches,0);
 await assert.rejects(helper.run({state,lease:{p05R18Keyboard:{sourcePins:{tampered:'00'}}},receipt:{p02:{mainPassed:true}},cleanup:[]}),/source pins/);assert.equal(ownerTouches,0);
 }finally{for(const[index,key]of ['ROOT_P01_EXCLUSIVE_LEASE','ROOT_P02_EXCLUSIVE_LEASE'].entries()){if(previous[index]===undefined)delete process.env[key];else process.env[key]=previous[index];}}
 const original=[{role:'status',live:'polite',text:'Loading'}],same=helper.statusTransition(original,original);assert.equal(same.observedDOMTransition,false);assert.equal(same.actualScreenReaderAnnouncement,false);
 const changed=helper.statusTransition(original,[{role:'alert',live:'assertive',text:'Native validation error'}]);assert.equal(changed.observedDOMTransition,true);assert.equal(changed.actualScreenReaderAnnouncement,false);
 helper.assertNoWrites([]);assert.throws(()=>helper.assertNoWrites([{path:'/web-api/iam/roles',method:'POST'}]),/product write/);
 const calls=[],trigger={count:async()=>1,isVisible:async()=>true,isEnabled:async()=>true,focus:async()=>calls.push('focus'),evaluate:async()=>true},page={keyboard:{press:async key=>calls.push(key)}};await helper.keyboardOpen(page,trigger);assert.deepEqual(calls,['focus','Enter']);calls.length=0;await assert.rejects(helper.keyboardOpen(page,{...trigger,isEnabled:async()=>false}));assert.deepEqual(calls,[]);
 const declared=helper.declarations();assert.deepEqual(declared.familiesAccepted,[]);assert.equal(declared.productWrites,0);assert.equal(declared.screenReaderOutput,false);
 const root=path.resolve(__dirname,'../../../..');assert(fs.readFileSync(path.join(root,'apps/web/i18n/messages/settings.ts'),'utf8').includes("validationInvalidEmailTitle: 'Invalid email'"));const iam=fs.readFileSync(path.join(root,'apps/web/i18n/messages/iam.ts'),'utf8');assert(iam.includes("createCustomRole: 'Create custom role'")&&iam.includes("create: 'Create role'"));
 const phonePath=path.join(root,'artifacts/workflow-recovery-20261001/execution/native-device/native-device-accessibility-readonly-20261007.json'),phoneBytes=fs.readFileSync(phonePath);assert.equal(sha(phoneBytes),'f41666d188b62107091fe711e1a8f8206d10895acddc1a92bdaca527f875de9b');const phone=JSON.parse(phoneBytes);assert.equal(phone.enabledAccessibilityServices,null);assert.equal(phone.acceptanceAward,false);
 const report={kind:'P05-R18-attached-keyboard-preparation-control',passed:true,unqualifiedParentRefusedBeforeOwners:true,sourceTamperRefusedBeforeOwners:true,unchangedDOMNotTransition:true,DOMChangeNotScreenReaderProof:true,unexpectedWriteRefused:true,keyboardActivationWithoutMouse:true,disabledActionNotActivated:true,sourcePins:declared.sourcePins,physicalPhoneObservation:{path:phonePath,sha256:sha(phoneBytes),actualAssistiveTechnologyObserved:false},owners:0,auth:0,browser:false,productWrites:0,familiesAccepted:[]};
 const output=process.argv[2];if(output)fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(report));
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
