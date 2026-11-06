"""Closed complete-262 custody and one derivation path. No runtime or provider effects."""
import base64
import datetime
import hashlib
import json
from pathlib import Path

BUILD_ID='73f4f0e4-3df6-42b2-ac11-6a9b512974db'
SOURCE_REVISION='69a906e1778f439f64360d1be8d51819c7a9cbe8'
SOURCE_TREE='2e6d593ffe6a98ed61b6ce059345e39a3c4d3317'
REQUEST_SHA256='ea1d83042c10f58138b2f8421da75312910f09da10f43cbf45962883a91f2c7e'
URI='gs://veyviz-staging-release-evidence/release-evidence/i5-complete-original17-source-capture/'+BUILD_ID+'/u1-proof-public/originals.sealed.json'
GENERATION='1793806133994126'
BYTES=20000023
SHA256='2628e1a35d5a4a2b2e448bead4df4c7c5a1593305ed8c9f5a8e8f4ed176539ee'
PUBLIC_KEY_SHA256='160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c'
NATIVE_KINDS=['deployment','statefulset','daemonset','cronjob','pod','replicaset','job','networkpolicy']
PROTECTED_KINDS=['deployment','statefulset','daemonset','cronjob','replicaset','pod','job','hpa','configmap','serviceaccount','secretproviderclasses.secrets-store.csi.x-k8s.io','networkpolicy']
MEMBERS={'history.before.json','history.after.json','values.before.json','manifest.before.yaml','hooks.before.yaml','workloads.before.json','runtime.before.private.json','stored-release.before.private.json','complete-capture-binding.json'}
STEPS=['verify-final-executor-source','fetch-original-retention-public-key','read-complete-original17-and-protected-baseline','seal-original-eight-member-capture','cleanup-owned-private-and-validate-public','retain-only-validated-sealed-capture','require-complete-read-only-capture']

def require(ok,code):
    if not ok:raise ValueError(code)

def decoded(raw):
    def unique(pairs):
        result={}
        for key,value in pairs:
            require(key not in result,'I5_CAPTURE_DUPLICATE_JSON_KEY');result[key]=value
        return result
    return json.loads(raw,object_pairs_hook=unique)

def sha(raw):return hashlib.sha256(raw).hexdigest()
def stamp(value):return datetime.datetime.fromisoformat(value.replace('Z','+00:00'))

