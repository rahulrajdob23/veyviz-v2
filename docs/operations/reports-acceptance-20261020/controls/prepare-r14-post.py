"""Package independent post-browser owner read; Cloud-only, no business writes."""
from pathlib import Path
import json,shutil
c=Path('docs/operations/reports-acceptance-20261020/controls')
p=Path('artifacts/reports-acceptance-20261020/root/remaining/r14-post');p.mkdir(parents=True,exist_ok=True)
s=(c/'r14-disposable.cjs').read_text()
checks='''
 assert.equal(runHash,'d1fe7b40ca7d84a3892e4f7302853d731334803731acc43c15009fcfdbf73d3a','R14_SAVED_RUN_CHANGED');
 const {StorageService}=require('/app/dist/services/reports/src/services/storage.service.js');
 const store=new StorageService();assert(store.storage,'R14_STORAGE_DISABLED');
 for(const [name,file] of [['original',store.storage.bucket(a.bucket).file(a.objectKey,{generation:a.generation})],['replacement',store.storage.bucket(a.bucket).file(a.objectKey)]]){
   let status;try{await file.getMetadata();status=200;}catch(e){status=Number(e.code);}
   assert.equal(status,404,'R14_'+name.toUpperCase()+'_MUST_BE_ABSENT');
 }
'''
s=s.replace(' const receipt=',checks+' const receipt=')
s=s.replace("phase:'authorized-runtime-metadata'","phase:'post-browser-unchanged-run-and-absent-object'")
(p/'r14-disposable.cjs').write_text(s)
shutil.copyfile('artifacts/reports-acceptance-20261020/root/remaining/r14-preserve-reviewed/run.py',p/'run.py')
k='gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae'
sdk='gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0'
config={'serviceAccount':'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com','timeout':'420s','options':{'logging':'CLOUD_LOGGING_ONLY'},'steps':[
 {'id':'post-browser-owner-assertions','name':k,'entrypoint':'python3','env':['USE_GKE_GCLOUD_AUTH_PLUGIN=True'],'args':['run.py']},
 {'id':'retain-post-read','name':sdk,'entrypoint':'sh','args':['-ceu','gcloud storage cp --if-generation-match=0 --recursive /workspace/results gs://veyviz-staging-release-evidence/release-evidence/reports-acceptance-20261020/r14-post/$BUILD_ID/ --project=veyviz-staging']},
 {'id':'require-unchanged-run-and-absent-object','name':k,'entrypoint':'python3','args':['-c','import json; assert json.load(open("/workspace/results/final-read-status.actual.json"))["complete"]']}]}
(p/'cloudbuild.json').write_text(json.dumps(config,indent=2))
print('Post-browser assertion packet ready; owner remains read-only')
