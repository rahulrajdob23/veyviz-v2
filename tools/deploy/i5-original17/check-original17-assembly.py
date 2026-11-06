# Static envelope guard; executed only in the Cloud qualification with a generated candidate.
import base64,binascii,hashlib,json,pathlib,sys,re
assert len(sys.argv)==3
a=json.loads(pathlib.Path(sys.argv[1]).read_bytes()); b=json.loads(pathlib.Path(sys.argv[2]).read_bytes()); assert len(a['steps'])==len(b['steps'])==17
for k in ('source','serviceAccount','options','timeout','tags'): assert a[k]==b[k],k
old,new=a['substitutions'],b['substitutions'];assert set(old)==set(new) and all(old[k]==new[k] for k in old if k not in ('_I1_RESERVATION_NONCE','_I1_RESERVATION_URI')),'I5_SUBSTITUTIONS_CHANGED'
nonce=new['_I1_RESERVATION_NONCE'];assert re.fullmatch(r'[A-Za-z0-9_-]{24,128}',nonce) and new['_I1_RESERVATION_URI']=='gs://veyviz-staging-release-evidence/readiness/I1-backup-reservations/'+nonce+'.json'
def e(s):
 out={}
 for x in s.get('env',[]):
  k,v=x.split('=',1);assert k not in out,('I5_DUPLICATE_ENV',k);out[k]=v
 return out
