"""Authenticate a current producer's encrypted final capture; no runtime effects."""
import base64
import datetime
import hashlib
import importlib.util
import json
from pathlib import Path

_spec=importlib.util.spec_from_file_location('i5_capture_material',Path(__file__).with_name('capture-material.py'))
_capture=importlib.util.module_from_spec(_spec);_spec.loader.exec_module(_capture)
require=_capture.require
MEMBERS=_capture.MEMBERS
KEY_SHA='160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c'
sha=lambda data:hashlib.sha256(data).hexdigest()

def authenticate(envelope_raw,metadata,provider,descriptor,private_key_raw,public_key_raw,include_plaintext=False):
    """Return verified member bytes in memory; never persist decrypted data to object storage."""
    from cryptography.hazmat.primitives import hashes,serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    ref=descriptor['capture']; build=descriptor['producer']['id']; run_id=descriptor['runId']
    require(sha(envelope_raw)==ref['sha256'] and str(metadata.get('generation'))==ref['generation'] and metadata.get('storage_url') in (ref['uri'],ref['uri']+'#'+ref['generation']) and int(metadata.get('size',-1))==len(envelope_raw),'I5_CURRENT_SEALED_OBJECT_CHANGED')
    require(base64.b64encode(hashlib.md5(envelope_raw).digest()).decode()==metadata.get('md5_hash'),'I5_CURRENT_SEALED_MD5_CHANGED')
    require(provider.get('id')==build and provider.get('status')=='SUCCESS' and provider.get('source',{}).get('connectedRepository',{}).get('revision')==descriptor['source']['revision'],'I5_CURRENT_CAPTURE_PROVIDER_CHANGED')
    started,finished=_capture.stamp(provider['startTime']),_capture.stamp(provider['finishTime'])
    require(int(started.timestamp())<=int(_capture.stamp(metadata['creation_time']).timestamp())<=int(finished.timestamp()),'I5_CURRENT_SEALED_OUTSIDE_PRODUCER')
    sealed=_capture.decoded(envelope_raw)
    require(set(sealed)==set('kind algorithm buildId attempt atUtc publicKeySHA256 iv tag aad wrappedKey ciphertext plaintextSHA256 inventory accepted'.split()) and sealed['kind']=='canonical-cloud-runtime-sealed-originals-v1' and sealed['algorithm']=='RSA-OAEP-SHA256+AES-256-GCM' and sealed['buildId']==build and sealed['attempt']==run_id and sealed['publicKeySHA256']==KEY_SHA and sealed['accepted'] is False,'I5_CURRENT_SEALED_SCOPE_CHANGED')
    require(started<=_capture.stamp(sealed['atUtc'])<=finished,'I5_CURRENT_SEAL_OUTSIDE_PRODUCER')
    rows=sealed['inventory'];require(type(rows) is list and len(rows)==9 and {x.get('relative') for x in rows}==MEMBERS,'I5_CURRENT_SEALED_MEMBERS_CHANGED')
    for row in rows:
        name=row['relative'];root='/run/veyviz-private/'+('capture-final-proof-' if name=='complete-capture-binding.json' else 'capture-final-')+build
        require(set(row)=={'root','relative','sha256','bytes'} and row['root']==root and type(row['bytes']) is int and 0<row['bytes']<32*1024*1024 and isinstance(row['sha256'],str) and len(row['sha256'])==64,'I5_CURRENT_SEALED_MEMBER_CHANGED')
    require(sha(public_key_raw)==KEY_SHA,'I5_CURRENT_PUBLIC_KEY_CHANGED');key=serialization.load_pem_private_key(private_key_raw,password=None);public=serialization.load_pem_public_key(public_key_raw)
    der=lambda v:v.public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)
    require(der(key.public_key())==der(public),'I5_CURRENT_PRIVATE_KEY_OWNER_CHANGED')
    binary=lambda key:base64.b64decode(sealed[key],validate=True)
    aad=binary('aad');require(_capture.decoded(aad)=={'kind':'canonical-cloud-runtime-sealed-originals-v1','buildId':build,'attempt':run_id},'I5_CURRENT_SEALED_AAD_CHANGED')
    secret=key.decrypt(binary('wrappedKey'),padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),algorithm=hashes.SHA256(),label=None));require(len(secret)==32 and len(binary('iv'))==12 and len(binary('tag'))==16,'I5_CURRENT_CRYPTO_SHAPE_CHANGED')
    plain=AESGCM(secret).decrypt(binary('iv'),binary('ciphertext')+binary('tag'),aad);require(sha(plain)==sealed['plaintextSHA256'],'I5_CURRENT_SEALED_PLAINTEXT_CHANGED')
    payload=_capture.decoded(plain);require(set(payload)=={'buildId','attempt','files'} and payload['buildId']==build and payload['attempt']==run_id and type(payload['files']) is list and len(payload['files'])==9,'I5_CURRENT_SEALED_PAYLOAD_CHANGED')
    inventory={row['relative']:row for row in rows};out={}
    for row in payload['files']:
        require(set(row)=={'root','relative','sha256','bytes','base64'} and row['relative'] in inventory and {k:v for k,v in row.items() if k!='base64'}==inventory[row['relative']] and row['relative'] not in out,'I5_CURRENT_SEALED_MEMBER_ORIGIN_CHANGED')
        raw=base64.b64decode(row['base64'],validate=True);require(len(raw)==row['bytes'] and sha(raw)==row['sha256'],'I5_CURRENT_SEALED_MEMBER_BYTES_CHANGED');out[row['relative']]=raw
    require(set(out)==MEMBERS,'I5_CURRENT_SEALED_MEMBERS_CHANGED')
    binding=_capture.decoded(out['complete-capture-binding.json']);fields={'kind','producerBuildId','runId','source','revision','proofJobEnabled','beforeAfterHistoryIdentical','chartSha256','members'}
    require(set(binding)==fields and binding['kind']=='i5-current-prerequisite-final-capture-v1' and binding['producerBuildId']==build and binding['runId']==run_id and binding['source']==descriptor['source'] and binding['revision']==ref['revision'] and binding['proofJobEnabled'] is False and binding['beforeAfterHistoryIdentical'] is True,'I5_CURRENT_CAPTURE_BINDING_CHANGED')
    require(type(binding['members']) is list and len(binding['members'])==8 and all(type(row) is dict and set(row)=={'name','sha256','bytes'} for row in binding['members']),'I5_CURRENT_CAPTURE_MEMBERS_CHANGED')
    expected={row['name']:{k:row[k] for k in ('sha256','bytes')} for row in binding['members']};require(len(expected)==8 and set(expected)==MEMBERS-{'complete-capture-binding.json'} and all(expected[name]=={'sha256':sha(out[name]),'bytes':len(out[name])} for name in expected),'I5_CURRENT_CAPTURE_MEMBERS_CHANGED')
    require(out['history.before.json']==out['history.after.json'] and _capture.decoded(out['history.before.json'])==_capture.decoded(out['history.after.json']),'I5_CURRENT_CAPTURE_HISTORY_CHANGED')
    values=_capture.decoded(out['values.before.json']);require(values.get('mongodb',{}).get('backup',{}).get('proofJob',{}).get('enabled') is False and values.get('images',{}).get('api-gateway',{}).get('digest')==ref['gatewayDigest'],'I5_CURRENT_CAPTURE_OFF_GATEWAY_CHANGED')
    kinds={'deployment':'Deployment','statefulset':'StatefulSet','daemonset':'DaemonSet','cronjob':'CronJob','pod':'Pod','replicaset':'ReplicaSet','job':'Job','hpa':'HorizontalPodAutoscaler','configmap':'ConfigMap','serviceaccount':'ServiceAccount','secretproviderclasses.secrets-store.csi.x-k8s.io':'SecretProviderClass','networkpolicy':'NetworkPolicy'}
    for name,wanted in [('workloads.before.json',_capture.NATIVE_KINDS),('runtime.before.private.json',_capture.PROTECTED_KINDS)]:
        items=_capture.decoded(out[name]).get('items');require(type(items) is list and all(row.get('kind') in {kinds[k] for k in wanted} and row.get('metadata',{}).get('namespace')=='veyviz-staging' for row in items),'I5_CURRENT_CAPTURE_WORKLOAD_SCOPE_CHANGED')
    release=_capture.decoded(out['stored-release.before.private.json']);require(release['version']==ref['revision'] and release['name']==release['namespace']=='veyviz-staging' and release['info']['status']=='deployed','I5_CURRENT_CAPTURE_RELEASE_CHANGED')
    chart=json.dumps(release['chart'],sort_keys=True).encode();require(sha(chart)==binding['chartSha256']==ref['chartSha256'],'I5_CURRENT_CAPTURE_CHART_CHANGED')
    return (out,chart,plain) if include_plaintext else (out,chart)
