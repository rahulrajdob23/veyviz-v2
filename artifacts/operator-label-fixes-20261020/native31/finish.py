import pathlib,json,hashlib,re,subprocess,os
p=pathlib.Path(__file__).resolve().parent
repo=p.parents[2]
def write(name,value):(p/name).write_text(json.dumps(value,indent=2)+'\n',encoding='utf-8')
rollback=repo/'artifacts/mobile-scoped-live-20261020/native30/Veyviz-Mobile-live-fixed-v30.apk'
rollbackHash=hashlib.sha256(rollback.read_bytes()).hexdigest()
assert rollbackHash=='181afc6769b98a288684a634c9749cd96cf49ffcc063f155ac544f0994e7ba75'
write('native30-rollback-preserved.json',{'path':str(rollback),'sha256':rollbackHash,'bytes':rollback.stat().st_size,'preservedAfterVersion31Install':True,'notInstalledAsDowngrade':True})
write('v31-fullscreen-power-observation.json',{'source':'Transcribed bounded actual adb dumpsys power output in this execution trace, after fullscreen frame capture and before later LIVE hierarchy','originalLines':['mWakefulness=Awake','mIsPowered=true','mScreenOffTimeoutSetting=600000'],'notFreshLaterRead':True})
write('v31-fullscreen-settled.invalid.json',{'attempt':'v31-fullscreen-settled','accepted':False,'reason':'uiautomator could not get idle state; no stale hierarchy accepted','validAlternative':'v31-fullscreen-after-window.xml plus original renderer lines'})
write('device-acceptance.json',{
 'sourceRevision':'7577eaada9b55f432e1fbe2114b4e67029611d03','cloudBuildId':'ae364713-339f-4388-89d3-958799c2f63b','qualificationBuildId':'a1a4eeb1-32a1-46cb-ac96-e71025ab771f','versionCode':31,
 'installedExactArtifact':True,'actor':'Kapil Krishna','workspace':'Gated Community','humanReportedUnlock':True,'actorSwitchOrCredentialEntry':False,'grantsChanged':False,
 'findings':{'L10':{'status':'OPEN','observed':'Notifications not exposed in current actor More menu','positiveLabelsVerified':False},'L11':{'status':'OPEN','observed':'Grouped Alerts explicitly unavailable to current actor; raw-list navigation not established','positiveLabelsVerified':False},'L12':{'status':'OPEN','observed':'Insights has no site available to this actor','positiveLabelsVerified':False},'L26-mobile':{'status':'OPEN','observed':'Incident detail/count unreachable under current actor','actualSingularPluralVerified':False}},
 'live':{'fiveGridStreamsObserved':True,'gridWindowSeconds':53,'fullscreenFramesObserved':355,'fullscreenSustainedPass':False,'fullscreenObservation':'8 positive intervals followed by4 zero received/rendered intervals while later UI still LIVE; cause not established','returnFiveStreamsObserved':True,'returnWindowSeconds':62,'returnPerRendererPositiveIntervals':[14,14,14,14,10],'perceivedFullscreenBrightness':'NOT_CONFIRMED','foreignScopeNegative':'NOT_RUN_ON_31'},
 'settings':{'stayAwakeBefore':0,'stayAwakeAfter':0,'brightnessBefore':255,'brightnessAfter':255,'brightnessModeBefore':0,'brightnessModeAfter':0,'notificationPermissionBefore':'granted','notificationPermissionAfter':'granted','biometricControlsChanged':False,'FLAG_SECUREPackagedAndRuntime':True},
 'effectWindowEndedAt':'2026-10-20T16:17:28Z','persistentLogcatOrScheduler':False,'explicitRegistrationProviderOrFCMTrial':False,'serverInfraOrConfigurationEffects':False,'postPhoneProviderCounterProof':'Root-owned; not claimed from inherited release189 proof','nativeReadinessAwarded':False,
})
exclude={'source-manifest.json','native-build-receipt.json','native.request.template.json','native.request.json','native.provider.latest.original.json','checks.provider.latest.original.json','labels.provider.original.json','before.xml'}
files=[]
for file in sorted(p.iterdir()):
 if not file.is_file() or file.name in exclude or file.suffix not in ['.json','.xml','.txt','.py','.cjs']:continue
 if file.name.startswith('v31-fingerprint-pending'):continue
 if '.actor-match.' in file.name and file.name!='v31-unlock.actor-match.json':continue
 if file.name in ['evidence-index.json','commit-files.json']:continue
 files.append(file)
# Check exact operator credentials in memory; never print their values.
records=re.split(r'\r?\n\s*\r?\n',pathlib.Path('C:/secure/staging-creds.txt').read_text().strip())
secrets=[m.group(2).strip().encode() for record in records for m in re.finditer(r'(?im)^(username|password)\s*:\s*(.+)$',record)]
for file in files:
 data=file.read_bytes()
 assert not any(secret and secret in data for secret in secrets),'Credential value found; do not stage '+file.name
write('evidence-index.json',{'files':[{'name':f.name,'bytes':f.stat().st_size,'sha256':hashlib.sha256(f.read_bytes()).hexdigest()} for f in files],'binaryOrCredentialFilesCommitted':False})
files.append(p/'evidence-index.json')
doc=repo/'docs/operations/operator-label-fixes-20261020/MOBILE-EVIDENCE.md'
files.append(doc)
paths=[str(f.relative_to(repo)).replace('\\','/') for f in files]
write('commit-files.json',paths)
subprocess.run(['rtk','git','add','-f','--',*paths],cwd=repo,check=True)
print(json.dumps({'ownedEvidenceFilesStaged':len(paths),'bytes':sum(f.stat().st_size for f in files),'operatorCredentialScanPassed':True,'rollbackPreserved':True}))
