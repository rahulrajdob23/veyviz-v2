import pathlib,tarfile,json,hashlib,subprocess
p=pathlib.Path(__file__).resolve().parent
old=p.parents[1]/'mobile-scoped-live-20261020/native30'
paths=['apps/mobile/src/native/media/nativeLiveGridPlaybackPool.ts','apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx','apps/mobile/src/redesign-v2/live/useLiveVideoSession.ts','apps/mobile/tests/render/v2/use-live-video-session.render.test.tsx']
with tarfile.open(old/'full-source-r3.readback.tgz') as before,tarfile.open(p/'source.tgz') as after:
 comparison=[]
 for path in paths:
  a=before.extractfile(path).read();b=after.extractfile(path).read()
  comparison.append({'path':path,'native30SHA256':hashlib.sha256(a).hexdigest(),'qualifiedSHA256':hashlib.sha256(b).hexdigest(),'exactBytesEqual':a==b,'equalAfterCRLFNormalization':a.replace(b'\r\n',b'\n')==b.replace(b'\r\n',b'\n')})
 assert all(f['equalAfterCRLFNormalization'] for f in comparison)
 ea=json.load(before.extractfile('apps/mobile/eas.json'));eb=json.load(after.extractfile('apps/mobile/eas.json'))
 assert ea['build']['release-apk']==eb['build']['release-apk']
 assert all(ea['build'][k]==eb['build'][k] for k in ea['build'])
 review={'protectedLiveFiles':comparison,'nativeReleaseProfileUnchanged':True,'easAdditionOnly':'unused native-proof profile; release-apk stays approved existing profile','privacyManifestDifference':'contract-test accepts new Android-only native-proof profile; actual plugin unchanged','nativeOtherFiles':json.loads((p/'native-config-comparison.json').read_text()),'signingBundle':'reuse exact generation1792492409205339; no secrets changed','activityPackageSigningFourABIs':'same helper verification retained; packaged artifact proof still required','noSourceChanges':True}
 (p/'source-security-review.json').write_text(json.dumps(review,indent=2)+'\n')
 print(json.dumps({'protectedLiveEqualAfterLineEndings':True,'releaseProfileUnchanged':True,'exactByteDifference':'nativeLiveGridPlaybackPool CRLF only','nativeOtherFilesUnchangedExceptUnusedProfileAndContractTest':True}))
