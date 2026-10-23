"""Package the approved exact-generation Cloud operation, never execute it locally."""
from pathlib import Path
import json,shutil
controls=Path('docs/operations/reports-acceptance-20261020/controls')
p=Path('artifacts/reports-acceptance-20261020/root/remaining/r14-delete');p.mkdir(parents=True,exist_ok=True)
shutil.copyfile(controls/'r14-disposable.cjs',p/'r14-disposable.cjs')
shutil.copyfile(controls/'guard-r14-delete.py',p/'guard.py')
shutil.copyfile('artifacts/reports-acceptance-20261020/root/remaining/r14-preserve-reviewed/run.py',p/'run.py')
k='gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae'
s='gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0'
uri='gs://veyviz-staging-reports/reports/90cb973c71649248e4d3568f2449257388598b4cd331be1c7b29f247d21f9a4a/1c7c854093866184c393862d33b18413520e149a6a7647aaccdaa0c9f3b0e42e.pdf#1792488886670396'
proof='gs://veyviz-staging-release-evidence/release-evidence/reports-acceptance-20261020/r14-disposable/64eaf803-f079-46c8-8420-76dc799ee95c/results/preservation.actual.json'
steps=[{'id':'reread-exact-owned-run','name':k,'entrypoint':'python3','env':['USE_GKE_GCLOUD_AUTH_PLUGIN=True'],'args':['run.py']},
{'id':'read-preservation-and-current-generation','name':s,'entrypoint':'sh','args':['-c',f'gcloud storage cp {proof} /workspace/results/prior-preservation.actual.json --project=veyviz-staging && gcloud storage objects describe "{uri}" --project=veyviz-staging --format=json > /workspace/results/before-delete-metadata.private.json; echo $$? > /workspace/results/delete-inputs.status; exit 0']},
{'id':'guard-exact-new-fixture-only','name':k,'entrypoint':'sh','args':['-c','python3 guard.py > /workspace/results/delete-guard.log 2>&1; echo $$? > /workspace/results/delete-guard.status; exit 0']},
{'id':'remove-only-approved-generation','name':s,'entrypoint':'sh','args':['-c',f'test "$$(cat /workspace/results/delete-inputs.status)" = 0 && test "$$(cat /workspace/results/delete-guard.status)" = 0 && test "$$(cat /workspace/results/allow-exact-fixture-removal)" = 1792488886670396 && gcloud storage rm "{uri}" --if-generation-match=1792488886670396 --project=veyviz-staging > /workspace/results/deletion.stdout.private.txt 2> /workspace/results/deletion.stderr.private.txt; echo $$? > /workspace/results/deletion.status; exit 0']},
{'id':'retain-before-outcome','name':s,'entrypoint':'sh','args':['-ceu','gcloud storage cp --if-generation-match=0 --recursive /workspace/results gs://veyviz-staging-release-evidence/release-evidence/reports-acceptance-20261020/r14-delete/$BUILD_ID/ --project=veyviz-staging']},
{'id':'require-guarded-removal','name':k,'entrypoint':'python3','args':['-c','from pathlib import Path; p=Path("/workspace/results"); assert all((p/n).read_text().strip()=="0" for n in ["delete-inputs.status","delete-guard.status","deletion.status"])']}]
(p/'cloudbuild.json').write_text(json.dumps({'serviceAccount':'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com','timeout':'600s','options':{'logging':'CLOUD_LOGGING_ONLY'},'steps':steps},indent=2))
print('Exact-generation Cloud packet written; object not removed by local command')