def validate_container(raw,metadata,provider,request_raw,steps_sha256):
    """Metadata/provider/request are official pinned inputs, not substitutes for bytes."""
    require(len(raw)==BYTES and sha(raw)==SHA256,'I5_CAPTURE_ENVELOPE_BYTES_CHANGED')
    require(sha(request_raw)==REQUEST_SHA256,'I5_CAPTURE_REQUEST_BYTES_CHANGED')
    request=decoded(request_raw)
    require(provider.get('id')==BUILD_ID and provider.get('projectId')=='veyviz-staging' and provider.get('status')=='SUCCESS','I5_CAPTURE_PROVIDER_CHANGED')
    require(provider.get('source')==request.get('source') and provider.get('serviceAccount')==request.get('serviceAccount') and provider.get('timeout')==request.get('timeout'),'I5_CAPTURE_PROVIDER_SCOPE_CHANGED')
    require(request['source']['connectedRepository']['revision']==SOURCE_REVISION,'I5_CAPTURE_SOURCE_CHANGED')
    require([s.get('id') for s in provider.get('steps',[])]==STEPS and all(s.get('status')=='SUCCESS' and s.get('exitCode',0)==0 for s in provider['steps']),'I5_CAPTURE_STEPS_NOT_SUCCESSFUL')
    require(steps_sha256(request['steps'],SOURCE_REVISION)==steps_sha256(provider['steps'],SOURCE_REVISION,BUILD_ID),'I5_CAPTURE_EXECUTED_STEPS_CHANGED')
    require(metadata.get('generation')==GENERATION and metadata.get('storage_url') in (URI,URI+'#'+GENERATION) and int(metadata.get('size',0))==BYTES,'I5_CAPTURE_OBJECT_METADATA_CHANGED')
    require(base64.b64encode(hashlib.md5(raw).digest()).decode()==metadata.get('md5_hash'),'I5_CAPTURE_OBJECT_MD5_CHANGED')
    require(stamp(provider['startTime'])<=stamp(metadata['creation_time'])<=stamp(provider['finishTime'])+datetime.timedelta(seconds=300),'I5_CAPTURE_OBJECT_OUTSIDE_PROVIDER')
    sealed=decoded(raw)
    require(set(sealed)==set('kind algorithm buildId attempt atUtc publicKeySHA256 iv tag aad wrappedKey ciphertext plaintextSHA256 inventory accepted'.split()),'I5_CAPTURE_ENVELOPE_FIELDS_CHANGED')
    require(sealed['kind']=='canonical-cloud-runtime-sealed-originals-v1' and sealed['algorithm']=='RSA-OAEP-SHA256+AES-256-GCM' and sealed['buildId']==BUILD_ID and sealed['attempt']=='stg133-20261010-'+BUILD_ID and sealed['publicKeySHA256']==PUBLIC_KEY_SHA256 and sealed['accepted'] is False,'I5_CAPTURE_ENVELOPE_SCOPE_CHANGED')
    require(stamp(provider['startTime'])<=stamp(sealed['atUtc'])<=stamp(provider['finishTime']),'I5_CAPTURE_SEAL_OUTSIDE_PROVIDER')
    inventory=sealed['inventory']
    require(type(inventory) is list and len(inventory)==9 and {r.get('relative') for r in inventory}==MEMBERS,'I5_CAPTURE_MEMBER_SET_CHANGED')
    for row in inventory:
        require(set(row)=={'root','relative','sha256','bytes'} and row['root']=='/run/veyviz-private/'+('capture-proof-' if row['relative']=='complete-capture-binding.json' else 'capture-')+BUILD_ID,'I5_CAPTURE_MEMBER_ORIGIN_CHANGED')
        require(type(row['bytes']) is int and 0<row['bytes']<32*1024*1024 and isinstance(row['sha256'],str) and len(row['sha256'])==64 and all(c in '0123456789abcdef' for c in row['sha256']),'I5_CAPTURE_MEMBER_SHAPE_CHANGED')
    return sealed

def materialize(sealed,private_key_raw,public_key_raw,directory):
    """Inverse of the existing sealer; only static private input materialization."""
    from cryptography.hazmat.primitives import hashes,serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    require(sha(public_key_raw)==PUBLIC_KEY_SHA256,'I5_CAPTURE_PUBLIC_KEY_CHANGED')
    key=serialization.load_pem_private_key(private_key_raw,password=None)
    public=serialization.load_pem_public_key(public_key_raw)
    der=lambda value:value.public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)
    require(der(key.public_key())==der(public),'I5_CAPTURE_PRIVATE_KEY_OWNER_CHANGED')
    binary=lambda field:base64.b64decode(sealed[field],validate=True)
    aad=binary('aad');require(decoded(aad)=={'kind':'canonical-cloud-runtime-sealed-originals-v1','buildId':BUILD_ID,'attempt':'stg133-20261010-'+BUILD_ID},'I5_CAPTURE_AAD_CHANGED')
    secret=key.decrypt(binary('wrappedKey'),padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),algorithm=hashes.SHA256(),label=None))
    require(len(secret)==32 and len(binary('iv'))==12 and len(binary('tag'))==16,'I5_CAPTURE_CRYPTO_SHAPE_CHANGED')
    plain=AESGCM(secret).decrypt(binary('iv'),binary('ciphertext')+binary('tag'),aad)
    require(sha(plain)==sealed['plaintextSHA256'],'I5_CAPTURE_PLAINTEXT_HASH_CHANGED')
    value=decoded(plain)
    require(set(value)=={'buildId','attempt','files'} and value['buildId']==BUILD_ID and value['attempt']==sealed['attempt'],'I5_CAPTURE_PLAINTEXT_SCOPE_CHANGED')
    files=value['files'];require(type(files) is list and len(files)==9,'I5_CAPTURE_PLAINTEXT_MEMBER_COUNT_CHANGED')
    expected={r['relative']:r for r in sealed['inventory']};require({r.get('relative') for r in files}==MEMBERS,'I5_CAPTURE_PLAINTEXT_MEMBER_SET_CHANGED')
    prepared={}
    for row in files:
        require(set(row)=={'root','relative','sha256','bytes','base64'},'I5_CAPTURE_PLAINTEXT_MEMBER_FIELDS_CHANGED')
        require({k:v for k,v in row.items() if k!='base64'}==expected[row['relative']],'I5_CAPTURE_PLAINTEXT_MEMBER_ORIGIN_CHANGED')
        raw=base64.b64decode(row['base64'],validate=True);require(len(raw)==row['bytes'] and sha(raw)==row['sha256'],'I5_CAPTURE_PLAINTEXT_MEMBER_BYTES_CHANGED');prepared[row['relative']]=raw
    directory=Path(directory)
    require(directory.is_absolute() and directory.resolve().is_relative_to(Path('C:/secure').resolve()) and not directory.exists(),'I5_CAPTURE_PRIVATE_OUTPUT_REQUIRED')
    directory.mkdir(parents=True,mode=0o700)
    for name,raw in prepared.items():
        with (directory/name).open('xb') as file:file.write(raw)
    return {name:{'sha256':sha(raw),'bytes':len(raw)} for name,raw in prepared.items()}

