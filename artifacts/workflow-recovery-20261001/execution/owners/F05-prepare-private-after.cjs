const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const before=path.join(__dirname,'F05-scope-evidence-native.cjs'),after=path.join(__dirname,'F05-private-evidence-after-native.cjs');
assert(!fs.existsSync(after),'After exists; preserve');
let text=fs.readFileSync(before,'utf8').replaceAll('F05-scope-evidence-native','F05-private-evidence-after-native');
const from=text.indexOf('    // NEW F05: actual queued job'),to=text.indexOf("    await assert.rejects(rpc('forensics.searches.get'",from);
assert(from>0&&to>from);
text=text.slice(0,from)+`    // Native current owner + authenticated Gateway + actual SDK reads of a controlled private GCS object.
    const support = await require('./F05-private-media-support.cjs').start({face,bases,apps});
    try {
      const scopeProbe = await start(['person-a']);
      const scopeTaskId = scopeProbe.data.tasks.find(task=>task.personId==='person-a').taskId;
      const expiredGcsUrl = 'https://storage.googleapis.com/'+support.bucket+'/'+support.objectKey+'?X-Goog-Date=20000101T000000Z&X-Goog-Expires=1&X-Goog-Signature=synthetic-expired';
      const callback = {searchId:scopeProbe.data.id,taskId:scopeTaskId,status:'running',results:[{externalId:'F05-owned-evidence',personId:'person-a',cameraId:'resource-a',zoneId:'zone-a',siteId:'site-a',capturedAt:'2026-10-02T00:00:02.000Z',frameUrl:expiredGcsUrl,snippetUrl:origin+'/clip.mp4',confidence:.93}]};
      await rpc('forensics.callbacks.ingest',callback,{sub:'controlled-worker-client',type:'client'});
      const current=await rpc('forensics.searches.get',undefined,{}, {searchId:scopeProbe.data.id});
      assert.equal(current.data.items.length,1); assert.equal(current.data.status,'running');
      assert(!/storage.googleapis|X-Goog|fixture.example/.test(JSON.stringify(current.data)),'public projection leaked direct media location');
      const cachedFrame=current.data.items[0].frameUrl, reads=[];
      assert.match(cachedFrame,/^\\/web-api\\/media\\/forensics\\//);
      const positive=await support.read(cachedFrame);reads.push({name:'expired signed location still reads owned private object through authenticated proxy',...positive});
      assert.equal(positive.status,200);assert.equal(positive.bytes,face.length);assert.equal(positive.sha256,sha(face));assert.equal(positive.cacheControl,'private, no-store');
      const ranged=await support.read(cachedFrame,{range:'bytes=17-100'});reads.push({name:'actual private SDK range',...ranged});assert.equal(ranged.status,206);assert.equal(ranged.sha256,sha(face.subarray(17,101)));
      const unsupported=await support.read(current.data.items[0].snippetUrl);reads.push({name:'unsupported external location unavailable without direct fallback',...unsupported});assert.equal(unsupported.status,410);
      for(const [name,options,status] of [['anonymous',{anonymous:true},401],['wrong tenant',{tenant:'tenant-b'},404],['other site human',{subject:'user-other-site'},404],['service client',{subject:'controlled-worker-client'},403]]){
        const physicalBefore=support.physical.length,read=await support.read(cachedFrame,options);reads.push({name,...read});assert.equal(read.status,status,name);assert.equal(support.physical.length,physicalBefore,name+' touched storage before authority');
      }
      await assert.rejects(rpc('forensics.searches.get',undefined,{sub:'controlled-worker-client',type:'client'},{searchId:scopeProbe.data.id}),error=>error.statusCode===403);
      await assert.rejects(rpc('forensics.callbacks.ingest',{...callback,results:[{...callback.results[0],externalId:'F05-cross-site',siteId:'site-b'}]},{sub:'controlled-worker-client',type:'client'}),error=>error.statusCode===400);
      for(const [mode,status]of [['missing',404],['denied',503],['available',200]]){support.setMode(mode);const read=await support.read(cachedFrame);reads.push({name:'actual physical '+mode,...read});assert.equal(read.status,status);}
      await models.iam_principal_bindings.deleteOne({tenantId:'tenant-a',id:'binding-a'});
      const physicalBefore=support.physical.length,revoked=await support.read(cachedFrame);reads.push({name:'cached proxy after permission revoked mid-run',...revoked});assert.equal(revoked.status,404);assert.equal(support.physical.length,physicalBefore);
      await assert.rejects(rpc('forensics.searches.get',undefined,{}, {searchId:scopeProbe.data.id}),error=>error.statusCode===404);
      const stored=await restartedStore.getSearch('tenant-a',scopeProbe.data.id);assert.equal(stored.status,'running');assert.equal(stored.results.length,1);assert.equal(stored.results[0].frameUrl,expiredGcsUrl);
      const pins=Object.fromEntries(Object.keys(require.cache).filter(file=>file.endsWith('.js')).flatMap(file=>{const rel=path.relative(process.cwd(),file).replaceAll('\\\\','/'),match=rel.match(/^(services|libs)\\/([^/]+)\\/dist\\/(.+)\\.js$/);if(!match)return[];const tail=match[3].replace(new RegExp('^services/'+match[2]+'/src/'),'');const source=match[1]+'/'+match[2]+'/src/'+tail+'.ts';if(!fs.existsSync(source))return[];assert(fs.statSync(file).mtimeMs>=fs.statSync(source).mtimeMs,'stale '+rel);return [[source,sha(fs.readFileSync(source))],[rel,sha(fs.readFileSync(file))]];}));
      const receipt={status:'passed',capturedAt:new Date().toISOString(),runId:stageRunId,pgDbName,mongoDbName,searchId:scopeProbe.data.id,taskId:scopeTaskId,reads,physical:support.physical,sourcePins:pins,
        limits:['Actual native IAM/Topology/Forensics/PG and Gateway media/roles/permission guards; trusted synthetic RequestUser input instead of OIDC. Installed GoogleSDK reads physical controlled loopback GCS protocol storage. Actual native callback worker remains controlled synthetic inference.', 'Expired GCS signed URL is only backend object provenance; its signature is never used for the read or returned publicly. Unsupported arbitrary external location410, physical object missing404/read denied503. No staging/real messages/fullF05 UI acceptance.']};
      fs.writeFileSync(path.join(__dirname,'F05-private-evidence-'+stageRunId+'.json'),JSON.stringify(receipt,null,2));
      checks.push('F05 native authorized owned media/range, unsupported410, missing404/denied503/recovery, wrong tenant/site/client/anonymous and cached proxy revocation all exact');
    } finally { await support.close(); }
`+text.slice(to);
text=text.replace("'Cancel/retry user routes are absent in the current owner API and are not accepted by this workflow'", "'This copied journey does not exercise cancel/retry; those routes exist and earlier accepted families retain their own proofs'");
fs.writeFileSync(after,text);console.log('Prepared new native private-evidence after driver; baseline untouched.');
