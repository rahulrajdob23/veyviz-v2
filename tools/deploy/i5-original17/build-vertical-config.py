# Deterministic source-check packet factory. No Cloud calls or staging effects.
import json,pathlib,re
def build_qualification_request(admission, inputs):
    node='node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32'
    docker='gcr.io/cloud-builders/docker@sha256:6c9b879570fe1c63a78af0b575ca5ac52f6c2c7e25f76f91ae1f2d6cb2a872ee'
    cloud='gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0'
    d='tools/deploy/i5-original17'
    fetch="""set -euo pipefail
    mkdir -p /workspace/results /workspace/inputs /workspace/i5-ledger-fixtures /workspace/e176
    gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/ledger-fact-reservations-20261103/private/inputs/233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3.request.original.json#1793704533363851' /workspace/inputs/original.json --project=veyviz-staging --quiet
    gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/ledger-fact-reservations-20261103/inputs/5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e.provider.original.json#1793703848258305' /workspace/i5-ledger-fixtures/provider.json --project=veyviz-staging --quiet
    gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/ledger-fact-reservations-20261103/inputs/d0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5.cloudbuild.original.json#1793703648646085' /workspace/i5-ledger-fixtures/cloudbuild.frozen.json --project=veyviz-staging --quiet
    gcloud storage cp 'gs://veyviz-staging_cloudbuild/source/1793690800.434464-e2a6cac564704e56b19fe37c8a706f63.gz#1793690807760378' /workspace/i5-ledger-fixtures/source.tar.gz --project=veyviz-staging --quiet
    gcloud storage cp 'gs://veyviz-staging_cloudbuild/source/1793698983.822396-6fed52f47eaf46d1a5865eb633b0be0b.gz#1793699016224605' /workspace/inputs/native43.tar.gz --project=veyviz-staging --quiet
    printf '%s  %s\n' 233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3 /workspace/inputs/original.json 5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e /workspace/i5-ledger-fixtures/provider.json d0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5 /workspace/i5-ledger-fixtures/cloudbuild.frozen.json 938f0c6e838cff5e29f76bda89265670bd6ed2d262d1b5be0702fafa3aa5e4d5 /workspace/i5-ledger-fixtures/source.tar.gz f938ccdcf865e4f812348b72455c9226d04e888bf42b46f22f34bef610afcce6 /workspace/inputs/native43.tar.gz | sha256sum --check --strict
    tar -xzf /workspace/inputs/native43.tar.gz -C /workspace ledger-fixture/manifest.before.yaml ledger-fixture/hooks.before.yaml
    tar -xzf /workspace/i5-ledger-fixtures/source.tar.gz -C /workspace/e176
    printf '%s' 0 > /workspace/results/fetch.status"""
    deps="""set +e
    ( set -e; test "$$(cat /workspace/results/fetch.status)" = 0; corepack enable pnpm; pnpm install --frozen-lockfile --ignore-scripts --filter veyviz-hub --filter @veyviz/operations-ledger... --filter @veyviz/alerts...; cd /workspace/e176; pnpm install --frozen-lockfile --ignore-scripts --filter @veyviz/operations-ledger... --filter @veyviz/alerts...; pnpm --filter @veyviz/contracts build; pnpm --filter @veyviz/data-authority build; pnpm --filter @veyviz/shared build ) >/workspace/results/deps.log 2>&1
    printf '%s' "$$?" >/workspace/results/deps.status; exit 0"""
    # This preliminary packet deliberately has no success gate: the carrier provider,
    # reconstruction and pre/post execution tests still need implementation. It must not be submitted.
    result={'serviceAccount':'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com','timeout':'1800s','options':{'logging':'CLOUD_LOGGING_ONLY'},'steps':[{'id':'fetch-pinned-inputs','name':cloud,'entrypoint':'bash','args':['-c',fetch]},{'id':'dependencies','name':node,'entrypoint':'bash','args':['-c',deps]}]}
    
    unit = r"""set +e
    ( set -e
    test "$$(cat /workspace/results/deps.status)" = 0
    export I5_ORIGINAL17_REQUEST=/workspace/inputs/original.json I5_LEDGER_FIXTURES=/workspace/i5-ledger-fixtures
    proof="/run/veyviz-private/capture-proof-$$BUILD_ID"; mkdir -p "$$proof"
    cp /workspace/i5-ledger-fixtures/provider.json "$$proof/ledger-provider.original.json"
    cp /workspace/i5-ledger-fixtures/source.tar.gz "$$proof/ledger-source.tar.gz"
    cp /workspace/i5-ledger-fixtures/cloudbuild.frozen.json "$$proof/ledger-build-config.json"
    python3 tools/deploy/i5-original17/original17-verify-ledger-native.py
    test -s "$$proof/i5-qualified-pins.json"
    python3 - <<'PY'
    import importlib.util,pathlib,unittest,sys
    p=pathlib.Path('tools/deploy/mobile-csa-bridge-control.test.py');s=importlib.util.spec_from_file_location('i5_test',p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
    names=['I5Original17ClosedRecipeTests','I5TwoPhaseCapsuleTests.test_i5_both_phases_submit_exact_request_once','I5TwoPhaseCapsuleTests.test_i5_guard_index_and_unqualified_plan_changes_refuse','I5TwoPhaseCapsuleTests.test_i5_admission_cannot_spend_recovery_reserve','I5TwoPhaseCapsuleTests.test_regional_i5_common_admission_rejects_wrong_location','I5TwoPhaseCapsuleTests.test_i5_request_extra_step_or_secret_refused','I5TwoPhaseCapsuleTests.test_i5_actual_ledger_provider_and_input_pins','I5TwoPhaseCapsuleTests.test_i5_gateway_baseline_and_scope_refused_from_valid_floor','I5TwoPhaseCapsuleTests.test_i5_full_suite_fixture_closure_and_tamper_refusal']
    suite=unittest.TestSuite(unittest.defaultTestLoader.loadTestsFromName(n,m) for n in names);r=unittest.TextTestRunner(verbosity=2).run(suite);assert r.wasSuccessful() and r.testsRun==12 and not r.skipped
    PY
    node --test tools/deploy/i5-original17/ledger-original17-adapter.test.cjs
    node tools/deploy/i5-original17/prepare-mongo-fixture.cjs
    node tools/deploy/i5-original17/prepare-race-runner.cjs
    python3 - <<'PY'
    import json,pathlib,re
    p=pathlib.Path('/workspace/results/baseline-fixture.json');n='qualification-only-ledger-258';p.write_text(json.dumps({'baselineRevision':258,'valuesSha256':'0'*64,'manifestSha256':'1'*64,'hooksSha256':'2'*64,'chartSha256':'3'*64,'chartShapeSha256':'4'*64,'analyticsDigest':'sha256:'+'a'*64,'alertsDigest':'sha256:'+'b'*64,'webDigest':'sha256:'+'c'*64,'analyticsSource':'d'*40,'ledgerJobLeaseId':n,'reservationNonce':n,'reservationUri':'gs://veyviz-staging-release-evidence/readiness/I1-backup-reservations/'+n+'.json'}))
    PY
    I5_JOB_FIXTURE_OUTPUT=/workspace/results/job.json node tools/deploy/i5-original17/derive-ledger-scope.cjs /workspace/results/baseline-fixture.json /workspace/ledger-fixture/hooks.before.yaml /workspace/inputs/original.json qualification-only-ledger-258 /workspace/results/scope.json
    python3 tools/deploy/i5-original17/assemble-original17-ledger.py /workspace/results/baseline-fixture.json /workspace/results/scope.json /workspace/inputs/original.json /workspace/results/assembled-fixture.json
python3 tools/deploy/i5-original17/check-original17-assembly.py /workspace/inputs/original.json /workspace/results/assembled-fixture.json
I5_SCOPE_FIXTURE=/workspace/results/scope.json I5_JOB_FIXTURE=/workspace/results/job.json node --test tools/deploy/i5-original17/carrier-reservation.test.cjs
    node --test tools/deploy/i5-original17/carrier-checkpoint.test.cjs
    node --test tools/deploy/i5-original17/carrier-final-gate.test.cjs
    bash tools/deploy/i5-original17/carrier-recovery.test.sh
    ) >/workspace/results/unit.log 2>&1
    printf '%s' "$$?" >/workspace/results/unit.status; exit 0"""
    mongo = r"""set +e
    ( set -e; test "$$(cat /workspace/results/unit.status)" = 0; docker run -d --network cloudbuild --name ledger-floor-owned-mongo --label "ledger.qualification.build=$$BUILD_ID" --memory=768m docker.io/library/mongo@sha256:62a4bb399b36c7eb8477d855ca59d0424957dbffb446644fbec16862fce04243 --bind_ip_all; for i in {1..45}; do docker exec ledger-floor-owned-mongo mongosh --quiet --eval 'if(db.adminCommand({ping:1}).ok!==1)quit(1)' >/dev/null 2>&1 && break; sleep 1; done; docker exec ledger-floor-owned-mongo mongosh --quiet --eval 'if(db.adminCommand({ping:1}).ok!==1)quit(1)' ) >/workspace/results/mongo.log 2>&1
    printf '%s' "$$?" >/workspace/results/mongo.status; exit 0"""
    jest = r"""set +e
    ( set -e; test "$$(cat /workspace/results/mongo.status)" = 0; cp tools/deploy/i5-original17/ledger-floor-no-index.integration.spec.ts tools/deploy/i5-original17/ledger-floor-autoindex-race.integration.spec.ts /workspace/e176/services/operations-ledger/src/; cd /workspace/e176; export ALERTS_INTEGRATION_MONGO_URI=mongodb://ledger-floor-owned-mongo:27017; pnpm --filter @veyviz/operations-ledger exec jest --runInBand --runTestsByPath src/ledger-floor-no-index.integration.spec.ts src/ledger-floor-autoindex-race.integration.spec.ts --json --outputFile=/workspace/results/ledger-race.jest.json; node -e 'const r=require("/workspace/results/ledger-race.jest.json"),a=require("node:assert/strict");a.equal(r.success,true);a.equal(r.numTotalTests,4);a.equal(r.numPassedTests,4);a.equal(r.numPendingTests,0)' ) >/workspace/results/jest.log 2>&1
    printf '%s' "$$?" >/workspace/results/jest.status; exit 0"""
    race = r"""set +e
    ( set -e; test "$$(cat /workspace/results/mongo.status)" = 0; export MONGO_FIXTURE_NAME=ledger-floor-owned-mongo; bash tools/deploy/i5-original17/run-disposable-mongo-race.sh ) >/workspace/results/race.log 2>&1
    printf '%s' "$$?" >/workspace/results/race.status; exit 0"""
    cleanup = r"""set +e
    docker logs ledger-floor-owned-mongo >/workspace/results/mongo-final.log 2>&1
    docker rm -f ledger-floor-owned-mongo >/workspace/results/mongo-cleanup.log 2>&1
    rc=$$?
    test -z "$$(docker ps -aq --filter label=ledger.qualification.build=$$BUILD_ID)" || rc=1
    printf '%s' "$$rc" >/workspace/results/cleanup.status; exit 0"""
    result['steps'] += [
     {'id':'unit-and-carrier-fixtures','name':node,'entrypoint':'bash','args':['-c',unit],'env':['BUILD_ID=${BUILD_ID}']},
     {'id':'start-disposable-mongo','name':docker,'entrypoint':'bash','args':['-c',mongo],'env':['BUILD_ID=${BUILD_ID}']},
     {'id':'real-mongo-jest','name':node,'entrypoint':'bash','args':['-c',jest],'env':['BUILD_ID=${BUILD_ID}'],'waitFor':['start-disposable-mongo']},
     {'id':'real-mongo-native-runner','name':docker,'entrypoint':'bash','args':['-c',race],'env':['BUILD_ID=${BUILD_ID}'],'waitFor':['start-disposable-mongo']},
     {'id':'cleanup','name':docker,'entrypoint':'bash','args':['-c',cleanup],'env':['BUILD_ID=${BUILD_ID}'],'waitFor':['real-mongo-jest','real-mongo-native-runner']},
     {'id':'retain-originals','name':cloud,'entrypoint':'bash','args':['-c','set -eu; gcloud storage cp --if-generation-match=0 --recursive /workspace/results gs://veyviz-staging-release-evidence/release-evidence/i5-original17-source-qualification/$BUILD_ID/ --project=veyviz-staging'],'env':['BUILD_ID=${BUILD_ID}']},
     {'id':'preliminary-gate-not-release-qualification','name':node,'entrypoint':'bash','args':['-c','echo Full carrier reconstruction and pre/post execution plus proof writing are not yet implemented >&2; exit 1']}
    ]
    
    revision=inputs['sourceRevision']; tree=admission['recipe']['executorTree']
    if not (re.fullmatch(r'[a-f0-9]{40}',revision) and re.fullmatch(r'[a-f0-9]{40}',tree)): raise ValueError('I5_QUALIFICATION_SOURCE_REFUSED')
    result['steps'].insert(0, {'id':'blocked-sensitive-fixture','name':node,'entrypoint':'bash','args':['-c','echo Protected fixture handling is not yet integrated >&2; exit 1']})
    result['steps'].insert(0, {'id':'verify-connected-git-source','name':docker,'entrypoint':'bash','args':['-ceu','test "$$(git rev-parse HEAD)" = "$$EXPECTED_REVISION"; test "$$(git rev-parse HEAD^{tree})" = "$$EXPECTED_TREE"; test -z "$$(git status --porcelain)"'],'env':['EXPECTED_REVISION='+revision,'EXPECTED_TREE='+tree]})
    result['source']={'connectedRepository':{'repository':'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2','revision':inputs['sourceRevision']}}
    plan_sha=admission['capsulePlan']['sha256']; request_sha=inputs['sha256']
    if not (re.fullmatch(r'[a-f0-9]{64}',plan_sha) and re.fullmatch(r'[a-f0-9]{64}',request_sha)): raise ValueError('I5_QUALIFICATION_HASH_REFUSED')
    result['steps'][-1]['env']=['I5_PLAN_SHA='+plan_sha,'I5_REQUEST_SHA='+request_sha]
    return result
