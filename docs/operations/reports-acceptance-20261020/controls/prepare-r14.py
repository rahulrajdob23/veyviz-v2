"""Package existing Cloud owner control; no local product execution."""
from pathlib import Path
import json, shutil
p=Path('artifacts/reports-acceptance-20261020/root/remaining/r14-preserve-reviewed')
p.mkdir(parents=True,exist_ok=True)
b=Path('artifacts/reports-acceptance-20261020/delivery/resume/r14-missing-census')
s=(b/'read-reports-missing-census.py').read_text().replace('read-reports-missing-census.cjs','r14-disposable.cjs')
(p/'run.py').write_text(s)
shutil.copyfile('docs/operations/reports-acceptance-20261020/controls/r14-disposable.cjs',p/'r14-disposable.cjs')
shutil.copyfile('docs/operations/reports-acceptance-20261020/controls/r14-preserve-files.py',p/'preserve.py')
kubectl='gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae'
c={'serviceAccount':'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com','timeout':'420s','options':{'logging':'CLOUD_LOGGING_ONLY'},'steps':[
 {'id':'preserve-new-r14-only','name':kubectl,'entrypoint':'python3','env':['USE_GKE_GCLOUD_AUTH_PLUGIN=True'],'args':['run.py']},
 {'id':'prepare-storage-commands','name':kubectl,'entrypoint':'sh','args':['-c','python3 preserve.py prepare; exit 0']},
 {'id':'operator-preserve-exact-generation','name':'gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0','entrypoint':'sh','args':['-c','sh /workspace/results/preserve-storage.sh > /workspace/results/operator.stdout.private.txt 2> /workspace/results/operator.stderr.private.txt; exit 0']},
 {'id':'verify-preserved-bytes','name':kubectl,'entrypoint':'sh','args':['-c','python3 preserve.py verify; exit 0']},
 {'id':'retain-originals','name':'gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0','entrypoint':'sh','args':['-ceu','gcloud storage cp --if-generation-match=0 --recursive /workspace/results gs://veyviz-staging-release-evidence/release-evidence/reports-acceptance-20261020/r14-disposable/$BUILD_ID/ --project=veyviz-staging']},
 {'id':'enforce-outcome','name':kubectl,'entrypoint':'python3','args':['-c','import json; assert json.load(open("/workspace/results/final-read-status.actual.json"))["complete"]; assert json.load(open("/workspace/results/preservation.actual.json"))["complete"]']} ]}
(p/'cloudbuild.json').write_text(json.dumps(c,indent=2))
print('Complete R14 preservation packet; no deletion command included')
