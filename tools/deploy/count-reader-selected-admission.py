"""Closed admission for the five selected Count reader stages; no submission or effects."""
import datetime as dt
import hashlib
import json
import re
from pathlib import Path

BUILDER='gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae'
REPOSITORY='projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'
SERVICE_ACCOUNT='projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com'
STAGES=('probe','install','admit','revoke','finalize')
REQUIRED=('tools/deploy/count-reader-selected-runtime.cjs','tools/deploy/count-reader-selected-runtime.test.cjs','tools/deploy/count-reader-continuity.cjs','tools/deploy/count-reader-continuity.test.cjs','tools/deploy/count-reader-installed-probe.cjs','tools/deploy/count-reader-installed-probe.test.cjs','tools/deploy/central-source-cutover.cjs','tools/deploy/central-connected-runtime.cjs','tools/deploy/central-connected-profile.cjs','tools/deploy/reports-image-update.cjs','tools/deploy/cloud-runtime/install-toolchain.sh','tools/deploy/cloud-runtime/seal-runtime-originals.mjs','tools/deploy/count-reader-selected-admission.py','tools/deploy/count-reader-selected-admission.test.py','tools/deploy/count-reader-selected-bridge.test.py')
SCRIPT='''set -euo pipefail
umask 077
test -d .git
root=/run/veyviz-private/capture-count-reader-selected
test ! -e "$root" && test ! -L "$root"
test ! -e /workspace/retention-public.pem && test ! -L /workspace/retention-public.pem
cleanup(){ rc=$?; trap - EXIT; if test -e "$root" || test -L "$root"; then test -d "$root" && test ! -L "$root" && rm -r -- "$root" && test ! -e "$root" || rc=1; fi; rm -f -- /workspace/retention-public.pem || rc=1; exit "$rc"; }
trap cleanup EXIT
bash tools/deploy/cloud-runtime/install-toolchain.sh
export PATH="/tools/bin:/tools:$PATH"
gcloud storage cat "${D4_RETENTION_KEY_URI}#${D4_RETENTION_KEY_GENERATION}" --project=veyviz-staging --quiet > /workspace/retention-public.pem
printf '%s  %s\\n' "$D4_RETENTION_KEY_SHA256" /workspace/retention-public.pem | sha256sum --check --strict >/dev/null
/tools/bin/node tools/deploy/count-reader-selected-runtime.cjs "$D4_SELECTED_STAGE"
'''
QUALIFY_SCRIPT='''set -uo pipefail
umask 077
root=/run/veyviz-private/capture-d4-selected-qualification
test ! -e "$root" && test ! -L "$root" || exit 1
test ! -e /workspace/retention-public.pem && test ! -L /workspace/retention-public.pem || exit 1
mkdir -m 700 "$root" || exit 1
cleanup(){ rc=$?; trap - EXIT; test -d "$root" && test ! -L "$root" && rm -r -- "$root" && test ! -e "$root" || rc=1; rm -f -- /workspace/retention-public.pem || rc=1; exit "$rc"; }
trap cleanup EXIT
mkdir -m 700 "$root/toolchain" || exit 1
bash tools/deploy/cloud-runtime/install-toolchain.sh > "$root/toolchain/output.log" 2>&1 || exit 1
printf '0\\n' > "$root/toolchain/status" || exit 1
export PATH="/tools/bin:/tools:$PATH"
gcloud storage cat "${D4_RETENTION_KEY_URI}#${D4_RETENTION_KEY_GENERATION}" --project=veyviz-staging --quiet > /workspace/retention-public.pem || exit 1
printf '%s  %s\\n' "$D4_RETENTION_KEY_SHA256" /workspace/retention-public.pem | sha256sum --check --strict >/dev/null || exit 1
seal(){
  stage=$1
  /tools/bin/node -e 'const f=require("fs");f.writeFileSync(process.argv[1],JSON.stringify({roots:[process.argv[2]],publicKey:{path:"/workspace/retention-public.pem",sha256:process.env.D4_RETENTION_KEY_SHA256},buildId:process.env.BUILD_ID,attempt:"stg133-20261010-"+process.env.BUILD_ID}),{flag:"wx",mode:384})' "$root/$stage.request.json" "$root/$stage" || return 1
  /tools/bin/node tools/deploy/cloud-runtime/seal-runtime-originals.mjs "$root/$stage.request.json" "$root/$stage.sealed.json" >/dev/null || return 1
  gcloud storage cp --if-generation-match=0 "$root/$stage.sealed.json" "gs://veyviz-staging-release-evidence/release-evidence/d4-reader-qualification/$BUILD_ID/$stage.sealed.json" --project=veyviz-staging --quiet || return 1
}
seal toolchain || exit 1
mkdir -m 700 "$root/node" || exit 1
/tools/bin/node --test --test-reporter=tap tools/deploy/count-reader-continuity.test.cjs tools/deploy/count-reader-selected-runtime.test.cjs tools/deploy/count-reader-installed-probe.test.cjs > "$root/node/output.log" 2>&1
node_rc=$?
if ! grep -Eq '^# tests [1-9][0-9]*$' "$root/node/output.log" || ! grep -Fx '# skipped 0' "$root/node/output.log" >/dev/null; then node_rc=1; fi
printf '%s\\n' "$node_rc" > "$root/node/status" || exit 1
seal node || exit 1
test "$node_rc" = 0 || exit 1
mkdir -m 700 "$root/python" || exit 1
python3 tools/deploy/count-reader-selected-admission.test.py > "$root/python/output.log" 2>&1
python_rc=$?
python3 tools/deploy/count-reader-selected-bridge.test.py > "$root/python/bridge-output.log" 2>&1
bridge_rc=$?
if test "$bridge_rc" != 0 || ! grep -Fx 'OK' "$root/python/output.log" >/dev/null || ! grep -Fx 'OK' "$root/python/bridge-output.log" >/dev/null; then python_rc=1; fi
printf '%s\\n' "$python_rc" > "$root/python/status" || exit 1
seal python || exit 1
test "$python_rc" = 0
'''

