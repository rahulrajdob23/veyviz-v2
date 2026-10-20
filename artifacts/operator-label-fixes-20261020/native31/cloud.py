import pathlib,subprocess,json,hashlib,sys,urllib.request,gzip,base64,re,tarfile
p=pathlib.Path(__file__).resolve().parent
old=p.parents[1]/'mobile-scoped-live-20261020/native30'
sha=lambda b:hashlib.sha256(b).hexdigest()
gcloud='C:/Users/rahul/AppData/Local/Google/Cloud SDK/google-cloud-sdk/bin/gcloud.cmd'
def gc(*args):return subprocess.check_output(['rtk','proxy',gcloud,*args])
def read(n):return json.loads((p/n).read_text())
def write(n,v): (p/n).write_text(json.dumps(v,indent=2)+'\n')
def api(path,data=None):
 token=gc('auth','print-access-token').decode().strip()
 request=urllib.request.Request('https://cloudbuild.googleapis.com/v1/projects/veyviz-staging/locations/asia-south1/builds'+path,data=None if data is None else json.dumps(data).encode(),headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'})
 with urllib.request.urlopen(request,timeout=60) as response:return json.load(response)
mode=sys.argv[1]
proof=read('preparation.json')
if mode=='upload':
 uri='gs://veyviz-staging_cloudbuild/source/operator-label-native31-'+proof['archiveSHA256']+'.tgz'
 gc('storage','cp',str(p/'source.tgz'),uri,'--project=veyviz-staging','--quiet')
 obj=json.loads(gc('storage','objects','describe',uri,'--format=json'))
 write('source.gcs.original.json',obj)
 bound=uri+'#'+str(obj['generation'])
 gc('storage','cp',bound,str(p/'source.readback.tgz'),'--project=veyviz-staging','--quiet')
 assert sha((p/'source.readback.tgz').read_bytes())==proof['archiveSHA256']
 with tarfile.open(p/'source.readback.tgz') as archive:
  manifest=json.load(archive.extractfile('source-manifest.json'))
  assert manifest['sourceRevision']==proof['sourceRevision']
  for f in manifest['files']:assert sha(archive.extractfile(f['path']).read())==f['sha256'],f['path']
 source={'storageSource':{'bucket':'veyviz-staging_cloudbuild','object':obj['name'],'generation':str(obj['generation'])}}
 write('source.validation.json',{**proof,'source':source,'allArchiveMemberHashesReadbackVerified':True})
 check=json.loads((old/'checks.r4.request.json').read_text())
 check['source']=source;check['tags']=['operator-label-native31-live-checks']
 check['steps'][1]['args'][1]=check['steps'][1]['args'][1].replace('mobile-scoped-live-20261020/checks','operator-label-fixes-20261020/native31/checks')
 write('checks.request.json',check)
 native=read('native.request.template.json');native['source']=source
 native['steps'][1]['env']+=['MOBILE_QUALIFICATION_BUILD_ID=PENDING_ACTUAL_PASS','MOBILE_ARCHIVE_SHA256='+proof['archiveSHA256'],'MOBILE_SOURCE_GENERATION='+str(obj['generation']),'MOBILE_HELPER_SHA256='+proof['helperSHA256']]
 write('native.request.json',native)
 print(json.dumps({'archiveVerified':True,'source':source}))
elif mode in ['checks','native']:
 assert not (p/(mode+'.submission.original.json')).exists(),'Already submitted'
 request=read(mode+'.request.json');validation=read('source.validation.json')
 assert request['source']==validation['source'] and validation['allArchiveMemberHashesReadbackVerified']
 if mode=='native':
  actual=api('/'+read('checks.submission.original.json')['metadata']['build']['id'])
  write('checks.provider.terminal.original.json',actual)
  assert actual['status']=='SUCCESS' and actual['source']==request['source']
  expected=read('checks.request.json')['steps'][0];observed=actual['steps'][0]
  assert observed['status']=='SUCCESS' and observed['args']==[a.replace('$$','$') for a in expected['args']] and observed['env']==expected['env']
  labels=api('/468a2b91-d0a0-4881-ac23-1324fca32d00');write('labels.provider.original.json',labels)
  assert labels['status']=='SUCCESS'
  assert proof['sourceRevision'] in json.dumps(labels['source'])
  assert sha((p/'native-helper.cjs').read_bytes())==proof['helperSHA256']
  encoded=re.search(r"Buffer.from\('([A-Za-z0-9+/=]+)','base64'\)",request['steps'][1]['args'][1])[1]
  assert gzip.decompress(base64.b64decode(encoded))==(p/'native-helper.cjs').read_bytes()
  request['steps'][1]['env']=[e.replace('PENDING_ACTUAL_PASS',actual['id']) for e in request['steps'][1]['env']]
  assert 'PENDING_' not in json.dumps(request)
  write('native.dispatched-request.json',request)
  write('native.dispatch-guard.actual.json',{'source':request['source'],'sourceRevision':proof['sourceRevision'],'actualQualificationBuildId':actual['id'],'labelQualificationBuildId':labels['id'],'qualificationStatus':'SUCCESS','helperSHA256':proof['helperSHA256'],'archiveSHA256':proof['archiveSHA256'],'sameGenerationVerified':True})
 actual=api('',request);write(mode+'.submission.original.json',actual)
 print(json.dumps({k:actual['metadata']['build'][k] for k in ['id','status']}))
elif mode=='poll':
 kind=sys.argv[2];bid=read(kind+'.submission.original.json')['metadata']['build']['id']
 actual=api('/'+bid);write(kind+'.provider.latest.original.json',actual)
 print(json.dumps({'id':bid,'status':actual['status'],'steps':[{k:s.get(k) for k in ['id','status']} for s in actual['steps']]}))
elif mode=='artifact':
 bid=read('native.submission.original.json')['metadata']['build']['id']
 actual=api('/'+bid);write('native.provider.terminal.original.json',actual)
 assert actual['status']=='SUCCESS' and all(s['status']=='SUCCESS' for s in actual['steps'])
 request=read('native.dispatched-request.json');assert actual['source']==request['source']
 assert all(actual['substitutions'][k]==v for k,v in request['substitutions'].items())
 def expanded(value):
  values={**request['substitutions'],'BUILD_ID':bid}
  escaped=value.replace('$$','\x00ESCAPED_DOLLAR\x00')
  escaped=re.sub(r'\$\{([_A-Z0-9]+)\}|\$([_A-Z][A-Z0-9_]*)',lambda match:values.get(match.group(1) or match.group(2),match.group(0)),escaped)
  return escaped.replace('\x00ESCAPED_DOLLAR\x00','$')
 for expected,observed in zip(request['steps'],actual['steps']):
  assert observed['name']==expected['name'] and observed['args']==[expanded(a) for a in expected['args']]
  assert observed.get('env',[])==[expanded(e) for e in expected.get('env',[])]
 prefix=request['substitutions']['_OUTPUT_URI']+'/'+bid+'/'
 metadata={}
 for name in ['native-build-receipt.json','MainActivity.packaged-dex.txt','Veyviz-Mobile-operator-label-v31.apk']:
  obj=json.loads(gc('storage','objects','describe',prefix+name,'--format=json'));metadata[name]=obj
  gc('storage','cp',prefix+name+'#'+str(obj['generation']),str(p/name),'--project=veyviz-staging','--quiet')
 write('artifact.gcs.original.json',metadata)
 receipt=read('native-build-receipt.json')
 assert receipt['sourceRevision']==proof['sourceRevision'] and receipt['cloudBuildId']==bid and receipt['versionCode']==31
 assert receipt['package']=='ai.veyviz.mobile.v1' and receipt['certificateSHA256']=='7e137dec183946c830aaafe8f214a24cf58dd861ff9d8e025c0ad6cfb45a1000'
 assert receipt['protectedActivityUnchanged'] and receipt['packagedFlagSecureVerified']
 assert sorted(receipt['packagedABIs'])==sorted(['arm64-v8a','armeabi-v7a','x86','x86_64'])
 assert receipt['qualificationBuildId']==read('native.dispatch-guard.actual.json')['actualQualificationBuildId']
 assert receipt['archiveSHA256']==proof['archiveSHA256'] and receipt['sourceGeneration']==request['source']['storageSource']['generation']
 assert receipt['helperSHA256']==proof['helperSHA256'] and receipt['manifestSHA256']==proof['manifestSHA256']
 for f in receipt['files']:assert sha((p/f['name']).read_bytes())==f['sha256'] and (p/f['name']).stat().st_size==f['bytes']
 summary={k:v for k,v in receipt.items() if k!='compositeSource'}
 summary['qualifiedManifestFileCount']=len(receipt['compositeSource']['files'])
 summary['allArtifactIdentityAndBindingChecksPassed']=True
 write('native-build-receipt.summary.json',summary)
 print(json.dumps(summary))
