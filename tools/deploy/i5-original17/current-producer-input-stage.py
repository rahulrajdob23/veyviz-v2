"""Stage only immutable, run-scoped producer inputs into the owned control root."""
import base64,hashlib,json,os,pathlib,re,subprocess
def require(v,c):
 if not v:raise ValueError(c)
def sha(b):return hashlib.sha256(b).hexdigest()
def unique(pairs):
 result={}
 for key,value in pairs:require(key not in result,'I5_INPUT_DUPLICATE_KEY');result[key]=value
 return result
build=os.environ['BUILD_ID'];run=os.environ['I5_RUN_ID']
require(re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',build) and re.fullmatch(r'i5-prerequisite-[a-f0-9]{32}',run),'I5_INPUT_IDENTITY')
control=pathlib.Path('/run/veyviz-private/i5-control-'+build)
require(control.is_dir() and not control.is_symlink() and (control/'owner').read_text()==build,'I5_INPUT_OWNER')
provider=json.loads(subprocess.check_output(['gcloud','builds','describe',build,'--region=asia-south1','--format=json','--project=veyviz-staging'],stderr=subprocess.DEVNULL,timeout=60),object_pairs_hook=unique)
tags=provider.get('tags');require(provider.get('id')==build and provider.get('status')=='WORKING' and type(tags) is list and len(tags)==2 and all(type(x) is str for x in tags) and set(tags)=={'i5-current-prerequisite-producer',run},'I5_INPUT_PROVIDER_TAGS_CHANGED')
descriptor=json.loads(base64.b64decode(os.environ['I5_INPUT_DESCRIPTOR_BASE64'],validate=True),object_pairs_hook=unique)
require(set(descriptor)=={'admission','expectedIndex','priorRequests'} and isinstance(descriptor['priorRequests'],list),'I5_INPUT_DESCRIPTOR')
prefix='gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/'+run+'/'
def fetch(ref,expected_uri):
 require(type(ref) is dict and set(ref)=={'uri','generation','sha256','bytes'} and ref['uri']==expected_uri and re.fullmatch('[1-9][0-9]*',ref['generation']) and re.fullmatch('[a-f0-9]{64}',ref['sha256']) and type(ref['bytes']) is int and 0<ref['bytes']<=32*1024*1024,'I5_INPUT_REFERENCE')
 uri=ref['uri'];meta=json.loads(subprocess.check_output(['gcloud','storage','objects','describe',uri+'#'+ref['generation'],'--format=json','--project=veyviz-staging'],stderr=subprocess.DEVNULL,timeout=60))
 require(str(meta['generation'])==ref['generation'] and int(meta['size'])==ref['bytes'] and meta['bucket']=='veyviz-staging-release-evidence' and meta['name']==uri.split('/',3)[3],'I5_INPUT_METADATA')
 raw=subprocess.check_output(['gcloud','storage','cat',uri+'#'+ref['generation'],'--project=veyviz-staging'],stderr=subprocess.DEVNULL,timeout=120)
 require(len(raw)==ref['bytes'] and sha(raw)==ref['sha256'],'I5_INPUT_BYTES');return raw
def keep(path,raw):
 with path.open('xb') as f:f.write(raw)
raw=fetch(descriptor['admission'],prefix+'effect-admission.json')
require(sha(raw)==os.environ['I5_CURRENT_EFFECT_ADMISSION_SHA256'],'I5_INPUT_ADMISSION')
admission=json.loads(raw,object_pairs_hook=unique);require(admission['kind'] in ('i5-current-prerequisite-effect-admission-v1','i5-current-prerequisite-effect-admission-v2') and admission['runId']==run and admission['expectedIndexReadback']==descriptor['expectedIndex'],'I5_INPUT_ADMISSION_CHANGED')
require(admission['source']['tree']==os.environ.get('SOURCE_TREE'),'I5_INPUT_SOURCE_TREE_BINDING')
require(descriptor['expectedIndex']['sha256']==os.environ.get('I5_CURRENT_EXPECTED_INDEX_SHA256'),'I5_INPUT_EXPECTED_INDEX_BINDING')
require(admission['prepared']['expectedJobsTemplateSha256']==os.environ.get('I5_CURRENT_EXPECTED_JOBS_TEMPLATE_SHA256'),'I5_INPUT_EXPECTED_JOBS_BINDING')
binding=base64.b64decode('eyJhY3RpdmVEaWdlc3QiOiJzaGEyNTY6OTBjMjgwMzRjZjgxYmYyZDU5ZTkwM2JlNDczYzk2OGMzNWZmYWE5ZjRiZWIxODlkOGU0MTczMDNiYzFmZTRlZSIsImZsb29yRGlnZXN0Ijoic2hhMjU2OjczNzFmZWQxZGMwYjc5NTRlMjU5YWIyMDZhZDA0NGQzMDQwNGNmN2U0NWIyNDA3NWRkNWMxNTRiNTBlZGVkMzUiLCJraW5kIjoiaTUtbGVkZ2VyLWltYWdlLWJpbmRpbmctdjEiLCJwcm9vZkdlbmVyYXRpb24iOiIxNzkzOTU3NTg4OTY2NDYzIiwicHJvb2ZTaGEyNTYiOiJjY2JkODQ5Y2NmYWFhNTZlNDU1OTQ2N2ZlMDllNmY1Zjg2YjhkNzdjNWNiZDc3OGYzODQ0MGM5Yjg3MjMxZmRlIiwicHJvdmlkZXJJZCI6ImExMDVjMzAyLTI1ZDYtNGRkYy1iZWE4LTE5MWY1OThiYzM0YiIsInJlcXVlc3RTaGEyNTYiOiI1NmUwYzQyYmYzOTFkNzg0OTk3MTNmMDU5OWY3ZmIxNmZhNTRlODI5MWQ0YmY2YTMwMTRhOWZmZTEzODFmYWU3Iiwic291cmNlUmV2aXNpb24iOiIxOTQyMTk0ZjE5YzMwNDQ3NzQ1OTFlYmVjNmI4NDYyN2NiMTE1NGQ4Iiwic291cmNlVHJlZSI6ImQ5MTcyMDFlNzNjZjMxOGIwMzY2N2QxNWUwNmY3MjIyMWY2NDQwM2MiLCJ2YXJpYW50IjoicXVhbGlmaWVkX3N1Y2Nlc3NvciJ9Cg==',validate=True)
require(sha(binding)=='9414b2f5ca04a9d23430966e3017b99c1377753151e41f9f69d2d1c4efc0bf31' and admission['imageBindingSha256']==sha(binding),'I5_INPUT_IMAGE_BINDING_CHANGED')
keep(control/'image-binding.json',binding)
index=fetch(descriptor['expectedIndex'],prefix+'expected-indexes.json')
prior=admission['priorQualifications'];refs=descriptor['priorRequests']
require(type(prior) is list and len(prior)>=3 and len(refs)==len(prior),'I5_INPUT_PRIOR_REQUIRED')
by_id={x['providerId']:x for x in prior};require(len(by_id)==len(prior),'I5_INPUT_PRIOR_DUPLICATE')
requests=control/'prior-qualifications';requests.mkdir(mode=0o700)
for entry in refs:
 require(type(entry) is dict and set(entry)=={'providerId','reference'} and entry['providerId'] in by_id,'I5_INPUT_PRIOR_CHANGED')
 bid=entry['providerId'];require(re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',bid),'I5_INPUT_PRIOR_ID')
 ref=entry['reference'];require(ref['sha256']==by_id[bid]['requestSha256'],'I5_INPUT_PRIOR_HASH')
 keep(requests/(bid+'.request.json'),fetch(ref,prefix+'prior-requests/'+bid+'.json'));del by_id[bid]
require(not by_id,'I5_INPUT_PRIOR_MISSING')
keep(control/'effect-admission.json',raw);keep(control/'expected-indexes.json',index)
