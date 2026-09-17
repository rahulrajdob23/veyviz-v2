"""Verifies this implementation package, not the Veyviz application."""
from pathlib import Path
from collections import defaultdict, deque
import csv, json, hashlib, sys, zipfile
from jsonschema import Draft202012Validator, FormatChecker
ROOT = Path(__file__).resolve().parents[1]
results=[]
def check(name, condition, detail=''):
    results.append({'check':name,'passed':bool(condition),'detail':detail})
def load(p): return json.loads((ROOT/p).read_text())
packs=load('controls/PACK_REGISTRY.json')
check('45 scoped packs', len(packs)==45)
check('one prompt per pack',all((ROOT/p['prompt']).is_file() for p in packs))
check('all full packs exist', all((ROOT/p['path']).is_file() for p in packs))
source=load('controls/ZIP_PACK_MAPPING.json')
check('21 source packs',len(source)==21)
for p in source:
    original=(ROOT/'sources/two_handoffs_original'/p['pack_path']).read_text()
    wrapper=(ROOT/f"packs/FIX-{p['key']}.md").read_text()
    check('source pack unchanged in wrapper '+p['key'],original.strip() in wrapper)
trace=list(csv.DictReader((ROOT/'controls/SOURCE_JOB_TEST_TRACE.csv').open()))
check('169 source jobs preserved', sum(r['kind']=='implementation_job' for r in trace)==169)
check('149 source tests preserved', sum(r['kind']=='verification_case' for r in trace)==149)
check('all318 trace IDs unique',len(set(r['source_id'] for r in trace))==318)
check('all source packs before Dashboard', all(r['release'].startswith('R1') for r in trace))
# Original archive members were copied byte-for-byte; test originals against archive.
archive=ROOT/'sources/OWNER_ORIGINAL_TWO_HANDOFFS.zip'
if archive.exists():
    with zipfile.ZipFile(archive) as z:
        items=[i for i in z.infolist() if not i.is_dir()]
        common_prefix='Veyviz_Two_Handoffs_Execution_Package/'
        ok=True
        for i in items:
            rel=i.filename[len(common_prefix):] if i.filename.startswith(common_prefix) else i.filename
            target=ROOT/'sources/two_handoffs_original'/rel
            if not target.is_file() or hashlib.sha256(target.read_bytes()).digest()!=hashlib.sha256(z.read(i)).digest():
                ok=False;break
        check('original archive files retained byte-identical',ok,f'{len(items)} members')
# graph requires manual gates as nodes, not automatic claim of runtime completion
g=load('controls/IMPLEMENTATION_GRAPH.json');nodes=set(g['nodes']);deg={x:0 for x in nodes};adj=defaultdict(list)
unknown=[]
for a,b in g['edges']:
    if a not in nodes or b not in nodes:unknown.append([a,b]);continue
    adj[a].append(b);deg[b]+=1
q=deque(x for x in nodes if deg[x]==0);ordered=[]
while q:
    x=q.popleft();ordered.append(x)
    for y in adj[x]:
        deg[y]-=1
        if deg[y]==0:q.append(y)