def need(ok,code):
    if not ok: raise ValueError(code)
def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
def hashstr(value,n=64): return isinstance(value,str) and re.fullmatch('[a-f0-9]{%d}'%n,value) is not None
def exact(value,keys,code): need(type(value) is dict and set(value)==set(keys),code)
def parse(raw):
    def pairs(items):
        out={}
        for k,v in items:
            need(k not in out,'D4_DUPLICATE_JSON');out[k]=v
        return out
    return json.loads(raw,object_pairs_hook=pairs)
def date(value):
    need(isinstance(value,str),'D4_TIME_REQUIRED');v=dt.datetime.fromisoformat(value.replace('Z','+00:00'));need(v.tzinfo is not None,'D4_TIME_REQUIRED');return v.astimezone(dt.timezone.utc)
def private_ref(value):
    exact(value,['uri','generation','sha256'],'D4_PRIVATE_REF_FIELDS')
    need(isinstance(value['uri'],str) and re.fullmatch(r'gs://veyviz-staging-release-evidence/release-evidence/[A-Za-z0-9._/-]+',value['uri']) is not None and '..' not in value['uri'] and isinstance(value['generation'],str) and re.fullmatch('[1-9][0-9]*',value['generation']) is not None and hashstr(value['sha256']),'D4_PRIVATE_REF_INVALID')
def storage(run,gcloud,ref):
    private_ref(ref);raw=run([gcloud,'storage','cat',ref['uri']+'#'+ref['generation'],'--project=veyviz-staging','--quiet']);need(sha(raw)==ref['sha256'],'D4_PRIVATE_REF_CHANGED');return raw

def qualification_step(key,provider_id=None):
    return {'id':'selected-source-qualification','name':BUILDER,'entrypoint':'bash','args':['-c',QUALIFY_SCRIPT if provider_id else QUALIFY_SCRIPT.replace('$','$$')],'timeout':'2400s','env':['BUILD_ID='+provider_id if provider_id else 'BUILD_ID=$BUILD_ID','D4_RETENTION_KEY_URI='+key['uri'],'D4_RETENTION_KEY_GENERATION='+key['generation'],'D4_RETENTION_KEY_SHA256='+key['sha256']]}
def effect_step(stage,private,key):
    need(stage in STAGES,'D4_STAGE_REFUSED')
    return {'id':'count-reader-selected-'+stage,'name':BUILDER,'entrypoint':'bash','args':['-c',SCRIPT.replace('$','$$')],'timeout':'4800s','env':['BUILD_ID=$BUILD_ID','PROJECT_ID=veyviz-staging','D4_SELECTED_STAGE='+stage,'D4_SELECTED_INPUT_URI='+private['uri'],'D4_SELECTED_INPUT_GENERATION='+private['generation'],'D4_SELECTED_INPUT_SHA256='+private['sha256'],'D4_RETENTION_KEY_URI='+key['uri'],'D4_RETENTION_KEY_GENERATION='+key['generation'],'D4_RETENTION_KEY_SHA256='+key['sha256']]}

