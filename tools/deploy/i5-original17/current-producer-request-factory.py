"""Reconstruct the fixed current producer Cloud request from reviewed references."""
import base64,hashlib,json,re,subprocess
from pathlib import Path
SOURCE='c391a9c329a59e6aca7d2cb8d203f18723d864ff'
TREE='6817962d538afe445ca3d5cbd92ffb1bb77b978b'
# Hash-only admitted authority from authenticated e617/763f/8ec and installed renderer provenance.
OWNER_ADMITTED={'authorityDatabaseSha256': '09c6662d88905ebddf0c2e9e7ebe957280a09c98bdc365c2551da172778c8957', 'authorityUriSha256': '0ab7fcd2186104ef010d3ffd680558cccabac6b7b00db3d600224e3bbee89da2', 'configSha256': '822b752254e09b105835ddc334852571a85ffe78b5ad85eb8780ccf78a260e88', 'controllerImage': 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/runtime-config-controller@sha256:4336ff4c0d6af7af38f527790297af236f9865c008b064a0df179cbce2646792', 'rendererSourceRevision': '734120b63855c64ca9f38bb5a540b16f8b05c6d5', 'tenantIdsSha256': 'c317091e03f9996aafac472cadfd584280df1575e351c3dc1ba3e63cd8678aa3'}
REPOSITORY='projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'
ACCOUNT='projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com'
KUBE='gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae'
DOCKER='gcr.io/cloud-builders/docker@sha256:6c9b879570fe1c63a78af0b575ca5ac52f6c2c7e25f76f91ae1f2d6cb2a872ee'
NODE='node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8'
SDK='gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0'
ASSETS=('current-producer-preflight-capture.py','current-producer-input-stage.py','current-producer-prepare.py','current-producer-run.sh','current-producer-diagnostic-seal.mjs','current-producer-retain.sh','current-producer-retain-clean.mjs','current-producer-final-gate.mjs')
SOURCE_FILES=('tools/deploy/i5-original17/current-prerequisite-producer.py','tools/deploy/i5-original17/current-prerequisite-backup.cjs','tools/deploy/i5-original17/current-prerequisite-effect.py','tools/deploy/i5-original17/current-producer-evidence.py','tools/deploy/i5-original17/i5-current-prerequisite-verifier.cjs','tools/deploy/i5-original17/current-prerequisite-index-readback.py','tools/deploy/cloud-runtime/seal-runtime-originals.mjs','package.json','pnpm-lock.yaml','tools/deploy/i5-original17/runtime-owner-readonly.cjs','tools/deploy/i5-original17/runtime-owner-comparison.cjs','tools/deploy/i5-original17/runtime-owner-invariant.cjs','tools/deploy/i5-original17/runtime-owner-capture.py')
def require(ok,code):
 if not ok:raise ValueError(code)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True).encode()
def git(repo,*args):return subprocess.check_output(['git','-C',str(repo),*args],stderr=subprocess.DEVNULL)
def source_bytes(repo,revision,path):return git(repo,'show',revision+':'+path)
def ref(value,uri):
 require(type(value) is dict and set(value)=={'uri','generation','sha256','bytes'} and value['uri']==uri and type(value['generation']) is str and re.fullmatch('[1-9][0-9]*',value['generation']) and type(value['sha256']) is str and re.fullmatch('[a-f0-9]{64}',value['sha256']) and type(value['bytes']) is int and 0<value['bytes']<=32*1024*1024,'I5_FACTORY_REFERENCE')
def validate_template_substitutions(request):
 require(request.get('options')=={'logging':'CLOUD_LOGGING_ONLY'},'I5_FACTORY_SUBSTITUTION_OPTIONS')
 defined=request.get('substitutions');require(type(defined) is dict and set(defined)=={'_I5_RUN_ID','_I5_SOURCE_TREE','_I5_EFFECT_ADMISSION_SHA256','_I5_EXPECTED_INDEX_SHA256','_I5_EXPECTED_JOBS_TEMPLATE_SHA256'} and all(type(v) is str for v in defined.values()),'I5_FACTORY_SUBSTITUTION_SET')
 used=set()
 def scan(value):
  if type(value) is str:
   for match in re.finditer(r'\$\$|\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)',value):
    key=match.group(1) or match.group(2)
    if key is None:continue
    require(key in defined or key in {'BUILD_ID','PROJECT_ID','PROJECT_NUMBER','LOCATION'},'I5_FACTORY_UNKNOWN_SUBSTITUTION')
    if key in defined:used.add(key)
  elif type(value) is list:
   for child in value:scan(child)
 for step in request['steps']:
  for field in ['name','args','env','dir','entrypoint','script']:
   if field in step:scan(step[field])
 scan(request.get('images',[]));require(used==set(defined),'I5_FACTORY_UNUSED_SUBSTITUTION')
 return request