check('graph references exist',not unknown,str(unknown))
check('acyclic execution graph',len(ordered)==len(nodes))
for dep,child in [('R1D-GATE','R2-START'),('R2-GATE','R3-START'),('R3-GATE','R4-START')]:check('required release order '+dep+' -> '+child,[dep,child] in g['edges'])
resources=load('controls/RESOURCE_OWNERSHIP.json')
check('resources all declared',all(set(p['resources'])<=set(resources) for p in packs))
def can_parallel(a,b):return not(set(a['resources'])&set(b['resources']))
byid={p['id']:p for p in packs}
check('two Alerts writers refused',not can_parallel(byid['FIX-E01'],byid['FIX-E03']))
check('two Analytics writers refused',not can_parallel(byid['FIX-D03'],byid['FIX-D08']))
check('independent owners can parallelize',can_parallel(byid['FIX-D03'],byid['FIX-E03']))
check('payments held',byid['PAY-01']['status']=='HELD_OWNER_ORDER')
check('new database held',byid['BEN-01']['status']=='HELD_NO_TRIGGER')
state=load('controls/PROGRAM_STATE.json');check('P0 closed',state['p0']['status']=='CLOSED_OWNER_CONFIRMED')
check('no runtime claimed',state['liveTesting']=='NOT_RUN' and state['manualTesting']=='NOT_RUN')
screens=load('ui/SCREEN_MAP_94.json')
check('94 unique screen IDs',len(screens)==94 and len({x['screenId'] for x in screens})==94)
check('94 image-first briefs exist',all((ROOT/f"ui/briefs/{x['screenId']}.md").is_file() for x in screens))
check('all screen function maps exist',all((ROOT/x['functionalMap']).is_file() for x in screens))
check('image generation not falsely claimed',all(x['imageStatus']=='NOT_GENERATED' and not x['generatedImagePaths'] for x in screens))
required={'elementId','label','component','dataOwnerOrContract','userAction','nextStep','permissionAction','states','testId'}
for p in (ROOT/'ui/maps').glob('*.json'):
    elems=json.loads(p.read_text())['elements'];check('function map complete '+p.stem,all(required<=set(x) for x in elems))
check('checkout views held',all(x['release']=='R8' for x in screens if 72<=int(x['screenId'][1:])<=77))
features=load('controls/FEATURE_LIFECYCLE_MATRIX.json')
check('65 unique feature recipes retained',len(features)==65 and len({x['featureKey'] for x in features})==65)
check('no footfall falsely deferred as fall',all(x['programmeRelease']=='R5' for x in features if x['featureKey'].startswith('footfall.')))
roles=load('contracts/CAMERA_ROLE_REGISTRY.json')
check('14 concrete role profiles',len(roles)==14)
check('role recommendations resolve to real catalogue keys',all(not x['unresolvedRecipeMappings'] for x in roles))
schema=load('contracts/core-contracts.json')
Draft202012Validator.check_schema(schema);check('strict example-schema meta-valid',True)
for ex in load('examples/INDEX.json'):
    s={**schema,'$ref':'#/$defs/'+ex['definition']}
    errs=list(Draft202012Validator(s,format_checker=FormatChecker()).iter_errors(load(ex['file'])))
    check('valid fixture '+ex['file'],not errs,'; '.join(e.message for e in errs))
# Negative shapes must actually fail.
negative=[('unknown fixed severity','SeverityProfile',{'kind':'fixed','severity':'urgent'}),('confidence cannot be85','BaseFinding',{**load('examples/base_alert.json'),'confidence':85}),('unavailable is not numeric zero','Reading',{'status':'unavailable','value':0,'unit':'people','reason':'stale','observedAt':'2026-09-04T17:12:00Z'}),('arbitrary source fields forbidden','BaseFinding',{**load('examples/base_alert.json'),'notifications':['outside']}),('free text is not rule condition','RuleCondition',{'kind':'text','prompt':'alert for anyone'})]
for name,defn,body in negative:
    check('negative fixture '+name,not Draft202012Validator({**schema,'$ref':'#/$defs/'+defn},format_checker=FormatChecker()).is_valid(body))
latest=load('controls/LATEST_OWNER_REQUIREMENTS_TRACE.json')
check('33 latest owner requests traced',len(latest)==33 and len({x['id'] for x in latest})==33)
check('latest trace referenced file paths exist',all((ROOT/x['implementation_reference'].split(' §')[0]).is_file() for x in latest))
report={'scope':'DOCUMENT/PACKAGE/SCHEMA CHECKS ONLY — NOT Veyviz runtime, model accuracy or deployment certification','checks':len(results),'passed':sum(x['passed'] for x in results),'failed':[x for x in results if not x['passed']],'results':results}
out=ROOT/'verification/PACKAGE_CHECK_RESULTS.json';out.write_text(json.dumps(report,indent=2))
print(json.dumps({k:report[k] for k in ['scope','checks','passed','failed']},indent=2))
sys.exit(0 if not report['failed'] else 1)
