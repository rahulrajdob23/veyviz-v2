"""Fixed source-only qualification request for the reviewed executor boundary."""
import json,re

REPOSITORY='projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2'
ACCOUNT='projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com'
DOCKER='gcr.io/cloud-builders/docker@sha256:6c9b879570fe1c63a78af0b575ca5ac52f6c2c7e25f76f91ae1f2d6cb2a872ee'
NODE='node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8'
SDK='gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0'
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
printf 1 > /workspace/artifacts/i5-executor-retain.status
'''
    setup='''set -euo pipefail
cp /usr/local/bin/node /workspace/artifacts/i5-executor-q-tools/node
chmod 755 /workspace/artifacts/i5-executor-q-tools/node
'''
    run='''set +e
export PATH=/workspace/artifacts/i5-executor-q-tools:$$PATH
timeout --signal=TERM --kill-after=10s 900s bash tools/deploy/i5-original17/current-producer-executor-q.sh > /workspace/artifacts/i5-executor-q-meta/run.log 2>&1
rc=$$?
printf %s "$$rc" > /workspace/artifacts/i5-executor-q-meta/run.status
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
a.equal(fs.readFileSync(m+'run.status','utf8'),'0');a.equal(fs.readFileSync('/workspace/artifacts/i5-executor-retain.status','utf8'),'0');
for(const [name,count] of [['q-factory',6],['q-baseline',8],['q-outer',8],['q-legacy',13],['q-assets',7]]){
 const value=JSON.parse(fs.readFileSync(p+name+'.json'));
 a.equal(value.kind,'i5-executor-source-stage-v1');a.equal(value.stage,name);a.equal(value.tests,count);a.equal(value.expected,count);
 for(const key of ['failures','errors','skipped','expectedFailures','unexpectedSuccesses','exitCode'])a.equal(value[key],0);
 a.equal(value.sourceFixtureOnly,true);a.equal(value.runtimeAcceptance,false);a.equal(fs.readFileSync(p+name+'.status','utf8'),'0');
}
const value=JSON.parse(fs.readFileSync(p+'summary.json'));
a.deepEqual(value,{kind:'i5-executor-source-summary-v1',factory:6,baseline:8,outer:8,legacy:13,assets:7,tests:42,skipped:0,sourceFixtureOnly:true,runtimeAcceptance:false,exitCode:0});
console.log(JSON.stringify(value));
JS
'''
    return {'source':{'connectedRepository':{'repository':REPOSITORY,'revision':revision}},'serviceAccount':ACCOUNT,'steps':[step('verify-source',DOCKER,verify,'180s'),step('prepare-node',NODE,setup,'180s'),step('fetch-retention-key',SDK,key,'180s'),step('executor-q',SDK,run,'960s'),step('retain',SDK,retain,'180s'),step('require-success',NODE,gate,'60s')],'timeout':'1800s','options':{'logging':'CLOUD_LOGGING_ONLY'},'tags':['i5-current-executor-source-qualification']}

def request_bytes(revision,tree):
    return (json.dumps(build_request(revision,tree),sort_keys=True,separators=(',',':'),ensure_ascii=True)+'\n').encode()
