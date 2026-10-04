const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=__dirname;let code=fs.readFileSync(path.join(dir,'../lpr-watchlist/LP07-policy-lifecycle-native.cjs'),'utf8');
function replace(a,b){assert.ok(code.includes(a),'missing clone anchor '+a.slice(0,50));code=code.replace(a,b);}
replace("const pinPath = path.join(__dirname, 'LP07-policy-lifecycle-pins.json');",`const {createLprLnprEventSchema}=r.product('lpr','domains/lpr-read.schemas');
const {TopologyDomainService}=r.product('topology','domains/topology/topology.service'),{TopologyDomainController}=r.product('topology','domains/topology/topology.controller');
const {CamerasService}=r.product('topology','services/cameras.service'),{SitesService}=r.product('topology','services/sites.service');
const {CameraSchema}=r.product('topology','models/camera.model'),{SiteSchema}=r.product('topology','models/site.model');
const pinPath = path.join(__dirname, 'R04-LP07-compatible-pins.json');`);
replace("const pairs = loadedPairs().map(row => { freshness(row); return { ...row, sourceHash: sha(path.join(root, row.source)), distHash: sha(path.join(root, row.dist)) }; });",`const old=JSON.parse(fs.readFileSync(path.join(__dirname,'../lpr-watchlist/LP07-policy-lifecycle-pins.json')));
  const hit=JSON.parse(fs.readFileSync(path.join(__dirname,'R04-HIT-FOCUSED-SOURCE-FREEZE.json'))),core=JSON.parse(fs.readFileSync(path.join(__dirname,'R04-core-camera-after-reviewed-pins.json')));
  const advances={'services/lpr/src/domains/lpr-read.service.ts':hit.sources.find(x=>x.path==='services/lpr/src/domains/lpr-read.service.ts').afterSha256,
    'libs/contracts/src/report-owner-summary.ts':hit.sources.find(x=>x.path==='libs/contracts/src/report-owner-summary.ts').afterSha256,
    'services/lpr/src/domains/lpr-read.schemas.ts':core['services/lpr/src/domains/lpr-read.schemas.ts'],
    'services/lpr/src/domains/lpr-recognition-materializer.service.ts':core['services/lpr/src/domains/lpr-recognition-materializer.service.ts']};
  const pairs = loadedPairs().map(row => { freshness(row); return { ...row, sourceHash: sha(path.join(root, row.source)), distHash: sha(path.join(root, row.dist)) }; });
  for(const prior of old.pairs){const current=pairs.find(x=>x.source===prior.source);assert.ok(current,'missing original pair '+prior.source);
    assert.equal(current.sourceHash,advances[prior.source]??prior.sourceHash);if(!Object.hasOwn(advances,prior.source))assert.equal(current.distHash,prior.distHash);}
  assert.ok(!pairs.some(x=>x.source==='services/alerts/src/app.service.ts'||x.source==='services/api-gateway/src/analytics/analytics.service.ts'),'A04 active source guard loaded');
  fs.writeFileSync(path.join(__dirname,'R04-LP07-compatible-pin-advancement.json'),JSON.stringify({originalLoadedPairs:45,reviewedAdvancements:advances,originalUnchangedPairs:41,addedActualTopologyOwnerPairs:pairs.filter(x=>!old.pairs.some(y=>y.source===x.source)),allPairsFresh:true},null,2)+'\\n');`);
replace('LP07-policy-lifecycle-${new Date()','R04-LP07-compatible-${new Date()');
replace('const models = r.lprModels(conn);',`const models = r.lprModels(conn);models.recognitions=conn.model('LP07NativeLnprV1',createLprLnprEventSchema(),'lnpr_events');
    const sites=conn.model('LP07TopologySite',SiteSchema),cameras=conn.model('LP07TopologyCamera',CameraSchema);
    await Promise.all([sites,cameras].map(m=>m.createIndexes()));
    await sites.create({tenantId,id:'site-owned',name:'LP07 declared owned input site'});
    await cameras.create({tenantId,id:'registry-camera',cameraId:'local-camera',agentId:'fixture-agent',siteId:'site-owned',name:'LP07 declared owned input camera',rtspUrl:'rtsp://example.invalid/unused'});
    const topology=await r.serve(TopologyDomainController,TopologyDomainService,new TopologyDomainService(undefined,new CamerasService(cameras),new SitesService(sites)));apps.push(topology.app);
    process.env.TOPOLOGY_SERVICE_HOST='127.0.0.1';process.env.TOPOLOGY_SERVICE_PORT=String(topology.port);`);
replace('const owner = r.lprOwner(models, secondary), write = await serveWrite(owner);','const owner = r.lprOwner(models, secondary);services.push(owner.materializer,owner.authority);const write = await serveWrite(owner);');
const output=path.join(dir,'R04-LP07-compatible-native.cjs');assert.ok(!fs.existsSync(output));fs.writeFileSync(output,code);
