"""Closed preflight for one effects-off central release; never submits or mutates."""

import datetime as dt

import hashlib

import io

import tarfile
import zlib

import json

import re

from pathlib import Path



KINDS=('iam','indexes','recovery')

MEMBER_FIELDS=set('providerId region providerResourceName providerSha256 readbackUri readbackGeneration readbackSha256 sourceRevision stepScriptSha256'.split())

STEP_FIELDS=('id','name','entrypoint','args','env','waitFor','timeout','volumes')

IMAGE_STEP_IDS=['verify-release-provenance', 'admit-source', 'build-component-image', 'inspect-image', 'retain-safe-image-proof']

BUILD_ACCOUNT='projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com'

GATES={'I4_CONFIGURED_PATH_QUALIFIED':False,'I3_HEALTH_PATH_QUALIFIED':False,'I3_LEDGER_PATH_QUALIFIED':False,'RESPONSE_POLICY_STAFF_DISPATCH_ENABLED':False,'D4_COUNT_PATH_QUALIFIED':False,'I3_PREDICATE_PATH_QUALIFIED':False,'I3_VISIT_PATH_QUALIFIED':False,'OPERATIONS_VISIT_POLICY_LINK_QUALIFIED':False,'OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED':False,'OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED':False,'OPERATIONS_MANUAL_VISITS_ENABLED':False}



def need(ok,code):

    if not ok: raise ValueError(code)

def sha(raw): return hashlib.sha256(raw).hexdigest()

def canonical(value): return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()

def ishash(value,n=64): return isinstance(value,str) and re.fullmatch('[a-f0-9]{%d}'%n,value) is not None

def exact(value,keys,code): need(type(value) is dict and set(value)==set(keys),code)

def parse(raw):

    def pairs(items):

        out={}

        for k,v in items:

            need(k not in out,'CENTRAL_DUPLICATE_JSON_KEY');out[k]=v

        return out

    return json.loads(raw,object_pairs_hook=pairs)

def read(binding):

    exact(binding,['path','sha256'],'CENTRAL_INPUT_BINDING_FIELDS');p=Path(binding['path']);need(ishash(binding['sha256']) and p.is_file() and not p.is_symlink() and p.stat().st_size<=64<<20,'CENTRAL_INPUT_REFUSED');raw=p.read_bytes();need(sha(raw)==binding['sha256'],'CENTRAL_INPUT_HASH_CHANGED');return raw

def date(value):

    need(isinstance(value,str),'CENTRAL_DATE_REQUIRED');x=dt.datetime.fromisoformat(value.replace('Z','+00:00'));need(x.tzinfo is not None,'CENTRAL_DATE_UTC_REQUIRED');return x.astimezone(dt.timezone.utc)

def valid_ref(value):return isinstance(value,str) and 0<len(value)<=200 and value==value.strip() and not any(ord(c)<32 or ord(c)==127 for c in value)

