"""Extend the original complete oracle with one closed, private complete262 fixture."""
import base64
import copy
import hashlib
import json
from pathlib import Path
import re


def build(admission, inputs, representative_factory):
    recipe=admission['recipe']
    representative=recipe.get('representative259')
    if type(representative) is not dict or set(representative)!={'baseline','scope','qualificationPlan','requestSha256'}:
        raise ValueError('I5_CAPTURED262_REPRESENTATIVE_REQUIRED')
    capsule=recipe.get('captured262')
    if type(capsule) is not dict or set(capsule)!={'privateMembers'}:
        raise ValueError('I5_CAPTURED262_PRIVATE_INPUT_REQUIRED')
    obj=capsule['privateMembers']
    if (type(obj) is not dict or set(obj)!={'uri','generation','sha256','bytes'} or
        not re.fullmatch(r'gs://veyviz-staging_cloudbuild/source/i5-original17-complete262/[a-f0-9]{64}\.json',obj.get('uri','')) or
        not re.fullmatch(r'[1-9][0-9]*',obj.get('generation','')) or
        not re.fullmatch(r'[a-f0-9]{64}',obj.get('sha256','')) or
        type(obj.get('bytes')) is not int or not 0<obj['bytes']<=32<<20):
        raise ValueError('I5_CAPTURED262_PRIVATE_OBJECT_PIN_REQUIRED')
    if not obj['uri'].endswith('/'+obj['sha256']+'.json'):
        raise ValueError('I5_CAPTURED262_PRIVATE_OBJECT_NAME_CHANGED')
    def read(pin):
        if type(pin) is not dict or set(pin)!={'path','sha256'}:raise ValueError('I5_CAPTURED262_LOCAL_PIN_REQUIRED')
        p=Path(pin['path'])
        if p.is_symlink() or not p.is_file() or p.stat().st_size>4<<20:raise ValueError('I5_CAPTURED262_LOCAL_FILE_REQUIRED')
        raw=p.read_bytes()
        if hashlib.sha256(raw).hexdigest()!=pin['sha256']:raise ValueError('I5_CAPTURED262_LOCAL_BYTES_CHANGED')
        return raw
    baseline_raw,scope_raw,plan_raw=[read(recipe[k]) for k in ('baseline','scope','qualificationPlan')]
    plan=json.loads(plan_raw)
    if plan.get('kind')!='i5-original17-captured262-floor-plan-v1' or plan.get('baselineRevision')!=262 or plan.get('requestSha256')!=inputs['sha256']:
        raise ValueError('I5_CAPTURED262_PLAN_REQUIRED')
    legacy=copy.deepcopy(admission)
    legacy['recipe'].pop('representative259');legacy['recipe'].pop('captured262')
    legacy['recipe'].update({k:representative[k] for k in ('baseline','scope','qualificationPlan')})
    legacy_inputs=dict(inputs);legacy_inputs['sha256']=representative['requestSha256']
    request=representative_factory(legacy,legacy_inputs)
    node='node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8'
    sdk='gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0'
    volume=[{'name':'veyviz-private','path':'/run/veyviz-private'}]
    fetch=r'''set +e
printf 1 >/workspace/results/complete262-fetch.status
printf 1 >/workspace/results/complete262.status
printf 1 >/workspace/results/complete262-private-cleanup.status
(set -euo pipefail; umask 077
stage=PRIVATE_DIRECTORY
trap 'rc=$$?; printf "{\"kind\":\"i5-complete262-fetch-stage-v1\",\"stage\":\"%s\",\"status\":%s}\n" "$$stage" "$$rc" >/workspace/results/complete262-fetch-stage.json' EXIT
base=/run/veyviz-private/i5-complete262-fixture
test ! -e "$$base"; mkdir "$$base"; printf '%s' "$BUILD_ID" >"$$base/owner.marker"
stage=PRIVATE_OBJECT_FETCH
gcloud storage cp '@PRIVATE_URI@#@PRIVATE_GENERATION@' "$$base/members.private.json" --project=veyviz-staging --quiet
stage=PRIVATE_OBJECT_BYTES
test "$$(wc -c <"$$base/members.private.json")" = '@PRIVATE_BYTES@'
printf '%s  %s\n' '@PRIVATE_SHA@' "$$base/members.private.json" | sha256sum --check --strict
stage=SEALED_CAPTURE_FETCH
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/i5-complete-original17-source-capture/73f4f0e4-3df6-42b2-ac11-6a9b512974db/u1-proof-public/originals.sealed.json#1793806133994126' "$$base/sealed.json" --project=veyviz-staging --quiet
stage=SEALED_CAPTURE_METADATA
gcloud storage objects describe 'gs://veyviz-staging-release-evidence/release-evidence/i5-complete-original17-source-capture/73f4f0e4-3df6-42b2-ac11-6a9b512974db/u1-proof-public/originals.sealed.json#1793806133994126' --project=veyviz-staging --format=json >"$$base/object-metadata.json"
stage=CAPTURE_PROVIDER
gcloud builds describe 73f4f0e4-3df6-42b2-ac11-6a9b512974db --project=veyviz-staging --region=asia-south1 --format=json >"$$base/capture-provider.json"
stage=GATEWAY_INSTALL_PROVIDER
gcloud builds describe 92b44362-1a85-484d-b524-3853be863922 --project=veyviz-staging --region=global --format=json >"$$base/gateway-provider.json"
stage=GATEWAY_IMAGE_PROVIDER
gcloud builds describe bd95a982-5467-4861-bbf0-63504d98546a --project=veyviz-staging --region=asia-south1 --format=json >"$$base/gateway-image-provider.actual.json"
stage=GATEWAY_RUNTIME_PROOF
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/gateway-image-update/92b44362-1a85-484d-b524-3853be863922/gateway-image-update-private/runtime-proof.json#1793800963082965' "$$base/gateway-proof.json" --project=veyviz-staging --quiet
stage=COMPLETE
) >/dev/null 2>&1
printf '%s' "$$?" >/workspace/results/complete262-fetch.status
exit 0'''
    for old,new in [('@PRIVATE_URI@',obj['uri']),('@PRIVATE_GENERATION@',obj['generation']),
                    ('@PRIVATE_SHA@',obj['sha256']),('@PRIVATE_BYTES@',str(obj['bytes']))]:fetch=fetch.replace(old,new)
    env=['BUILD_ID=${BUILD_ID}','I5_ACTUAL_REQUEST_SHA='+inputs['sha256']]
    if admission.get('imageBinding') is not None:env.append('I5_SELECTED_MODE=qualified_successor')
    for key,raw in [('BASELINE',baseline_raw),('SCOPE',scope_raw),('PLAN',plan_raw)]:
        encoded=base64.b64encode(raw).decode()
        if len(('I5_ACTUAL_'+key+'_B64='+encoded).encode())>10000:
            raise ValueError('I5_CAPTURED262_CONTROL_INPUT_TOO_LARGE')
        env+=['I5_ACTUAL_'+key+'_B64='+encoded,'I5_ACTUAL_'+key+'_SHA='+hashlib.sha256(raw).hexdigest()]
    run=r'''set +e
(set -euo pipefail; umask 077
test "$$(cat /workspace/results/complete262-fetch.status)" = 0
printf '%s' PYTHON_PREFLIGHT >/workspace/results/complete262-progress.stage
command -v python3 >/dev/null
printf '%s' PRIVATE_INPUT_PREPARATION >/workspace/results/complete262-progress.stage
node tools/deploy/i5-original17/prepare-captured262-cloud-inputs.cjs
printf '%s' CANONICAL_DERIVATION_AND_REAL_REQUEST_CASES >/workspace/results/complete262-progress.stage
python3 - >/run/veyviz-private/i5-complete262-fixture/cases.private.log 2>&1 <<'PY'
import json,pathlib,runpy,sys,traceback
root=pathlib.Path('/workspace').resolve()
owned={'tools/deploy/mobile-csa-bridge-control.py'}|{'tools/deploy/i5-original17/'+x for x in ['captured262-qualification.test.py','captured262.py','capture-material.py','assemble-original17-ledger.py','qualification.py']}
try:
    runpy.run_path('tools/deploy/i5-original17/captured262-qualification.test.py',run_name='__main__')
except BaseException as error:
    if isinstance(error,SystemExit) and error.code in (None,0):raise
    frames=[]
    for frame in traceback.extract_tb(error.__traceback__):
        try:relative=str(pathlib.Path(frame.filename).resolve().relative_to(root)).replace('\\','/')
        except ValueError:continue
        if relative in owned:frames.append({'sourceFile':relative,'line':frame.lineno})
    classes={'AssertionError','ValueError','TypeError','KeyError','FileNotFoundError','ImportError','ModuleNotFoundError','SystemExit'}
    pathlib.Path('/workspace/results/complete262-executor-diagnostic.json').write_text(json.dumps({'kind':'i5-complete262-executor-failure-v1','stage':'PYTHON_EXECUTOR','exceptionClass':type(error).__name__ if type(error).__name__ in classes else 'UNKNOWN','ownedFrames':frames[-8:]}))
    raise
PY
printf '%s' CASES_COMPLETE >/workspace/results/complete262-progress.stage
) >/dev/null 2>&1
printf '%s' "$$?" >/workspace/results/complete262.status
exit 0'''
    cleanup=r'''const fs=require('fs'),path=require('path');
const base='/run/veyviz-private/i5-complete262-fixture',id=process.env.BUILD_ID;
if(!/^[a-f0-9-]{36}$/.test(id||''))process.exit(1);
if(fs.existsSync(base)){if(fs.lstatSync(base).isSymbolicLink()||fs.readFileSync(base+'/owner.marker','utf8')!==id)process.exit(1);fs.rmSync(base,{recursive:true});}
if(fs.existsSync(base))process.exit(1);
const owned=new RegExp('^(capture-|capture-proof-|nativechart-|nativechart-baseline-)'+id+'-complete262-step2-[a-f0-9]{32}$');
if(fs.readdirSync('/run/veyviz-private').some(name=>owned.test(name)))process.exit(1);
const scripts='/workspace/u1-private',ownedScript=new RegExp('^'+id+'-complete262-step2-[a-f0-9]{32}$');
if(fs.existsSync(scripts)&&fs.readdirSync(scripts).some(name=>ownedScript.test(name)))process.exit(1);
fs.writeFileSync('/workspace/results/complete262-private-cleanup.status','0');'''
    anchor=next(i for i,s in enumerate(request['steps']) if s['id']=='cleanup')
    request['steps'][anchor:anchor]=[
        {'id':'fetch-authentic-private-complete262','name':sdk,'entrypoint':'bash','args':['-c',fetch],'env':['BUILD_ID=${BUILD_ID}'],'waitFor':['original-wrapper-execution'],'volumes':volume},
        {'id':'complete262-native-derivation-and-request-validation','name':node,'entrypoint':'bash','args':['-c',run],'env':env,'volumes':volume},
        {'id':'complete262-remove-private-inputs','name':node,'entrypoint':'node','args':['-e',cleanup.replace('$','$$')],'env':['BUILD_ID=${BUILD_ID}'],'volumes':volume}]
    request['steps'][anchor+3]['waitFor']=['complete262-remove-private-inputs']
    anchor=next(i for i,s in enumerate(request['steps']) if s['id']=='retain-originals')
    proof_env=['BUILD_ID=${BUILD_ID}','I5_ACTUAL_REQUEST_SHA='+inputs['sha256'],
               'I5_ACTUAL_PLAN_SHA='+recipe['qualificationPlan']['sha256'],
               'I5_ACTUAL_BASELINE_SHA='+recipe['baseline']['sha256'],'I5_ACTUAL_SCOPE_SHA='+recipe['scope']['sha256'],
               'I5_EXECUTOR_REVISION='+inputs['sourceRevision'],'I5_EXECUTOR_TREE='+recipe['executorTree'],
               'I5_REPRESENTATIVE_PLAN_SHA='+representative['qualificationPlan']['sha256'],
               'I5_REPRESENTATIVE_REQUEST_SHA='+representative['requestSha256']]
    if admission.get('imageBinding') is not None:proof_env.append('I5_SELECTED_MODE=qualified_successor')
    join='set +e; printf 1 >/workspace/results/complete262-proof.status; (set -e; test "$$(cat /workspace/results/source-proof.status)" = 0; python3 tools/deploy/i5-original17/captured262-proof.py) >/dev/null 2>&1; printf %s "$$?" >/workspace/results/complete262-proof.status; exit 0'
    request['steps'].insert(anchor,{'id':'join-complete262-and-original-oracle','name':node,'entrypoint':'bash','args':['-c',join],'env':proof_env,'volumes':volume})
    request['steps'][-1]['args']=['-ceu',request['steps'][-1]['args'][-1]+'; for stage in complete262-fetch complete262 complete262-private-cleanup complete262-proof; do test "$$(cat /workspace/results/$$stage.status)" = 0; done; test -s /workspace/results/complete262-floor-profile.json']
    return request