def validate_materialized(directory,sealed):
    directory=Path(directory);require(directory.is_dir() and not directory.is_symlink(),'I5_CAPTURE_PRIVATE_DIRECTORY_REQUIRED')
    require({p.name for p in directory.iterdir()}==MEMBERS,'I5_CAPTURE_MATERIALIZED_MEMBER_SET_CHANGED')
    raw={}
    for row in sealed['inventory']:
        path=directory/row['relative'];require(path.is_file() and not path.is_symlink(),'I5_CAPTURE_MATERIALIZED_FILE_REQUIRED')
        data=path.read_bytes();require(len(data)==row['bytes'] and sha(data)==row['sha256'],'I5_CAPTURE_MATERIALIZED_BYTES_CHANGED');raw[path.name]=data
    binding=decoded(raw['complete-capture-binding.json'])
    require(binding.get('kind')=='i5-complete-original17-source-capture-v1' and binding.get('producerBuildId')==BUILD_ID and binding.get('revision')==262 and binding.get('beforeAfterHistoryIdentical') is True and binding.get('captureRuntimeMutations')==binding.get('ownerReads')==0 and binding.get('sourceFixtureOnly') is True and binding.get('runtimeAcceptance') is False,'I5_CAPTURE_COMPLETE_BINDING_CHANGED')
    require(binding['nativeWorkloadKinds']==NATIVE_KINDS and binding['protectedWorkloadKinds']==PROTECTED_KINDS,'I5_CAPTURE_COMPLETE_KIND_SCOPE_CHANGED')
    expected={r['name']:{k:r[k] for k in ['sha256','bytes']} for r in binding['members']}
    require(set(expected)==MEMBERS-{'complete-capture-binding.json'},'I5_CAPTURE_COMPLETE_BINDING_MEMBERS_CHANGED')
    require(all(expected[name]=={'sha256':sha(raw[name]),'bytes':len(raw[name])} for name in expected),'I5_CAPTURE_COMPLETE_BINDING_BYTES_CHANGED')
    require(decoded(raw['history.before.json'])==decoded(raw['history.after.json']),'I5_CAPTURE_HISTORY_CHANGED')
    release=decoded(raw['stored-release.before.private.json'])
    require(release['version']==262 and release['name']==release['namespace']=='veyviz-staging' and release['info']['status']=='deployed','I5_CAPTURE_RELEASE_CHANGED')
    require(sha(json.dumps(release['chart'],sort_keys=True).encode())==binding['chartSha256'],'I5_CAPTURE_CHART_BINDING_CHANGED')
    kinds={'deployment':'Deployment','statefulset':'StatefulSet','daemonset':'DaemonSet','cronjob':'CronJob','pod':'Pod','replicaset':'ReplicaSet','job':'Job','hpa':'HorizontalPodAutoscaler','configmap':'ConfigMap','serviceaccount':'ServiceAccount','secretproviderclasses.secrets-store.csi.x-k8s.io':'SecretProviderClass','networkpolicy':'NetworkPolicy'}
    for name,wanted in [('workloads.before.json',NATIVE_KINDS),('runtime.before.private.json',PROTECTED_KINDS)]:
        items=decoded(raw[name]).get('items');require(type(items) is list,'I5_CAPTURE_WORKLOAD_LIST_REQUIRED')
        require(all(row.get('kind') in {kinds[k] for k in wanted} and row.get('metadata',{}).get('namespace')=='veyviz-staging' for row in items),'I5_CAPTURE_WORKLOAD_NAMESPACE_OR_KIND_CHANGED')
    return raw,binding