def assemble(recipe,repo,admission_raw):
 """No caller-selected scripts, images, commands or arbitrary substitutions."""
 require(type(recipe) is dict and set(recipe)=={'executorRevision','executorTree','runId','admission','expectedIndex','expectedJobsTemplateSha256','priorRequests'},'I5_FACTORY_RECIPE')
 revision=recipe['executorRevision'];tree=recipe['executorTree'];run=recipe['runId'];repo=Path(repo)
 require(re.fullmatch('[a-f0-9]{40}',revision or '') and re.fullmatch('[a-f0-9]{40}',tree or '') and re.fullmatch('i5-prerequisite-[a-f0-9]{32}',run or ''),'I5_FACTORY_IDENTITY')
 require(git(repo,'rev-parse','HEAD').decode().strip()==revision and git(repo,'rev-parse','HEAD^{tree}').decode().strip()==tree and git(repo,'status','--porcelain')==b'','I5_FACTORY_EXECUTOR_CHANGED')
 prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+run+'/'
 ref(recipe['admission'],prefix+'effect-admission.json');ref(recipe['expectedIndex'],prefix+'expected-indexes.json')
 require(type(admission_raw) is bytes and len(admission_raw)==recipe['admission']['bytes'] and sha(admission_raw)==recipe['admission']['sha256'],'I5_FACTORY_ADMISSION_BYTES')
 def unique(pairs):
  result={}
  for key,value in pairs:require(key not in result,'I5_FACTORY_DUPLICATE_KEY');result[key]=value
  return result
 admission=json.loads(admission_raw,object_pairs_hook=unique)
 owner_proof=type(admission) is dict and admission.get('kind')=='i5-current-prerequisite-effect-admission-v2'
 require(type(admission) is dict and set(admission)==({'kind','source','runId','lease','baseline','prepared','imageBindingSha256','audit','priorQualifications','producerRequestUri','expectedIndexReadback'} | ({'ownerAuthority'} if owner_proof else set())) and admission['kind'] in ('i5-current-prerequisite-effect-admission-v1','i5-current-prerequisite-effect-admission-v2') and admission['source']=={'revision':SOURCE,'tree':TREE} and admission['runId']==run and admission['producerRequestUri']==prefix+'request.json' and admission['expectedIndexReadback']==recipe['expectedIndex'] and admission['prepared']['expectedJobsTemplateSha256']==recipe['expectedJobsTemplateSha256'],'I5_FACTORY_ADMISSION_JOIN')
 if owner_proof:
  authority=admission['ownerAuthority']
  require(type(authority) is dict and set(authority)=={'admitted','renderer','workloadsInvariantSha256','runtimeInvariantSha256','effectInvariantSha256'},'I5_FACTORY_OWNER_FIELDS')
  require(authority['admitted']==OWNER_ADMITTED and authority['renderer']=={'image':OWNER_ADMITTED['controllerImage'],'sourceRevision':OWNER_ADMITTED['rendererSourceRevision']},'I5_FACTORY_OWNER_AUTHORITY_CHANGED')
  require(all(type(authority[field]) is str and re.fullmatch('[a-f0-9]{64}',authority[field]) for field in ('workloadsInvariantSha256','runtimeInvariantSha256','effectInvariantSha256')),'I5_FACTORY_OWNER_INVARIANT_HASH')
 require(admission['imageBindingSha256']=='9414b2f5ca04a9d23430966e3017b99c1377753151e41f9f69d2d1c4efc0bf31' and admission['audit']=={'sourceSha256':'7ebd762c4cbfe32c4fd67eacecbaeeb8ccc639f751ca7bfa665f260d56112bba'} and recipe['expectedIndex']['sha256']=='22de521712fa8ca6eecce85c5ce0b9c80088ec28ac23eba858b37fb3f4f60724' and recipe['expectedIndex']['bytes']==15985,'I5_FACTORY_FIXED_INPUT_CHANGED')
 require(re.fullmatch('[a-f0-9]{64}',recipe['expectedJobsTemplateSha256'] or '') and type(recipe['priorRequests']) is list and len(recipe['priorRequests'])>=3,'I5_FACTORY_PRIOR_REQUIRED')
 prior=admission['priorQualifications'];require(type(prior) is list and len(prior)==len(recipe['priorRequests']),'I5_FACTORY_PRIOR_REQUIRED')
 by_id={x['providerId']:x for x in prior};require(len(by_id)==len(prior),'I5_FACTORY_PRIOR_CHANGED')
 if owner_proof:
  require(by_id.get('b9938ff2-b26a-4fec-92b8-9937e361a508')=={'providerId':'b9938ff2-b26a-4fec-92b8-9937e361a508','requestSha256':'df63b9412cd51db81c3aa40f5d712a71e5cff783bb681424ed8bc91fe18724f2','sourceRevision':SOURCE},'I5_FACTORY_OWNER_QUALIFICATION_REQUIRED')
 seen=set()
 for entry in recipe['priorRequests']:
  require(type(entry) is dict and set(entry)=={'providerId','reference'} and re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',entry['providerId'] or '') and entry['providerId'] not in seen,'I5_FACTORY_PRIOR_CHANGED')
  require(entry['providerId'] in by_id and entry['reference']['sha256']==by_id[entry['providerId']]['requestSha256'],'I5_FACTORY_PRIOR_CHANGED')
  seen.add(entry['providerId']);ref(entry['reference'],prefix+'prior-requests/'+entry['providerId']+'.json')
 assets={}
 for name in ASSETS:
  path='tools/deploy/i5-original17/'+name;raw=source_bytes(repo,revision,path)
  require((repo/path).is_file() and not (repo/path).is_symlink() and (repo/path).read_bytes()==raw,'I5_FACTORY_ASSET_CHANGED');assets[name]=raw
 pins={name:sha(source_bytes(repo,SOURCE,name)) for name in SOURCE_FILES}
 descriptor={'admission':recipe['admission'],'expectedIndex':recipe['expectedIndex'],'priorRequests':recipe['priorRequests']}
 substitutions={'_I5_RUN_ID':run,'_I5_SOURCE_TREE':TREE,'_I5_EFFECT_ADMISSION_SHA256':recipe['admission']['sha256'],'_I5_EXPECTED_INDEX_SHA256':recipe['expectedIndex']['sha256'],'_I5_EXPECTED_JOBS_TEMPLATE_SHA256':recipe['expectedJobsTemplateSha256']}
 env=['BUILD_ID=${BUILD_ID}','PROJECT_ID=veyviz-staging','SOURCE_REVISION='+SOURCE,'SOURCE_TREE=${_I5_SOURCE_TREE}','I5_RUN_ID=${_I5_RUN_ID}','I5_CURRENT_PRODUCER_PREFLIGHT=1','I5_CURRENT_EFFECT_ADMISSION_SHA256=${_I5_EFFECT_ADMISSION_SHA256}','I5_CURRENT_EXPECTED_INDEX_SHA256=${_I5_EXPECTED_INDEX_SHA256}','I5_CURRENT_EXPECTED_JOBS_TEMPLATE_SHA256=${_I5_EXPECTED_JOBS_TEMPLATE_SHA256}','I5_INPUT_DESCRIPTOR_BASE64='+base64.b64encode(canonical(descriptor)).decode()]
 volume=[{'name':'veyviz-private','path':'/run/veyviz-private'}]
 def step(name,image,script,timeout):return {'id':name,'name':image,'entrypoint':'bash','args':['-ceu',script],'env':env,'volumes':volume,'timeout':timeout}
 def embedded(name,target):
  raw=assets[name];return "printf '%s' '"+base64.b64encode(raw).decode()+"' | base64 -d > "+target+"\nprintf '%s  %s\\n' '"+sha(raw)+"' '"+target+"' | sha256sum --check --strict >/dev/null\n"
 pin_lines=''.join("printf '%s  %s\\n' '"+digest+"' '"+name+"' | sha256sum --check --strict >/dev/null\n" for name,digest in pins.items())
 verify="set -euo pipefail\ntest \"$$(git rev-parse HEAD)\" = \"$$SOURCE_REVISION\"\ntest \"$$(git rev-parse 'HEAD^{tree}')\" = \"$$SOURCE_TREE\"\ntest -z \"$$(git status --porcelain)\"\numask 077\nmkdir -p /workspace/artifacts/i5-real-helm/u1-proof-public /workspace/artifacts/i5-current-assets\n"+pin_lines
 verify+="printf 1 > /workspace/artifacts/i5-current-effect.status\nfor n in seal retain cleanup final-retain; do printf 1 > /workspace/artifacts/i5-current-effect-$$n.status; done\n"
 key="set -euo pipefail\numask 077\nmkdir /workspace/artifacts/i5-real-helm/u1-capture-tools\ngcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/stg133-20261010-r01/cloud-inputs/b4c1bc8a-b065-4d10-9a69-59683d59777f/assets/160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c.bin' /workspace/retention-public.pem --project=veyviz-staging --quiet\nprintf '%s  %s\\n' 160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c /workspace/retention-public.pem | sha256sum --check --strict >/dev/null\n"
 capture="set +e\numask 077\nc=/run/veyviz-private/i5-control-$$BUILD_ID\nmkdir -m 700 \"$$c\" || exit 1\nprintf '%s' \"$$BUILD_ID\" > \"$$c/owner\"\n( set -euo pipefail\npython3 -c \"import urllib.request;urllib.request.urlretrieve('https://get.helm.sh/helm-v4.1.4-linux-amd64.tar.gz','/workspace/artifacts/i5-real-helm/u1-capture-tools/helm.tar.gz')\"\nprintf '%s  %s\\n' 70b2c30a19da4db264dfd68c8a3664e05093a361cefd89572ffb36f8abfa3d09 /workspace/artifacts/i5-real-helm/u1-capture-tools/helm.tar.gz | sha256sum --check --strict >/dev/null\ntar -xzf /workspace/artifacts/i5-real-helm/u1-capture-tools/helm.tar.gz -C /workspace/artifacts/i5-real-helm/u1-capture-tools linux-amd64/helm\nexport PATH=/workspace/artifacts/i5-real-helm/u1-capture-tools/linux-amd64:$$PATH\n"+embedded('current-producer-preflight-capture.py','/workspace/artifacts/i5-current-assets/capture.py')+"python3 /workspace/artifacts/i5-current-assets/capture.py\n) > \"$$c/capture.stdout.private\" 2> \"$$c/capture.stderr.private\"\nrc=$$?;printf %s \"$$rc\" > /workspace/artifacts/i5-real-helm/u1-proof-public/capture.status;exit 0\n"
 setup="set +e\np=/run/veyviz-private/capture-proof-$$BUILD_ID\n( set -euo pipefail;test \"$$(cat /workspace/artifacts/i5-real-helm/u1-proof-public/capture.status)\" = 0;corepack enable pnpm;pnpm install --frozen-lockfile --ignore-scripts --filter veyviz-hub;cp /usr/local/bin/node /workspace/artifacts/i5-real-helm/node;chmod 755 /workspace/artifacts/i5-real-helm/node ) > \"$$p/preparation.stdout.private\" 2> \"$$p/preparation.stderr.private\"\nrc=$$?;printf %s \"$$rc\" > /workspace/artifacts/i5-real-helm/u1-proof-public/setup.status;exit 0\n"
 input_script="set +e\nc=/run/veyviz-private/i5-control-$$BUILD_ID\n( set -euo pipefail;test \"$$(cat /workspace/artifacts/i5-real-helm/u1-proof-public/setup.status)\" = 0\n"+embedded('current-producer-input-stage.py','/workspace/artifacts/i5-current-assets/input.py')+"python3 /workspace/artifacts/i5-current-assets/input.py\n) > \"$$c/input-stage.stdout.private\" 2> \"$$c/input-stage.stderr.private\"\nrc=$$?;printf %s \"$$rc\" > /workspace/artifacts/i5-real-helm/u1-proof-public/input.status;exit 0\n"
 prep="set +e\np=/run/veyviz-private/capture-proof-$$BUILD_ID\n( set -euo pipefail;test \"$$(cat /workspace/artifacts/i5-real-helm/u1-proof-public/input.status)\" = 0;export PATH=/workspace/artifacts/i5-real-helm:/workspace/artifacts/i5-real-helm/u1-capture-tools/linux-amd64:$$PATH\n"+embedded('current-producer-prepare.py','/workspace/artifacts/i5-current-assets/prepare.py')+"python3 /workspace/artifacts/i5-current-assets/prepare.py\ncp tools/deploy/i5-original17/current-prerequisite-index-readback.py /workspace/artifacts/i5-real-helm/index-readonly-audit.py\nprintf '%s  %s\\n' '"+pins['tools/deploy/i5-original17/current-prerequisite-index-readback.py']+"' '/workspace/artifacts/i5-real-helm/index-readonly-audit.py' | sha256sum --check --strict >/dev/null\n) >> \"$$p/preparation.stdout.private\" 2>> \"$$p/preparation.stderr.private\"\nrc=$$?;printf %s \"$$rc\" > /workspace/artifacts/i5-real-helm/u1-proof-public/prepare.status;exit 0\n"
 run_script="set +e\nif test \"$$(cat /workspace/artifacts/i5-real-helm/u1-proof-public/prepare.status)\" = 0; then\n"+embedded('current-producer-run.sh','/workspace/artifacts/i5-current-assets/run.sh')+"bash /workspace/artifacts/i5-current-assets/run.sh\nfi\nexit 0\n"
 def wrapped(asset,interpreter,status):return "set +e\n"+embedded(asset,'/workspace/artifacts/i5-current-assets/'+asset)+interpreter+' /workspace/artifacts/i5-current-assets/'+asset+"\nrc=$$?;printf %s \"$$rc\" > /workspace/artifacts/i5-current-effect-"+status+".status;exit 0\n"
 seal=wrapped('current-producer-diagnostic-seal.mjs','node','seal')
 retain=wrapped('current-producer-retain.sh','bash','retain')
 cleanup=wrapped('current-producer-retain-clean.mjs','/workspace/artifacts/i5-real-helm/node','cleanup')
 final_retain="set +e\nmkdir -p /workspace/artifacts/i5-current-public\ncp /workspace/artifacts/i5-current-effect.status /workspace/artifacts/i5-current-public/\nfor n in seal retain cleanup; do cp /workspace/artifacts/i5-current-effect-$$n.status /workspace/artifacts/i5-current-public/; done\nif test -f /workspace/artifacts/i5-current-effect.result.json; then cp /workspace/artifacts/i5-current-effect.result.json /workspace/artifacts/i5-current-public/; fi\ngcloud storage cp --if-generation-match=0 --recursive /workspace/artifacts/i5-current-public gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/"+run+"/public/ --project=veyviz-staging --quiet\nrc=$$?;printf %s \"$$rc\" > /workspace/artifacts/i5-current-effect-final-retain.status;exit 0\n"
 gate=embedded('current-producer-final-gate.mjs','/workspace/artifacts/i5-current-assets/final-gate.mjs')+"node /workspace/artifacts/i5-current-assets/final-gate.mjs\n"
 steps=[step('verify-source',DOCKER,verify,'300s'),step('retention-key',SDK,key,'180s'),step('capture',KUBE,capture,'900s'),step('dependencies',NODE,setup,'900s'),step('stage-inputs',KUBE,input_script,'600s'),step('prepare',KUBE,prep,'1200s'),step('producer-effect',KUBE,run_script,'5400s'),step('seal-diagnostics',NODE,seal,'300s'),step('retain-diagnostics',SDK,retain,'300s'),step('verified-cleanup',SDK,cleanup,'300s'),step('retain-public',SDK,final_retain,'180s'),step('require-success',NODE,gate,'60s')]
 return validate_template_substitutions({'source':{'connectedRepository':{'repository':REPOSITORY,'revision':SOURCE}},'serviceAccount':ACCOUNT,'steps':steps,'timeout':'10800s','options':{'logging':'CLOUD_LOGGING_ONLY'},'substitutions':substitutions,'tags':['i5-current-prerequisite-producer',run]})

def request_bytes(recipe,repo,admission_raw):
 return canonical(assemble(recipe,repo,admission_raw))+b'\n'
