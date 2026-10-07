'use strict';
// Existing successor-overlay pattern. Writes only new image08 files; launches no owners.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../../..'),P='C06-C07-C05-C08-image08-',old='C06-C07-C05-C08-image07-',rel=file=>path.relative(root,file).replaceAll('\\','/'),sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex'),created=[__filename,path.join(__dirname,P+'check.cjs')];
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
function replace(text,before,after){assert.equal(text.split(before).length,2,'exact single source replacement:'+before);return text.replace(before,after);}
function put(name,text){const file=path.join(__dirname,P+name);if(fs.existsSync(file))assert.equal(fs.readFileSync(file,'utf8'),text,'existing successor stays byte exact');else fs.writeFileSync(file,text,{flag:'wx'});created.push(file);return file;}
const predecessor=JSON.parse(read(old+'descriptor-ROOT-ADMITTED-20261007.json'));
assert.equal(predecessor.image07Admission.sha256,'d9e0f0f117eca6043f410b1cbeefe35d3df4ac1986806577cbbbffabdbbfe051');
assert.equal(sha(Buffer.from(read(old+'graph.cjs'))),'3baf9e8ed62e00c8fee0fb4594dc085e8b311e7293295cb245bda12372779e02');
let graph=read(old+'graph.cjs');
graph=replace(graph,"  receipt.rootBuildReview =", "  receipt.tenantId = fixture.scope.tenantId; assert.equal(receipt.tenantId,c.selected.tenantId,'selected native human identity tenant before owner effects'); save();\n  receipt.rootBuildReview =");
graph=replace(graph,"  const auth = await require('../applying-human/Applying-human-keycloak.cjs').start", "  receipt.stage='fresh-C35-native-Keycloak-human-identity';receipt.compositionPhase='Keycloak-start-and-native-identity-provision-before';save();\n  const auth = await require('../applying-human/Applying-human-keycloak.cjs').start");
put('graph.cjs',graph);
let bootstrap=read(old+'bootstrap.cjs');
assert.equal(bootstrap.split(old+'packet.json').length,3);bootstrap=bootstrap.replaceAll(old+'packet.json',P+'packet.json');
bootstrap=bootstrap.replaceAll('C06_C07_C05_C08_IMAGE07_PACKET_SHA','C06_C07_C05_C08_IMAGE08_PACKET_SHA');bootstrap=replace(bootstrap,"p.attempt,'07'","p.attempt,'08'");
bootstrap=bootstrap.replaceAll('p.originalImage06','p.originalImage07').replaceAll('process.env.C06_C07_C05_C08_IMAGE06_PACKET_SHA','process.env.C06_C07_C05_C08_IMAGE07_PACKET_SHA');
bootstrap=replace(bootstrap,"require('./C06-C07-C05-C08-image06-bootstrap.cjs')","require('./"+old+"bootstrap.cjs')");bootstrap=replace(bootstrap,'image07:p','image08:p');put('bootstrap.cjs',bootstrap);
let main=read(old+'main.cjs');for(const name of ['bootstrap.cjs','graph.cjs','cold.cjs'])main=replace(main,old+name,P+name);put('main.cjs',main);
let cold=read(old+'cold.cjs');cold=replace(cold,old+'bootstrap.cjs',P+'bootstrap.cjs');cold=replace(cold,old+'cold-',P+'cold-');put('cold.cjs',cold);
for(const name of ['wrapper.cjs','monitor.ps1','launcher.ps1'])put(name,read(old+name).replaceAll(old,P).replaceAll("'07'","'08'").replaceAll('image07Admission','image08Admission').replaceAll('C06_C07_C05_C08_IMAGE07_PACKET_SHA','C06_C07_C05_C08_IMAGE08_PACKET_SHA').replaceAll('C_image07_actual','C_image08_actual'));
const dependencies=[rel(path.join(__dirname,'image07-failure-20261007-tenant-check.cjs'))].map(file=>({path:file,sha256:sha(fs.readFileSync(path.join(root,file)))}));
const packet={kind:'C06-C07-C05-C08-image08-native-human-tenant-composition',attempt:'08',runtimePrefix:path.join(__dirname,P+'run01'),originalImage07:{path:rel(path.join(__dirname,old+'packet.json')),sha256:predecessor.image07Admission.sha256},files:created.map(file=>({path:rel(file),sha256:sha(fs.readFileSync(file))})),dependencies,rootReviewed:false,runtimeLaunchReady:false,runtimeExecuted:false,familyAccepted:false,optionalC08RequiresSeparateRootReviewedExactScopeDescriptor:true};
const packetFile=put('packet.json',JSON.stringify(packet,null,2)+'\n'),packetSHA=sha(fs.readFileSync(packetFile));
const descriptor=structuredClone(predecessor);descriptor.attempt='08';descriptor.rootReviewed=false;descriptor.runtimeLaunchReady=false;descriptor.runtimeDescriptor.prefix=path.join(__dirname,P+'run01');for(const name of ['main','wrapper','monitor','launcher'])if(descriptor.runtimeDescriptor[name])descriptor.runtimeDescriptor[name]=descriptor.runtimeDescriptor[name].replace(old,P);if(descriptor.launcher)descriptor.launcher=descriptor.launcher.replace(old,P);descriptor.image08Admission={path:rel(packetFile),sha256:packetSHA};for(const row of [...packet.files,...packet.dependencies]){assert(!descriptor.sourcePins[row.path]||descriptor.sourcePins[row.path]===row.sha256);descriptor.sourcePins[row.path]=row.sha256;}descriptor.sourcePins[rel(packetFile)]=packetSHA;put('descriptor.json',JSON.stringify(descriptor,null,2)+'\n');
console.log(JSON.stringify({sourceOnly:true,packetSHA256:packetSHA,descriptorSHA256:sha(fs.readFileSync(path.join(__dirname,P+'descriptor.json'))),files:created.length,owners:0,runtimeLaunchReady:false,familyAccepted:false}));
