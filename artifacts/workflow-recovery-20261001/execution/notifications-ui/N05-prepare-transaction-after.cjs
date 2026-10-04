'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const base = path.join(__dirname, 'N05-meta-callback-connected-owner.cjs');
const output = path.join(__dirname, 'N05-meta-callback-transaction-after.cjs');
assert.ok(!fs.existsSync(output), 'New after driver only');
let text = fs.readFileSync(base, 'utf8');
function replace(before, after) { assert.ok(text.includes(before), 'Exact before anchor missing'); text = text.replace(before, after); }
replace("const pinPath = r.path.join(__dirname, 'N05-meta-callback-pins.json');", "const pinPath = r.path.join(__dirname, 'N05-meta-callback-transaction-after-pins.json');");
replace('const pins = allPins();', `const pins = allPins();
  const before = JSON.parse(r.fs.readFileSync(r.path.join(__dirname, 'N05-meta-callback-pins.json'))).pins;
  const allowed = new Set(['services/alerts/src/domains/meta-delivery-callback.controller.ts','services/alerts/dist/domains/meta-delivery-callback.controller.js','services/alerts/src/services/delivery-outbox.service.ts','services/alerts/dist/services/delivery-outbox.service.js']);
  for (const [file, sha] of Object.entries(before)) {
    if (file.endsWith('/N05-meta-callback-connected-owner.cjs')) continue;
    if (!allowed.has(file)) assert.equal(pins[file], sha, 'Unreviewed pin change: ' + file);
  }
  for (const file of allowed) assert.ok(pins[file], 'Missing reviewed source/dist pair');`);
