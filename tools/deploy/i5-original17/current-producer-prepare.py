"""Fixed same-build chart preparation entrypoint; not an admission or effect."""
import hashlib,importlib.util,json,os,pathlib,re
b=os.environ['BUILD_ID'];run=os.environ['I5_RUN_ID'];root=pathlib.Path('/run/veyviz-private/capture-'+b);proof=pathlib.Path('/run/veyviz-private/capture-proof-'+b)
assert re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',b) and re.fullmatch(r'i5-prerequisite-[a-f0-9]{32}',run),'I5_EFFECT_PREPARE_IDENTITY'
binding=json.loads((proof/'complete-capture-binding.json').read_bytes());revision=binding['revision'];assert type(revision) is int and revision>=262 and binding['producerBuildId']==b,'I5_EFFECT_PREPARE_CAPTURE'
sha=lambda raw:hashlib.sha256(raw).hexdigest()
def member(name):
 path=root/name;assert path.is_file() and not path.is_symlink(),'I5_EFFECT_PREPARE_MEMBER'
 return {'path':str(path),'sha256':sha(path.read_bytes())}
value={'kind':'i5-current-prerequisite-preparation-v1','source':{'revision':os.environ['SOURCE_REVISION'],'tree':os.environ['SOURCE_TREE']},'runId':run,'baseline':{'revision':revision,'release':member('stored-release.before.private.json'),'values':member('values.before.json'),'manifest':member('manifest.before.yaml'),'hooks':member('hooks.before.yaml')}}
p=pathlib.Path('/workspace/tools/deploy/i5-original17/current-prerequisite-producer.py');spec=importlib.util.spec_from_file_location('actual_i5_prepare',p);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
output=pathlib.Path('/run/veyviz-private/i5-current-prerequisite-'+b);plan=module.prepare(value,root,output,pathlib.Path('/workspace'),b)
assert plan['executionState']=='PREPARED_NOT_ADMITTED' and plan['effectPerformed'] is False and plan['baselineRevision']==revision and plan['runId']==run,'I5_EFFECT_PREPARE_PLAN'
assert [(h['name'],h['events']) for h in plan['upgradeHookInventory']]==[('mongodb-backup-restore-proof','post-install,post-upgrade'),('mongodb-index-migrations','pre-upgrade')],'I5_EFFECT_PREPARE_HOOKS'
assert plan['preservedTenantHook']['onlyChange']=='omit-post-upgrade-event' and plan['preservedTenantHook']['mustPreserveLiveJobAndPodUids'] is True,'I5_EFFECT_PREPARE_TENANT'
for src,dst in [('prepared.json','preparation-plan.private.json'),('expected-jobs.json','preparation-jobs.private.json')]:
 with (proof/dst).open('xb') as f:f.write((output/src).read_bytes())
