# Static envelope guard; executed only in the Cloud qualification with a generated candidate.
import base64,hashlib,json,pathlib,sys,re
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
changed={0:{'SCRIPT_B64','BASELINE_REVISION','BASELINE_VALUES_SHA256','BASELINE_MANIFEST_SHA256','BASELINE_HOOKS_SHA256','BASELINE_ANALYTICS_DIGEST','BASELINE_ALERTS_DIGEST','BASELINE_WEB_DIGEST','BASELINE_CHART_SHA256','LEDGER_NATIVE_VERIFY_B64','LEDGER_NATIVE_VERIFY_SHA256'},2:{'SCRIPT_B64','BASELINE_REVISION','BASELINE_CHART_SHAPE_SHA256','LEDGER_JOB_LEASE_ID','LEDGER_OVERLAY_B64','LEDGER_OVERLAY_SHA256','LEDGER_SCOPE_B64','LEDGER_SCOPE_SHA256','LEDGER_COMPARE_B64','LEDGER_COMPARE_SHA256','LEDGER_ADAPTER_B64','LEDGER_ADAPTER_SHA256','LEDGER_COMPARATOR_B64','LEDGER_COMPARATOR_SHA256','LEDGER_AUTHORITY_B64','LEDGER_AUTHORITY_SHA256','LEDGER_MIGRATION_B64_1','LEDGER_MIGRATION_B64_2','LEDGER_MIGRATION_SHA256','I1_JOB_SHA256','I1_RETAINED_INDEX_JOB_SHA256','DISABLE_PROOF_OVERLAY_SHA256','FOUR_PREFIX_READ_SHA256'},3:{'SCRIPT_B64','BASELINE_REVISION'},4:{'SCRIPT_B64','BASELINE_REVISION'},5:{'EXPECTED_REVISION','EXPECTED_ANALYTICS_DIGEST','EXPECTED_ALERTS_DIGEST','EXPECTED_ANALYTICS_SOURCE','EXPECTED_LEDGER_DIGEST','I5_OWNER_READ_B64','I5_OWNER_READ_SHA256'},6:{'SCRIPT_B64','BASELINE_REVISION'},7:{'BASELINE_REVISION','LEDGER_OVERLAY_SHA256','LEDGER_SCOPE_B64','LEDGER_SCOPE_SHA256','RUNTIME_VERIFY_B64_1','RUNTIME_VERIFY_B64_2','RUNTIME_VERIFY_SHA256','I5_OWNER_READ_SHA256','LEDGER_AUTHORITY_SHA256','DISABLE_PROOF_OVERLAY_SHA256'},8:{'SCRIPT_B64'},9:{'CHECKPOINT_PHASE_B64','EXPECTED_POST_ANALYTICS_DIGEST','EXPECTED_POST_ALERTS_DIGEST','EXPECTED_POST_LEDGER_DIGEST','I5_OWNER_READ_B64','I5_OWNER_READ_SHA256'},11:{'BASELINE_REVISION','LEDGER_OVERLAY_SHA256','LEDGER_SCOPE_B64','LEDGER_SCOPE_SHA256','RUNTIME_VERIFY_SHA256','I5_OWNER_READ_SHA256','LEDGER_AUTHORITY_SHA256','DISABLE_PROOF_OVERLAY_SHA256'},12:{'SCRIPT_B64','BASELINE_REVISION','I5_OWNER_READ_B64','I5_OWNER_READ_SHA256'},13:{'BASELINE_REVISION','LEDGER_OVERLAY_SHA256','LEDGER_SCOPE_B64','LEDGER_SCOPE_SHA256','RUNTIME_VERIFY_SHA256','I5_OWNER_READ_SHA256','LEDGER_AUTHORITY_SHA256','DISABLE_PROOF_OVERLAY_SHA256'}}
for i,(x,y) in enumerate(zip(a['steps'],b['steps'])):
 assert set(x)==set(y),(i,'step keys');assert all(x[k]==y[k] for k in x if k not in ('env','args')),(i,'wrapper metadata');assert x['args']==y['args'] if i!=16 else x['args'][0]==y['args'][0],(i,'I5_ARGS_CHANGED')
 old,new=e(x),e(y);allowed=changed.get(i,set())
 if i in (2,4,7,11,13):
  assert 'NODE_PATH' in new,(i,'I5_NODE_PATH_REQUIRED');assert new['NODE_PATH']=='/workspace/node_modules',(i,'I5_NODE_PATH_VALUE_CHANGED');allowed=allowed|{'NODE_PATH'}
 else:assert 'NODE_PATH' not in new,(i,'I5_NODE_PATH_UNEXPECTED_STEP')
 assert set(old)-allowed<=set(new),(i,'removed env');assert all(old[k]==new[k] for k in old.keys()-allowed),(i,'unchanged env modified');assert set(new)-set(old)<=allowed,(i,'unexpected env')
 assert len(new)==len(y.get('env',[]))
runtime=base64.b64decode(e(b['steps'][7])['RUNTIME_VERIFY_B64_1']+e(b['steps'][7])['RUNTIME_VERIFY_B64_2'],validate=True);sha=lambda x:hashlib.sha256(x).hexdigest()
for i in (7,11,13):assert e(b['steps'][i])['RUNTIME_VERIFY_SHA256']==sha(runtime),(i,'I5_RUNTIME_PAYLOAD_HASH_CHANGED')
for i in (5,9,12):
 v=e(b['steps'][i]);assert sha(base64.b64decode(v['I5_OWNER_READ_B64'],validate=True))==v['I5_OWNER_READ_SHA256'],(i,'I5_OWNER_PAYLOAD_HASH_CHANGED')
for i in (2,7,11,13):
 v=e(b['steps'][i]);assert sha(base64.b64decode(v['LEDGER_SCOPE_B64'],validate=True))==v['LEDGER_SCOPE_SHA256'],(i,'I5_SCOPE_PAYLOAD_HASH_CHANGED')
for token in (b'ledger-floor-closure',b'runtime-postcheck',b'checkpoint-proof',b'originals.sealed') : assert token in b['steps'][16]['args'][1].encode()
print('original17-envelope-and-consumed-payloads: PASS')