replace('`n05_meta_${run.replaceAll(\'-\', \'\')}`', '`n05_tx_${run.replaceAll(\'-\', \'\')}`');
replace('}, 90000);', '}, 110000);');
replace('let conn, cold, outbox, server, gateway, beforePins, failure;', 'let conn, cold, outbox, retryOwner, server, gateway, beforePins, failure;');
text = text.replaceAll('provider.snapshots <= 2', 'provider.snapshots <= 3').replaceAll('provider.media <= 2', 'provider.media <= 3').replaceAll('provider.messages <= 2', 'provider.messages <= 3');
replace('signal: AbortSignal.timeout(5000) });\n      await response.text(); return response.status;', 'signal: AbortSignal.timeout(15000) });\n      await response.text(); return response.status;');
const anchor = '    assert.deepEqual(allPins(), beforePins);\n  } catch (error)';
replace(anchor, `    await check('Supported retry clearing a later association aborts and retries the whole callback transaction',async()=>{
      const third=await submit('retry-race',tenantId+'-other',recipientB);
      assert.equal(await post(body(third.providerMessageId,'failed',11,{recipient_id:recipientB})),200);
      const failed=await jobs.findById(third._id).lean();assert.equal(failed.status,'failed');assert.ok(failed.payload);
      const cj=cold.model('N05RaceJob',DeliveryJobSchema),ca=cold.model('N05RaceAttempt',DeliveryAttemptSchema);
      retryOwner=new DeliveryOutboxService(cj,ca);
      let expectedRetryOnly,barrierRuns=0,nativeFirstWrites=0,retryMutation;
      const nativeFindOneAndUpdate=jobs.findOneAndUpdate;
      jobs.findOneAndUpdate=function(filter,update,options){
        const query=nativeFindOneAndUpdate.call(this,filter,update,options),nativeExec=query.exec;
        if(options?.session && String(filter._id)===String(first._id)) query.exec=async function(...args){
          const actual=await nativeExec.apply(this,args);nativeFirstWrites++;
          if(barrierRuns===0){barrierRuns++;
            retryMutation=await retryOwner.retryForTenant({tenantId:tenantId+'-other',sourceId:third.sourceId,deliveryJobId:String(third._id),retryAfter:new Date(Date.now()+60000)});
            assert.equal(retryMutation.modifiedCount,1);
            expectedRetryOnly={jobs:await cj.find().sort({_id:1}).lean(),attempts:await ca.find().sort({_id:1}).lean()};
            const queued=expectedRetryOnly.jobs.find(x=>String(x._id)===String(third._id));assert.equal(queued.status,'queued');assert.equal(queued.providerMessageId,undefined);
          }
          return actual;
        };
        return query;
      };
      try{
        const payload=body(first.providerMessageId,'read',20);payload.entry[0].changes[0].value.statuses.push(body(third.providerMessageId,'delivered',20,{recipient_id:recipientB}).entry[0].changes[0].value.statuses[0]);
        const status=await post(payload),after=await snapshot();
        const observation={status,barrierRuns,nativeFirstWrites,retryModified:retryMutation?.modifiedCount,expectedSha:expectedRetryOnly&&digest(expectedRetryOnly),actualSha:digest(after),physicalSubmissions:provider.messages};
        checks.push({name:'Actual supported retry race observation',status:'observed',actual:observation});
        assert.equal(status,503);assert.equal(barrierRuns,1);assert.ok(nativeFirstWrites>=2,'Driver must retry actual write conflict');assert.deepEqual(after,expectedRetryOnly);assert.equal(provider.messages,3);return observation;
      }finally{jobs.findOneAndUpdate=nativeFindOneAndUpdate;await retryOwner.onModuleDestroy();}
    });
    await check('Valid global two-tenant batch commits together; replay and regressive batches remain exact',async()=>{
      const payload=body(first.providerMessageId,'read',20);payload.entry[0].changes[0].value.statuses.push(body(second.providerMessageId,'read',20,{recipient_id:recipientB}).entry[0].changes[0].value.statuses[0]);
      assert.equal(await post(payload),200);const committed=await snapshot();
      for(const row of [first,second])assert.equal(committed.jobs.find(x=>String(x._id)===String(row._id)).providerCallbackState,'read');
      assert.equal(await post(payload),200);assert.deepEqual(await snapshot(),committed);
      const regressive=body(first.providerMessageId,'delivered',10);regressive.entry[0].changes[0].value.statuses.push(body(second.providerMessageId,'delivered',10,{recipient_id:recipientB}).entry[0].changes[0].value.statuses[0]);
      assert.equal(await post(regressive),200);assert.deepEqual(await snapshot(),committed);
      const cj=cold.model('N05FinalJob',DeliveryJobSchema),ca=cold.model('N05FinalAttempt',DeliveryAttemptSchema);
      assert.deepEqual(await cj.find().sort({_id:1}).lean(),committed.jobs);assert.deepEqual(await ca.find().sort({_id:1}).lean(),committed.attempts);
      assert.equal(committed.jobs.length,3);assert.equal(committed.attempts.length,3);assert.equal(provider.messages,3);
      return {both:'read',jobs:3,attempts:3,exactReplayAndRegressiveColdSha:digest(committed),physicalSubmissions:3};
    });
    await check('Actual closed writer MongoClient refuses a batch safely without any durable fallback',async()=>{
      const before=await snapshot();await outbox.onModuleDestroy();await conn.getClient().close();
      const payload=body(first.providerMessageId,'read',30);payload.entry[0].changes[0].value.statuses.push(body(second.providerMessageId,'read',30,{recipient_id:recipientB}).entry[0].changes[0].value.statuses[0]);
      const status=await post(payload),cj=cold.model('N05OutageJob',DeliveryJobSchema),ca=cold.model('N05OutageAttempt',DeliveryAttemptSchema);
      const after={jobs:await cj.find().sort({_id:1}).lean(),attempts:await ca.find().sort({_id:1}).lean()};
      checks.push({name:'Native transaction startup outage observation',status:'observed',actual:{status,beforeSha:digest(before),afterSha:digest(after)}});
      assert.equal(status,503);assert.deepEqual(after,before);assert.equal(provider.messages,3);return {status,wholeColdRowsUnchanged:digest(after),fault:'Only owned writer MongoClient was physically closed; no health or transaction-result stub'};
    });
    await check('Final transaction/race/outage logs retain no synthetic secret, body or private-recipient bytes',async()=>{
      const joined=logs.join('\\n');logProof={records:logs.length,sha256:createHash('sha256').update(joined).digest('hex'),secretAbsent:!joined.includes(secret),verifyTokenAbsent:!joined.includes(verifyToken),providerTokenAbsent:!joined.includes(providerToken),bodyMarkerAbsent:!joined.includes(bodyMarker),recipientAAbsent:!joined.includes(recipient),recipientBAbsent:!joined.includes(recipientB),normalNativeLoggerEnabled:true};
      assert.ok(logProof.records>0);for(const key of ['secretAbsent','verifyTokenAbsent','providerTokenAbsent','bodyMarkerAbsent','recipientAAbsent','recipientBAbsent'])assert.equal(logProof[key],true,key);return logProof;
    });
    assert.deepEqual(allPins(), beforePins);
  } catch (error)`);
replace('checks.filter(c=>c.status===\'pass\').length===7', 'checks.filter(c=>c.status===\'pass\').length===11');
replace('`N05-meta-callback-connected-owner-${capturedAt.replaceAll(\':\', \'-\')}-${run}.json`', '`N05-meta-callback-transaction-after-${capturedAt.replaceAll(\':\', \'-\')}-${run}.json`');
replace("'Synthetic provider acceptance and callback inputs are protocol fixtures;", "'Race hook delays only completion of actual native first CAS to invoke supported retry on independent connection; real Mongo write conflict/retry/rollback and cold rows are authoritative. Closed-owned-writer fault proves transaction startup refusal, not replica-set failover. Synthetic provider acceptance and callback inputs are protocol fixtures;");
fs.writeFileSync(output,text,{flag:'wx'});
console.log('New after driver prepared; runtime pins await reviewed canonical Alerts build.');
