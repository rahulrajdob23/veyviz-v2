# Deterministic closed original-17 request derivation. No API calls.
import base64,hashlib,json,pathlib,re
D=pathlib.Path(__file__).parent
def assemble(c, scope, base, image_request=None):
    if not __debug__:
        raise ValueError('I5_ORIGINAL17_OPTIMIZED_INTERPRETER_REFUSED')
    s=json.loads(scope)
    selected=s.get("imageBinding")
    floor="sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee"
    if selected is not None:
        assert isinstance(selected,dict)
        canonical=json.dumps(selected,sort_keys=True,separators=(",",":"),ensure_ascii=False).encode()
        assert hashlib.sha256(canonical).hexdigest()==s.get("imageBindingSha256")=="b5f7ddef14caf2e6d56c8676df28035df29867b3feb81984f9e6a39539390bb7"
        assert selected.get("kind")=="i5-ledger-image-binding-v1" and selected.get("variant")=="qualified_successor"
        floor=selected["floorDigest"]
    else:
        assert "imageBindingSha256" not in s
    required={"baselineRevision","valuesSha256","manifestSha256","hooksSha256","chartSha256","chartShapeSha256","analyticsDigest","alertsDigest","webDigest","analyticsSource","ledgerJobLeaseId","reservationNonce","reservationUri"}
    assert set(c)==required and c["baselineRevision"]>257
    assert s["baselineRevision"]==c["baselineRevision"] and s["regularJobNoHooks"] is True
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
     assert image_request=={"uri":"gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/81b98614-aaf1-4731-9bed-0a7258509404/image-build-request.original.json","generation":"1793943678780244","sha256":selected["requestSha256"]}
     put(0,"I5_SUCCESSOR_MODE","qualified_successor")
     put(0,"I5_SUCCESSOR_REQUEST_URI",image_request["uri"]);put(0,"I5_SUCCESSOR_REQUEST_GENERATION",image_request["generation"]);put(0,"I5_SUCCESSOR_REQUEST_SHA256",image_request["sha256"])
     bind(2,"I5_SUCCESSOR_VERIFIER","i5-successor-image-verifier.cjs");bind(2,"I5_IMAGE_BINDING_HELPER","i5-ledger-image-binding.cjs")
    else:
     assert image_request is None
    for i in (0,2,3,4,6,8,12):put(i,"SCRIPT_B64",b64((D/(f"original17-step{i}-ledger."+("mjs" if i in (2,4) else "sh"))).read_bytes()))
    put(9,"CHECKPOINT_PHASE_B64",b64((D/"original17-step9-ledger.py").read_bytes()))
    steps[16]["args"][1]=(D/"original17-step16-ledger.cjs").read_text().rstrip()
    for i in (0,2,3,4,6,7,11,12,13):put(i,"BASELINE_REVISION",c["baselineRevision"])
    for k,v in {"BASELINE_VALUES_SHA256":c["valuesSha256"],"BASELINE_MANIFEST_SHA256":c["manifestSha256"],"BASELINE_HOOKS_SHA256":c["hooksSha256"],"BASELINE_ANALYTICS_DIGEST":c["analyticsDigest"],"BASELINE_ALERTS_DIGEST":c["alertsDigest"],"BASELINE_WEB_DIGEST":c["webDigest"],"BASELINE_CHART_SHA256":c["chartSha256"]}.items():put(0,k,v)
    bind(0,"LEDGER_NATIVE_VERIFY","original17-verify-ledger-native.py")
    put(2,"BASELINE_CHART_SHAPE_SHA256",c["chartShapeSha256"]);put(2,"LEDGER_JOB_LEASE_ID",c["ledgerJobLeaseId"])
    overlay=json.dumps({"images":{"operations-ledger-service":{"digest":floor}}},separators=(",",":")).encode()
    put(2,"LEDGER_OVERLAY_B64",b64(overlay))
    for i in (2,7,11,13):put(i,"LEDGER_OVERLAY_SHA256",sha(overlay));put(i,"LEDGER_SCOPE_B64",b64(scope));put(i,"LEDGER_SCOPE_SHA256",sha(scope))
    for key,name in [("LEDGER_COMPARE","ledger-compare.cjs"),("LEDGER_ADAPTER","ledger-original17-adapter.cjs"),("LEDGER_COMPARATOR","original17-ledger-comparator.cjs"),("LEDGER_AUTHORITY","ledger-index-authority.json")]:bind(2,key,name)
    x=(D/"ledger-migration.cjs").read_bytes(); z=b64(x);n=(len(z)//8)*4;put(2,"LEDGER_MIGRATION_B64_1",z[:n]);put(2,"LEDGER_MIGRATION_B64_2",z[n:]);put(2,"LEDGER_MIGRATION_SHA256",sha(x))
    for key in ("I1_JOB","I1_RETAINED_INDEX_JOB","DISABLE_PROOF_OVERLAY","FOUR_PREFIX_READ"):
     raw=base64.b64decode(get(2,key+"_B64"),validate=True);put(2,key+"_SHA256",sha(raw))
    for i in (5,9,12):bind(i,"I5_OWNER_READ","i5-owner-read-floor.cjs")
    for k,v in {"EXPECTED_REVISION":c["baselineRevision"],"EXPECTED_ANALYTICS_DIGEST":c["analyticsDigest"],"EXPECTED_ALERTS_DIGEST":c["alertsDigest"],"EXPECTED_ANALYTICS_SOURCE":c["analyticsSource"],"EXPECTED_LEDGER_DIGEST":"sha256:36c2abb483b283d5c0cf82d2c50139572ec48ba0eca76878229242ac2bee8794"}.items():put(5,k,v)
    for k,v in {"EXPECTED_POST_ANALYTICS_DIGEST":c["analyticsDigest"],"EXPECTED_POST_ALERTS_DIGEST":c["alertsDigest"],"EXPECTED_POST_LEDGER_DIGEST":floor}.items():put(9,k,v)
    runtime=(D/"original17-runtime-ledger.mjs").read_bytes();v=b64(runtime);n=(len(v)//8)*4;put(7,"RUNTIME_VERIFY_B64_1",v[:n]);put(7,"RUNTIME_VERIFY_B64_2",v[n:])
    for i in (7,11,13):
     put(i,"RUNTIME_VERIFY_SHA256",sha(runtime));put(i,"I5_OWNER_READ_SHA256",sha((D/"i5-owner-read-floor.cjs").read_bytes()));put(i,"LEDGER_AUTHORITY_SHA256",sha((D/"ledger-index-authority.json").read_bytes()));put(i,"DISABLE_PROOF_OVERLAY_SHA256",get(2,"DISABLE_PROOF_OVERLAY_SHA256"))
    # The caller must supply a scope already derived from the actual chart and lease; verify exact binding.
    assert s["pairOverlaySha256"]==sha(overlay) and s["ledgerAuthoritySha256"]==get(2,"LEDGER_AUTHORITY_SHA256") and s["i5OwnerReadSha256"]==get(7,"I5_OWNER_READ_SHA256")
    assert s["disableProofOverlaySha256"]==get(2,"DISABLE_PROOF_OVERLAY_SHA256")
    return r

if __name__ == '__main__':
    import sys
    if len(sys.argv) not in (5,6):
        raise SystemExit('usage: assemble-original17-ledger.py BASELINE.json SCOPE.json ORIGINAL_REQUEST.json OUTPUT.json [IMAGE_REQUEST_NATIVE.json]')
    baseline = json.loads(pathlib.Path(sys.argv[1]).read_bytes())
    scope = pathlib.Path(sys.argv[2]).read_bytes()
    original = pathlib.Path(sys.argv[3]).read_bytes()
    output = pathlib.Path(sys.argv[4])
    image_request = json.loads(pathlib.Path(sys.argv[5]).read_bytes()) if len(sys.argv)==6 else None
    with output.open('x', encoding='utf-8', newline='\n') as stream:
        json.dump(assemble(baseline, scope, original, image_request), stream, indent=2)
        stream.write('\n')
