from pathlib import Path
import json, hashlib
b=Path(__file__).parent
prefix='full38-admission-after-history-fix-20261007-'
def read(name):return json.loads((b/(prefix+name)).read_text(encoding='utf-8'))
def pin(p):return {'path':str(p),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
def write(name,value):
 p=b/(prefix+name)
 p.open('x',encoding='utf-8').write(json.dumps(value,indent=2)+'\n')
 return pin(p)
manifest=read('final-candidate-manifest-DRAFT02.json')
manifest['rootReviewed']=True
manifest['rootExactFinalPacketAdoptionPending']=False
mp=write('final-candidate-manifest-ROOT-READY01.json',manifest)
compat=read('final-candidate-compatibility-DRAFT01.json')
compat['rootReviewed']=True
compat['rootReviewRequired']['reviewSatisfied']=True
compat['rootReviewDecision']['rootExactFinalPacketAdoptionPending']=False
cp=write('final-candidate-compatibility-ROOT-READY01.json',compat)
c=read('final-candidate-continuation-DRAFT02.json')
c['rootReviewed']=True
c['submissionReady']=True
c['rootReviewScope']['exactFinalPacketAdoptionPending']=False
c['rootReviewDecision']['rootExactPacketAdoptionPending']=False
c['finalCandidate']=mp
c['legacySigningCompatibility']=cp
pp=write('final-candidate-continuation-ROOT-READY01.json',c)
plan=read('final-candidate-selected38-plan-DRAFT01.json')
plan['packet']=pp
sp=write('final-candidate-selected38-plan-ROOT-READY01.json',plan)
command=read('final-candidate-authenticated-command-DRAFT01.json')
command['rootReviewed']=True
command['rootExactPacketAdoptionPending']=False
command['futureRootDerivativeOnly']=False
command.update(packet=pp,manifest=mp,compatibility=cp,selectedPlan=sp)
rp=write('final-candidate-authenticated-command-ROOT-READY01.json',command)
print(json.dumps({'readyCommand':rp,'packet':pp,'manifest':mp,'compatibility':cp,'selectedPlan':sp,'runner':command['runner'],'authenticatedGateLaunched':False}))