def validate_selected(inputs,admission,repo,now,run,GCLOUD,WRAPPER,DISPATCHER,CONTROL):
    fields='kind effectType project region canonicalEntryPoint cloudRequest executorSourceRevision expectedOperatorAccount rootReviewed runtimeEffectsAuthorized wrapperSha256 dispatcherSha256 controlSha256 issuedAt startNotAfter completeNotAfter source buildServiceAccount soleHelmEffectOwner noParallelBootstrapOrManualWriter noAutomaticRetry providerEffectsAuthorized phoneEffectsAuthorized sendAuthorized selected'.split();exact(admission,fields,'D4_ADMISSION_FIELDS')
    need(admission['kind']=='qualified-d4-reader-successor-v1' and admission['effectType']=='d4-reader-selected-only' and admission['project']=='veyviz-staging' and admission['region']=='asia-south1' and admission['canonicalEntryPoint']==WRAPPER,'D4_TARGET_REFUSED')
    need(all(admission[k] is True for k in ('rootReviewed','runtimeEffectsAuthorized','soleHelmEffectOwner','noParallelBootstrapOrManualWriter','noAutomaticRetry')) and all(admission[k] is False for k in ('providerEffectsAuthorized','phoneEffectsAuthorized','sendAuthorized')),'D4_EFFECT_SCOPE_REFUSED')
    need(admission['cloudRequest']=={k:inputs[k] for k in ('uri','generation','sha256')} and admission['executorSourceRevision']==inputs['sourceRevision'] and hashstr(inputs['sourceRevision'],40) and admission['expectedOperatorAccount']==inputs['caller'],'D4_SOURCE_OR_CALLER_CHANGED');private_ref(admission['cloudRequest'])
    for field,path in (('wrapperSha256',WRAPPER),('dispatcherSha256',DISPATCHER),('controlSha256',CONTROL)):
        p=repo/path;need(p.is_file() and not p.is_symlink() and hashstr(admission[field]) and sha(p.read_bytes())==admission[field] and p.read_bytes()==run(['git','-C',str(repo),'show',inputs['sourceRevision']+':'+path]),'D4_CONTROL_CHANGED')
    issued,start,end=map(date,(admission['issuedAt'],admission['startNotAfter'],admission['completeNotAfter']));need(issued<=now<start<end and end-issued<=dt.timedelta(minutes=120) and end-now>=dt.timedelta(seconds=4290) and start<=end-dt.timedelta(seconds=4290),'D4_LEASE_REFUSED')
    selected=admission['selected'];exact(selected,['stage','privateInput','retentionKey','qualification','sourceTree'],'D4_SELECTED_FIELDS');need(selected['stage'] in STAGES and hashstr(selected['sourceTree'],40),'D4_SELECTED_IDENTITY')
    for ref in (selected['privateInput'],selected['retentionKey']): private_ref(ref)
    need(selected['retentionKey']['uri']=='gs://veyviz-staging-release-evidence/release-evidence/stg133-20261010-r01/cloud-inputs/b4c1bc8a-b065-4d10-9a69-59683d59777f/assets/160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c.bin' and selected['retentionKey']['sha256']=='160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c','D4_RETENTION_KEY_REFUSED');storage(run,GCLOUD,selected['retentionKey'])
    private=parse(storage(run,GCLOUD,selected['privateInput']));need(private.get('kind')=='d4-reader-successor-v1' and private.get('stage')==selected['stage'] and private.get('source')=={'revision':inputs['sourceRevision'],'tree':selected['sourceTree']} and private.get('retentionPublicKeySha256')==selected['retentionKey']['sha256'],'D4_PRIVATE_INPUT_CHANGED')
    keys=['kind','stage','source','lease','members','runnerContracts','runnerContractHash','retentionPublicKeySha256','probeRecipeHash'];keys+=[] if selected['stage']=='probe' else ['cohort','continuity','permit','priorAdmission'];exact(private,keys,'D4_PRIVATE_INPUT_FIELDS');need(type(private['runnerContracts']) is dict and sha(canonical(private['runnerContracts']))==private['runnerContractHash'] and hashstr(private['probeRecipeHash']),'D4_RUNNER_CONTRACT_CHANGED')
    if selected['stage']!='probe':
        permit=private['permit'];continuity=private['continuity'];cohort=private['cohort'];need(type(permit) is dict and type(continuity) is dict and type(cohort) is dict,'D4_PRIVATE_OPERATION_INVALID')
        admitted=permit.get('admission') if permit.get('action')=='admit' else private['priorAdmission'];need(type(admitted) is dict and admitted.get('mode')=='controlled_detection_rows_v1' and continuity.get('version')==2 and continuity.get('cohortId')==cohort.get('cohortId') and continuity.get('permitId')==permit.get('permitId') and permit.get('action') in ('admit','revoke'),'D4_PRIVATE_CONTROLLED_SCOPE_REQUIRED')
        scope=admitted.get('capabilityQualification');ids=scope.get('registryIds') if type(scope) is dict else None;need(type(scope) is dict and scope.get('tenantId')==admitted.get('tenantId') and type(ids) is list and 1<=len(ids)<=2 and all(isinstance(x,str) and x and x==x.strip() for x in ids) and ids==sorted(set(ids)),'D4_PRIVATE_CAMERA_SCOPE_REQUIRED')
        pre=continuity.get('predecessor');post=continuity.get('successor');need(type(pre) is dict and type(post) is dict and type(pre.get('helmRevision')) is int and type(post.get('helmRevision')) is int and type(cohort.get('helmRevision')) is int and pre['helmRevision']>=cohort['helmRevision'] and post['helmRevision']==pre['helmRevision']+1 and pre.get('sourceRevision')==cohort.get('sourceRevision')==post.get('sourceRevision'),'D4_PRIVATE_SUCCESSOR_INVALID')
        expires=permit.get('expiresAt');need(type(expires) is int and 0<expires<=int(end.timestamp()*1000) and (selected['stage']=='finalize' or expires>int(now.timestamp()*1000)),'D4_PRIVATE_PERMIT_EXPIRED')
        need((selected['stage']!='admit' or permit['action']=='admit') and (selected['stage']!='revoke' or permit['action']=='revoke'),'D4_PRIVATE_ACTION_CHANGED')
    lease=private.get('lease');need(type(lease) is dict and lease.get('owner')=='Root' and lease.get('exclusive') is True and isinstance(lease.get('leaseId'),str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:-]{7,199}',lease['leaseId']) and date(lease.get('expiresAt'))==end,'D4_PRIVATE_LEASE_CHANGED')
    source={'connectedRepository':{'repository':REPOSITORY,'revision':inputs['sourceRevision']}};need(admission['source']==source,'D4_CONNECTED_SOURCE_REQUIRED');need(admission['buildServiceAccount']==SERVICE_ACCOUNT,'D4_SERVICE_ACCOUNT_REFUSED')
    need(run(['git','-C',str(repo),'rev-parse','HEAD']).decode().strip()==inputs['sourceRevision'] and run(['git','-C',str(repo),'rev-parse','HEAD^{tree}']).decode().strip()==selected['sourceTree'],'D4_GIT_SOURCE_CHANGED')
    for name in REQUIRED:
        p=repo/name;need(p.is_file() and not p.is_symlink() and p.read_bytes()==run(['git','-C',str(repo),'show',inputs['sourceRevision']+':'+name]),'D4_COMMITTED_FILE_CHANGED')
    q=selected['qualification'];exact(q,['providerId','region','providerSha256'],'D4_QUALIFICATION_FIELDS');need(re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',q['providerId']) and q['region']=='asia-south1' and hashstr(q['providerSha256']),'D4_QUALIFICATION_IDENTITY')
    raw=run([GCLOUD,'builds','describe',q['providerId'],'--project=veyviz-staging','--region=asia-south1','--format=json']);need(sha(raw)==q['providerSha256'],'D4_QUALIFICATION_HASH_CHANGED');provider=parse(raw)
    need(provider.get('id')==q['providerId'] and provider.get('projectId')=='veyviz-staging' and provider.get('status')=='SUCCESS' and provider.get('source')==source,'D4_QUALIFICATION_UNVERIFIED')
    opts=provider.get('options');need(provider.get('serviceAccount')==SERVICE_ACCOUNT and type(opts) is dict and set(opts)<= {'logging','pool','workerRelease','automapSubstitutions'} and opts.get('logging')=='CLOUD_LOGGING_ONLY' and opts.get('pool',{})=={} and opts.get('workerRelease','legacy')=='legacy' and opts.get('automapSubstitutions',False) is False and provider.get('substitutions',{})=={} and not any(k in provider for k in ('synthetic','syntheticMerged','merged','mergedFrom','mergedFromBuilds','reconstructed','reconstructedReceipt')) and not any(provider.get(k) for k in ('images','secrets','availableSecrets')),'D4_QUALIFICATION_SCOPE_CHANGED')
    steps=provider.get('steps');need(type(steps) is list and len(steps)==1 and steps[0].get('status')=='SUCCESS' and {k:v for k,v in steps[0].items() if k not in ('status','timing','pullTiming','exitCode')}==qualification_step(selected['retentionKey'],q['providerId']) and steps[0].get('exitCode',0)==0,'D4_QUALIFICATION_STEPS_CHANGED')
    validate_selected_request(parse(storage(run,GCLOUD,admission['cloudRequest'])),admission)
    return {'stage':selected['stage'],'privateInput':selected['privateInput']}

def validate_selected_request(request,admission):
    selected=admission['selected'];expected={'source':admission['source'],'serviceAccount':admission['buildServiceAccount'],'timeout':'4800s','steps':[effect_step(selected['stage'],selected['privateInput'],selected['retentionKey'])], 'options':{'logging':'CLOUD_LOGGING_ONLY'}}
    need(request==expected,'D4_REQUEST_RECIPE_CHANGED');return True