def canonical_sha(value):
    return sha(json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True).encode())

def derive_gateway_provenance(values_raw,native_raw,runtime_proof_raw,image_provider_raw):
    """Actual digest provenance is distinct from unchanged Helm image metadata."""
    values=decoded(values_raw);native=decoded(native_raw);proof=decoded(runtime_proof_raw);image=decoded(image_provider_raw)
    digest=values['images']['api-gateway']['digest']
    require(digest=='sha256:aa4d3ed8660026c619a5170ac6b51541b1fbbaa812e86d491e647c14bc76a31a','I5_CAPTURE_GATEWAY_DIGEST_CHANGED')
    require(native.get('id')=='92b44362-1a85-484d-b524-3853be863922' and native.get('status')=='SUCCESS' and all(s.get('status')=='SUCCESS' for s in native.get('steps',[])),'I5_CAPTURE_GATEWAY_INSTALL_PROVIDER_CHANGED')
    require(sha(runtime_proof_raw)=='1116c727fe14908195319127e2824f330850500c95fac683919b4149099b87f3' and proof.get('status')=='gateway-only-image-update-proved' and proof.get('helmRevision')==262 and proof.get('allCurrentControllersBound') is True and proof.get('fullCurrentRenderBound') is True,'I5_CAPTURE_GATEWAY_RUNTIME_PROOF_CHANGED')
    fact=proof['images']['api-gateway']
    require(image.get('id')==fact.get('qualifiedBuildId')=='bd95a982-5467-4861-bbf0-63504d98546a' and image.get('status')=='SUCCESS' and sha(image_provider_raw)==fact.get('qualifiedBuildSha256'),'I5_CAPTURE_GATEWAY_IMAGE_PROVIDER_CHANGED')
    require(image.get('source',{}).get('connectedRepository',{}).get('revision')==fact.get('imageSourceRevision')=='bad6295399254811a12ca16dd05593d8c3a9faea','I5_CAPTURE_GATEWAY_IMAGE_SOURCE_CHANGED')
    require(fact.get('toDigest')==digest and any(row.get('digest')==digest and row.get('name','').startswith('asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway:') for row in image.get('results',{}).get('images',[])),'I5_CAPTURE_GATEWAY_ARTIFACT_DIGEST_CHANGED')
    return {'kind':'i5-captured262-gateway-provenance-v1','digest':digest,'capturedHelmImageMetadataSha256':canonical_sha(values['images']['api-gateway']),'capturedHelmMetadataRetainedUnmodified':True,'metadataIsImageQualification':False,'nativeInstall':{'buildId':native['id'],'region':'global','canonicalProviderSha256':canonical_sha(native),'runtimeProof':{'uri':'gs://veyviz-staging-release-evidence/release-evidence/gateway-image-update/'+native['id']+'/gateway-image-update-private/runtime-proof.json','generation':'1793800963082965','sha256':sha(runtime_proof_raw),'bytes':len(runtime_proof_raw)}},'qualifiedImage':{'buildId':image['id'],'sourceRevision':fact['imageSourceRevision'],'digest':digest,'canonicalProviderSha256':canonical_sha(image),'rawProviderSha256':sha(image_provider_raw)}}

def derive_plan_provenance(sealed,values_raw,native_raw,runtime_proof_raw,image_provider_raw):
    return {'kind':'i5-complete-captured262-plan-provenance-v1','capture':{'buildId':BUILD_ID,'producerSourceRevision':SOURCE_REVISION,'requestSha256':REQUEST_SHA256,'uri':URI,'generation':GENERATION,'bytes':BYTES,'sha256':SHA256,'memberInventorySha256':canonical_sha(sealed['inventory']),'nativeWorkloadsSha256':next(x['sha256'] for x in sealed['inventory'] if x['relative']=='workloads.before.json'),'protectedWorkloadsSha256':next(x['sha256'] for x in sealed['inventory'] if x['relative']=='runtime.before.private.json'),'nativeKinds':NATIVE_KINDS,'protectedKinds':PROTECTED_KINDS},'gateway':derive_gateway_provenance(values_raw,native_raw,runtime_proof_raw,image_provider_raw)}
