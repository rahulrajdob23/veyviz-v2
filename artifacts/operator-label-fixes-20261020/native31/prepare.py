import pathlib, subprocess, tarfile, io, json, hashlib, gzip, base64, re

p=pathlib.Path(__file__).resolve().parent
repo=pathlib.Path('C:/Users/rahul/.codex/worktrees/web-scoped-live/veyviz-mobile-app-v2')
old=p.parents[1]/'mobile-scoped-live-20261020/native30'
revision='7577eaada9b55f432e1fbe2114b4e67029611d03'
sha=lambda b:hashlib.sha256(b).hexdigest()
def git(*args): return subprocess.check_output(['rtk','proxy','git','-C',str(repo),*args])
assert git('rev-parse','HEAD').decode().strip()==revision
assert not git('status','--porcelain').strip()
assert not any(x.startswith('160000') for x in git('ls-tree','-r',revision).decode().splitlines())
raw=git('archive',revision)
files=[]
with tarfile.open(fileobj=io.BytesIO(raw)) as source,tarfile.open(p/'source.tgz','w:gz',compresslevel=1) as target:
 for m in source:
  if m.isfile():
   b=source.extractfile(m).read()
   assert not b.startswith(b'version https://git-lfs.github.com/spec/v1'),m.name
   files.append({'path':m.name,'sha256':sha(b)})
   target.addfile(m,io.BytesIO(b))
  else:target.addfile(m)
 manifest={'sourceRevision':revision,'versionCode':31,'files':files,'fullGitArchive':True,'submodules':0,'lfsPointers':0}
 b=(json.dumps(manifest,indent=2)+'\n').encode();m=tarfile.TarInfo('source-manifest.json');m.size=len(b);target.addfile(m,io.BytesIO(b))
(p/'source-manifest.json').write_bytes(b)
before=json.loads((old/'full-r3.manifest.json').read_text())
before={f['path']:f['sha256'] for f in before['files']}
protected=[f for f in files if f['path'].startswith('apps/mobile/') and any(x in f['path'] for x in ['/plugins/','/native/','app.json','eas.json','package.json'])]
comparison=[{**f,'native30SHA256':before.get(f['path']),'equal':f['sha256']==before.get(f['path'])} for f in protected]
(p/'native-config-comparison.json').write_text(json.dumps(comparison,indent=2)+'\n')
helper=(old/'native-r5-helper.cjs').read_text()
oldguard="if (sourceManifest.baseline !== 'd6d1ccc2b4569783ab1146c6ce74dc4cb011a8da' || sourceManifest.sourceRevision !== process.env.MOBILE_SOURCE_REVISION || sourceManifest.changed.length !== 4) throw new Error('Qualified composite source required');"
newguard="if (sourceManifest.sourceRevision !== '"+revision+"' || sourceManifest.sourceRevision !== process.env.MOBILE_SOURCE_REVISION || sourceManifest.versionCode !== versionCode || !sourceManifest.fullGitArchive) throw new Error('Exact qualified label source required');"
assert helper.count(oldguard)==1
helper=helper.replace(oldguard,newguard).replace('Veyviz-Mobile-live-fixed-v','Veyviz-Mobile-operator-label-v')
(p/'native-helper.cjs').write_bytes(helper.encode())
request=json.loads((old/'native.r5.dispatched-request.json').read_text())
request.pop('source');request['tags']=['operator-label-native31']
request['substitutions'].update(_SOURCE_REVISION=revision,_VERSION_CODE='31',_OUTPUT_URI='gs://veyviz-staging-release-evidence/operator-label-fixes-20261020/native31')
command=request['steps'][1]['args'][1]
encoded=base64.b64encode(gzip.compress(helper.encode(),mtime=0)).decode()
command,n=re.subn(r"Buffer.from\('[A-Za-z0-9+/=]+','base64'\)","Buffer.from('"+encoded+"','base64')",command);assert n==1
request['steps'][1]['args'][1]=command
request['steps'][1]['env']=[e for e in request['steps'][1]['env'] if not e.startswith(('MOBILE_QUALIFICATION_BUILD_ID=','MOBILE_ARCHIVE_SHA256=','MOBILE_SOURCE_GENERATION=','MOBILE_HELPER_SHA256='))]
archivehash=sha((p/'source.tgz').read_bytes())
(p/'native.request.template.json').write_text(json.dumps(request,indent=2)+'\n')
proof={'sourceRevision':revision,'archiveSHA256':archivehash,'memberCount':len(files)+1,'manifestSHA256':sha(b),'helperSHA256':sha(helper.encode()),'sourceArchiveBytes':(p/'source.tgz').stat().st_size,'reusedLabelQualification':'468a2b91-d0a0-4881-ac23-1324fca32d00','native30QualificationNotReused':True,'helperChanges':['exact source manifest binding','artifact filename only'],'packageConfigReviewRequired':[f['path'] for f in comparison if not f['equal']]}
(p/'preparation.json').write_text(json.dumps(proof,indent=2)+'\n')
print(json.dumps(proof))
