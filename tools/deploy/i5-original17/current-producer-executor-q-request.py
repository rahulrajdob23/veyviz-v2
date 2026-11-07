"""Fixed source-only qualification request for the reviewed executor boundary."""
import json,re

REPOSITORY='projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'
ACCOUNT='projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com'
DOCKER='gcr.io/cloud-builders/docker@sha256:6c9b879570fe1c63a78af0b575ca5ac52f6c2c7e25f76f91ae1f2d6cb2a872ee'
NODE='node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8'
SDK='gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0'
KUBE='gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae'
Q='tools/deploy/i5-original17/current-producer-executor-q.sh'
META='/workspace/artifacts/i5-executor-q-meta'
RESULTS='/workspace/artifacts/i5-executor-q'

def build_request(revision,tree):
    if not isinstance(revision,str) or not isinstance(tree,str) or not re.fullmatch('[a-f0-9]{40}',revision) or not re.fullmatch('[a-f0-9]{40}',tree):
        raise ValueError('I5_EXECUTOR_Q_SOURCE_REQUIRED')
    env=['BUILD_ID=${BUILD_ID}','SOURCE_REVISION='+revision,'SOURCE_TREE='+tree]
    def step(name,image,script,timeout):
        return {'id':name,'name':image,'entrypoint':'bash','args':['-ceu',script],'env':env,'timeout':timeout}
    verify='''set -euo pipefail
test "$$(git rev-parse HEAD)" = "$$SOURCE_REVISION"
test "$$(git rev-parse 'HEAD^{tree}')" = "$$SOURCE_TREE"
test -z "$$(git status --porcelain)"
umask 077
mkdir -p /workspace/artifacts/i5-executor-q-meta /workspace/artifacts/i5-executor-q-tools
printf 1 > /workspace/artifacts/i5-executor-q-meta/run.status
printf 1 > /workspace/artifacts/i5-executor-q-meta/fixture-cleanup.status
printf 1 > /workspace/artifacts/i5-executor-retain.status
'''
    setup='''set -euo pipefail
cp /usr/local/bin/node /workspace/artifacts/i5-executor-q-tools/node
chmod 755 /workspace/artifacts/i5-executor-q-tools/node
'''
    run='''set +e
umask 077
export PATH=/workspace/artifacts/i5-executor-q-tools:$$PATH
fixture=/run/veyviz-private/controller-i5-executor-q-$$BUILD_ID
( set -euo pipefail
[[ "$$BUILD_ID" =~ ^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$$ ]]
command -v git;command -v python3
mkdir -p /run/veyviz-private
test ! -e "$$fixture" && test ! -L "$$fixture"
mkdir -m 700 "$$fixture"
printf %s "$$BUILD_ID" > "$$fixture/owner"
export I5_LEDGER_FIXTURES="$$fixture/ledger" I5_SUCCESSOR_FIXTURES="$$fixture/successor"
mkdir -m 700 "$$I5_LEDGER_FIXTURES" "$$I5_SUCCESSOR_FIXTURES"
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/ledger-fact-reservations-20261103/inputs/5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e.provider.original.json#1793703848258305' "$$I5_LEDGER_FIXTURES/provider.json" --project=veyviz-staging --quiet
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/ledger-fact-reservations-20261103/inputs/d0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5.cloudbuild.original.json#1793703648646085' "$$I5_LEDGER_FIXTURES/cloudbuild.frozen.json" --project=veyviz-staging --quiet
gcloud storage cp 'gs://veyviz-staging_cloudbuild/source/1793690800.434464-e2a6cac564704e56b19fe37c8a706f63.gz#1793690807760378' "$$I5_LEDGER_FIXTURES/source.tar.gz" --project=veyviz-staging --quiet
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/a105c302-25d6-4ddc-bea8-191f598bc34b/image-build-request.original.json#1793957825203113' "$$I5_SUCCESSOR_FIXTURES/image-build-request.original.json" --project=veyviz-staging --quiet
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/a105c302-25d6-4ddc-bea8-191f598bc34b/provider.original.json#1793957839945621' "$$I5_SUCCESSOR_FIXTURES/provider.json" --project=veyviz-staging --quiet
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/a105c302-25d6-4ddc-bea8-191f598bc34b/image-defaults.safe.json#1793957588966463' "$$I5_SUCCESSOR_FIXTURES/image-defaults.safe.json" --project=veyviz-staging --quiet
printf '%s  %s\\n' 5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e "$$I5_LEDGER_FIXTURES/provider.json" d0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5 "$$I5_LEDGER_FIXTURES/cloudbuild.frozen.json" 938f0c6e838cff5e29f76bda89265670bd6ed2d262d1b5be0702fafa3aa5e4d5 "$$I5_LEDGER_FIXTURES/source.tar.gz" 56e0c42bf391d78499713f0599f7fb16fa54e8291d4bf6a3014a9ffe1381fae7 "$$I5_SUCCESSOR_FIXTURES/image-build-request.original.json" 15ce10aef3a90caf5fd49da5ad1516dc889233d8560d45332bdddf40c2c9a5d8 "$$I5_SUCCESSOR_FIXTURES/provider.json" ccbd849ccfaaa56e4559467fe09e6f5f86b8d77c5cbd778f38440c9b87231fde "$$I5_SUCCESSOR_FIXTURES/image-defaults.safe.json" | sha256sum --check --strict
export I5_OUTER_QUALIFICATION_FIXTURES="$$fixture/owner-inputs" I5_OWNER_QUALIFICATION_REQUEST="$$fixture/owner-inputs/request.json"
mkdir -m 700 "$$I5_OUTER_QUALIFICATION_FIXTURES"
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/i5-prerequisite-8938e06c3a9c4b58981284e2a5496937/expected-indexes.json#1794060011480810' "$$I5_OUTER_QUALIFICATION_FIXTURES/expected-indexes.json" --project=veyviz-staging --quiet
printf '%s  %s\\n' '22de521712fa8ca6eecce85c5ce0b9c80088ec28ac23eba858b37fb3f4f60724' "$$I5_OUTER_QUALIFICATION_FIXTURES/expected-indexes.json" | sha256sum --check --strict
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/i5-prerequisite-8938e06c3a9c4b58981284e2a5496937/prior-requests/b1ea1cc9-71bf-4da7-bc4b-f171b82a4a33.json#1794060025169877' "$$I5_OUTER_QUALIFICATION_FIXTURES/b1ea.request.json" --project=veyviz-staging --quiet
printf '%s  %s\\n' '2e85c2bfa73e364ea6111438a62d97ecea158b83aba91e75dfb01327a545fabb' "$$I5_OUTER_QUALIFICATION_FIXTURES/b1ea.request.json" | sha256sum --check --strict
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/i5-current-prerequisite/i5-prerequisite-8938e06c3a9c4b58981284e2a5496937/prior-requests/e617492a-55e6-4134-aa11-5c50052b328a.json#1794060054351750' "$$I5_OUTER_QUALIFICATION_FIXTURES/e617.request.json" --project=veyviz-staging --quiet
printf '%s  %s\\n' 'e17330097c825703f95fa30f6d2920b9a76dcd140c1cc83fc9f721fcb29ae8b9' "$$I5_OUTER_QUALIFICATION_FIXTURES/e617.request.json" | sha256sum --check --strict
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/i5-runtime-owner-1a68-source/76f6c155-42a7-483a-aee2-ac6c57461755/fixture-inputs/request-4a1ed0370e8c2378b76189481ebc9e5f18620e6f3b7c7057ec204b2d8a028fd2.json#1794069308695362' "$$I5_OUTER_QUALIFICATION_FIXTURES/request.json" --project=veyviz-staging --quiet
printf '%s  %s\\n' '4a1ed0370e8c2378b76189481ebc9e5f18620e6f3b7c7057ec204b2d8a028fd2' "$$I5_OUTER_QUALIFICATION_FIXTURES/request.json" | sha256sum --check --strict
timeout --signal=TERM --kill-after=10s 900s bash tools/deploy/i5-original17/current-producer-executor-q.sh
) > /workspace/artifacts/i5-executor-q-meta/run.log 2>&1
rc=$$?
printf %s "$$rc" > /workspace/artifacts/i5-executor-q-meta/run.status
python3 - <<'CLEAN' > /workspace/artifacts/i5-executor-q-meta/fixture-cleanup.log 2>&1
import os,pathlib,re,shutil
build=os.environ['BUILD_ID'];assert re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',build)
root=pathlib.Path('/run/veyviz-private/controller-i5-executor-q-'+build)
assert root.is_dir() and not root.is_symlink() and (root/'owner').is_file() and not (root/'owner').is_symlink() and (root/'owner').read_text()==build
shutil.rmtree(root);assert not root.exists()
CLEAN
printf %s "$$?" > /workspace/artifacts/i5-executor-q-meta/fixture-cleanup.status
exit 0
'''
    key='''set -euo pipefail
umask 077
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/stg133-20261010-r01/cloud-inputs/b4c1bc8a-b065-4d10-9a69-59683d59777f/assets/160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c.bin' /workspace/retention-public.pem --project=veyviz-staging --quiet > /workspace/artifacts/i5-executor-q-meta/key.log 2>&1
printf '%s  %s\\n' 160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c /workspace/retention-public.pem | sha256sum --check --strict >/dev/null
'''
    retain='''set +e
gcloud storage cp --if-generation-match=0 --recursive /workspace/artifacts/i5-executor-q-meta /workspace/artifacts/i5-executor-q gs://veyviz-staging-release-evidence/release-evidence/i5-current-executor-qualification/$$BUILD_ID/ --project=veyviz-staging --quiet > /workspace/artifacts/i5-executor-retention.log 2>&1
rc=$$?
printf %s "$$rc" > /workspace/artifacts/i5-executor-retain.status
if test "$$rc" = 0; then
 gcloud storage cp --if-generation-match=0 /workspace/artifacts/i5-executor-retain.status gs://veyviz-staging-release-evidence/release-evidence/i5-current-executor-qualification/$$BUILD_ID/retention.status --project=veyviz-staging --quiet >> /workspace/artifacts/i5-executor-retention.log 2>&1
 rc=$$?;printf %s "$$rc" > /workspace/artifacts/i5-executor-retain.status
fi
exit 0
'''
    gate='''node - <<'JS'
const fs=require('node:fs'),a=require('node:assert/strict'),m='/workspace/artifacts/i5-executor-q-meta/',p='/workspace/artifacts/i5-executor-q/';
a.equal(fs.readFileSync(m+'run.status','utf8'),'0');a.equal(fs.readFileSync(m+'fixture-cleanup.status','utf8'),'0');a.equal(fs.readFileSync('/workspace/artifacts/i5-executor-retain.status','utf8'),'0');
for(const [name,count] of [['q-factory',9],['q-baseline',8],['q-outer',18],['q-legacy',13],['q-assets',7]]){
 const value=JSON.parse(fs.readFileSync(p+name+'.json'));
 a.equal(value.kind,'i5-executor-source-stage-v1');a.equal(value.stage,name);a.equal(value.tests,count);a.equal(value.expected,count);
 for(const key of ['failures','errors','skipped','expectedFailures','unexpectedSuccesses','exitCode'])a.equal(value[key],0);
 a.equal(value.sourceFixtureOnly,true);a.equal(value.runtimeAcceptance,false);a.equal(fs.readFileSync(p+name+'.status','utf8'),'0');
}
const value=JSON.parse(fs.readFileSync(p+'summary.json'));
a.deepEqual(value,{kind:'i5-executor-source-summary-v1',factory:9,baseline:8,outer:18,legacy:13,assets:7,tests:55,skipped:0,sourceFixtureOnly:true,runtimeAcceptance:false,exitCode:0});
console.log(JSON.stringify(value));
JS
'''
    return {'source':{'connectedRepository':{'repository':REPOSITORY,'revision':revision}},'serviceAccount':ACCOUNT,'steps':[step('verify-source',DOCKER,verify,'180s'),step('prepare-node',NODE,setup,'180s'),step('fetch-retention-key',SDK,key,'180s'),step('executor-q',KUBE,run,'960s'),step('retain',SDK,retain,'180s'),step('require-success',NODE,gate,'60s')],'timeout':'1800s','options':{'logging':'CLOUD_LOGGING_ONLY'},'tags':['i5-current-executor-source-qualification']}

def request_bytes(revision,tree):
    return (json.dumps(build_request(revision,tree),sort_keys=True,separators=(',',':'),ensure_ascii=True)+'\n').encode()