changed={0:{'SCRIPT_B64','BASELINE_REVISION','BASELINE_VALUES_SHA256','BASELINE_MANIFEST_SHA256','BASELINE_HOOKS_SHA256','BASELINE_ANALYTICS_DIGEST','BASELINE_ALERTS_DIGEST','BASELINE_WEB_DIGEST','BASELINE_CHART_SHA256','LEDGER_NATIVE_VERIFY_B64','LEDGER_NATIVE_VERIFY_SHA256','I5_LEDGER_DRAIN_B64','I5_LEDGER_DRAIN_SHA256'},2:{'SCRIPT_B64','BASELINE_REVISION','BASELINE_CHART_SHAPE_SHA256','LEDGER_JOB_LEASE_ID','LEDGER_OVERLAY_B64','LEDGER_OVERLAY_SHA256','LEDGER_SCOPE_B64','LEDGER_SCOPE_SHA256','LEDGER_COMPARE_B64','LEDGER_COMPARE_SHA256','LEDGER_ADAPTER_B64','LEDGER_ADAPTER_SHA256','LEDGER_COMPARATOR_B64','LEDGER_COMPARATOR_SHA256','LEDGER_AUTHORITY_B64','LEDGER_AUTHORITY_SHA256','LEDGER_MIGRATION_B64_1','LEDGER_MIGRATION_B64_2','LEDGER_MIGRATION_SHA256','I1_JOB_SHA256','I1_RETAINED_INDEX_JOB_SHA256','DISABLE_PROOF_OVERLAY_SHA256','FOUR_PREFIX_READ_SHA256'},3:{'SCRIPT_B64','BASELINE_REVISION'},4:{'SCRIPT_B64','BASELINE_REVISION'},5:{'EXPECTED_REVISION','EXPECTED_ANALYTICS_DIGEST','EXPECTED_ALERTS_DIGEST','EXPECTED_ANALYTICS_SOURCE','EXPECTED_LEDGER_DIGEST','I5_OWNER_READ_B64','I5_OWNER_READ_SHA256'},6:{'SCRIPT_B64','BASELINE_REVISION'},7:{'BASELINE_REVISION','LEDGER_OVERLAY_SHA256','LEDGER_SCOPE_B64','LEDGER_SCOPE_SHA256','RUNTIME_VERIFY_B64_1','RUNTIME_VERIFY_B64_2','RUNTIME_VERIFY_SHA256','I5_OWNER_READ_SHA256','LEDGER_AUTHORITY_SHA256','DISABLE_PROOF_OVERLAY_SHA256'},8:{'SCRIPT_B64'},9:{'CHECKPOINT_PHASE_B64','EXPECTED_POST_ANALYTICS_DIGEST','EXPECTED_POST_ALERTS_DIGEST','EXPECTED_POST_LEDGER_DIGEST','I5_OWNER_READ_B64','I5_OWNER_READ_SHA256'},11:{'BASELINE_REVISION','LEDGER_OVERLAY_SHA256','LEDGER_SCOPE_B64','LEDGER_SCOPE_SHA256','RUNTIME_VERIFY_SHA256','I5_OWNER_READ_SHA256','LEDGER_AUTHORITY_SHA256','DISABLE_PROOF_OVERLAY_SHA256'},12:{'SCRIPT_B64','BASELINE_REVISION','I5_OWNER_READ_B64','I5_OWNER_READ_SHA256'},13:{'BASELINE_REVISION','LEDGER_OVERLAY_SHA256','LEDGER_SCOPE_B64','LEDGER_SCOPE_SHA256','RUNTIME_VERIFY_SHA256','I5_OWNER_READ_SHA256','LEDGER_AUTHORITY_SHA256','DISABLE_PROOF_OVERLAY_SHA256'}}
scope_env=e(b['steps'][2]); scope=json.loads(base64.b64decode(scope_env['LEDGER_SCOPE_B64'],validate=True)); successor='imageBinding' in scope
if successor:
 canonical=json.dumps(scope['imageBinding'],sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
 assert hashlib.sha256(canonical).hexdigest()==scope.get('imageBindingSha256')=='7c84ad49bb2eeb43ec37638d02699a32366eeb22a4677562d60d32a759af66eb','I5_IMAGE_BINDING_CHANGED'
 changed[0]|={'I5_SUCCESSOR_MODE','I5_SUCCESSOR_REQUEST_URI','I5_SUCCESSOR_REQUEST_GENERATION','I5_SUCCESSOR_REQUEST_SHA256'}
 changed[2]|={'I5_SUCCESSOR_VERIFIER_B64','I5_SUCCESSOR_VERIFIER_SHA256','I5_IMAGE_BINDING_HELPER_B64','I5_IMAGE_BINDING_HELPER_SHA256'}
else: assert 'imageBindingSha256' not in scope,'I5_IMAGE_LEGACY_BINDING_REFUSED'
for i,(x,y) in enumerate(zip(a['steps'],b['steps'])):
 assert set(x)==set(y),(i,'step keys');assert all(x[k]==y[k] for k in x if k not in ('env','args')),(i,'wrapper metadata');assert x['args']==y['args'] if i!=16 else x['args'][0]==y['args'][0],(i,'I5_ARGS_CHANGED')
 old,new=e(x),e(y);allowed=changed.get(i,set())
 if i in (2,4,7,11,13):
  assert 'NODE_PATH' in new,(i,'I5_NODE_PATH_REQUIRED');assert new['NODE_PATH']=='/workspace/node_modules',(i,'I5_NODE_PATH_VALUE_CHANGED');allowed=allowed|{'NODE_PATH'}
 else:assert 'NODE_PATH' not in new,(i,'I5_NODE_PATH_UNEXPECTED_STEP')
 assert set(old)-allowed<=set(new),(i,'removed env');assert all(old[k]==new[k] for k in old.keys()-allowed),(i,'unchanged env modified');assert set(new)-set(old)<=allowed,(i,'unexpected env')
 assert len(new)==len(y.get('env',[]))
if successor:
 z=e(b['steps'][0]); assert z['I5_SUCCESSOR_MODE']=='qualified_successor','I5_SUCCESSOR_MODE_CHANGED'
 assert z['I5_SUCCESSOR_REQUEST_URI']=='gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/a105c302-25d6-4ddc-bea8-191f598bc34b/image-build-request.original.json' and z['I5_SUCCESSOR_REQUEST_GENERATION']=='1793957825203113' and z['I5_SUCCESSOR_REQUEST_SHA256']==scope['imageBinding']['requestSha256'],'I5_SUCCESSOR_REQUEST_CHANGED'
 z=e(b['steps'][2])
 for key,name in [('I5_SUCCESSOR_VERIFIER','i5-successor-image-verifier.cjs'),('I5_IMAGE_BINDING_HELPER','i5-ledger-image-binding.cjs')]:
  payload=base64.b64decode(z[key+'_B64'],validate=True); assert hashlib.sha256(payload).hexdigest()==z[key+'_SHA256'] and payload==(pathlib.Path(__file__).parent/name).read_bytes(),'I5_SUCCESSOR_HELPER_CHANGED'
first=e(b['steps'][0])
assert {'I5_LEDGER_DRAIN_B64','I5_LEDGER_DRAIN_SHA256'}<=set(first),'I5_LEDGER_DRAIN_BINDING_REQUIRED'
try:
 drain=base64.b64decode(first['I5_LEDGER_DRAIN_B64'],validate=True)
except (ValueError,binascii.Error):
 raise AssertionError('I5_LEDGER_DRAIN_ENCODING_CHANGED') from None
assert base64.b64encode(drain).decode()==first['I5_LEDGER_DRAIN_B64'],'I5_LEDGER_DRAIN_ENCODING_CHANGED'
assert re.fullmatch('[a-f0-9]{64}',first['I5_LEDGER_DRAIN_SHA256']) and hashlib.sha256(drain).hexdigest()==first['I5_LEDGER_DRAIN_SHA256'],'I5_LEDGER_DRAIN_PAYLOAD_HASH_CHANGED'
assert drain==(pathlib.Path(__file__).parent/'i5-owner-read-drain.cjs').read_bytes(),'I5_LEDGER_DRAIN_SOURCE_CHANGED'
runtime=base64.b64decode(e(b['steps'][7])['RUNTIME_VERIFY_B64_1']+e(b['steps'][7])['RUNTIME_VERIFY_B64_2'],validate=True);sha=lambda x:hashlib.sha256(x).hexdigest()
for i in (7,11,13):assert e(b['steps'][i])['RUNTIME_VERIFY_SHA256']==sha(runtime),(i,'I5_RUNTIME_PAYLOAD_HASH_CHANGED')
for i in (5,9,12):
 v=e(b['steps'][i]);assert sha(base64.b64decode(v['I5_OWNER_READ_B64'],validate=True))==v['I5_OWNER_READ_SHA256'],(i,'I5_OWNER_PAYLOAD_HASH_CHANGED')
for i in (2,7,11,13):
 v=e(b['steps'][i]);assert sha(base64.b64decode(v['LEDGER_SCOPE_B64'],validate=True))==v['LEDGER_SCOPE_SHA256'],(i,'I5_SCOPE_PAYLOAD_HASH_CHANGED')
for token in (b'ledger-floor-closure',b'runtime-postcheck',b'checkpoint-proof',b'originals.sealed') : assert token in b['steps'][16]['args'][1].encode()
print('original17-envelope-and-consumed-payloads: PASS')
