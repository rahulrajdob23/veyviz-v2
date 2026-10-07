from pathlib import Path
import json, hashlib
b=Path(__file__).parent
prefix='full38-admission-after-history-fix-20261007-'
private=Path('C:/secure/acceptance-runtime-c7e7c7a-20261007-final05')
pin=lambda p:{'path':str(p),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
prep=json.loads((b/(prefix+'final-runtime-preparation-DRAFT01.json')).read_text(encoding='utf-8'))
baseline=json.loads(Path(prep['capturedBaseline']['path']).read_text(encoding='utf-8'))
oldargs=Path('C:/secure/acceptance-runtime-d0ac6a7a-20261007-final03/native-final-render-arguments.json')
args=json.loads(oldargs.read_text(encoding='utf-8'))
old='C:/secure/acceptance-runtime-d0ac6a7a-20261007-final03/'
substitutions={old+'runtime-current-values-candidate.yaml':prep['privateRuntimeValues']['path'],old+'terraform-runtime.values.yaml':old+'terraform-runtime.post-apply.values.yaml',old+'tailscale-runtime.values.yaml':old+'tailscale-runtime.post-apply.values.yaml',str(b/(prefix+'runtime-current38-image-values.yaml')):str(b/(prefix+'final-runtime-image-values-DRAFT01.yaml')),str(b/(prefix+'runtime-current38-tailscale-image-values.yaml')):str(b/(prefix+'final-runtime-tailscale-image-values-DRAFT01.yaml'))}
normalize=lambda s:s.replace('\\','/')
for key,values in args.items():
 args[key]=[next((v for k,v in substitutions.items() if normalize(value)==normalize(k)),value) for value in values]
 assert args[key][0]=='template'
 assert '--dry-run=server' in args[key] and '--is-upgrade' in args[key]
 assert not any(x in args[key] for x in ['upgrade','install','uninstall','delete','rollback'])
outargs=private/'final-native-render-arguments-DRAFT01.json'
outargs.open('x',encoding='utf-8').write(json.dumps(args,indent=2)+'\n')
valuespins=[]
for values in args.values():
 for i,value in enumerate(values[:-1]):
  if value in ['--values','-f']:valuespins.append(pin(Path(values[i+1])))
source=json.loads((b/(prefix+'final-candidate-authenticated-command-ROOT-READY01.json')).read_text(encoding='utf-8'))['sourcePins']
packet={'schema':1,'kind':'exact-final-c7-native-server-render-DRAFT','rootReviewed':False,'executorCommit':prep['currentExecutorCommit'],'canonicalFinal38MustPass':True,'renderArguments':pin(outargs),'wholeValuesPins':valuespins,'sourcePins':source,'baseline':prep['capturedBaseline'],'privateKubeConfig':pin(Path(baseline['privateNativeAdcKubeConfig']['path'])),'credentialPath':'C:/secure/veyviz-staging-terraform-sa.json','readOnly':True,'helmOperations':['template --dry-run=server --is-upgrade','template --dry-run=server --is-upgrade'],'beforeRevisions':{'hub':139,'tailscale':98},'privateOutputs':{'hub':str(private/'native-final-c7-hub01.yaml'),'tailscale':str(private/'native-final-c7-tailscale01.yaml')},'publicResult':str(b/(prefix+'final-runtime-native-render-result01.json')),'separateTailscaleResourceHashRequired':True,'preserveAdminRuntime':False,'newJobs':0,'newScans':0,'terraformApply':False,'helmMutation':False,'sharedKubeConfigMutation':False,'defaultAtomicRollbackPreserved':True,'heldUntilRootExactReadOnlyRenderAdoption':True}
p=b/(prefix+'final-runtime-native-render-DRAFT01.json')
p.open('x',encoding='utf-8').write(json.dumps(packet,indent=2)+'\n')
print(json.dumps({'draft':pin(p),'privateArguments':pin(outargs),'valuesFilesPinned':len(valuespins),'rootReviewed':False,'readOnlyRenderExecuted':False}))
