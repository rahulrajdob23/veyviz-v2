# Deterministic closed original-17 request derivation. No API calls.
import base64,hashlib,json,pathlib,re,importlib.util
D=pathlib.Path(__file__).parent
def drain_step5_wrapper():
    return ("set -euo pipefail\n"+
      "python3 -c 'import base64,hashlib,os; b=base64.b64decode(os.environ[\"I5_ORIGINAL_STEP5_B64\"],validate=True); assert len(b)==608 and hashlib.sha256(b).hexdigest()==\"479890a17835e3342b6abd9d3a8c92b99fe9a630d0e4587be80073ecb014ee73\"'\n"+
      "printf '%s' \"$I5_ORIGINAL_STEP5_B64\" | base64 -d | bash\n"+
      "python3 -c 'import base64,hashlib,os; b=base64.b64decode(os.environ[\"I5_STEP5_DRAIN_B64\"],validate=True); assert hashlib.sha256(b).hexdigest()==os.environ[\"I5_STEP5_DRAIN_SHA256\"]'\n"+
      "printf '%s' \"$I5_STEP5_DRAIN_B64\" | base64 -d | python3\n")
def assemble(c, scope, base, phase_input=None, image_request=None, runtime_capture_members=None):
    if not __debug__:
        raise ValueError('I5_ORIGINAL17_OPTIMIZED_INTERPRETER_REFUSED')
    s=json.loads(scope)
    selected=s.get("imageBinding")
    floor="sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee"
    active="sha256:fb58b785f361db07d4be309119649858a79c432bc46d677dc601bb852f3b2af6"
    if selected is not None:
        assert isinstance(selected,dict)
        canonical=json.dumps(selected,sort_keys=True,separators=(",",":"),ensure_ascii=False).encode()
        assert hashlib.sha256(canonical).hexdigest()==s.get("imageBindingSha256")=="7c84ad49bb2eeb43ec37638d02699a32366eeb22a4677562d60d32a759af66eb"
        assert selected.get("kind")=="i5-ledger-image-binding-v1" and selected.get("variant")=="qualified_successor"
        floor=selected["floorDigest"];active=selected["activeDigest"]
    else:
        assert "imageBindingSha256" not in s and image_request is None
    required={"baselineRevision","valuesSha256","manifestSha256","hooksSha256","chartSha256","chartShapeSha256","analyticsDigest","alertsDigest","webDigest","analyticsSource","ledgerJobLeaseId","reservationNonce","reservationUri"}
    assert set(c)==required and c["baselineRevision"]>257
    assert s["baselineRevision"]==c["baselineRevision"] and s["regularJobNoHooks"] is True
    if c['baselineRevision']==262 and phase_input is None:
        spec=importlib.util.spec_from_file_location('i5_assembler_captured262_identity',D/'captured262.py')
        profile=importlib.util.module_from_spec(spec);spec.loader.exec_module(profile)
        assert s.get('captured262BaselineIdentity')==profile.baseline_identity(),'I5_CAPTURED262_BASELINE_IDENTITY_REQUIRED'
    else:
        assert 'captured262BaselineIdentity' not in s,'I5_CAPTURED262_BASELINE_IDENTITY_REQUIRED'
    assert hashlib.sha256(base).hexdigest()=="233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3"
    nonce=c['reservationNonce']
    assert isinstance(nonce,str) and re.fullmatch(r'[A-Za-z0-9_-]{24,128}',nonce)
    assert c['ledgerJobLeaseId']==nonce and c['reservationUri']=='gs://veyviz-staging-release-evidence/readiness/I1-backup-reservations/'+nonce+'.json'
    r=json.loads(base); steps=r["steps"]; assert len(steps)==17
    assert set(['_I1_RESERVATION_NONCE','_I1_RESERVATION_URI']) <= set(r['substitutions'])
    assert nonce!=r['substitutions']['_I1_RESERVATION_NONCE']
    r['substitutions']['_I1_RESERVATION_NONCE']=nonce
    r['substitutions']['_I1_RESERVATION_URI']=c['reservationUri']
    b64=lambda x:base64.b64encode(x).decode(); sha=lambda x:hashlib.sha256(x).hexdigest()
    def put(i,k,v):
     env=steps[i].setdefault("env",[]); indices=[j for j,e in enumerate(env) if e.startswith(k+"=")]; assert len(indices)<=1
     if indices: env[indices[0]]=k+"="+str(v)
     else: env.append(k+"="+str(v))
    def get(i,k):
     v=[e.split("=",1)[1] for e in steps[i]["env"] if e.startswith(k+"=")]; assert len(v)==1; return v[0]
    def bind(i,k,name):
     x=(D/name).read_bytes();put(i,k+"_B64",b64(x));put(i,k+"_SHA256",sha(x));return x
    for i in (2,4,7,11,13):put(i,"NODE_PATH","/workspace/node_modules")
    if selected is not None:
     assert image_request=={"uri":"gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/a105c302-25d6-4ddc-bea8-191f598bc34b/image-build-request.original.json","generation":"1793957825203113","sha256":selected["requestSha256"]}
     put(0,"I5_SUCCESSOR_MODE","qualified_successor")
     put(0,"I5_SUCCESSOR_REQUEST_URI",image_request["uri"]);put(0,"I5_SUCCESSOR_REQUEST_GENERATION",image_request["generation"]);put(0,"I5_SUCCESSOR_REQUEST_SHA256",image_request["sha256"])
     bind(2,"I5_SUCCESSOR_VERIFIER","i5-successor-image-verifier.cjs");bind(2,"I5_IMAGE_BINDING_HELPER","i5-ledger-image-binding.cjs")
    for i in (0,2,3,4,6,8,12):put(i,"SCRIPT_B64",b64((D/(f"original17-step{i}-ledger."+("mjs" if i in (2,4) else "sh"))).read_bytes()))
    put(9,"CHECKPOINT_PHASE_B64",b64((D/"original17-step9-ledger.py").read_bytes()))
    steps[16]["args"][1]=(D/"original17-step16-ledger.cjs").read_text().rstrip()
    for i in (0,2,3,4,6,7,11,12,13):put(i,"BASELINE_REVISION",c["baselineRevision"])
    for k,v in {"BASELINE_VALUES_SHA256":c["valuesSha256"],"BASELINE_MANIFEST_SHA256":c["manifestSha256"],"BASELINE_HOOKS_SHA256":c["hooksSha256"],"BASELINE_ANALYTICS_DIGEST":c["analyticsDigest"],"BASELINE_ALERTS_DIGEST":c["alertsDigest"],"BASELINE_WEB_DIGEST":c["webDigest"],"BASELINE_CHART_SHA256":c["chartSha256"]}.items():put(0,k,v)
    bind(0,"LEDGER_NATIVE_VERIFY","original17-verify-ledger-native.py")
    bind(0,"I5_LEDGER_DRAIN","i5-owner-read-drain.cjs")
    put(2,"BASELINE_CHART_SHAPE_SHA256",c["chartShapeSha256"]);put(2,"LEDGER_JOB_LEASE_ID",c["ledgerJobLeaseId"])
    overlay=json.dumps(s["overlay"] if s.get("phase") in ("drain","active") else {"images":{"operations-ledger-service":{"digest":floor}}},separators=(",",":")).encode()
    put(2,"LEDGER_OVERLAY_B64",b64(overlay))
    for i in (2,7,11,13):put(i,"LEDGER_OVERLAY_SHA256",sha(overlay));put(i,"LEDGER_SCOPE_B64",b64(scope));put(i,"LEDGER_SCOPE_SHA256",sha(scope))
    if runtime_capture_members is not None:
     assert s.get('currentPrerequisite') is not None,'I5_RUNTIME_CAPSULE_CURRENT_REQUIRED'
     assert type(runtime_capture_members) is dict and set(runtime_capture_members)=={'uri','generation','sha256','bytes'},'I5_RUNTIME_CAPSULE_FIELDS'
     pin=runtime_capture_members;assert re.fullmatch(r'[a-f0-9]{64}',pin['sha256']) and pin['uri']=='gs://veyviz-staging_cloudbuild/source/i5-original17-current/'+pin['sha256']+'.json' and type(pin['generation']) is str and re.fullmatch(r'[1-9][0-9]*',pin['generation']) and type(pin['bytes']) is int and 0<pin['bytes']<=32*1024*1024,'I5_RUNTIME_CAPSULE_REF'
     raw=json.dumps(pin,sort_keys=True,separators=(',',':')).encode();put(0,'I5_RUNTIME_CAPTURE_MEMBERS_B64',b64(raw));put(0,'I5_RUNTIME_CAPTURE_MEMBERS_SHA256',sha(raw))
     code=(D/'current-runtime-capsule.py').read_bytes();encoded=b64(code);parts=[encoded[i:i+8000] for i in range(0,len(encoded),8000)];assert 1<=len(parts)<=4,'I5_RUNTIME_CAPSULE_CODE_PARTS';put(0,'I5_RUNTIME_CAPSULE_CODE_PARTS',len(parts));
     for index,part in enumerate(parts):put(0,'I5_RUNTIME_CAPSULE_CODE'+str(index+1)+'_B64',part)
     put(0,'I5_RUNTIME_CAPSULE_CODE_SHA256',sha(code))
    current=s.get('currentPrerequisite')
    if current is not None:
     assert current.get('kind')=='i5-current-prerequisite-binding-v1' and selected is not None,'I5_CURRENT_BINDING_REQUIRED'
     current_bytes=json.dumps(current,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode();assert sha(current_bytes)==s.get('currentPrerequisiteSha256'),'I5_CURRENT_BINDING_CHANGED'
     for i in (0,9):put(i,'I5_CURRENT_PREREQUISITE_B64',b64(current_bytes));put(i,'I5_CURRENT_PREREQUISITE_SHA256',sha(current_bytes))
     put(9,'LEDGER_SCOPE_B64',b64(scope));put(9,'LEDGER_SCOPE_SHA256',sha(scope))
     for i in (3,7,9,10,11,13):
      for env_key,scope_key in [('CHECKPOINT_JOB_UID','checkpointJobUid'),('CHECKPOINT_JOB_SPEC_SHA256','checkpointJobSpecSha256'),('CHECKPOINT_POD_UIDS_B64','checkpointPodUidsB64'),('CHECKPOINT_POD_SPEC_HASHES_B64','checkpointPodSpecHashesB64'),('CHECKPOINT_PROOF_GENERATION','checkpointProofGeneration'),('CHECKPOINT_PROOF_SHA256','checkpointProofSha256'),('RETAINED_INDEX_JOB_UID','retainedIndexJobUid'),('RETAINED_INDEX_JOB_SPEC_SHA256','retainedIndexJobSpecSha256'),('RETAINED_INDEX_POD_UIDS_B64','retainedIndexPodUidsB64'),('RETAINED_INDEX_POD_SPEC_HASHES_B64','retainedIndexPodSpecHashesB64')]:
       if any(row.startswith(env_key+'=') for row in steps[i].get('env',[])):put(i,env_key,s[scope_key])
    else:assert 'currentPrerequisiteSha256' not in s,'I5_CURRENT_BINDING_CHANGED'
    for key,name in [("LEDGER_COMPARE","ledger-compare.cjs"),("LEDGER_ADAPTER","ledger-original17-adapter.cjs"),("LEDGER_COMPARATOR","original17-ledger-comparator.cjs"),("LEDGER_AUTHORITY","ledger-index-authority.json")]:bind(2,key,name)
    x=(D/"ledger-migration.cjs").read_bytes(); z=b64(x);n=(len(z)//8)*4;put(2,"LEDGER_MIGRATION_B64_1",z[:n]);put(2,"LEDGER_MIGRATION_B64_2",z[n:]);put(2,"LEDGER_MIGRATION_SHA256",sha(x))
    for key in ("I1_JOB","I1_RETAINED_INDEX_JOB","DISABLE_PROOF_OVERLAY","FOUR_PREFIX_READ"):
     raw=base64.b64decode(get(2,key+"_B64"),validate=True);put(2,key+"_SHA256",sha(raw))
    ownerReader='i5-owner-read-post-floor.cjs' if s.get('phase') in ('drain','active') else 'i5-owner-read-floor.cjs'
    for i in (5,9,12):bind(i,"I5_OWNER_READ",ownerReader)
    for k,v in {"EXPECTED_REVISION":c["baselineRevision"],"EXPECTED_ANALYTICS_DIGEST":c["analyticsDigest"],"EXPECTED_ALERTS_DIGEST":c["alertsDigest"],"EXPECTED_ANALYTICS_SOURCE":c["analyticsSource"],"EXPECTED_LEDGER_DIGEST":"sha256:36c2abb483b283d5c0cf82d2c50139572ec48ba0eca76878229242ac2bee8794"}.items():put(5,k,v)
    for k,v in {"EXPECTED_POST_ANALYTICS_DIGEST":c["analyticsDigest"],"EXPECTED_POST_ALERTS_DIGEST":c["alertsDigest"],"EXPECTED_POST_LEDGER_DIGEST":floor}.items():put(9,k,v)
    runtime=(D/"original17-runtime-ledger.mjs").read_bytes();v=b64(runtime);n=(len(v)//8)*4;put(7,"RUNTIME_VERIFY_B64_1",v[:n]);put(7,"RUNTIME_VERIFY_B64_2",v[n:])
    for i in (7,11,13):
     put(i,"RUNTIME_VERIFY_SHA256",sha(runtime));put(i,"I5_OWNER_READ_SHA256",sha((D/ownerReader).read_bytes()));put(i,"LEDGER_AUTHORITY_SHA256",sha((D/"ledger-index-authority.json").read_bytes()));put(i,"DISABLE_PROOF_OVERLAY_SHA256",get(2,"DISABLE_PROOF_OVERLAY_SHA256"))
    # The caller must supply a scope already derived from the actual chart and lease; verify exact binding.
    assert s["pairOverlaySha256"]==sha(overlay) and s["ledgerAuthoritySha256"]==get(2,"LEDGER_AUTHORITY_SHA256") and s["i5OwnerReadSha256"]==get(7,"I5_OWNER_READ_SHA256")
    assert s["disableProofOverlaySha256"]==get(2,"DISABLE_PROOF_OVERLAY_SHA256")
    if s.get('phase') not in ('drain','active'):assert 'gatewayLineage' not in s,'I5_PHASE_GATEWAY_LINEAGE_CHANGED'
    if s.get('phase') in ('drain','active'):
     assert isinstance(phase_input,bytes) and sha(phase_input)==s['phaseInputSha256']
     packet=json.loads(phase_input);assert packet['phase']['phase']==s['phase']
     lineage=s.get('gatewayLineage')
     if s.get('currentPrerequisite') is not None:assert lineage is not None,'I5_CURRENT_GATEWAY_LINEAGE_REQUIRED'
     if lineage is not None:
      if s.get('currentPrerequisite') is not None:
       assert set(lineage)=={'kind','gatewayDigest','currentPrerequisiteSha256','captureSha256','floorRequestSha256','floorProviderSha256','floorMemberSha256'},'I5_PHASE_GATEWAY_LINEAGE_CHANGED'
       assert lineage['kind']=='i5-floor-gateway-lineage-v2' and lineage['gatewayDigest']=='sha256:aa4d3ed8660026c619a5170ac6b51541b1fbbaa812e86d491e647c14bc76a31a' and lineage['currentPrerequisiteSha256']==s['currentPrerequisiteSha256'] and lineage['captureSha256']==s['currentPrerequisite']['capture']['sha256'],'I5_PHASE_GATEWAY_LINEAGE_CHANGED'
      else:
       spec=importlib.util.spec_from_file_location('i5_phase_captured262_identity',D/'captured262.py');profile=importlib.util.module_from_spec(spec);spec.loader.exec_module(profile)
       assert set(lineage)=={'kind','gatewayDigest','captured262BaselineIdentity','floorRequestSha256','floorProviderSha256','floorMemberSha256'},'I5_PHASE_GATEWAY_LINEAGE_CHANGED'
       assert lineage['kind']=='i5-floor-gateway-lineage-v1' and lineage['gatewayDigest']=='sha256:aa4d3ed8660026c619a5170ac6b51541b1fbbaa812e86d491e647c14bc76a31a' and lineage['captured262BaselineIdentity']==profile.baseline_identity(),'I5_PHASE_GATEWAY_LINEAGE_CHANGED'
      for key,pin in [('floorRequestSha256',packet['phase']['floorProvider']['request']),('floorProviderSha256',packet['phase']['floorProvider']['provider']),('floorMemberSha256',packet['phase']['originalFloor'])]:
       assert re.fullmatch('[a-f0-9]{64}',lineage[key]) and lineage[key]==pin['sha256'],'I5_PHASE_GATEWAY_LINEAGE_CHANGED'
     for i in (0,3,5,8,9):put(i,'I5_ROLLOUT_PHASE',s['phase'])
     put(5,'EXPECTED_LEDGER_DIGEST',floor)
     if s['phase']=='active':
      put(9,'EXPECTED_POST_LEDGER_DIGEST',active)
      observation=packet['phase']['observation'];data=observation['raw'].encode();assert sha(data)==observation['sha256']==s['observationSha256'];encoded=b64(data);chunks=[encoded[i:i+4000] for i in range(0,len(encoded),4000)];assert chunks and len(chunks)<=2000
      put(0,'I5_ACTIVE_OBSERVATION_PARTS',len(chunks));put(0,'I5_ACTIVE_OBSERVATION_SHA256',s['observationSha256'])
      for i,part in enumerate(chunks):put(0,'I5_ACTIVE_OBSERVATION_B64_'+str(i),part)
    # DRAIN-only observer wiring; the original FLOOR step remains byte-identical.
    if s.get('phase')=='drain':
     original_step5=get(5,'SCRIPT_B64');original_bytes=base64.b64decode(original_step5,validate=True)
     assert len(original_bytes)==608 and sha(original_bytes)=='479890a17835e3342b6abd9d3a8c92b99fe9a630d0e4587be80073ecb014ee73'
     assert re.fullmatch('[a-f0-9]{64}',s['floorMemberSha256'])
     member=s['floorMemberSource'];assert set(member)=={'uri','generation','sha256'} and member['sha256']==s['floorMemberSha256'] and re.fullmatch(r'gs://veyviz-staging-release-evidence/readiness/I1-compatible-sources/compatible-pair/[a-f0-9-]{36}/u1-proof-public/ledger-floor-closure\.json',member['uri']) and re.fullmatch('[1-9][0-9]*',member['generation'])
     for key,value in [('I5_FLOOR_MEMBER_URI',member['uri']),('I5_FLOOR_MEMBER_GENERATION',member['generation']),('I5_FLOOR_MEMBER_SHA256',member['sha256'])]:put(0,key,value)
     for i in (7,9):put(i,'I5_FLOOR_MEMBER_SHA256',s['floorMemberSha256'])
     for i in (5,9):bind(i,'I5_ALERTS_DRAIN','alerts-owner-barrier.cjs')
     bind(9,'I5_LEDGER_DRAIN','i5-owner-read-drain.cjs');bind(5,'I5_STEP5_DRAIN','original17-step5-drain.py')
     put(5,'I5_ORIGINAL_STEP5_B64',original_step5)
     put(5,'SCRIPT_B64',b64(drain_step5_wrapper().encode()))
    return r

if __name__ == '__main__':
    import sys
    if len(sys.argv) not in (5,6,7,8):
        raise SystemExit('usage: assemble-original17-ledger.py BASELINE.json SCOPE.json ORIGINAL_REQUEST.json OUTPUT.json [PHASE_INPUT.json [IMAGE_REQUEST_NATIVE.json]]')
    baseline = json.loads(pathlib.Path(sys.argv[1]).read_bytes())
    scope = pathlib.Path(sys.argv[2]).read_bytes()
    original = pathlib.Path(sys.argv[3]).read_bytes()
    output = pathlib.Path(sys.argv[4])
    with output.open('x', encoding='utf-8', newline='\n') as stream:
        json.dump(assemble(baseline, scope, original, pathlib.Path(sys.argv[5]).read_bytes() if len(sys.argv)>=6 and sys.argv[5]!='-' else None, json.loads(pathlib.Path(sys.argv[6]).read_bytes()) if len(sys.argv)>=7 else None, json.loads(pathlib.Path(sys.argv[7]).read_bytes()) if len(sys.argv)==8 else None), stream, indent=2)
        stream.write('\n')