def resolve_template(value,executor,application,member_input=None,provider_id=None):

    if isinstance(value,str):

        need('$APPLICATION_SOURCE' not in value,'CENTRAL_RUNNER_TOKEN_REFUSED')

        if value=='BUILD_ID=$BUILD_ID' and provider_id is not None:
            need(re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',provider_id) is not None,'CENTRAL_PROVIDER_IDENTITY');value='BUILD_ID='+provider_id
        value=value.replace('$EXECUTOR_SOURCE',executor)
        for token,key in [('$INPUT_URI','uri'),('$INPUT_GENERATION','generation'),('$INPUT_SHA256','sha256')]:
            if token in value:
                need(type(member_input) is dict and isinstance(member_input.get(key),str),'CENTRAL_INPUT_TOKEN_REFUSED');value=value.replace(token,member_input[key])
        return value

    if isinstance(value,list):return [resolve_template(x,executor,application,member_input,provider_id) for x in value]

    if type(value) is dict:return {k:resolve_template(v,executor,application,member_input,provider_id) for k,v in value.items()}

    return value



def provider_global_options(options):
    need(type(options) is dict,'CENTRAL_PROVIDER_GLOBAL_ENV_REFUSED')
    for key in ('env','secretEnv'):
        need(key not in options or (type(options[key]) is list and len(options[key])==0),'CENTRAL_PROVIDER_GLOBAL_ENV_REFUSED')
    need('automapSubstitutions' not in options or options['automapSubstitutions'] is False,'CENTRAL_PROVIDER_GLOBAL_ENV_REFUSED')


def verify_recipe(role,contract,steps,source_revision,region,executor,application,member_input=None,provider_options=None,provider_id=None):
    provider_global_options({} if provider_options is None else provider_options)

    exact(contract,['sourceRevision','region','stepIds','steps'],'CENTRAL_RUNNER_ROLE_FIELDS');resolved=resolve_template(contract,executor,application,member_input,provider_id);need(resolved['sourceRevision']==source_revision and resolved['region']==region and type(resolved['stepIds']) is list and len(resolved['stepIds'])>0 and len(set(resolved['stepIds']))==len(resolved['stepIds']),'CENTRAL_RUNNER_BINDING_CHANGED');need(type(steps) is list and [x.get('id') for x in steps]==resolved['stepIds'],'CENTRAL_RUNNER_STEP_IDS_CHANGED');need(all(type(x) is dict and set(x)<=set(STEP_FIELDS)|{'status','timing','pullTiming','exitCode'} for x in steps),'CENTRAL_RUNNER_STEP_FIELDS');scripts=[{k:x[k] for k in STEP_FIELDS if k in x} for x in steps];need(all(type(x) is dict and set(x)<=set(STEP_FIELDS) for x in resolved['steps']),'CENTRAL_RUNNER_TEMPLATE_FIELDS');need(scripts==resolved['steps'],'CENTRAL_RUNNER_SCRIPT_CHANGED');return sha(canonical(scripts))



def provider(id,region,expected_sha,source_revision,contract,executor,application,run,gcloud,member_input=None):

    raw=run([gcloud,'builds','describe',id,'--project=veyviz-staging','--region='+region,'--format=json']);need(sha(raw)==expected_sha,'CENTRAL_PROVIDER_BYTES_CHANGED');actual=parse(raw);need(actual.get('serviceAccount')==BUILD_ACCOUNT,'CENTRAL_PROVIDER_ACCOUNT_CHANGED');need(actual.get('id')==id and actual.get('projectId')=='veyviz-staging' and actual.get('status')=='SUCCESS' and not any(k in actual for k in ('synthetic','syntheticMerged','merged','mergedFrom','mergedFromBuilds','reconstructed','reconstructedReceipt')) and actual.get('source',{}).get('connectedRepository',{}).get('repository')=='projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2' and actual.get('source',{}).get('connectedRepository',{}).get('revision')==source_revision,'CENTRAL_PROVIDER_NOT_QUALIFIED');provider_global_options(actual.get('options',{}));steps=actual.get('steps');need(type(steps) is list and all(x.get('status')=='SUCCESS' and not x.get('allowFailure') and not x.get('allowExitCodes') and x.get('exitCode',0)==0 for x in steps),'CENTRAL_PROVIDER_STEPS_FAILED');return actual,verify_recipe('provider',contract,steps,source_revision,region,executor,application,member_input,actual.get('options',{}),id)



def normalize_index(index):
    need('background' not in index or index['background'] is True,'CENTRAL_INDEX_BACKGROUND_REFUSED')
    return {k:v for k,v in index.items() if k not in ('v','ns','background')}


def verify_image(service,image,role,executor,application,run,gcloud,directory):
    exact(image,['fromDigest','toDigest','imageSourceRevision','qualifiedBuildId','qualifiedBuildSha256','qualifiedStepIds','qualifiedImageServices'],'CENTRAL_IMAGE_FIELDS')
    need(ishash(image['imageSourceRevision'],40) and ishash(image['qualifiedBuildSha256']) and re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',image['qualifiedBuildId']) is not None,'CENTRAL_IMAGE_PROVIDER_REQUIRED')
    need(re.fullmatch(r'sha256:[a-f0-9]{64}',image['fromDigest']) and re.fullmatch(r'sha256:[a-f0-9]{64}',image['toDigest']) and image['fromDigest']!=image['toDigest'] and image['qualifiedImageServices']==[service] and image['qualifiedStepIds']==IMAGE_STEP_IDS,'CENTRAL_IMAGE_BINDING_CHANGED')
    resolved=resolve_template(role,executor,application)
    inspection=[step for step in resolved['steps'] if step.get('id')=='inspect-image']
    ids=[value.removeprefix('BUILD_ID=') for step in inspection for value in step.get('env',[]) if value.startswith('BUILD_ID=')]
    need(len(inspection)==1 and ids==[image['qualifiedBuildId']],'CENTRAL_IMAGE_PROVIDER_CHANGED')
    actual,_=provider(image['qualifiedBuildId'],resolved['region'],image['qualifiedBuildSha256'],image['imageSourceRevision'],role,executor,application,run,gcloud)
    need(resolved['stepIds']==image['qualifiedStepIds'] and parse((directory/('qualified-build.'+service+'.original.json')).read_bytes())==actual,'CENTRAL_IMAGE_STEPS_CHANGED')
    repository='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/'+service
    images=actual.get('results',{}).get('images',[])
    need(actual.get('options',{}).get('requestedVerifyOption')=='VERIFIED','CENTRAL_IMAGE_VERIFIED_BUILD_REQUIRED')
    need(type(images) is list and len(images)==1 and images[0].get('name','').split(':')[0]==repository and images[0].get('digest')==image['toDigest'],'CENTRAL_IMAGE_RESULT_CHANGED')
    return actual


def verify_provider(role,member,contract,executor,application,run,gcloud,directory):

    exact(member,MEMBER_FIELDS|{'input'},'CENTRAL_MEMBER_FIELDS');need(re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',member['providerId']) is not None and member['region'] in ('global','asia-south1'),'CENTRAL_PROVIDER_IDENTITY');need(member['providerResourceName']==f"projects/veyviz-staging/locations/{member['region']}/builds/{member['providerId']}",'CENTRAL_PROVIDER_RESOURCE_CHANGED');need(ishash(member['providerSha256']) and ishash(member['readbackSha256']) and ishash(member['stepScriptSha256']) and ishash(member['sourceRevision'],40),'CENTRAL_PROVIDER_HASH_REQUIRED');need(re.fullmatch(r'gs://veyviz-staging-release-evidence/release-evidence/[A-Za-z0-9._/-]+',member['readbackUri']) is not None and '..' not in member['readbackUri'] and re.fullmatch(r'[1-9][0-9]*',member['readbackGeneration']) is not None,'CENTRAL_READBACK_IDENTITY');

    member_input=member.get('input')
    if role in ('iam','indexes','recovery'):
        exact(member_input,['uri','generation','sha256','operationSha256','policySha256','baselineSha256','baselineRevision','leaseSha256'],'CENTRAL_INPUT_FIELDS');need(re.fullmatch(r'gs://veyviz-staging-release-evidence/release-evidence/[A-Za-z0-9._/-]+',member_input['uri']) is not None and '..' not in member_input['uri'] and re.fullmatch(r'[1-9][0-9]*',member_input['generation']) is not None and type(member_input['baselineRevision']) is int and all(ishash(member_input[k]) for k in ('sha256','operationSha256','policySha256','baselineSha256','leaseSha256')),'CENTRAL_INPUT_IDENTITY')
    local=(directory/('central-'+role+'-provider.original.json')).read_bytes();need(sha(local)==member['providerSha256'],'CENTRAL_PROVIDER_ORIGINAL_CHANGED');actual,scripts=provider(member['providerId'],member['region'],member['providerSha256'],member['sourceRevision'],contract,executor,application,run,gcloud,member_input);need(parse(local)==actual and scripts==member['stepScriptSha256'],'CENTRAL_MEMBER_SCRIPT_HASH_CHANGED');data=run([gcloud,'storage','cat',member['readbackUri']+'#'+member['readbackGeneration'],'--project=veyviz-staging']);need(sha(data)==member['readbackSha256'] and (directory/('central-'+role+'-readback.original.json')).read_bytes()==data,'CENTRAL_READBACK_HASH_CHANGED');body=parse(data);need(body.get('providerId')==member['providerId'] and body.get('sourceRevision')==member['sourceRevision'] and body.get('complete') is True and body.get('productAcceptance') is False,'CENTRAL_READBACK_PROVIDER_CHANGED');return body





def validate_window(admission,now):
    issued,start,end=map(date,[admission['issuedAt'],admission['startNotAfter'],admission['completeNotAfter']]);need(issued<=now<start<end and issued<=start and start<=end-dt.timedelta(seconds=4290) and end-issued<=dt.timedelta(minutes=120) and end-now>=dt.timedelta(seconds=4290),'CENTRAL_LEASE_REFUSED')


def verify_input_readback(binding,r,policy,policy_sha,lease):
    c={'policySha256':policy_sha}
    need(binding['leaseSha256']==sha(canonical(lease)) and binding['policySha256']==c['policySha256'] and binding['baselineRevision']==policy['baseline']['revision'] and binding['baselineSha256']==sha(canonical(policy['baseline'])) and r.get('inputClosureSha256')==binding['sha256'] and r.get('operationSha256')==binding['operationSha256'] and r.get('policySha256')==binding['policySha256'] and r.get('source')==policy['applicationSource'] and r.get('baseline')==policy['baseline'] and r.get('baselineSha256')==binding['baselineSha256'] and r.get('leaseSha256')==binding['leaseSha256'],'CENTRAL_READBACK_INPUT_BINDING_CHANGED')


def runtime_git_metadata(repo,revision,tree,run):
    need(ishash(revision,40) and ishash(tree,40),'CENTRAL_RUNTIME_GIT_REQUIRED')
    need(run(['git','-C',str(repo),'rev-parse',revision+'^{tree}']).decode().strip()==tree,'CENTRAL_APPLICATION_TREE_CHANGED')
    result={'.git/HEAD':(revision+'\n').encode(),
            '.git/config':b'[core]\n\trepositoryformatversion = 0\n\tfilemode = false\n\tbare = false\n\tlogallrefupdates = false\n',
            '.git/refs/.keep':b''}
    for kind,identity in [('commit',revision),('tree',tree)]:
        body=run(['git','-C',str(repo),'cat-file',kind,identity])
        raw=kind.encode()+b' '+str(len(body)).encode()+b'\0'+body
        need(hashlib.sha1(raw).hexdigest()==identity,'CENTRAL_RUNTIME_GIT_OBJECT_CHANGED')
        result['.git/objects/'+identity[:2]+'/'+identity[2:]]=zlib.compress(raw)
    return result


def verify_runtime_git(members,directory,repo,revision,tree,run):
    expected=runtime_git_metadata(repo,revision,tree,run)
    need({name for name in members if name.startswith('.git/')}==set(expected),'CENTRAL_RUNTIME_GIT_MEMBERS_CHANGED')
    for name,body in expected.items():
        need(members[name]['sha256']==sha(body) and members[name]['bytes']==len(body) and (directory/name).read_bytes()==body,'CENTRAL_RUNTIME_GIT_CHANGED')


def verify_archive(archive, members):

    # The manifest covers every regular archive member, including executable inputs.

    seen=set(); files=set(); total=0

    with tarfile.open(fileobj=io.BytesIO(archive),mode='r:*') as tf:

        for entry in tf:

            name=entry.name.removeprefix('./').rstrip('/')

            need(name and not name.startswith('/') and all(x not in ('','.','..') for x in name.split('/')) and name not in seen,'CENTRAL_ARCHIVE_PATH_REFUSED')

            seen.add(name);need(entry.isfile() or entry.isdir(),'CENTRAL_ARCHIVE_SPECIAL_MEMBER_REFUSED')

            if entry.isfile():

                need(name in members,'CENTRAL_ARCHIVE_UNDECLARED_MEMBER');files.add(name);row=members[name];total+=entry.size

                need(entry.size==row['bytes'] and entry.size<=64<<20 and total<=512<<20,'CENTRAL_ARCHIVE_MEMBER_SIZE_CHANGED')

                payload=tf.extractfile(entry);need(payload is not None and sha(payload.read())==row['sha256'],'CENTRAL_ARCHIVE_MEMBER_CHANGED')

    need(set(members)==files,'CENTRAL_ARCHIVE_MEMBER_MISSING')



def validate_central(inputs,admission,repo,now,run,gcloud,wrapper,dispatcher,control):

    fields='kind effectType project region canonicalEntryPoint cloudRequest executorSourceRevision expectedOperatorAccount rootReviewed runtimeEffectsAuthorized wrapperSha256 dispatcherSha256 controlSha256 issuedAt startNotAfter completeNotAfter source sourceArchiveSha256 buildServiceAccount soleHelmEffectOwner noParallelBootstrapOrManualWriter noAutomaticRetry providerEffectsAuthorized phoneEffectsAuthorized sendAuthorized centralUpdate'.split();exact(admission,fields,'CENTRAL_SUBMISSION_FIELDS')

    need(admission['kind']=='central-connected-cloud-submission-v1' and admission['effectType']=='central-connected-release-only' and admission['project']=='veyviz-staging' and admission['region']=='global' and admission['canonicalEntryPoint']==wrapper,'CENTRAL_TARGET_REFUSED');need(all(admission[k] is True for k in ['rootReviewed','runtimeEffectsAuthorized','soleHelmEffectOwner','noParallelBootstrapOrManualWriter','noAutomaticRetry']) and all(admission[k] is False for k in ['providerEffectsAuthorized','phoneEffectsAuthorized','sendAuthorized']),'CENTRAL_EFFECT_SCOPE_REFUSED')

    need(admission['cloudRequest']=={k:inputs[k] for k in ['uri','generation','sha256']} and re.fullmatch(r'gs://veyviz-staging-release-evidence/[A-Za-z0-9._/-]+',inputs['uri']) and re.fullmatch(r'[1-9][0-9]*',inputs['generation']) and ishash(inputs['sha256']),'CENTRAL_REQUEST_PIN_REFUSED');need(ishash(admission['executorSourceRevision'],40) and admission['executorSourceRevision']==inputs['sourceRevision'] and admission['expectedOperatorAccount']==inputs['caller'],'CENTRAL_SOURCE_CALLER_CHANGED')

    need(run(['git','-C',str(repo),'rev-parse','HEAD']).decode().strip()==admission['executorSourceRevision'],'CENTRAL_EXECUTOR_HEAD_CHANGED')

    for k,path in [('wrapperSha256',wrapper),('dispatcherSha256',dispatcher),('controlSha256',control)]:need(ishash(admission[k]) and sha((repo/path).read_bytes())==admission[k],'CENTRAL_CONTROL_BYTES_CHANGED')

    validate_window(admission,now)

    source=admission['source'];need(type(source) is dict and set(source)=={'storageSource'} and type(source['storageSource']) is dict and source['storageSource'].get('bucket')=='veyviz-staging_cloudbuild' and str(source['storageSource'].get('object','')).startswith('source/') and re.fullmatch('[0-9]+',str(source['storageSource'].get('generation',''))) and ishash(admission['sourceArchiveSha256']),'CENTRAL_SOURCE_ARCHIVE_REQUIRED');need(admission['buildServiceAccount']==BUILD_ACCOUNT,'CENTRAL_SERVICE_ACCOUNT_REFUSED')

    u=admission['centralUpdate'];exact(u,['runtimeInput','policy','prerequisites','sourcePermit','recoveryPlan','runnerContract','sourceManifest'],'CENTRAL_UPDATE_FIELDS');fixed={'runtimeInput':'operator-label-image-update.REQUIRED.json','policy':'central-connected-policy.original.json','prerequisites':'central-prerequisites.original.json','sourcePermit':'central-source-permit.original.json','recoveryPlan':'central-recovery-plan.original.json'};need(all(Path(u[k]['path']).name==v for k,v in fixed.items()),'CENTRAL_FIXED_INPUT_NAMES_REQUIRED');runtime=parse(read(u['runtimeInput']));policy=parse(read(u['policy']));proof=parse(read(u['prerequisites']));permit=parse(read(u['sourcePermit']));recovery=parse(read(u['recoveryPlan']));runner_raw=read(u['runnerContract']);runner=parse(runner_raw);manifest=parse(read(u['sourceManifest']))

    directory=Path(u['runtimeInput']['path']).resolve().parent

    c=runtime.get('central');exact(c,['policySha256','prerequisitesSha256','sourcePermitSha256','recoveryPlanSha256','runnerContractSha256','prerequisiteMembers','recoveryQualification'],'CENTRAL_BINDING_FIELDS');need(sha(canonical(policy))==c['policySha256'] and all(u[k]['sha256']==c[field] for k,field in [('prerequisites','prerequisitesSha256'),('sourcePermit','sourcePermitSha256'),('recoveryPlan','recoveryPlanSha256'),('runnerContract','runnerContractSha256')]),'CENTRAL_INPUT_HASH_JOIN_CHANGED')

    need((repo/'tools/deploy/central-prerequisite-runners.json').is_file() and (repo/'tools/deploy/central-prerequisite-runners.json').read_bytes()==runner_raw,'CENTRAL_COMMITTED_RUNNER_REQUIRED');exact(runner,['kind','sourceRevision','roles'],'CENTRAL_RUNNER_FIELDS');need(runner['kind']=='central-prerequisite-runner-contract-v1' and runner['sourceRevision']=='$EXECUTOR_SOURCE','CENTRAL_RUNNER_SOURCE_CHANGED');services=['alerts-service','analytics-service','topology-service','api-gateway','web','redis-publisher-lifecycle-service','device-identity-service','signaling','tenancy-service','iam-service'];exact(runner['roles'],[*KINDS,'qualification','release',*['image:'+x for x in services]],'CENTRAL_RUNNER_ROLES');executor=admission['executorSourceRevision'];application=policy['applicationSource']['revision'];need(executor==application,'CENTRAL_APPLICATION_SOURCE_CHANGED')

    need(runtime.get('kind')=='central-connected-update-v1' and runtime.get('baselineRevision')==policy.get('baseline',{}).get('revision')  and runtime.get('providerEffectsAuthorized') is False and runtime.get('sendAuthorized') is False and runtime.get('lease',{}).get('issuedAt')==admission['issuedAt'] and runtime.get('expiresAt')==admission['completeNotAfter'],'CENTRAL_RUNTIME_BINDING_CHANGED')

    fields='kind baselineRevision images slots controllerUids baseline lease expiresAt providerEffectsAuthorized sendAuthorized qualification retention central'.split();exact(runtime,fields,'CENTRAL_RUNTIME_FIELDS');need(type(runtime['images']) is dict and set(runtime['images'])==set(services) and runtime['images']==policy['images'],'CENTRAL_IMAGE_INVENTORY_CHANGED');need(runtime['baseline']=={k:v for k,v in policy['baseline'].items() if k!='revision'} and type(runtime['controllerUids']) is dict and len(runtime['controllerUids'])==36,'CENTRAL_BASELINE_INVENTORY_CHANGED')

    slots=[{'part':'manifest','kind':'Deployment','name':name,'container':name,'service':service} for service in services for name in (['api-gateway-core','api-gateway-alerts'] if service=='api-gateway' else [service])];need(runtime['slots']==slots,'CENTRAL_EXACT_SLOTS_CHANGED');exact(runtime['lease'],['owner','leaseId','exclusive','issuedAt','expiresAt'],'CENTRAL_LEASE_FIELDS');need(runtime['lease']['owner']=='Root' and runtime['lease']['exclusive'] is True and runtime['lease']['expiresAt']==runtime['expiresAt'] and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:-]{7,199}',runtime['lease']['leaseId']) is not None,'CENTRAL_LEASE_CHANGED')

    exact(runtime['retention'],['publicKeySha256'],'CENTRAL_RETENTION_FIELDS');need(ishash(runtime['retention']['publicKeySha256']) and sha((directory/'retention-public.pem').read_bytes())==runtime['retention']['publicKeySha256'],'CENTRAL_RETENTION_HASH_REQUIRED');q=runtime['qualification'];exact(q,['buildId','sha256','sourceRevision','stepIds'],'CENTRAL_QUALIFICATION_FIELDS');need(q['sourceRevision']==executor and ishash(q['sha256']) and re.fullmatch(r'[a-f0-9-]{36}',q['buildId']) is not None,'CENTRAL_QUALIFICATION_IDENTITY');qr=resolve_template(runner['roles']['qualification'],executor,application);qactual,_=provider(q['buildId'],qr['region'],q['sha256'],q['sourceRevision'],runner['roles']['qualification'],executor,application,run,gcloud);need(q['stepIds']==qr['stepIds'] and parse((directory/'operator-checks.original.json').read_bytes())==qactual,'CENTRAL_QUALIFICATION_STEPS_CHANGED')

    for service in services:

        verify_image(service,runtime['images'][service],runner['roles']['image:'+service],executor,application,run,gcloud,directory)

    exact(permit,['version','tenantId','prepareId','permitId','sourceRevision','baselineRevision','expiresAt'],'CENTRAL_PERMIT_FIELDS');need(permit['version']==1 and valid_ref(permit['tenantId']) and valid_ref(permit['prepareId']) and re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',permit['permitId']) and permit['sourceRevision']==policy['applicationSource']['revision'] and permit['baselineRevision']==runtime['baselineRevision'] and type(permit['expiresAt']) is int and int(now.timestamp()*1000)<permit['expiresAt']<=int(end.timestamp()*1000),'CENTRAL_PERMIT_BINDING_CHANGED')

    need(recovery.get('kind')=='central-connected-compatible-floor-v1' and recovery.get('applicationSource')==policy['applicationSource'] and recovery.get('images')==policy['images'] and recovery.get('floorFlags')==list(GATES) and recovery.get('sourceMarkerCompatible') is True and recovery.get('originalBaselineRollback') is False and type(recovery.get('minimumRecoveryReserveMs')) is int and recovery['minimumRecoveryReserveMs']>=4290000,'CENTRAL_RECOVERY_PLAN_REFUSED')

    repair=recovery.get('repair');exact(repair,['maxAttempts','timeoutMinutes','postproofReserveMs','retentionReserveMs'],'CENTRAL_REPAIR_FIELDS');need(repair['maxAttempts']==1 and repair['timeoutMinutes']==15 and repair['postproofReserveMs']>=300000 and repair['retentionReserveMs']>=180000 and ishash(recovery.get('chartSha256')) and ishash(recovery.get('valuesSha256')),'CENTRAL_REPAIR_ALLOWANCE_REFUSED')

    exact(proof,['kind','iam','indexes'],'CENTRAL_PROOF_FIELDS');need(proof['kind']=='central-connected-prerequisites-v1','CENTRAL_PROOF_KIND');exact(c['prerequisiteMembers'],['iam','indexes'],'CENTRAL_PREREQUISITE_MEMBERS')

    for role in ('iam','indexes'):

        m=c['prerequisiteMembers'][role];r=verify_provider(role,m,runner['roles'][role],executor,application,run,gcloud,directory);intent=policy['prerequisites']['iamAdditions' if role=='iam' else 'indexes'];need(r.get('kind')=='central-connected-'+role+'-readback-v1' and r.get('intent')==intent,'CENTRAL_READBACK_INTENT_CHANGED')
        verify_input_readback(m['input'],r,policy,c['policySha256'],runtime['lease'])

        if role=='iam':

            rows=r.get('bindings');need(type(rows) is list and len(rows)==len(intent),'CENTRAL_IAM_COUNT_CHANGED')

            for wanted in intent:

                found=[v for v in rows if v.get('secret')==wanted['secret'] and v.get('workload')==wanted['workload']];need(len(found)==1 and found[0].get('role')=='roles/secretmanager.secretAccessor' and found[0].get('condition') is None and valid_ref(found[0].get('member')),'CENTRAL_IAM_BINDING_CHANGED')

        else:

            rows=r.get('rows');need(r.get('automaticIndexDeletes')==0 and valid_ref(r.get('jobUid')) and type(rows) is list and len(rows)==len(intent),'CENTRAL_INDEX_COUNT_CHANGED')

            for wanted in intent:

                found=[v for v in rows if v.get('collection')==wanted['collection'] and v.get('index',{}).get('name')==wanted['name']];need(len(found)==1,'CENTRAL_INDEX_ID_CHANGED');index=normalize_index(found[0]['index']);need(list(index.get('key',{}).items())==[tuple(x) for x in wanted['key']] and index=={'name':wanted['name'],'key':dict(wanted['key']),**wanted['options']},'CENTRAL_INDEX_SPEC_CHANGED')

        p=proof[role];exact(p,['intent','passed','runtimeAcceptance','providerId','providerSha256','readbackSha256'],'CENTRAL_PROOF_MEMBER_FIELDS');need(p.get('passed') is True and p.get('runtimeAcceptance') is False and p.get('intent')==intent and p.get('providerId')==m['providerId'] and p.get('providerSha256')==m['providerSha256'] and p.get('readbackSha256')==m['readbackSha256'],'CENTRAL_PROOF_PROVIDER_JOIN_CHANGED')

    rr=verify_provider('recovery',c['recoveryQualification'],runner['roles']['recovery'],executor,application,run,gcloud,directory);verify_input_readback(c['recoveryQualification']['input'],rr,policy,c['policySha256'],runtime['lease']);need(rr.get('kind')=='central-connected-compatible-floor-preflight-v1' and rr.get('plan')==recovery and rr.get('qualification')==runtime['qualification'] and rr.get('preinstallation') is True and rr.get('focusedChecksPassed') is True and rr.get('effectsOffConfigurationChecked') is True and rr.get('repairProtocolChecked') is True and not any(k in rr for k in ('healthy','recovered','runtimeVerified','healthyCompatibleFloor')),'CENTRAL_RECOVERY_READBACK_CHANGED')

    exact(manifest,['kind','source','sourceArchiveSha256','members','requestStepSha256'],'CENTRAL_MANIFEST_FIELDS');need(manifest['kind']=='central-connected-live-source-v1' and manifest['source']==source and manifest['sourceArchiveSha256']==admission['sourceArchiveSha256'] and ishash(manifest['requestStepSha256']),'CENTRAL_MANIFEST_SOURCE_CHANGED');members=manifest['members'];need(type(members) is list and len(members)>0 and len({x.get('path') for x in members})==len(members),'CENTRAL_MANIFEST_MEMBERS');required=[wrapper,dispatcher,'tools/deploy/reports-image-update.cjs','tools/deploy/reports-image-update.test.cjs','tools/deploy/mobile-csa-bridge-control.py','tools/deploy/mobile-csa-bridge-control.test.py','tools/deploy/central-connected-admission.py','tools/deploy/central-connected-admission.test.py','tools/deploy/central-connected-admission-input.test.py','tools/deploy/central-connected-profile.cjs','tools/deploy/central-connected-profile.test.cjs','tools/deploy/central-connected-runtime.cjs','tools/deploy/central-connected-runtime.test.cjs','tools/deploy/central-prerequisite-runners.json','tools/deploy/central-connected-prepare.py','tools/deploy/central-connected-qualification.sh','tools/deploy/central-connected-release.sh','tools/deploy/central-connected-runners.test.cjs','tools/deploy/central-connected-image-contract.test.py','tools/deploy/cloud-runtime/install-toolchain.sh','tools/quality/runtime-slo-security-check.mjs','tools/deploy/central-source-cutover.cjs','tools/deploy/central-source-cutover.test.cjs','tools/deploy/central-prerequisite-operation.cjs','tools/deploy/central-prerequisite-operation.test.cjs','tools/deploy/central-prerequisite-input.cjs','tools/deploy/central-prerequisite-input.test.cjs','tools/deploy/central-prerequisite-live-index.cjs','tools/deploy/central-prerequisite-live-iam.cjs','tools/deploy/central-prerequisite-live-recovery.cjs','tools/deploy/central-prerequisite-index.cjs','tools/deploy/central-prerequisite-iam.cjs','tools/deploy/central-prerequisite-runner.sh','tools/deploy/central-prerequisite-source.test.cjs','tools/deploy/cloud-runtime/seal-runtime-originals.mjs']

    by={}

    for row in members:

        exact(row,['path','sha256','bytes'],'CENTRAL_MANIFEST_MEMBER_FIELDS');name=row['path'];need(isinstance(name,str) and re.fullmatch(r'[A-Za-z0-9._/-]+',name) and not name.startswith('/') and '..' not in name.split('/'),'CENTRAL_MANIFEST_MEMBER_PATH');p=directory/name;need(p.resolve().is_relative_to(directory.resolve()) and p.is_file() and not p.is_symlink() and p.stat().st_size==row['bytes'] and sha(p.read_bytes())==row['sha256'],'CENTRAL_MANIFEST_MEMBER_CHANGED');by[name]=row

    verify_runtime_git(by,directory,repo,executor,policy['applicationSource']['tree'],run)

    for name in list(fixed.values())+['operator-checks.original.json','retention-public.pem']+['qualified-build.'+service+'.original.json' for service in services]:need(name in by,'CENTRAL_FIXED_INPUT_MEMBER_REQUIRED')

    for key,name in fixed.items():need(by[name]['sha256']==u[key]['sha256'],'CENTRAL_FIXED_INPUT_HASH_CHANGED')

    for role in KINDS:

        for suffix in ('provider','readback'):

            name='central-'+role+'-'+suffix+'.original.json';need(name in by,'CENTRAL_ORIGINAL_MEMBER_REQUIRED')

    for name in required:need(name in by and (repo/name).is_file() and sha((repo/name).read_bytes())==by[name]['sha256'] and sha(run(['git','-C',str(repo),'show',executor+':'+name]))==by[name]['sha256'],'CENTRAL_COMMITTED_MEMBER_REQUIRED')

    archive=run([gcloud,'storage','cat','gs://'+source['storageSource']['bucket']+'/'+source['storageSource']['object']+'#'+str(source['storageSource']['generation'])]);need(len(archive)<=512<<20 and sha(archive)==admission['sourceArchiveSha256'],'CENTRAL_SOURCE_ARCHIVE_CHANGED')

    verify_archive(archive,by)

    request_raw=run([gcloud,'storage','cat',inputs['uri']+'#'+inputs['generation']]);need(sha(request_raw)==inputs['sha256'],'CENTRAL_REQUEST_BYTES_CHANGED');request=parse(request_raw);provider_global_options(request.get('options',{}));need(request.get('source')==source and request.get('serviceAccount')==admission['buildServiceAccount'] and request.get('timeout')=='9000s' and not any(request.get(k) for k in ['images','secrets','availableSecrets']),'CENTRAL_REQUEST_SCOPE_CHANGED');release=resolve_template(runner['roles']['release'],executor,application);need(verify_recipe('release',runner['roles']['release'],request.get('steps'),executor,admission['region'],executor,application)==manifest['requestStepSha256'],'CENTRAL_REQUEST_STEPS_CHANGED');need(all(not x.get('allowFailure') and not x.get('allowExitCodes') for x in request['steps']),'CENTRAL_REQUEST_FAILURE_MASK_REFUSED')

    return {'runtime':runtime,'policy':policy,'manifest':manifest}
