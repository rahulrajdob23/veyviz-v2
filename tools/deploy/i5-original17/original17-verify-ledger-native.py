# Cloud-only verification of the original e176 provider record and its exact source/config.
import base64,hashlib,json,os,pathlib
p=pathlib.Path('/run/veyviz-private/capture-proof-'+os.environ['BUILD_ID']);sha=lambda b:hashlib.sha256(b).hexdigest()
provider=(p/'ledger-provider.original.json').read_bytes();archive=(p/'ledger-source.tar.gz').read_bytes();config=(p/'ledger-build-config.json').read_bytes()
assert sha(provider)=='5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e'
assert sha(archive)=='938f0c6e838cff5e29f76bda89265670bd6ed2d262d1b5be0702fafa3aa5e4d5'
assert sha(config)=='d0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5'
n=json.loads(provider);c=json.loads(config);source={'bucket':'veyviz-staging_cloudbuild','object':'source/1793690800.434464-e2a6cac564704e56b19fe37c8a706f63.gz','generation':'1793690807760378'}
assert n['id']=='e1762bcd-3ca3-4b12-bcc6-9a8f9a930d05' and n['projectId']=='veyviz-staging' and n['status']=='SUCCESS' and n['source']['storageSource']==source and n['sourceProvenance']['resolvedStorageSource']==source
key='gs://'+source['bucket']+'/'+source['object']+'#'+source['generation'];assert any(h['type']=='SHA256' and base64.b64decode(h['value'],altchars=b'-_',validate=True).hex()==sha(archive) for h in n['sourceProvenance']['fileHashes'][key]['fileHash'])
def resolved(x):
 if isinstance(x,str):return x.replace('$$','$').replace('${BUILD_ID}',n['id']).replace('$BUILD_ID',n['id'])
 if isinstance(x,list):return [resolved(y) for y in x]
 if isinstance(x,dict):return {k:resolved(v) for k,v in x.items()}
 return x
steps=[{k:v for k,v in s.items() if k not in ['status','timing','pullTiming','exitCode']} for s in n['steps']];assert steps==resolved(c['steps']) and all(s['status']=='SUCCESS' for s in n['steps'])
images=n['results']['images'];assert len(images)==2 and {i['digest'] for i in images}=={'sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee','sha256:fb58b785f361db07d4be309119649858a79c432bc46d677dc601bb852f3b2af6'} and all(i['name'].split(':')[0]=='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/operations-ledger-service' for i in images)
(p/'i5-qualified-pins.json').write_text(json.dumps({'providerSha256':sha(provider),'archiveSha256':sha(archive),'configSha256':sha(config),'providerId':n['id'],'nativeParentSourceRevision':'f86c44ffb12efeffa08bbedd48aa6d777282cc8a','floorDigest':next(i['digest'] for i in images if i['digest']=='sha256:d6ad9294ab1c1f93c1cf8d78c9ff188ae0c17d8e8e54a9dd1bf99858e32602ee')})+'\n')
