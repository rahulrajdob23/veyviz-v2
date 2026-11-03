# Deterministic source-check packet factory. No Cloud calls or staging effects.
import base64,hashlib,json,pathlib,re
def build_qualification_request(admission, inputs):
    node='node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8'
    docker='gcr.io/cloud-builders/docker@sha256:6c9b879570fe1c63a78af0b575ca5ac52f6c2c7e25f76f91ae1f2d6cb2a872ee'
    cloud='gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0'
    d='tools/deploy/i5-original17'
    baseline_pin=admission['recipe']['baseline']
    baseline_raw=pathlib.Path(baseline_pin['path']).read_bytes()
    if hashlib.sha256(baseline_raw).hexdigest()!=baseline_pin['sha256']: raise ValueError('I5_QUALIFICATION_BASELINE_BYTES_CHANGED')
    baseline=json.loads(baseline_raw)
    qplan_pin=admission['recipe']['qualificationPlan']
    qplan_raw=pathlib.Path(qplan_pin['path']).read_bytes()
    if hashlib.sha256(qplan_raw).hexdigest()!=qplan_pin['sha256']: raise ValueError('I5_QUALIFICATION_PLAN_BYTES_CHANGED')
    qplan=json.loads(qplan_raw)
    if qplan['requestSha256']!=inputs['sha256']: raise ValueError('I5_QUALIFICATION_PLAN_REQUEST_CHANGED')
    scope_pin=admission['recipe']['scope']
    scope_raw=pathlib.Path(scope_pin['path']).read_bytes()
    if hashlib.sha256(scope_raw).hexdigest()!=scope_pin['sha256']: raise ValueError('I5_QUALIFICATION_SCOPE_BYTES_CHANGED')
    if baseline['baselineRevision']!=259: raise ValueError('I5_QUALIFICATION_CAPTURE_BASELINE_CHANGED')
    fetch="""set -euo pipefail
    mkdir -p /workspace/results /workspace/inputs /workspace/i5-ledger-fixtures /workspace/e176
    gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/ledger-fact-reservations-20261103/private/inputs/233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3.request.original.json#1793704533363851' /workspace/inputs/original.json --project=veyviz-staging --quiet
    gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/ledger-fact-reservations-20261103/inputs/5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e.provider.original.json#1793703848258305' /workspace/i5-ledger-fixtures/provider.json --project=veyviz-staging --quiet
    gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/ledger-fact-reservations-20261103/inputs/d0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5.cloudbuild.original.json#1793703648646085' /workspace/i5-ledger-fixtures/cloudbuild.frozen.json --project=veyviz-staging --quiet
    gcloud storage cp 'gs://veyviz-staging_cloudbuild/source/1793690800.434464-e2a6cac564704e56b19fe37c8a706f63.gz#1793690807760378' /workspace/i5-ledger-fixtures/source.tar.gz --project=veyviz-staging --quiet
    printf '%s  %s\n' 233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3 /workspace/inputs/original.json 5dbee77f8a3c9dffa65ac61706ef6a3c7d229477635a8c20d0683ad4d427795e /workspace/i5-ledger-fixtures/provider.json d0f4922f18db91f0b1a6111b6abd0437684d70359cdac17619ab94529bd169e5 /workspace/i5-ledger-fixtures/cloudbuild.frozen.json 938f0c6e838cff5e29f76bda89265670bd6ed2d262d1b5be0702fafa3aa5e4d5 /workspace/i5-ledger-fixtures/source.tar.gz | sha256sum --check --strict
    gcloud storage cp 'gs://veyviz-staging-mongodb-backups/ops-backups/mongodb/i1-restore-20261102-r01/restore-proof.json#1793642927563525' /workspace/inputs/restore-proof.json --project=veyviz-staging --quiet
    printf '%s  %s\n' 9e6258de81c45505da1f31f6f7d13a3914450971d8b39f2e91fc87da0575fe54 /workspace/inputs/restore-proof.json | sha256sum --check --strict
    tar -xzf /workspace/i5-ledger-fixtures/source.tar.gz -C /workspace/e176
    printf %s 0 > /workspace/results/fetch.status"""
    deps="""set +e
    ( set -e; test "$$(cat /workspace/results/fetch.status)" = 0; corepack enable pnpm; pnpm install --frozen-lockfile --ignore-scripts --filter veyviz-hub --filter @veyviz/operations-ledger... --filter @veyviz/alerts...; cd /workspace/e176; pnpm install --frozen-lockfile --ignore-scripts --filter @veyviz/operations-ledger... --filter @veyviz/alerts...; pnpm --filter @veyviz/contracts build; pnpm --filter @veyviz/data-authority build; pnpm --filter @veyviz/shared build ) >/workspace/results/deps.log 2>&1
    printf %s "$$?" >/workspace/results/deps.status; exit 0"""
    # Qualification completes only after the actual carrier, wrapper and Mongo checks
    # pass and the strictly joined proof is retained by this same provider job.
    result={'serviceAccount':'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com','timeout':'900s','options':{'logging':'CLOUD_LOGGING_ONLY'},'steps':[{'id':'fetch-pinned-inputs','name':cloud,'entrypoint':'bash','args':['-c',fetch]},{'id':'dependencies','name':node,'entrypoint':'bash','args':['-c',deps]}]}
    
    unit = r"""set +e
    ( set -e
    test "$$(cat /workspace/results/deps.status)" = 0
    test "$$(cat /workspace/results/fixture-projection.status)" = 0
    export I5_ORIGINAL17_REQUEST=/workspace/inputs/original.json I5_LEDGER_FIXTURES=/workspace/i5-ledger-fixtures
    mkdir -p /workspace/ledger-fixture
    cp /workspace/results/projected259/manifest.before.yaml /workspace/ledger-fixture/manifest.before.yaml
    cp /workspace/results/projected259/hooks.before.yaml /workspace/ledger-fixture/hooks.before.yaml
    proof="/run/veyviz-private/capture-proof-$$BUILD_ID"; mkdir -p "$$proof"
    cp /workspace/i5-ledger-fixtures/provider.json "$$proof/ledger-provider.original.json"
    cp /workspace/i5-ledger-fixtures/source.tar.gz "$$proof/ledger-source.tar.gz"
    cp /workspace/i5-ledger-fixtures/cloudbuild.frozen.json "$$proof/ledger-build-config.json"
    python3 tools/deploy/i5-original17/original17-verify-ledger-native.py
    test -s "$$proof/i5-qualified-pins.json"
    python3 - <<'PY'
    import importlib.util,pathlib,unittest,sys
    p=pathlib.Path('tools/deploy/mobile-csa-bridge-control.test.py');s=importlib.util.spec_from_file_location('i5_test',p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
    names=['I5Original17ClosedRecipeTests','I5Original17FreshClockTests','I5TwoPhaseCapsuleTests.test_i5_both_phases_submit_exact_request_once','I5TwoPhaseCapsuleTests.test_i5_guard_index_and_unqualified_plan_changes_refuse','I5TwoPhaseCapsuleTests.test_i5_admission_cannot_spend_recovery_reserve','I5TwoPhaseCapsuleTests.test_regional_i5_common_admission_rejects_wrong_location','I5TwoPhaseCapsuleTests.test_i5_request_extra_step_or_secret_refused','I5TwoPhaseCapsuleTests.test_i5_actual_ledger_provider_and_input_pins','I5TwoPhaseCapsuleTests.test_i5_gateway_baseline_and_scope_refused_from_valid_floor','I5TwoPhaseCapsuleTests.test_i5_full_suite_fixture_closure_and_tamper_refusal']
    suite=unittest.TestSuite(unittest.defaultTestLoader.loadTestsFromName(n,m) for n in names);r=unittest.TextTestRunner(verbosity=2).run(suite);assert r.wasSuccessful() and r.testsRun==17 and not r.skipped
    PY
    node --test tools/deploy/i5-original17/ledger-original17-adapter.test.cjs
    node tools/deploy/i5-original17/prepare-mongo-fixture.cjs
    node tools/deploy/i5-original17/prepare-race-runner.cjs
    node -e 'require("node:fs").writeFileSync("/workspace/results/baseline-fixture.json",Buffer.from(process.env.I5_BASELINE_B64,"base64"),{flag:"wx"});require("node:fs").writeFileSync("/workspace/inputs/qualification-plan.json",Buffer.from(process.env.I5_QUALIFICATION_PLAN_B64,"base64"),{flag:"wx"})'
    I5_JOB_FIXTURE_OUTPUT=/workspace/results/job.json node tools/deploy/i5-original17/derive-ledger-scope.cjs /workspace/results/baseline-fixture.json /workspace/ledger-fixture/hooks.before.yaml /workspace/inputs/original.json "$$I5_PROSPECTIVE_NONCE" /workspace/results/scope.json
    printf '%s  %s\n' "$$I5_SCOPE_SHA" /workspace/results/scope.json | sha256sum --check --strict
    python3 tools/deploy/i5-original17/assemble-original17-ledger.py /workspace/results/baseline-fixture.json /workspace/results/scope.json /workspace/inputs/original.json /workspace/inputs/release-request.json
    printf '%s  %s\n' "$$I5_REQUEST_SHA" /workspace/inputs/release-request.json | sha256sum --check --strict
    cp /workspace/inputs/release-request.json /workspace/results/assembled-fixture.json
    python3 - <<'PY'
    import hashlib,json,pathlib
    def pin(p): return {'path':str(p),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
    root=pathlib.Path('/workspace');recipe={'baseline':pin(root/'results/baseline-fixture.json'),'scope':pin(root/'results/scope.json'),'originalRequest':pin(root/'inputs/original.json')}
    (root/'results/fixture-admission.json').write_text(json.dumps({'kind':'qualified-i5-original17-ledger-floor-v2','recipe':recipe}))
    PY
python3 tools/deploy/i5-original17/check-original17-assembly.py /workspace/inputs/original.json /workspace/results/assembled-fixture.json
I5_SCOPE_FIXTURE=/workspace/results/scope.json I5_JOB_FIXTURE=/workspace/results/job.json node --test tools/deploy/i5-original17/carrier-reservation.test.cjs
    node --test tools/deploy/i5-original17/carrier-checkpoint.test.cjs
    node --test tools/deploy/i5-original17/carrier-final-gate.test.cjs
    bash tools/deploy/i5-original17/carrier-recovery.test.sh
    ) >/workspace/results/unit.log 2>&1
    printf %s "$$?" >/workspace/results/unit.status; exit 0"""
    mongo = r"""set +e
    ( set -e; test "$$(cat /workspace/results/unit.status)" = 0; docker run -d --network cloudbuild --name ledger-floor-owned-mongo --label "ledger.qualification.build=$$BUILD_ID" --memory=768m docker.io/library/mongo@sha256:62a4bb399b36c7eb8477d855ca59d0424957dbffb446644fbec16862fce04243 --bind_ip_all; for i in {1..45}; do docker exec ledger-floor-owned-mongo mongosh --quiet --eval 'if(db.adminCommand({ping:1}).ok!==1)quit(1)' >/dev/null 2>&1 && break; sleep 1; done; docker exec ledger-floor-owned-mongo mongosh --quiet --eval 'if(db.adminCommand({ping:1}).ok!==1)quit(1)' ) >/workspace/results/mongo.log 2>&1
    printf %s "$$?" >/workspace/results/mongo.status; exit 0"""
    jest = r"""set +e
    ( set -e; test "$$(cat /workspace/results/mongo.status)" = 0; corepack enable pnpm; command -v pnpm; pnpm --version; cp tools/deploy/i5-original17/ledger-floor-no-index.integration.spec.ts tools/deploy/i5-original17/ledger-floor-autoindex-race.integration.spec.ts /workspace/e176/services/operations-ledger/src/; cd /workspace/e176; export ALERTS_INTEGRATION_MONGO_URI=mongodb://ledger-floor-owned-mongo:27017; pnpm --filter @veyviz/operations-ledger exec jest --runInBand --runTestsByPath src/ledger-floor-no-index.integration.spec.ts src/ledger-floor-autoindex-race.integration.spec.ts --json --outputFile=/workspace/results/ledger-race.jest.json; node -e 'const r=require("/workspace/results/ledger-race.jest.json"),a=require("node:assert/strict");a.equal(r.success,true);a.equal(r.numTotalTests,4);a.equal(r.numPassedTests,4);a.equal(r.numPendingTests,0)' ) >/workspace/results/jest.log 2>&1
    printf %s "$$?" >/workspace/results/jest.status; exit 0"""
    race = r"""set +e
    ( set -e; test "$$(cat /workspace/results/mongo.status)" = 0; export MONGO_FIXTURE_NAME=ledger-floor-owned-mongo; bash tools/deploy/i5-original17/run-disposable-mongo-race.sh ) >/workspace/results/race.log 2>&1
    printf %s "$$?" >/workspace/results/race.status; exit 0"""
    cleanup = r"""set +e
    docker logs ledger-floor-owned-mongo >/workspace/results/mongo-final.log 2>&1
    docker rm -f ledger-floor-owned-mongo >/workspace/results/mongo-cleanup.log 2>&1
    rc=$$?
    test -z "$$(docker ps -aq --filter label=ledger.qualification.build=$$BUILD_ID)" || rc=1
    printf %s "$$rc" >/workspace/results/cleanup.status; exit 0"""
    projection = r"""set +e
    ( set -e; test "$$(cat /workspace/results/deps.status)" = 0; node --test tools/deploy/i5-original17/fixture-projection.test.cjs; bash tools/deploy/i5-original17/capture-source-fixture.sh "/run/veyviz-private/protected259-$$BUILD_ID" /workspace/results/projected259 ) >/workspace/results/fixture-projection.log 2>&1
    printf %s "$$?" >/workspace/results/fixture-projection.status; exit 0"""
    helper = r"""set +e
    ( set -e
    python3 - <<'PY'
    import importlib.util,pathlib,unittest
    p=pathlib.Path('tools/deploy/i5-original17/qualification.test.py');s=importlib.util.spec_from_file_location('qualification_test',p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);r=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromModule(m));assert r.wasSuccessful() and r.testsRun==11 and not r.skipped
    PY
    if node --input-type=module <<'PLANNER' > /workspace/results/instruction-classification.log 2>&1
    import fs from 'node:fs';
    import {isDeepStrictEqual} from 'node:util';
    import {classifyChangedPaths,deriveImageInputsFromRepo} from './tools/deploy/compute-image-build-set.mjs';
    const paths=['.agents/skills/agent-orchestrator/SKILL.md','.agents/skills/deploy-test/SKILL.md','AGENTS.human.md','AGENTS.md','context/RUNBOOK.md','docs/veyviz-packs/packs/D5.md','docs/veyviz-packs/packs/I3.md','docs/veyviz-packs/packs/U4.md'];
    const manifest=JSON.parse(fs.readFileSync('tools/deploy/image-input-manifest.json')),derived=deriveImageInputsFromRepo(),c=classifyChangedPaths(paths,manifest);
    const output={kind:'instruction-only-image-classification-v1',instructionCommit:'418b5a38c4035dd73a289960a7494077e037966e',paths,full:c.full,invalidated:[...c.invalidated],manifestMatchesDockerInputs:isDeepStrictEqual(manifest,derived.manifest),derivationIssues:derived.issues,productProof:false};fs.writeFileSync('/workspace/results/instruction-classification.json',JSON.stringify(output)+'\n');
    if(output.full||output.invalidated.length||!output.manifestMatchesDockerInputs||output.derivationIssues.length)process.exit(1);
    PLANNER
    then printf %s 0 >/workspace/results/instruction-classification.status; else printf %s 1 >/workspace/results/instruction-classification.status; fi
    node --test tools/deploy/i5-original17/qualification-proof.test.cjs
    ) >/workspace/results/qualification-helper.log 2>&1
    printf %s "$$?" >/workspace/results/qualification-helper.status; exit 0"""
    carrier = r"""set +e
    ( set -e; test "$$(cat /workspace/results/unit.status)" = 0; node tools/deploy/i5-original17/carrier-execution-fixture.cjs /workspace/inputs/release-request.json /workspace/results/projected259 /workspace/results/carrier-execution.json /workspace/results/race-auto.native.log /workspace/results/fixture-admission.json ) >/workspace/results/carrier-execution.log 2>&1
    printf %s "$$?" >/workspace/results/carrier-execution.status; exit 0"""
    original_guards = r"""set +e
    ( set -e; test "$$(cat /workspace/results/unit.status)" = 0; export I5_ASSEMBLED_REQUEST=/workspace/inputs/release-request.json I5_PROJECTED_FIXTURE_DIR=/workspace/results/projected259 I5_RESTORE_PROOF_FIXTURE=/workspace/inputs/restore-proof.json; python3 tools/deploy/i5-original17/original-guards.test.py ) >/workspace/results/original-guards.log 2>&1
    printf %s "$$?" >/workspace/results/original-guards.status; exit 0"""
    result['steps'] += [
     {'id':'fixture-projection','name':node,'entrypoint':'bash','args':['-c',projection]},
     {'id':'qualification-helper-tests','name':node,'entrypoint':'bash','args':['-c',helper]},
     {'id':'unit-and-carrier-fixtures','name':node,'entrypoint':'bash','args':['-c',unit],'env':['I5_BASELINE_B64='+base64.b64encode(baseline_raw).decode(),'I5_SCOPE_SHA='+scope_pin['sha256'],'I5_REQUEST_SHA='+inputs['sha256'],'I5_PROSPECTIVE_NONCE='+baseline['reservationNonce'],'I5_QUALIFICATION_PLAN_B64='+base64.b64encode(qplan_raw).decode()]},
     {'id':'start-disposable-mongo','name':docker,'entrypoint':'bash','args':['-c',mongo],'env':['BUILD_ID=${BUILD_ID}']},
     {'id':'real-mongo-jest','name':node,'entrypoint':'bash','args':['-c',jest],'env':['BUILD_ID=${BUILD_ID}'],'waitFor':['start-disposable-mongo']},
     {'id':'real-mongo-native-runner','name':docker,'entrypoint':'bash','args':['-c',race],'env':['BUILD_ID=${BUILD_ID}'],'waitFor':['start-disposable-mongo']},
     {'id':'actual-carrier-execution','name':node,'entrypoint':'bash','args':['-c',carrier],'waitFor':['real-mongo-jest','real-mongo-native-runner']},
     {'id':'original-wrapper-execution','name':node,'entrypoint':'bash','args':['-c',original_guards],'waitFor':['actual-carrier-execution']},
     {'id':'cleanup','name':docker,'entrypoint':'bash','args':['-c',cleanup],'env':['BUILD_ID=${BUILD_ID}'],'waitFor':['original-wrapper-execution']},
     {'id':'write-strict-source-proof','name':node,'entrypoint':'bash','args':['-c','set +e; node tools/deploy/i5-original17/qualification-proof.cjs > /workspace/results/source-proof.log 2>&1; printf %s "$$?" > /workspace/results/source-proof.status; exit 0']},
     {'id':'retain-originals','name':cloud,'entrypoint':'bash','args':['-c','set -eu; gcloud storage cp --if-generation-match=0 --recursive /workspace/results gs://veyviz-staging-release-evidence/release-evidence/i5-original17-source-qualification/$BUILD_ID/ --project=veyviz-staging'],'env':['BUILD_ID=${BUILD_ID}']},
     {'id':'require-complete-source-proof','name':node,'entrypoint':'bash','args':['-ceu','test "$$(cat /workspace/results/source-proof.status)" = 0; test -s /workspace/results/proof.json']}
    ]
    
    revision=inputs['sourceRevision']; tree=admission['recipe']['executorTree']
    if not (re.fullmatch(r'[a-f0-9]{40}',revision) and re.fullmatch(r'[a-f0-9]{40}',tree)): raise ValueError('I5_QUALIFICATION_SOURCE_REFUSED')
    bootstrap = r"""set -euo pipefail
    umask 077; mkdir -p /workspace/u1-capture-tools
    python3 -c "import urllib.request;urllib.request.urlretrieve('https://get.helm.sh/helm-v4.1.4-linux-amd64.tar.gz','/workspace/u1-capture-tools/helm.tar.gz')"
    printf '%s  %s\n' 70b2c30a19da4db264dfd68c8a3664e05093a361cefd89572ffb36f8abfa3d09 /workspace/u1-capture-tools/helm.tar.gz | sha256sum --check --strict >/dev/null
    tar -xzf /workspace/u1-capture-tools/helm.tar.gz -C /workspace/u1-capture-tools linux-amd64/helm
    export PATH=/workspace/u1-capture-tools/linux-amd64:$$PATH
    bash tools/deploy/i5-original17/capture-protected259.sh"""
    result['steps'].insert(0, {'id':'protected259-read-only-capture','name':'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae','entrypoint':'bash','args':['-c',bootstrap]})
    result['steps'].insert(0, {'id':'verify-connected-git-source','name':docker,'entrypoint':'bash','args':['-ceu','test "$$(git rev-parse HEAD)" = "$$EXPECTED_REVISION"; test "$$(git rev-parse HEAD^{tree})" = "$$EXPECTED_TREE"; test -z "$$(git status --porcelain)"'],'env':['EXPECTED_REVISION='+revision,'EXPECTED_TREE='+tree]})
    result['source']={'connectedRepository':{'repository':'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2','revision':inputs['sourceRevision']}}
    plan_input_sha=qplan_pin['sha256']; request_sha=inputs['sha256']
    if not (re.fullmatch(r'[a-f0-9]{64}',plan_input_sha) and re.fullmatch(r'[a-f0-9]{64}',request_sha)): raise ValueError('I5_QUALIFICATION_HASH_REFUSED')
    for step in result['steps']:
        if 'args' in step:
            step['args']=['\n'.join(line[4:] if line.startswith('    ') else line for line in arg.split('\n')) for arg in step['args']]
        if step['id'] != 'verify-connected-git-source':
            step.setdefault('env',[]).extend(['BUILD_ID=${BUILD_ID}'] if not any(x.startswith('BUILD_ID=') for x in step.get('env',[])) else [])
        step['volumes']=[{'name':'veyviz-private','path':'/run/veyviz-private'}]
        if step['id']=='write-strict-source-proof': step['env'].extend(['I5_PLAN_INPUT_SHA256='+plan_input_sha,'I5_REQUEST_SHA='+request_sha])
    return result
