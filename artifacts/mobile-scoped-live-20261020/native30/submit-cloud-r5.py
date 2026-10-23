import pathlib,subprocess,json,urllib.request,sys,hashlib,base64,re,gzip
p=pathlib.Path(__file__).resolve().parent;kind=sys.argv[1]
request=p/(kind+'.request.json');response=p/(kind+'.submission.original.json')
assert not response.exists(),'Existing submission: inspect before dispatch'
token=subprocess.check_output(['C:/Users/rahul/AppData/Local/Google/Cloud SDK/google-cloud-sdk/bin/gcloud.cmd','auth','print-access-token'],text=True).strip()
payload=request.read_bytes()
if kind.startswith('native'):
 assert kind=='native.r5','Only reviewed guarded native dispatch is supported'
 sha=lambda b:hashlib.sha256(b).hexdigest()
 review=json.loads((p/'audit-r5.review.json').read_text());native=json.loads(payload)
 assert sha(payload)==review['nativeRequestSHA256'],'Native request changed after review'
 checkfile=p/'checks.r4.request.json';assert sha(checkfile.read_bytes())==review['checkRequestSHA256'],'Check request changed after review'
 check=json.loads(checkfile.read_text());assert sha(json.dumps(check['steps'][0],sort_keys=True).encode())==review['checkCommandSHA256']
 helper=(p/'native-r5-helper.cjs').read_bytes();assert sha(helper)==review['helperSHA256']
 encoded=re.search(r"Buffer.from\('([A-Za-z0-9+/=]+)','base64'\)",native['steps'][1]['args'][1]);assert encoded and gzip.decompress(base64.b64decode(encoded[1]))==helper
 assert native['source']==check['source']==review['source']
 assert sha((p/'full-r3.manifest.json').read_bytes())==review['manifestSHA256']
 proof=json.loads((p/'full-r3.validation-receipt.json').read_text());assert proof['archiveSHA256']==review['archiveSHA256'] and proof['source']==review['source'] and proof['allArchiveMemberHashesReadbackVerified']
 submitted=json.loads((p/'checks.r4.submission.original.json').read_text());gate=submitted['metadata']['build']['id'];assert re.fullmatch(r'[a-f0-9-]{36}',gate)
 url='https://cloudbuild.googleapis.com/v1/projects/veyviz-staging/locations/asia-south1/builds/'+gate
 with urllib.request.urlopen(urllib.request.Request(url,headers={'Authorization':'Bearer '+token}),timeout=60) as r:actual=json.load(r)
 (p/'checks.r4.provider.terminal.original.json').write_text(json.dumps(actual,indent=2)+'\n')
 assert actual['status']=='SUCCESS','Actual qualification is not successful'
 assert actual['source']==review['source'],'Actual qualified source differs'
 expected=check['steps'][0];observed=actual['steps'][0]
 assert observed['status']=='SUCCESS' and actual['steps'][-1]['status']=='SUCCESS'
 assert observed['name']==expected['name'] and observed['env']==expected['env'] and observed['args']==[a.replace('$$','$') for a in expected['args']],'Actual qualification command differs from review'
 native['steps'][1]['env']=[e.replace('PENDING_ACTUAL_R4_PASS',gate) for e in native['steps'][1]['env']]
 assert any(e=='MOBILE_QUALIFICATION_BUILD_ID='+gate for e in native['steps'][1]['env'])
 assert 'PENDING_' not in json.dumps(native)
 binding={'actualQualificationBuildId':gate,'actualQualificationStatus':actual['status'],'sameGenerationAndArchiveSHA':True,'source':review['source'],'archiveSHA256':review['archiveSHA256'],'reviewedCheckCommandSHA256':review['checkCommandSHA256'],'helperSHA256':review['helperSHA256'],'nativeDispatchAllowed':True}
 (p/'native.r5.dispatch-guard.actual.json').write_text(json.dumps(binding,indent=2)+'\n');payload=(json.dumps(native,indent=2)+'\n').encode();(p/'native.r5.dispatched-request.json').write_bytes(payload)
req=urllib.request.Request('https://cloudbuild.googleapis.com/v1/projects/veyviz-staging/locations/asia-south1/builds',data=payload,headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'},method='POST')
try:
 with urllib.request.urlopen(req,timeout=60) as r:actual=json.load(r)
except urllib.error.HTTPError as error:
 body=error.read();(p/(kind+'.submission-rejected.original.json')).write_bytes(body);print(body.decode());raise
response.write_text(json.dumps(actual,indent=2)+'\n')
print(json.dumps({k:actual['metadata']['build'][k] for k in ['id','status']}))
