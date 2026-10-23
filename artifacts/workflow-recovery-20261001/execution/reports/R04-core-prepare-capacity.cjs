const fs = require('node:fs');
const dir = __dirname + '/';
const old = fs.readFileSync(dir + 'R04-core-first-commit-native.cjs', 'utf8');
const head = old.slice(0, old.indexOf('  const outcomes=[];')).replace("'R04-core-first-commit-'", "'R04-core-camera-capacity-'");
const tail = old.slice(old.indexOf('}catch(error){proof.status='));
const body = `
  const before = await owned.controller.ingestRecognition(input('small-local','CAPACITY99'));
  const canonicalBefore = await owned.controller.ingestRecognition(input('small-canonical','CAPACITY99',{cameraId,agentId:undefined}));
  assert.equal(before.materialized.lnprUpserted,1); assert.equal(canonicalBefore.materialized.lnprUpserted,1);
  check('Actual native small-inventory local and canonical recognition controls commit successfully', {local:true,canonical:true});
  await cameras.insertMany(Array.from({length:801},(_,i)=>({tenantId,id:'unrelated-'+i,cameraId:'local-unrelated-'+i,agentId,siteId,name:'Unrelated '+i,rtspUrl:'rtsp://example.invalid/unused'})));
  const prior=JSON.stringify(await cm.recognitions.find({tenantId}).sort({sourceEventId:1}).lean());
  const failures=[];
  for (const [id,extra] of [['large-local',{}],['large-canonical',{cameraId,agentId:undefined}]]) {
    try {await owned.controller.ingestRecognition(input(id,'CAPACITY99',extra));throw new Error('Expected reproduced capacity rejection');}
    catch(error) {assert.match(error.message,/enumeration is truncated/);failures.push({id,message:error.message});}
  }
  assert.equal(JSON.stringify(await cm.recognitions.find({tenantId}).sort({sourceEventId:1}).lean()),prior);
  check('Unrelated inventory above 800 incorrectly refuses both valid local-agent and canonical-agentless native recognitions without committing evidence',{unrelatedCameras:801,failures,retainedSha256:sha(prior)});
  unchanged(); throw new Error('Reproduced ingestion capacity defect: unrelated camera inventory prevents exact valid recognition resolution');
`;
fs.writeFileSync(dir + 'R04-core-camera-capacity-before-native.cjs', head + body + tail);
