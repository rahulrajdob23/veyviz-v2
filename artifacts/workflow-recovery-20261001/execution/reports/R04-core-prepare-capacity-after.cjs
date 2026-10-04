const fs=require('node:fs');
const dir=__dirname+'/';
let source=fs.readFileSync(dir+'R04-core-first-commit-native.cjs','utf8')
  .replace("'R04-core-first-commit-'","'R04-core-camera-after-'")
  .replace('R04-core-native-reviewed-pins.json','R04-core-camera-after-reviewed-pins.json')
  .replace('R04-CORE-SOURCE-FREEZE.json','R04-CORE-CAMERA-SOURCE-FREEZE.json');
const body=`
  // Additive exact capacity and ambiguity oracles; all original nine core checks above remain.
  await cameras.insertMany(Array.from({length:801},(_,i)=>({tenantId,id:'unrelated-'+i,cameraId:'local-unrelated-'+i,agentId,siteId,name:'Unrelated '+i,rtspUrl:'rtsp://example.invalid/unused'})));
  for(const [id,extra]of [['large-local-agent',{}],['large-canonical-agentless',{cameraId,agentId:undefined}],['large-local-agentless',{agentId:undefined}],['large-canonical-agent',{cameraId}]]){
    const result=await owned.controller.ingestRecognition(input(id,'CAPACITY99',extra));assert.equal(result.materialized.lnprUpserted,1);
    const row=await cm.recognitions.findOne({tenantId,sourceEventId:id}).lean();assert.equal(row.cameraId,cameraId);assert.equal(row.agentId,agentId);assert.equal(row.siteId,siteId);assert.equal(row.policyEvaluation.outcome,'no_match');
  }
  check('Over 800 unrelated cameras do not affect four exact native local/canonical and agent-present/absent recognition forms',{unrelatedCameras:801,committed:4});
  const exactBefore=JSON.stringify(await cm.recognitions.find({tenantId}).sort({sourceEventId:1}).lean());
  for(const [id,extra]of [['exact-missing',{cameraId:'missing-local'}],['exact-foreign',{cameraId:'foreign-only',agentId:undefined}],['exact-wrong-agent',{agentId:'wrong-agent'}],['exact-ambiguous-local',{cameraId:'ambiguous-local',agentId:undefined}],['exact-wrong-site',{siteId:'other-site'}]]){
    await assert.rejects(owned.controller.ingestRecognition(input(id,'CAPACITY99',extra)),/missing|ambiguous|conflicts/);
  }
  await cameras.create({tenantId,id:'canonical-local-collision',cameraId,agentId,siteId,name:'Collision',rtspUrl:'rtsp://example.invalid/unused'});
  await assert.rejects(owned.controller.ingestRecognition(input('exact-cross-collision','CAPACITY99',{cameraId})),/ambiguous/);
  await cameras.collection.insertOne({tenantId,id:'malformed-exact',cameraId:'malformed-local',agentId,siteId:'',name:'Declared malformed initial control'});
  await assert.rejects(owned.controller.ingestRecognition(input('exact-malformed','CAPACITY99',{cameraId:'malformed-local'})),/malformed/);
  assert.equal(JSON.stringify(await cm.recognitions.find({tenantId}).sort({sourceEventId:1}).lean()),exactBefore);
  check('Exact lookup rejects missing, foreign, wrong agent/site, true local and canonical/local collision, and malformed authority without committing evidence',{refused:7,retainedSha256:sha(exactBefore)});
`;
source=source.replace("  unchanged();proof.status='passed';",body+"  unchanged();proof.status='passed';");
fs.writeFileSync(dir+'R04-core-camera-after-native.cjs',source);
