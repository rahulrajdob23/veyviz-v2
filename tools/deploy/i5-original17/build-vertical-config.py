# Deterministic source-check packet factory. No Cloud calls or staging effects.
import base64,copy,hashlib,importlib.util,json,pathlib,re

def _owned_mongo_cleanup_script():
    return r"""set +e
rc=0
[[ "$$BUILD_ID" =~ ^[a-f0-9-]{36}$$ ]] || rc=1
ids=$$(docker ps -aq --filter 'name=^/ledger-floor-owned-mongo$$') || rc=1
if test "$$rc" = 0 && test -n "$$ids"; then
  if ! [[ "$$ids" =~ ^[a-f0-9]{12,64}$$ ]]; then rc=1
  else
    owner=$$(docker inspect -f '{{ index .Config.Labels "ledger.qualification.build" }}' "$$ids") || rc=1
    if test "$$rc" = 0 && test "$$owner" = "$$BUILD_ID"; then
      docker logs "$$ids" >/workspace/results/mongo-final.log 2>&1 || rc=1
      docker rm -f "$$ids" >/workspace/results/mongo-cleanup.log 2>&1 || rc=1
    else rc=1; fi
  fi
elif test "$$rc" = 0; then printf '%s\n' ABSENT >/workspace/results/mongo-cleanup.log; fi
remaining=$$(docker ps -aq --filter "label=ledger.qualification.build=$$BUILD_ID") || rc=1
test -z "$$remaining" || rc=1
printf %s "$$rc" >/workspace/results/cleanup.status; exit 0"""

def _fixture_admission(assembled,recipe,executor_source_revision):
    if not re.fullmatch(r'[a-f0-9]{40}',executor_source_revision):raise ValueError('I5_FIXTURE_EXECUTOR_SOURCE_CHANGED')
    return {'kind':'qualified-i5-original17-ledger-floor-v2','source':assembled['source'],'buildServiceAccount':assembled['serviceAccount'],'recipe':recipe,'executorSourceRevision':executor_source_revision}

def _representative_module():
    spec=importlib.util.spec_from_file_location('i5_closed_representative259',pathlib.Path(__file__).with_name('representative259.py'))
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module

def _build_representative_qualification_request(admission, inputs):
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
    printf 1 > /workspace/results/assembly-negative.status
    ( set -e
    test "$$(cat /workspace/results/deps.status)" = 0
    test "$$(cat /workspace/results/fixture-projection.status)" = 0
    export I5_ORIGINAL17_REQUEST=/workspace/inputs/original.json I5_LEDGER_FIXTURES=/workspace/i5-ledger-fixtures
    mkdir -p /workspace/ledger-fixture
    cp /workspace/results/projected259/manifest.before.yaml /workspace/ledger-fixture/manifest.before.yaml
    cp /workspace/results/projected259/hooks.before.yaml /workspace/ledger-fixture/hooks.before.yaml
test ! -e /workspace/ledger-fixture/stored-release.projected.json && test ! -L /workspace/ledger-fixture/stored-release.projected.json
printf '%s  %s\n' 4f91b18750692edba2efcdd0ea2362bd262af21c98601e2fa5dd8c4a2a1b6067 /workspace/results/projected259/stored-release.before.private.json | sha256sum --check --strict
cp -n /workspace/results/projected259/stored-release.before.private.json /workspace/ledger-fixture/stored-release.projected.json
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
    python3 tools/deploy/i5-original17/build-vertical-config.test.py
    node --test tools/deploy/i5-original17/ledger-original17-adapter.test.cjs
    node --test --test-reporter=tap tools/deploy/i5-original17/ledger-migration-metadata.test.cjs > /workspace/results/ledger-migration-metadata.tap
    grep -Eq '^# tests [1-9][0-9]*$$' /workspace/results/ledger-migration-metadata.tap
    grep -Fx '# skipped 0' /workspace/results/ledger-migration-metadata.tap >/dev/null
    grep -Fx '# todo 0' /workspace/results/ledger-migration-metadata.tap >/dev/null
    node tools/deploy/i5-original17/prepare-mongo-fixture.cjs
    node tools/deploy/i5-original17/prepare-race-runner.cjs
    node -e 'require("node:fs").writeFileSync("/workspace/results/baseline-fixture.json",Buffer.from(process.env.I5_BASELINE_B64,"base64"),{flag:"wx"});require("node:fs").writeFileSync("/workspace/inputs/qualification-plan.json",Buffer.from(process.env.I5_QUALIFICATION_PLAN_B64,"base64"),{flag:"wx"})'
    I5_JOB_FIXTURE_OUTPUT=/workspace/results/job.json node tools/deploy/i5-original17/derive-ledger-scope.cjs /workspace/results/baseline-fixture.json /workspace/ledger-fixture/hooks.before.yaml /workspace/inputs/original.json "$$I5_PROSPECTIVE_NONCE" /workspace/results/scope.json
    printf '%s  %s\n' "$$I5_SCOPE_SHA" /workspace/results/scope.json | sha256sum --check --strict
    python3 tools/deploy/i5-original17/assemble-original17-ledger.py /workspace/results/baseline-fixture.json /workspace/results/scope.json /workspace/inputs/original.json /workspace/inputs/release-request.json
    printf '%s  %s\n' "$$I5_REQUEST_SHA" /workspace/inputs/release-request.json | sha256sum --check --strict
    cp /workspace/inputs/release-request.json /workspace/results/assembled-fixture.json
    python3 - <<'PY'
    import hashlib,importlib.util,json,os,pathlib,subprocess
    def pin(p): return {'path':str(p),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
    root=pathlib.Path('/workspace');recipe={'baseline':pin(root/'results/baseline-fixture.json'),'scope':pin(root/'results/scope.json'),'originalRequest':pin(root/'inputs/original.json')}
    assembled=json.loads((root/'inputs/release-request.json').read_bytes());revision=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()
    if revision!=os.environ['I5_FIXTURE_EXECUTOR_SOURCE_REVISION']:raise ValueError('I5_FIXTURE_EXECUTOR_SOURCE_CHANGED')
    path=root/'tools/deploy/i5-original17/build-vertical-config.py';spec=importlib.util.spec_from_file_location('i5_fixture_factory',path);factory=importlib.util.module_from_spec(spec);spec.loader.exec_module(factory)
    (root/'results/fixture-admission.json').write_text(json.dumps(factory._fixture_admission(assembled,recipe,revision)))
    PY
python3 tools/deploy/i5-original17/check-original17-assembly.py /workspace/inputs/original.json /workspace/results/assembled-fixture.json
I5_ASSEMBLED_REQUEST=/workspace/results/assembled-fixture.json python3 tools/deploy/i5-original17/check-original17-assembly.test.py > /workspace/results/assembly-negative.log 2>&1
cp /workspace/results/assembly-negative.json /workspace/results/legacy-assembly-negative.json
printf 0 > /workspace/results/assembly-negative.status
I5_SCOPE_FIXTURE=/workspace/results/scope.json I5_JOB_FIXTURE=/workspace/results/job.json node --test --test-reporter=tap tools/deploy/i5-original17/carrier-reservation.test.cjs > /workspace/results/carrier-reservation.tap
if test -n "$${I5_SELECTED_BINDING_B64:-}"; then reservationCount=3; else reservationCount=2; fi
grep -Fx "# tests $$reservationCount" /workspace/results/carrier-reservation.tap >/dev/null
grep -Fx "# pass $$reservationCount" /workspace/results/carrier-reservation.tap >/dev/null
for key in fail skipped todo; do grep -Fx "# $$key 0" /workspace/results/carrier-reservation.tap >/dev/null; done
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
    cleanup = _owned_mongo_cleanup_script()
    projection = r"""set +e
    ( set -e; test "$$(cat /workspace/results/deps.status)" = 0; node --test tools/deploy/i5-original17/fixture-projection.test.cjs tools/deploy/i5-original17/carrier-current-byte-composition.test.cjs; python3 tools/deploy/i5-original17/representative259.test.py; python3 tools/deploy/i5-original17/representative259.py ) >/workspace/results/fixture-projection.log 2>&1
    printf %s "$$?" >/workspace/results/fixture-projection.status; exit 0"""
    helper = r"""set +e
    ( set -e
    python3 - <<'PY'
    import importlib.util,pathlib,unittest
    p=pathlib.Path('tools/deploy/i5-original17/qualification.test.py');s=importlib.util.spec_from_file_location('qualification_test',p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);r=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromModule(m));assert r.wasSuccessful() and r.testsRun==23 and not r.skipped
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
     {'id':'unit-and-carrier-fixtures','name':node,'entrypoint':'bash','args':['-c',unit],'env':['I5_BASELINE_B64='+base64.b64encode(baseline_raw).decode(),'I5_SCOPE_SHA='+scope_pin['sha256'],'I5_REQUEST_SHA='+inputs['sha256'],'I5_PROSPECTIVE_NONCE='+baseline['reservationNonce'],'I5_QUALIFICATION_PLAN_B64='+base64.b64encode(qplan_raw).decode(),'I5_FIXTURE_EXECUTOR_SOURCE_REVISION='+inputs['sourceRevision']]},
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
    representative=_representative_module()
    retained=['set -euo pipefail','umask 077','mkdir -p /workspace/results/projected259 /workspace/inputs',
              'gcloud builds describe '+representative.BUILD_ID+' --project=veyviz-staging --region=asia-south1 --format=json > /workspace/inputs/representative259.provider.json']
    for name,(generation,size,digest) in representative.MEMBERS.items():
        retained.append("gcloud storage cp '"+representative.PREFIX+name+'#'+generation+"' /workspace/results/projected259/"+name+' --project=veyviz-staging --quiet')
        retained.append("printf '%s  %s\\n' "+digest+' /workspace/results/projected259/'+name+' | sha256sum --check --strict')
    result['steps'].insert(0, {'id':'fetch-retained-representative259','name':cloud,'entrypoint':'bash','args':['-c','\n'.join(retained)]})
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


def _attach_successor_image_proof(request, admission, *, phase=False):
    descriptor=admission.get('imageBinding')
    if descriptor is None:
        if 'imageBinding' in admission['recipe']:raise ValueError('I5_QUALIFICATION_IMAGE_DESCRIPTOR_CHANGED')
        return request
    if admission['recipe'].get('imageBinding')!=descriptor:raise ValueError('I5_QUALIFICATION_IMAGE_DESCRIPTOR_CHANGED')
    spec=importlib.util.spec_from_file_location('i5_selected_descriptor',pathlib.Path(__file__).with_name('qualification.py'))
    q=importlib.util.module_from_spec(spec);spec.loader.exec_module(q)
    if phase:
        producers=admission['recipe'].get('producerRecipes')
        if type(producers) is not dict or not producers:raise ValueError('I5_PHASE_PRODUCER_RECIPE_REQUIRED')
        for producer in producers.values():
            if producer.get('imageBinding')!=descriptor:raise ValueError('I5_QUALIFICATION_IMAGE_DESCRIPTOR_CHANGED')
            q.selected_image_descriptor(descriptor,json.loads(q.pinned(producer['scope'])))
    else:q.selected_image_descriptor(descriptor,json.loads(q.pinned(admission['recipe']['scope'])))
    binding=json.loads(q.pinned(descriptor['binding']))
    provider_canonical_sha=''
    if not phase:
        plan=json.loads(q.pinned(admission['recipe']['qualificationPlan']));image=plan['images']['operations-ledger-service']
        if image['providerNative']['sha256']!='15ce10aef3a90caf5fd49da5ad1516dc889233d8560d45332bdddf40c2c9a5d8':raise ValueError('I5_SUCCESSOR_PROVIDER_PIN_CHANGED')
        retained_provider=json.loads(q.pinned(image['providerNative']))
        if retained_provider.get('id')!=binding['providerId']:raise ValueError('I5_SUCCESSOR_OFFICIAL_PROVIDER_CHANGED')
        provider_canonical_sha=hashlib.sha256(json.dumps(retained_provider,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()
    payload=base64.b64encode(json.dumps(binding,sort_keys=True,separators=(',',':')).encode()).decode()
    if len(payload)>9000:raise ValueError('I5_SUCCESSOR_BINDING_TOO_LARGE')
    if not phase:next(step for step in request['steps'] if step['id']=='unit-and-carrier-fixtures')['env'].append('I5_SELECTED_BINDING_B64='+payload)
    cloud='gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0'
    node='node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8'
    fetch=r"""set +e
printf 1 > /workspace/results/successor-image-fetch.status
( set -e; [[ "$$BUILD_ID" =~ ^[a-f0-9-]{36}$$ ]]; umask 077; base=/run/veyviz-private/i5-successor-image-$$BUILD_ID; test ! -e "$$base" && test ! -L "$$base"; mkdir -m 700 "$$base"
gcloud storage cat 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/a105c302-25d6-4ddc-bea8-191f598bc34b/image-build-request.original.json#1793957825203113' --project=veyviz-staging --quiet > "$$base/request.json"
printf '%s  %s\n' 56e0c42bf391d78499713f0599f7fb16fa54e8291d4bf6a3014a9ffe1381fae7 "$$base/request.json" | sha256sum --check --strict
gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/stg133-20261010-r01/cloud-inputs/b4c1bc8a-b065-4d10-9a69-59683d59777f/assets/160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c.bin' /workspace/retention-public.pem --project=veyviz-staging --quiet
printf '%s  %s\n' 160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c /workspace/retention-public.pem | sha256sum --check --strict
gcloud storage cat 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/a105c302-25d6-4ddc-bea8-191f598bc34b/provider.original.json#1793957839945621' --project=veyviz-staging --quiet > "$$base/provider.original.json"
printf '%s  %s\n' 15ce10aef3a90caf5fd49da5ad1516dc889233d8560d45332bdddf40c2c9a5d8 "$$base/provider.original.json" | sha256sum --check --strict
gcloud builds describe a105c302-25d6-4ddc-bea8-191f598bc34b --project=veyviz-staging --region=asia-south1 --format=json > "$$base/provider.json"
gcloud storage cat 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/a105c302-25d6-4ddc-bea8-191f598bc34b/image-defaults.safe.json#1793957588966463' --project=veyviz-staging --quiet > "$$base/proof.json"
printf '%s  %s\n' ccbd849ccfaaa56e4559467fe09e6f5f86b8d77c5cbd778f38440c9b87231fde "$$base/proof.json" | sha256sum --check --strict
) >/dev/null 2>&1
printf %s "$$?" > /workspace/results/successor-image-fetch.status; exit 0"""
    verify=r"""set +e
printf 1 > /workspace/results/successor-image-proof.status
[[ "$$BUILD_ID" =~ ^[a-f0-9-]{36}$$ ]] || exit 0
diag=/run/veyviz-private/capture-proof-$$BUILD_ID-successor-diagnostics
if test -e "$$diag" || test -L "$$diag"; then exit 0; fi
umask 077; mkdir -m 700 "$$diag" || exit 0
printf %s "$$BUILD_ID" > "$$diag/owner" || exit 0
( set -e; test "$$(cat /workspace/results/successor-image-fetch.status)" = 0
node --test --test-reporter=tap tools/deploy/i5-original17/i5-successor-image-verifier.test.cjs tools/deploy/i5-original17/i5-ledger-image-binding.test.cjs > "$$diag/tests.log" 2>&1
grep -Eq '^# tests [1-9][0-9]*$$' "$$diag/tests.log"
grep -Fx '# skipped 0' "$$diag/tests.log" >/dev/null
node - <<'NODE'
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const base='/run/veyviz-private/i5-successor-image-'+process.env.BUILD_ID,expected=JSON.parse(Buffer.from(process.env.I5_SELECTED_BINDING_B64,'base64'));
const provider=JSON.parse(fs.readFileSync(base+'/provider.json'));
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);assert.equal(canonical(provider),canonical(JSON.parse(fs.readFileSync(base+'/provider.original.json'))),'I5_SUCCESSOR_OFFICIAL_PROVIDER_CHANGED');if(process.env.I5_SELECTED_PROVIDER_CANONICAL_SHA)assert.equal(crypto.createHash('sha256').update(canonical(provider)).digest('hex'),process.env.I5_SELECTED_PROVIDER_CANONICAL_SHA,'I5_SUCCESSOR_OFFICIAL_PROVIDER_CHANGED');
const actual=require('./tools/deploy/i5-original17/i5-successor-image-verifier.cjs').verify({requestBytes:fs.readFileSync(base+'/request.json'),requestSha256:expected.requestSha256,provider,proofBytes:fs.readFileSync(base+'/proof.json'),proofSha256:expected.proofSha256,proofGeneration:expected.proofGeneration,sourceRevision:expected.sourceRevision,sourceTree:expected.sourceTree});assert.equal(canonical(actual),canonical(expected));assert.equal(crypto.createHash('sha256').update(canonical(actual)).digest('hex'),'7c84ad49bb2eeb43ec37638d02699a32366eeb22a4677562d60d32a759af66eb');
fs.writeFileSync('/workspace/results/successor-image-binding.json',canonical(actual)+'\n',{flag:'wx',mode:384});
NODE
test "$$(cat /workspace/results/unit.status)" = 0
base=/run/veyviz-private/i5-successor-image-$$BUILD_ID
cp "$$base/request.json" "$$base/image-build-request.original.json"
cp "$$base/proof.json" "$$base/image-defaults.safe.json"
I5_SUCCESSOR_FIXTURES="$$base" python3 - <<'PY' >>"$$diag/tests.log" 2>&1
import importlib.util,pathlib,unittest
p=pathlib.Path('tools/deploy/mobile-csa-bridge-control.test.py');spec=importlib.util.spec_from_file_location('i5_current_successor',p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
r=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(m.I5QualifiedSuccessorBindingTests))
assert r.wasSuccessful() and r.testsRun==4 and not r.skipped
PY
) > "$$diag/verify.log" 2>&1
rc=$$?; printf %s "$$rc" > /workspace/results/successor-image-proof.status; exit 0"""
    current=admission.get('currentPrerequisite') is not None
    anchor_name='write-strict-phase-proof' if phase else ('current-native-derivation-and-request-validation' if current else 'complete262-native-derivation-and-request-validation')
    anchor=next(i for i,item in enumerate(request['steps']) if item['id']==anchor_name)
    volume=[{'name':'veyviz-private','path':'/run/veyviz-private'}]
    request['steps'].insert(anchor,{'id':'fetch-official-successor-image','name':cloud,'entrypoint':'bash','args':['-c',fetch],'env':['BUILD_ID=${BUILD_ID}'],'volumes':volume})
    request['steps'].insert(anchor+1,{'id':'bind-official-successor-image','name':node,'entrypoint':'bash','args':['-c',verify],'env':['BUILD_ID=${BUILD_ID}','I5_SELECTED_BINDING_B64='+payload,'I5_SELECTED_PROVIDER_CANONICAL_SHA='+provider_canonical_sha],'volumes':volume})
    diagnostic_key=r"""set +e
printf 1 >/workspace/results/successor-diagnostic-key.status
( set -e; gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/stg133-20261010-r01/cloud-inputs/b4c1bc8a-b065-4d10-9a69-59683d59777f/assets/160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c.bin' /workspace/successor-diagnostic-public.pem --project=veyviz-staging --quiet; printf '%s  %s\n' 160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c /workspace/successor-diagnostic-public.pem | sha256sum --check --strict ) >/dev/null 2>&1
printf %s "$$?" >/workspace/results/successor-diagnostic-key.status; exit 0"""
    diagnostic_seal=r"""set +e
printf 1 >/workspace/results/successor-diagnostic-seal.status
( set -e; [[ "$$BUILD_ID" =~ ^[a-f0-9-]{36}$$ ]]; test "$$(cat /workspace/results/successor-diagnostic-key.status)" = 0; diag=/run/veyviz-private/capture-proof-$$BUILD_ID-successor-diagnostics; test -d "$$diag" && test ! -L "$$diag" && test -f "$$diag/owner" && test ! -L "$$diag/owner" && test "$$(cat "$$diag/owner")" = "$$BUILD_ID"
node - <<'NODE'
const fs=require('node:fs'),id=process.env.BUILD_ID;fs.writeFileSync('/workspace/successor-diagnostic-seal-input.json',JSON.stringify({roots:['/run/veyviz-private/capture-proof-'+id+'-successor-diagnostics'],publicKey:{path:'/workspace/successor-diagnostic-public.pem',sha256:'160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c'},buildId:id,attempt:'stg133-20261010-'+id})+'\n',{flag:'wx',mode:0o600});
NODE
node tools/deploy/cloud-runtime/seal-runtime-originals.mjs /workspace/successor-diagnostic-seal-input.json /workspace/results/successor-diagnostics.sealed.json >/dev/null
) >/dev/null 2>&1
printf %s "$$?" >/workspace/results/successor-diagnostic-seal.status; exit 0"""
    diagnostic_retain=r"""set +e
printf 1 >/workspace/results/successor-diagnostic-retain.status
( set -e; [[ "$$BUILD_ID" =~ ^[a-f0-9-]{36}$$ ]]; test "$$(cat /workspace/results/successor-diagnostic-seal.status)" = 0; gcloud storage cp --if-generation-match=0 /workspace/results/successor-diagnostics.sealed.json "gs://veyviz-staging-release-evidence/release-evidence/i5-original17-source-qualification/$$BUILD_ID/pre-cleanup/successor-diagnostics.sealed.json" --project=veyviz-staging --quiet ) >/dev/null 2>&1
printf %s "$$?" >/workspace/results/successor-diagnostic-retain.status; exit 0"""
    diagnostic_cleanup=r"""set +e
printf 1 >/workspace/results/successor-diagnostic-cleanup.status
( set -e; [[ "$$BUILD_ID" =~ ^[a-f0-9-]{36}$$ ]]; test "$$(cat /workspace/results/successor-diagnostic-retain.status)" = 0; node - <<'NODE'
const fs=require('node:fs'),id=process.env.BUILD_ID,p='/run/veyviz-private/capture-proof-'+id+'-successor-diagnostics',a=require('node:assert/strict');const dir=fs.lstatSync(p),owner=fs.lstatSync(p+'/owner');a(dir.isDirectory()&&!dir.isSymbolicLink()&&owner.isFile()&&!owner.isSymbolicLink());a.equal(fs.readFileSync(p+'/owner','utf8'),id);for(const n of fs.readdirSync(p)){a(['owner','tests.log','verify.log'].includes(n));const f=p+'/'+n,st=fs.lstatSync(f);a(st.isFile()&&!st.isSymbolicLink());fs.unlinkSync(f)}fs.rmdirSync(p);a(!fs.existsSync(p));
NODE
) >/dev/null 2>&1
printf %s "$$?" >/workspace/results/successor-diagnostic-cleanup.status; exit 0"""
    request['steps'][anchor+2:anchor+2]=[{'id':'fetch-successor-diagnostic-key','name':cloud,'entrypoint':'bash','args':['-c',diagnostic_key],'env':['BUILD_ID=${BUILD_ID}'],'volumes':volume},{'id':'seal-successor-diagnostics','name':node,'entrypoint':'bash','args':['-c',diagnostic_seal],'env':['BUILD_ID=${BUILD_ID}'],'volumes':volume},{'id':'retain-successor-diagnostics','name':cloud,'entrypoint':'bash','args':['-c',diagnostic_retain],'env':['BUILD_ID=${BUILD_ID}'],'volumes':volume},{'id':'cleanup-successor-diagnostics','name':node,'entrypoint':'bash','args':['-c',diagnostic_cleanup],'env':['BUILD_ID=${BUILD_ID}'],'volumes':volume}]
    marker=r"""set +e
printf 1 > /workspace/results/successor-image-marker.status
( set -e; test "$$(cat /workspace/results/successor-image-proof.status)" = 0
node - <<'NODE'
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');const selected=JSON.parse(fs.readFileSync('/workspace/results/successor-image-binding.json'));const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);assert.equal(crypto.createHash('sha256').update(canonical(selected)).digest('hex'),'7c84ad49bb2eeb43ec37638d02699a32366eeb22a4677562d60d32a759af66eb');
const path='/workspace/results/'+process.env.I5_SELECTED_PROOF_NAME,record=JSON.parse(fs.readFileSync(path));assert(!Object.hasOwn(record,'imageBindingSha256'));record.imageBindingSha256='7c84ad49bb2eeb43ec37638d02699a32366eeb22a4677562d60d32a759af66eb';const raw=Buffer.from(JSON.stringify(record)+'\n');fs.writeFileSync(path,raw);
for(const name of ['complete262-floor-profile.json','actual-floor-profile.json']){const profile='/workspace/results/'+name;if(fs.existsSync(profile)&&process.env.I5_SELECTED_PROOF_NAME==='proof.json'){const value=JSON.parse(fs.readFileSync(profile));value.qualifiedProofSha256=crypto.createHash('sha256').update(raw).digest('hex');fs.writeFileSync(profile,JSON.stringify(value)+'\n');}}
NODE
) > /run/veyviz-private/i5-successor-image-$$BUILD_ID.marker.log 2>&1
rc=$$?; base=/run/veyviz-private/i5-successor-image-$$BUILD_ID
if ! [[ "$$BUILD_ID" =~ ^[a-f0-9-]{36}$$ ]]; then rc=1; elif test -e "$$base" || test -L "$$base"; then test -d "$$base" && test ! -L "$$base" && rm -r -- "$$base" && test ! -e "$$base" || rc=1; fi
printf %s "$$rc" > /workspace/results/successor-image-marker.status; exit 0"""
    anchor=next(i for i,item in enumerate(request['steps']) if item['id']=='retain-originals')
    request['steps'].insert(anchor,{'id':'mark-verified-successor-image','name':node,'entrypoint':'bash','args':['-c',marker],'env':['BUILD_ID=${BUILD_ID}','I5_SELECTED_PROOF_NAME='+('phase-proof.json' if phase else 'proof.json')],'volumes':volume})
    for step in request['steps']:
        if step['id']=='require-complete-source-proof':step['args'][-1]+='; test "$$(cat /workspace/results/successor-image-fetch.status)" = 0; test "$$(cat /workspace/results/successor-image-proof.status)" = 0; test "$$(cat /workspace/results/successor-image-marker.status)" = 0'; step['args'][-1]+='; for name in successor-diagnostic-key successor-diagnostic-seal successor-diagnostic-retain successor-diagnostic-cleanup; do test "$$(cat /workspace/results/$$name.status)" = 0; done'
    if not phase and not current:
        selected=r'''set +e
printf 1 > /workspace/results/selected-source.status
( set -euo pipefail; umask 077
 test "$$(cat /workspace/results/complete262.status)" = 0
 test "$$(cat /workspace/results/successor-image-proof.status)" = 0
 test "$$(cat /workspace/results/carrier-execution.status)" = 0
 base=/run/veyviz-private/i5-complete262-fixture
 test -d "$$base" && test ! -L "$$base" && test -f "$$base/owner.marker" && test ! -L "$$base/owner.marker" && test "$$(cat "$$base/owner.marker")" = "$$BUILD_ID"
 python3 - <<'PY'
import importlib.util,json,pathlib,hashlib,os
base=pathlib.Path('/run/veyviz-private/i5-complete262-fixture')
admission=json.loads(pathlib.Path('/workspace/inputs/complete262/request-admission.json').read_bytes())
p=pathlib.Path('/workspace/tools/deploy/mobile-csa-bridge-control.py');s=importlib.util.spec_from_file_location('selected_control',p);control=importlib.util.module_from_spec(s);s.loader.exec_module(control)
p=pathlib.Path('/workspace/tools/deploy/i5-original17/assemble-original17-ledger.py');s=importlib.util.spec_from_file_location('selected_assembler',p);assembler=importlib.util.module_from_spec(s);s.loader.exec_module(assembler)
r=admission['recipe'];binding=admission['imageBinding'];assert r['imageBinding']==binding
request=assembler.assemble(json.loads(control.fresh_bytes(r['baseline'])),control.fresh_bytes(r['scope']),control.fresh_bytes(r['originalRequest']),None,binding['requestNative'])
control.validate_i5_original17_request(request,admission,pathlib.Path('/workspace'))
raw=(json.dumps(request,indent=2)+'\n').encode();assert hashlib.sha256(raw).hexdigest()==os.environ['I5_ACTUAL_REQUEST_SHA']
for name,value in [('selected-request.json',raw),('selected-admission.json',(json.dumps(admission)+'\n').encode())]:
 with (base/name).open('xb') as f:f.write(value)
PY
 node - <<'NODE'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');const base='/run/veyviz-private/i5-complete262-fixture',source=base+'/members',out=base+'/selected-projection';for(const dir of [base,source]){const s=fs.lstatSync(dir);assert(s.isDirectory()&&!s.isSymbolicLink())}assert.equal(fs.readFileSync(base+'/owner.marker','utf8'),process.env.BUILD_ID);const names=['values.before.json','manifest.before.yaml','hooks.before.yaml','stored-release.before.private.json','runtime.before.private.json'],input={};for(const n of names){const f=path.join(source,n),s=fs.lstatSync(f);assert(s.isFile()&&!s.isSymbolicLink());const raw=fs.readFileSync(f,'utf8');input[n]=n.endsWith('.yaml')?raw:JSON.parse(raw)}const result=require('./tools/deploy/i5-original17/fixture-projection.cjs').project(input);fs.mkdirSync(out,{mode:0o700});for(const [n,v] of Object.entries(result.fixtures))fs.writeFileSync(path.join(out,n),typeof v==='string'?v:JSON.stringify(v)+'\n',{flag:'wx',mode:0o600});fs.writeFileSync(out+'/projection-representation.json',JSON.stringify(result.representation)+'\n',{flag:'wx',mode:0o600});
NODE
 printf '%s  %s\n' 9414b2f5ca04a9d23430966e3017b99c1377753151e41f9f69d2d1c4efc0bf31 /workspace/results/successor-image-binding.json | sha256sum --check --strict
 cp /workspace/results/assembly-negative.json /workspace/results/legacy-assembly-negative.saved.json
 I5_ORIGINAL17_REQUEST=/workspace/inputs/original.json I5_ASSEMBLED_REQUEST="$$base/selected-request.json" I5_REQUEST_SHA="$$I5_ACTUAL_REQUEST_SHA" I5_QUALIFIED_SUCCESSOR_AUDIT=1 python3 tools/deploy/i5-original17/check-original17-assembly.test.py
 mv /workspace/results/assembly-negative.json /workspace/results/selected-assembly-negative.json
 cp /workspace/results/legacy-assembly-negative.saved.json /workspace/results/assembly-negative.json
 I5_ORIGINAL17_REQUEST=/workspace/inputs/original.json I5_QUALIFIED_SUCCESSOR_RECOVERY=1 I5_SELECTED_BINDING=/workspace/results/successor-image-binding.json bash tools/deploy/i5-original17/carrier-recovery.test.sh
 proof=/run/veyviz-private/capture-proof-$$BUILD_ID
 test -d "$$proof" && test ! -L "$$proof"
 for pair in request.json:i5-successor-request.json provider.json:i5-successor-provider.json proof.json:i5-successor-defaults.json; do
   src="/run/veyviz-private/i5-successor-image-$$BUILD_ID/$${pair%%:*}"; dst="$$proof/$${pair#*:}"
   test -f "$$src" && test ! -L "$$src"; if test -e "$$dst"; then test -f "$$dst" && test ! -L "$$dst" && cmp -s "$$src" "$$dst"; else cp -n "$$src" "$$dst"; fi
 done
 mkdir /workspace/results/selected-carrier
 NODE_PATH=/workspace/node_modules I5_PHASE_PREVIEW_FIXTURE=1 node tools/deploy/i5-original17/carrier-execution-fixture.cjs "$$base/selected-request.json" "$$base/selected-projection" /workspace/results/selected-carrier/carrier.json /workspace/results/race-auto.native.log "$$base/selected-admission.json"
 node - <<'NODE'
const a=require('node:assert/strict'),fs=require('node:fs');const p=JSON.parse(fs.readFileSync('/workspace/results/i5-phase-preview.json'));a.deepEqual(p,{kind:'i5-phase-preview-source-fixture-v1',passed:true,cases:['floor','drain','active','floor-wrong-digest','drain-wrong-digest','drain-unauthorized','active-wrong-digest'],sourceFixtureOnly:true,runtimeAcceptance:false});const c=JSON.parse(fs.readFileSync('/workspace/results/selected-carrier/carrier.json'));a.equal(c.passed,true);a.equal(c.caseCount,18);a.equal(c.failedCount,0);const n=JSON.parse(fs.readFileSync('/workspace/results/selected-assembly-negative.json'));a.equal(n.testsRun,17);a.equal(n.passed,true);a.equal(n.skipped,0);
NODE
) > /run/veyviz-private/i5-complete262-fixture/selected-source.private.log 2>&1
printf %s "$$?" > /workspace/results/selected-source.status; exit 0'''
        anchor=next(i for i,item in enumerate(request['steps']) if item['id']=='complete262-remove-private-inputs')
        request['steps'].insert(anchor,{'id':'selected-source-oracles','name':node,'entrypoint':'bash','args':['-c',selected],'env':['BUILD_ID=${BUILD_ID}','I5_ACTUAL_REQUEST_SHA='+plan['requestSha256']],'volumes':volume})
        for step in request['steps']:
            if step['id']=='require-complete-source-proof':step['args'][-1]+='; test "$$(cat /workspace/results/selected-source.status)" = 0'
        seal=r'''set +e
printf 1 > /workspace/results/selected-seal.status
( set -euo pipefail; umask 077; [[ "$$BUILD_ID" =~ ^[a-f0-9-]{36}$$ ]]
 parent=/run/veyviz-private/i5-complete262-fixture; test -d "$$parent" && test ! -L "$$parent" && test -f "$$parent/owner.marker" && test ! -L "$$parent/owner.marker" && test "$$(cat "$$parent/owner.marker")" = "$$BUILD_ID"
 root=/run/veyviz-private/capture-$$BUILD_ID-selected-carrier-fixture; proof=/run/veyviz-private/capture-proof-$$BUILD_ID-selected-carrier-fixture
 for dir in "$$root" "$$proof"; do if test ! -e "$$dir" && test ! -L "$$dir"; then mkdir -m 700 "$$dir"; fi; test -d "$$dir" && test ! -L "$$dir"; done
 test -f "$$parent/selected-source.private.log" && test ! -L "$$parent/selected-source.private.log"; cp -n "$$parent/selected-source.private.log" "$$proof/selected-source.private.log"
 if test -e "$$parent/canonical-derived.private.json" || test -L "$$parent/canonical-derived.private.json"; then test -f "$$parent/canonical-derived.private.json" && test ! -L "$$parent/canonical-derived.private.json"; cp -n "$$parent/canonical-derived.private.json" "$$proof/canonical-derived.private.json"; fi
 for name in step2 step4 runtime; do file="/workspace/u1-private/i5-fixture-$$name-$$BUILD_ID-selected-carrier-fixture.mjs"; if test -e "$$file" || test -L "$$file"; then test -f "$$file" && test ! -L "$$file"; cp -n "$$file" "$$proof/selected-$$name.mjs"; fi; done
 printf '%s  %s\n' 160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c /workspace/retention-public.pem | sha256sum --check --strict
 node - <<'NODE'
const fs=require('node:fs');const id=process.env.BUILD_ID,base='/run/veyviz-private/i5-complete262-fixture';fs.writeFileSync(base+'/selected-seal-input.json',JSON.stringify({roots:['/run/veyviz-private/capture-'+id+'-selected-carrier-fixture','/run/veyviz-private/capture-proof-'+id+'-selected-carrier-fixture'],publicKey:{path:'/workspace/retention-public.pem',sha256:'160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c'},buildId:id,attempt:'stg133-20261010-'+id})+'\n',{flag:'wx',mode:0o600});
NODE
 mkdir -p /workspace/results/selected-carrier
 node tools/deploy/cloud-runtime/seal-runtime-originals.mjs "$$parent/selected-seal-input.json" /workspace/results/selected-carrier/originals.sealed.json >/dev/null
) >/dev/null 2>&1
printf %s "$$?" > /workspace/results/selected-seal.status; exit 0'''
        retain=r'''set +e
printf 1 > /workspace/results/selected-retain.status
( set -euo pipefail; [[ "$$BUILD_ID" =~ ^[a-f0-9-]{36}$$ ]]; test "$$(cat /workspace/results/selected-seal.status)" = 0
 gcloud storage cp --if-generation-match=0 /workspace/results/selected-carrier/originals.sealed.json "gs://veyviz-staging-release-evidence/release-evidence/i5-original17-source-qualification/$$BUILD_ID/selected-carrier-originals.sealed.json" --project=veyviz-staging --quiet
) >/dev/null 2>&1
printf %s "$$?" > /workspace/results/selected-retain.status; exit 0'''
        clean=r'''set +e
printf 1 > /workspace/results/selected-cleanup.status
( set -euo pipefail; [[ "$$BUILD_ID" =~ ^[a-f0-9-]{36}$$ ]]; test "$$(cat /workspace/results/selected-retain.status)" = 0
 parent=/run/veyviz-private/i5-complete262-fixture; test -d "$$parent" && test ! -L "$$parent" && test -f "$$parent/owner.marker" && test ! -L "$$parent/owner.marker" && test "$$(cat "$$parent/owner.marker")" = "$$BUILD_ID"
 for name in step2 step4 runtime; do file="/workspace/u1-private/i5-fixture-$$name-$$BUILD_ID-selected-carrier-fixture.mjs"; if test -e "$$file" || test -L "$$file"; then test -f "$$file" && test ! -L "$$file"; rm -- "$$file"; fi; done
 stub="/run/veyviz-private/carrier-stub-$$BUILD_ID-selected-carrier-fixture"; if test -e "$$stub" || test -L "$$stub"; then test -d "$$stub" && test ! -L "$$stub"; test -f "$$stub/git" && test ! -L "$$stub/git"; rm -- "$$stub/git"; rmdir -- "$$stub"; fi
 for dir in "/run/veyviz-private/capture-$$BUILD_ID-selected-carrier-fixture" "/run/veyviz-private/capture-proof-$$BUILD_ID-selected-carrier-fixture"; do test -d "$$dir" && test ! -L "$$dir"; rm -r -- "$$dir"; test ! -e "$$dir"; done
) >/dev/null 2>&1
printf %s "$$?" > /workspace/results/selected-cleanup.status; exit 0'''
        anchor=next(i for i,item in enumerate(request['steps']) if item['id']=='complete262-remove-private-inputs')
        request['steps'][anchor:anchor]=[{'id':'seal-selected-originals','name':node,'entrypoint':'bash','args':['-c',seal],'env':['BUILD_ID=${BUILD_ID}'],'volumes':volume},{'id':'retain-selected-originals','name':cloud,'entrypoint':'bash','args':['-c',retain],'env':['BUILD_ID=${BUILD_ID}'],'volumes':volume},{'id':'cleanup-selected-originals','name':node,'entrypoint':'bash','args':['-c',clean],'env':['BUILD_ID=${BUILD_ID}'],'volumes':volume}]
        for step in request['steps']:
            if step['id']=='require-complete-source-proof':step['args'][-1]+='; for name in selected-seal selected-retain selected-cleanup; do test "$$(cat /workspace/results/$$name.status)" = 0; done'
    return request


_CURRENT_CONTROL_DECODER = r'''def _decode_current_control(environ,key):
    import base64,json
    prefix='I5_CURRENT_CONTROL_'+key.upper().replace('-','_')
    related={name for name in environ if name==prefix or name.startswith(prefix+'_')}
    if prefix in environ:
        if related!={prefix} or len(prefix+'='+environ[prefix])>9000:
            raise ValueError('I5_CURRENT_CONTROL_TRANSPORT_INVALID')
        encoded=environ[prefix]
    else:
        raw_count=environ.get(prefix+'_COUNT','')
        if not raw_count.isascii() or not raw_count.isdigit() or str(int(raw_count))!=raw_count or not 1<=int(raw_count)<=8:
            raise ValueError('I5_CURRENT_CONTROL_CHUNK_COUNT_INVALID')
        count=int(raw_count)
        names=[prefix+'_CHUNK_'+str(i).zfill(3) for i in range(count)]
        if related!={prefix+'_COUNT',*names}:
            raise ValueError('I5_CURRENT_CONTROL_CHUNKS_CHANGED')
        chunks=[environ[name] for name in names]
        if any(not 0<len(chunk)<=7000 for chunk in chunks) or any(len(chunk)!=7000 for chunk in chunks[:-1]):
            raise ValueError('I5_CURRENT_CONTROL_CHUNK_SIZE_INVALID')
        encoded=''.join(chunks)
        if len(encoded)>56000:
            raise ValueError('I5_CURRENT_CONTROL_TOTAL_TOO_LARGE')
    wrapper=json.loads(base64.b64decode(encoded,validate=True))
    if type(wrapper) is not dict or set(wrapper)!={'base64','sha256'}:
        raise ValueError('I5_CURRENT_CONTROL_WRAPPER_CHANGED')
    raw=base64.b64decode(wrapper['base64'],validate=True)
    import hashlib
    if type(wrapper['sha256']) is not str or hashlib.sha256(raw).hexdigest()!=wrapper['sha256']:
        raise ValueError('I5_CURRENT_CONTROL_HASH_CHANGED')
    return wrapper
'''


def _current_control_env(controls):
    output=[]
    for key,raw in controls.items():
        if key not in ('descriptor','current-binding','baseline','scope','plan') or type(raw) is not bytes:
            raise ValueError('I5_CURRENT_CONTROL_FIELDS_CHANGED')
        prefix='I5_CURRENT_CONTROL_'+key.upper().replace('-','_')
        wrapper={'base64':base64.b64encode(raw).decode(),'sha256':hashlib.sha256(raw).hexdigest()}
        encoded=base64.b64encode(json.dumps(wrapper,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).decode()
        if len(prefix+'='+encoded)<=9000:
            output.append(prefix+'='+encoded)
        else:
            if len(encoded)>56000:raise ValueError('I5_CURRENT_CONTROL_INPUT_TOO_LARGE')
            chunks=[encoded[i:i+7000] for i in range(0,len(encoded),7000)]
            output.append(prefix+'_COUNT='+str(len(chunks)))
            output.extend(prefix+'_CHUNK_'+str(i).zfill(3)+'='+chunk for i,chunk in enumerate(chunks))
    if any(len(value)>9000 for value in output):raise ValueError('I5_CURRENT_CONTROL_INPUT_TOO_LARGE')
    return output


def _build_current_qualification_request(admission, inputs, read_pin):
    recipe=admission['recipe'];current=admission.get('currentPrerequisite')
    if current is None or recipe.get('currentPrerequisite')!=current:raise ValueError('I5_CURRENT_QUALIFICATION_DESCRIPTOR_CHANGED')
    if admission.get('imageBinding') is None or recipe.get('imageBinding')!=admission['imageBinding']:raise ValueError('I5_QUALIFICATION_IMAGE_DESCRIPTOR_CHANGED')
    controls={key:read_pin(pin) for key,pin in [('descriptor',current),('baseline',recipe['baseline']),('scope',recipe['scope']),('plan',recipe['qualificationPlan'])]}
    baseline,scope,plan=[json.loads(controls[key]) for key in ('baseline','scope','plan')]
    binding=scope.get('currentPrerequisite')
    canonical=lambda value:json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
    if (type(binding) is not dict or scope.get('currentPrerequisiteSha256')!=hashlib.sha256(canonical(binding)).hexdigest() or
        binding.get('descriptorSha256')!=hashlib.sha256(canonical(json.loads(controls['descriptor']))).hexdigest()):raise ValueError('I5_CURRENT_PRODUCER_BINDING_CHANGED')
    if (plan.get('kind')!='i5-original17-current-floor-plan-v1' or plan.get('phase')!='floor' or
        type(baseline.get('baselineRevision')) is not int or baseline['baselineRevision']<262 or
        plan.get('baselineRevision')!=baseline['baselineRevision'] or plan.get('requestSha256')!=inputs['sha256'] or
        plan.get('source')!=admission['source']):raise ValueError('I5_CURRENT_FLOOR_PLAN_REQUIRED')
    capsule=recipe.get('currentSourceFixture')
    if type(capsule) is not dict or set(capsule)!={'privateMembers'}:raise ValueError('I5_CURRENT_SOURCE_FIXTURE_REQUIRED')
    obj=capsule['privateMembers']
    if (type(obj) is not dict or set(obj)!={'uri','generation','sha256','bytes'} or
        not re.fullmatch(r'gs://veyviz-staging_cloudbuild/source/i5-original17-current/[a-f0-9]{64}\.json',obj.get('uri','')) or
        not re.fullmatch(r'[1-9][0-9]*',obj.get('generation','')) or not re.fullmatch(r'[a-f0-9]{64}',obj.get('sha256','')) or
        type(obj.get('bytes')) is not int or not 0<obj['bytes']<=32<<20):raise ValueError('I5_CURRENT_SOURCE_OBJECT_PIN_REQUIRED')
    if not obj['uri'].endswith('/'+obj['sha256']+'.json'):raise ValueError('I5_CURRENT_SOURCE_OBJECT_NAME_CHANGED')
    if not re.fullmatch(r'gs://veyviz-staging_cloudbuild/source/[^\s\x00\x27\x22#]+',inputs.get('uri','')) or not re.fullmatch(r'[1-9][0-9]*',inputs.get('generation','')):raise ValueError('I5_CURRENT_REQUEST_OBJECT_PIN_REQUIRED')
    representative=recipe.get('representative259')
    if type(representative) is not dict or set(representative)!={'baseline','scope','qualificationPlan','requestSha256'}:raise ValueError('I5_CURRENT_REPRESENTATIVE_REQUIRED')
    if json.loads(read_pin(representative['baseline'])).get('baselineRevision')!=259 or not re.fullmatch('[a-f0-9]{64}',representative.get('requestSha256','')):raise ValueError('I5_CURRENT_REPRESENTATIVE_REQUIRED')
    legacy=copy.deepcopy(admission)
    for key in ('imageBinding','currentPrerequisite'):legacy.pop(key,None)
    for key in ('representative259','currentPrerequisite','currentSourceFixture','imageBinding'):legacy['recipe'].pop(key,None)
    legacy['recipe'].update({key:representative[key] for key in ('baseline','scope','qualificationPlan')})
    legacy_inputs=dict(inputs);legacy_inputs['sha256']=representative['requestSha256']
    request=_build_representative_qualification_request(legacy,legacy_inputs)
    dependencies=next(step for step in request['steps'] if step['id']=='dependencies')
    anchor='pnpm --filter @veyviz/shared build )'
    if dependencies['args'][-1].count(anchor)!=1:raise ValueError('I5_CURRENT_DEPENDENCY_SETUP_CHANGED')
    dependencies['args'][-1]=dependencies['args'][-1].replace(anchor,'pnpm --filter @veyviz/shared build; mkdir -m 700 /workspace/i5-current-tools; cp /usr/local/bin/node /workspace/i5-current-tools/node; chmod 755 /workspace/i5-current-tools/node )')
    controls['current-binding']=canonical(binding)
    control_env=_current_control_env(controls)
    if any(len(value)>9000 for value in control_env):raise ValueError('I5_CURRENT_CONTROL_INPUT_TOO_LARGE')
    node='node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8'
    sdk='gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0'
    kube='gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae'
    volume=[{'name':'veyviz-private','path':'/run/veyviz-private'}]
    env=['BUILD_ID=${BUILD_ID}',*control_env,'I5_CURRENT_REQUEST_SHA256='+inputs['sha256'],
         'I5_CURRENT_SOURCE_FIXTURE_URI='+obj['uri'],'I5_CURRENT_SOURCE_FIXTURE_GENERATION='+obj['generation'],
         'I5_CURRENT_SOURCE_FIXTURE_SHA256='+obj['sha256'],'I5_CURRENT_SOURCE_FIXTURE_BYTES='+str(obj['bytes']),
         'I5_CURRENT_ACTUAL_CONTEXT=1','I5_CURRENT_CAPTURE_FIXTURE=1','I5_PHASE_PREVIEW_FIXTURE=1']
    fetch="""set +e
printf 1 >/workspace/results/current-fetch.status
printf 1 >/workspace/results/current.status
printf 1 >/workspace/results/current-carrier.status
printf 1 >/workspace/results/current-phase.status
printf 1 >/workspace/results/current-seal.status
printf 1 >/workspace/results/current-retain.status
printf 1 >/workspace/results/current-private-cleanup.status
(set -euo pipefail; umask 077; [[ "$$BUILD_ID" =~ ^[a-f0-9-]{36}$$ ]]
base=/run/veyviz-private/i5-current-fixture; test ! -e "$$base" && test ! -L "$$base"; mkdir -m 700 "$$base"; printf '%s' "$$BUILD_ID" >"$$base/owner.marker"
mkdir -m 700 /workspace/inputs/current-source
printf '%s' "$$BUILD_ID" >/workspace/inputs/current-source/owner.marker
gcloud storage cp '@URI@#@GENERATION@' /workspace/inputs/current-source/selected-request.json --project=veyviz-staging --quiet
printf '%s  %s\\n' '@SHA@' /workspace/inputs/current-source/selected-request.json | sha256sum --check --strict
) >/run/veyviz-private/i5-current-fixture-fetch-$$BUILD_ID.log 2>&1
printf '%s' "$$?" >/workspace/results/current-fetch.status; exit 0"""
    for old,new in [('@URI@',inputs['uri']),('@GENERATION@',inputs['generation']),('@SHA@',inputs['sha256'])]:fetch=fetch.replace(old,new)
    run=r'''set +e
(set -euo pipefail; umask 077
test "$$(cat /workspace/results/current-fetch.status)" = 0
test "$$(cat /workspace/results/successor-image-proof.status)" = 0
test "$$(cat /workspace/results/carrier-execution.status)" = 0
export PATH=/workspace/i5-current-tools:$$PATH
command -v git python3 node gcloud >/dev/null
git rev-parse --verify HEAD >/dev/null
python3 --version; node --version; gcloud --version
python3 - <<'PY'
import base64,hashlib,json,os,pathlib,subprocess
root=pathlib.Path('/workspace/inputs/current-source');assert root.is_dir() and not root.is_symlink() and (root/'owner.marker').read_text()==os.environ['BUILD_ID'];env=dict(os.environ);pins={}
@CONTROL_DECODER@
payload={key:_decode_current_control(os.environ,key) for key in ('descriptor','current-binding','baseline','scope','plan')}
names={'descriptor':'descriptor.json','current-binding':'current-binding.json','baseline':'baseline.json','scope':'scope.json','plan':'qualification-plan.json'}
for key,name in names.items():
 raw=base64.b64decode(payload[key]['base64'],validate=True);assert hashlib.sha256(raw).hexdigest()==payload[key]['sha256'];p=root/name
 with p.open('xb') as f:f.write(raw)
 pins[key]={'path':str(p),'sha256':payload[key]['sha256']}
 for_env={'descriptor':'DESCRIPTOR','current-binding':'BINDING','baseline':'BASELINE','scope':'SCOPE'}.get(key)
 if for_env:env['I5_CURRENT_'+for_env+'_SHA256']=payload[key]['sha256']
image='/run/veyviz-private/i5-successor-image-'+os.environ['BUILD_ID']+'/request.json'
pin=lambda path:{'path':str(path),'sha256':hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()}
selected={'binding':pin('/workspace/results/successor-image-binding.json'),'request':pin(image),'requestNative':{'uri':'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/a105c302-25d6-4ddc-bea8-191f598bc34b/image-build-request.original.json','generation':'1793957825203113','sha256':pin(image)['sha256']}}
plan=json.loads((root/'qualification-plan.json').read_bytes());recipe={'baseline':pins['baseline'],'scope':pins['scope'],'qualificationPlan':pins['plan'],'originalRequest':pin('/workspace/inputs/original.json'),'imageBinding':selected,'currentPrerequisite':pins['descriptor']}
admission={'kind':'qualified-i5-original17-ledger-floor-v2','source':plan['source'],'executorSourceRevision':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),'buildServiceAccount':'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com','recipe':recipe,'imageBinding':selected,'currentPrerequisite':pins['descriptor']}
raw=(json.dumps(admission)+'\n').encode();p=root/'selected-admission.json'
with p.open('xb') as f:f.write(raw)
env['I5_CURRENT_ADMISSION_SHA256']=hashlib.sha256(raw).hexdigest()
subprocess.run(['node','tools/deploy/i5-original17/prepare-current-cloud-inputs.cjs'],env=env,check=True)
PY
) >/run/veyviz-private/i5-current-fixture/bootstrap.private.log 2>&1
printf '%s' "$$?" >/workspace/results/current.status; exit 0'''
    run=run.replace('@CONTROL_DECODER@',_CURRENT_CONTROL_DECODER)
    carrier=r'''set +e
(set -euo pipefail; test "$$(cat /workspace/results/current.status)" = 0
export PATH=/workspace/i5-current-tools:$$PATH
proof=/run/veyviz-private/capture-proof-$$BUILD_ID
test -d "$$proof" && test ! -L "$$proof"
for pair in request.json:i5-successor-request.json provider.json:i5-successor-provider.json proof.json:i5-successor-defaults.json; do
  src="/run/veyviz-private/i5-successor-image-$$BUILD_ID/$${pair%%:*}"; dst="$$proof/$${pair#*:}"
  test -f "$$src" && test ! -L "$$src"; if test -e "$$dst"; then test -f "$$dst" && test ! -L "$$dst" && cmp -s "$$src" "$$dst"; else cp -n "$$src" "$$dst"; fi
done
NODE_PATH=/workspace/node_modules node tools/deploy/i5-original17/carrier-execution-fixture.cjs /run/veyviz-private/i5-current-fixture/selected-request.json /run/veyviz-private/i5-current-fixture/selected-projection /workspace/results/current-carrier.json /workspace/results/race-auto.native.log /run/veyviz-private/i5-current-fixture/selected-admission.json
) >/run/veyviz-private/i5-current-fixture/selected-source.private.log 2>&1
printf '%s' "$$?" >/workspace/results/current-carrier.status; exit 0'''
    phase=r'''set +e
(set -euo pipefail; test "$$(cat /workspace/results/current.status)" = 0
export PATH=/workspace/i5-current-tools:$$PATH
export I5_CURRENT_BINDING_SHA256="@BINDING@" I5_CURRENT_BASELINE_SHA256="@BASELINE@" I5_CURRENT_SCOPE_SHA256="@SCOPE@"
node tools/deploy/i5-original17/current-floor-source-fixture.cjs
python3 - <<'PY'
import importlib.util,pathlib,unittest
p=pathlib.Path('tools/deploy/i5-original17/current-floor-drain.test.py');s=importlib.util.spec_from_file_location('current_phase',p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
r=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromModule(m));assert r.wasSuccessful() and r.testsRun==1 and not r.skipped
PY
) >/run/veyviz-private/i5-current-fixture/phase.private.log 2>&1
printf '%s' "$$?" >/workspace/results/current-phase.status; exit 0'''
    for old,key in [('@BINDING@','current-binding'),('@BASELINE@','baseline'),('@SCOPE@','scope')]:phase=phase.replace(old,hashlib.sha256(controls[key]).hexdigest())
    seal=r'''set +e
(set -euo pipefail; test -d /run/veyviz-private/i5-current-fixture; test ! -L /run/veyviz-private/i5-current-fixture; test "$$(cat /run/veyviz-private/i5-current-fixture/owner.marker)" = "$$BUILD_ID"
node --input-type=module - <<'JS'
import fs from 'node:fs';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {sealOriginals} from './tools/deploy/cloud-runtime/seal-runtime-originals.mjs';
const id=process.env.BUILD_ID;assert(/^[a-f0-9-]{36}$/.test(id));const root='/run/veyviz-private/i5-current-fixture',diag='/run/veyviz-private/capture-proof-'+id+'-current-source';assert(!fs.existsSync(diag));fs.mkdirSync(diag,{mode:448});fs.writeFileSync(diag+'/owner',id,{flag:'wx',mode:384});
for(const name of ['bootstrap.private.log','selected-source.private.log','phase.private.log']){const file=root+'/'+name;if(fs.existsSync(file)){const s=fs.lstatSync(file);assert(s.isFile()&&!s.isSymbolicLink());fs.copyFileSync(file,diag+'/'+name,fs.constants.COPYFILE_EXCL);}}
const fetch='/run/veyviz-private/i5-current-fixture-fetch-'+id+'.log';if(fs.existsSync(fetch)){assert(fs.lstatSync(fetch).isFile()&&!fs.lstatSync(fetch).isSymbolicLink());fs.copyFileSync(fetch,diag+'/fetch.private.log',fs.constants.COPYFILE_EXCL);}
const phase='/run/veyviz-private/capture-proof-'+id+'-current-phase-fixture';if(fs.existsSync(phase)){assert(fs.lstatSync(phase).isDirectory()&&!fs.lstatSync(phase).isSymbolicLink());assert.equal(fs.readFileSync(phase+'/owner.marker','utf8'),id);for(const name of fs.readdirSync(phase)){assert(['owner.marker','floor-stdout.private','floor-stderr.private','drain-stdout.private','drain-stderr.private'].includes(name));const s=fs.lstatSync(phase+'/'+name);assert(s.isFile()&&!s.isSymbolicLink());if(name!=='owner.marker')fs.copyFileSync(phase+'/'+name,diag+'/'+name,fs.constants.COPYFILE_EXCL);}}
const key=fs.readFileSync('/workspace/retention-public.pem','utf8');assert.equal(createHash('sha256').update(key).digest('hex'),'160c087ff97f227d6ab5a67fb11b7a092531d52a0c513f8870b6a2bec21b7c6c');const sealed=sealOriginals({roots:[diag],publicKey:key,buildId:id,attempt:'stg133-20261010-'+id});fs.writeFileSync('/workspace/results/current-diagnostics.sealed.json',JSON.stringify(sealed)+'\n',{flag:'wx',mode:384});
JS
) >/dev/null 2>&1
printf '%s' "$$?" >/workspace/results/current-seal.status; exit 0'''
    retain=r'''set +e
(set -euo pipefail; test "$$(cat /workspace/results/current-seal.status)" = 0
gcloud storage cp --if-generation-match=0 /workspace/results/current-diagnostics.sealed.json "gs://veyviz-staging-release-evidence/release-evidence/i5-original17-source-qualification/$$BUILD_ID/pre-cleanup/current-diagnostics.sealed.json" --project=veyviz-staging --quiet
) >/dev/null 2>&1
printf '%s' "$$?" >/workspace/results/current-retain.status; exit 0'''
    clean=r'''const fs=require('node:fs'),path=require('node:path'),a=require('node:assert/strict'),id=process.env.BUILD_ID;a(/^[a-f0-9-]{36}$/.test(id));a.equal(fs.readFileSync('/workspace/results/current-retain.status','utf8'),'0');
for(const [p,marker] of [['/run/veyviz-private/i5-current-fixture','owner.marker'],['/run/veyviz-private/capture-proof-'+id+'-current-source','owner'],['/run/veyviz-private/capture-proof-'+id+'-current-phase-fixture','owner.marker']]){a.equal(path.dirname(p),'/run/veyviz-private');if(fs.existsSync(p)){a(fs.lstatSync(p).isDirectory()&&!fs.lstatSync(p).isSymbolicLink());a.equal(fs.readFileSync(p+'/'+marker,'utf8'),id);fs.rmSync(p,{recursive:true});}a(!fs.existsSync(p));}
const staged='/workspace/inputs/current-source';if(fs.existsSync(staged)){a(fs.lstatSync(staged).isDirectory()&&!fs.lstatSync(staged).isSymbolicLink());a(fs.lstatSync(staged+'/owner.marker').isFile()&&!fs.lstatSync(staged+'/owner.marker').isSymbolicLink());a.equal(fs.readFileSync(staged+'/owner.marker','utf8'),id);for(const name of fs.readdirSync(staged)){a(['owner.marker','descriptor.json','current-binding.json','baseline.json','scope.json','qualification-plan.json','selected-request.json','selected-admission.json'].includes(name));const p=staged+'/'+name;a(fs.lstatSync(p).isFile()&&!fs.lstatSync(p).isSymbolicLink());fs.unlinkSync(p);}fs.rmdirSync(staged);}
const fetch='/run/veyviz-private/i5-current-fixture-fetch-'+id+'.log';if(fs.existsSync(fetch)){a(fs.lstatSync(fetch).isFile()&&!fs.lstatSync(fetch).isSymbolicLink());fs.unlinkSync(fetch);}fs.writeFileSync('/workspace/results/current-private-cleanup.status','0');'''
    anchor=next(i for i,step in enumerate(request['steps']) if step['id']=='cleanup')
    new=[('fetch-authentic-private-current',sdk,'bash',['-c',fetch]),('current-native-derivation-and-request-validation',kube,'bash',['-c',run]),('current-original-carrier',kube,'bash',['-c',carrier]),('current-floor-drain-source-fixture',kube,'bash',['-c',phase]),('seal-current-source-diagnostics',node,'bash',['-c',seal]),('retain-current-source-diagnostics',sdk,'bash',['-c',retain]),('cleanup-current-source-inputs',node,'node',['-e',clean.replace('$','$$')])]
    request['steps'][anchor:anchor]=[{'id':name,'name':image,'entrypoint':entry,'args':args,'env':env,'volumes':volume,**({'waitFor':['original-wrapper-execution']} if index==0 else {})} for index,(name,image,entry,args) in enumerate(new)]
    request['steps'][anchor+len(new)]['waitFor']=['cleanup-current-source-inputs']
    join=r'''set +e
(set -euo pipefail
for stage in source-proof current-fetch current current-carrier current-phase current-seal current-retain current-private-cleanup; do test "$$(cat /workspace/results/$$stage.status)" = 0; done
python3 - <<'PY'
import base64,hashlib,importlib.util,json,os,pathlib
root=pathlib.Path('/workspace/results');read=lambda name:json.loads((root/name).read_bytes())
@CONTROL_DECODER@
payload={key:_decode_current_control(os.environ,key) for key in ('descriptor','current-binding','baseline','scope','plan')}
original=read('carrier-execution.json');current=read('current-carrier.json')
for report in (original,current):assert report['passed'] is True and report['caseCount']==18 and report['failedCount']==0 and not report.get('incomplete') and len(report['cases'])==18 and all(row['passed'] is True for row in report['cases'])
assert [row['name'] for row in original['cases']]==[row['name'] for row in current['cases']]
summary=read('current-floor-drain-summary.json');expected={'kind':'i5-current-floor-drain-source-summary-v1','sourceFixtureOnly':True,'runtimeAcceptance':False,'floorStep2Passed':True,'drainStep2Passed':True,'oldUidRejected':True,'missingLineageRejected':True};assert summary==expected
spec=importlib.util.spec_from_file_location('current_q','tools/deploy/i5-original17/qualification.py');q=importlib.util.module_from_spec(spec);spec.loader.exec_module(q)
decode=lambda key:base64.b64decode(payload[key]['base64'],validate=True)
binding=json.loads(decode('current-binding'));selected=read('successor-image-binding.json');current_sha=hashlib.sha256(q.canonical(binding)).hexdigest();stable=q.stable_qualification_plan_sha256(decode('plan'),selected,binding)
old=(root/'proof.json').read_bytes();proof=json.loads(old);assert proof['kind']=='i5-original17-source-qualification-v2' and proof['buildId']==os.environ['BUILD_ID'] and proof['allOriginalGuardsQualified'] is True and proof['runtimeWrites']==0
with (root/'representative259-proof.json').open('xb') as f:f.write(old)
proof.update(requestSha256=os.environ['I5_CURRENT_REQUEST_SHA256'],stableQualificationPlanSha256=stable,currentPrerequisiteSha256=current_sha)
(root/'proof.json').write_text(json.dumps(proof)+'\n')
profile={'kind':'i5-current-floor-source-profile-v1','sourceFixtureOnly':True,'runtimeAcceptance':False,'buildId':os.environ['BUILD_ID'],'requestSha256':os.environ['I5_CURRENT_REQUEST_SHA256'],'stableQualificationPlanSha256':stable,'currentPrerequisiteSha256':current_sha,'captureSha256':binding['capture']['sha256'],'originalCarrierCases':original['caseCount'],'currentCarrierCases':current['caseCount'],**{key:summary[key] for key in ('floorStep2Passed','drainStep2Passed','oldUidRejected','missingLineageRejected')}}
with (root/'current-floor-profile.json').open('x') as f:f.write(json.dumps(profile)+'\n')
PY
) >/dev/null 2>&1
printf '%s' "$$?" >/workspace/results/current-proof.status; exit 0'''
    join=join.replace('@CONTROL_DECODER@',_CURRENT_CONTROL_DECODER)
    anchor=next(i for i,step in enumerate(request['steps']) if step['id']=='retain-originals')
    request['steps'].insert(anchor,{'id':'join-current-and-original-oracles','name':node,'entrypoint':'bash','args':['-c',join],'env':env,'volumes':volume})
    request['steps'][-1]['args'][-1]+='; for stage in current-fetch current current-carrier current-phase current-seal current-retain current-private-cleanup current-proof; do test "$$(cat /workspace/results/$$stage.status)" = 0; done; test -s /workspace/results/current-floor-profile.json'
    return _attach_successor_image_proof(request,admission)


def build_qualification_request(admission, inputs):
    """Keep the representative oracle separate from an actual261 request profile."""
    def read_pin(pin):
        if type(pin) is not dict or set(pin)!={'path','sha256'}:raise ValueError('I5_QUALIFICATION_LOCAL_PIN_REQUIRED')
        path=pathlib.Path(pin['path'])
        if not path.is_file() or path.is_symlink() or path.stat().st_size>4<<20:raise ValueError('I5_QUALIFICATION_LOCAL_FILE_REQUIRED')
        raw=path.read_bytes()
        if hashlib.sha256(raw).hexdigest()!=pin['sha256']:raise ValueError('I5_QUALIFICATION_LOCAL_BYTES_CHANGED')
        return raw
    recipe=admission['recipe'];baseline_raw=read_pin(recipe['baseline']);baseline=json.loads(baseline_raw)
    plan=json.loads(read_pin(recipe['qualificationPlan']))
    if plan.get('kind')=='i5-original17-current-floor-plan-v1':return _build_current_qualification_request(admission,inputs,read_pin)
    if admission.get('currentPrerequisite') is not None or recipe.get('currentPrerequisite') is not None or recipe.get('currentSourceFixture') is not None:raise ValueError('I5_CURRENT_FLOOR_PLAN_REQUIRED')
    if baseline['baselineRevision']==259:
        if 'representative259' in recipe:raise ValueError('I5_QUALIFICATION_PROFILE_CHANGED')
        if admission.get('imageBinding') is not None:raise ValueError('I5_SUCCESSOR_REPRESENTATIVE_REFUSED')
        return _build_representative_qualification_request(admission,inputs)
    if baseline['baselineRevision']==262:
        spec=importlib.util.spec_from_file_location('i5_closed_captured262_factory',pathlib.Path(__file__).with_name('captured262-factory.py'))
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        return _attach_successor_image_proof(module.build(admission,inputs,_build_representative_qualification_request),admission)
    if baseline['baselineRevision']!=261:raise ValueError('I5_ACTUAL_FLOOR_BASELINE261_REQUIRED')
    spec=importlib.util.spec_from_file_location('i5_closed_actual261',pathlib.Path(__file__).with_name('actual261.py'))
    actual261=importlib.util.module_from_spec(spec);spec.loader.exec_module(actual261)
    if any(baseline.get(key)!=value for key,value in actual261.BASELINE.items()):raise ValueError('I5_ACTUAL261_RETAINED_BASELINE_CHANGED')
    representative=recipe.get('representative259')
    if type(representative) is not dict or set(representative)!={'baseline','scope','qualificationPlan','requestSha256'}:raise ValueError('I5_ACTUAL_FLOOR_REPRESENTATIVE_REQUIRED')
    representative_baseline=json.loads(read_pin(representative['baseline']))
    if representative_baseline['baselineRevision']!=259:raise ValueError('I5_QUALIFICATION_CAPTURE_BASELINE_CHANGED')
    if not re.fullmatch('[a-f0-9]{64}',representative['requestSha256']):raise ValueError('I5_QUALIFICATION_HASH_REFUSED')
    actual_scope=read_pin(recipe['scope']);actual_plan=read_pin(recipe['qualificationPlan']);plan=json.loads(actual_plan)
    if plan['phase']!='floor' or plan['baselineRevision']!=261 or plan['requestSha256']!=inputs['sha256'] or plan['source']!=admission['source']:raise ValueError('I5_ACTUAL_FLOOR_PLAN_CHANGED')
    for part,key in [('values','valuesSha256'),('manifest','manifestSha256'),('hooks','hooksSha256'),('chart','chartSha256')]:
        if plan['baselineHashes'][part]!=baseline[key]:raise ValueError('I5_ACTUAL_FLOOR_PLAN_BASELINE_CHANGED')
    legacy=copy.deepcopy(admission);legacy['recipe'].pop('representative259');legacy['recipe'].update({k:representative[k] for k in ('baseline','scope','qualificationPlan')})
    legacy_inputs=dict(inputs);legacy_inputs['sha256']=representative['requestSha256']
    request=_build_representative_qualification_request(legacy,legacy_inputs)
    actual_capture='set -euo pipefail\numask 077\ngcloud storage cp '+repr(actual261.CAPTURE_URI+'#'+actual261.CAPTURE_GENERATION)+' /workspace/inputs/actual261.capture.json --project=veyviz-staging --quiet\nprintf \'%s  %s\\n\' '+actual261.CAPTURE_SHA256+' /workspace/inputs/actual261.capture.json | sha256sum --check --strict\ngcloud builds describe '+actual261.BUILD_ID+' --project=veyviz-staging --region=asia-south1 --format=json > /workspace/inputs/actual261.provider.json'
    fetch_anchor=next(i for i,s in enumerate(request['steps']) if s['id']=='fetch-pinned-inputs')+1
    request['steps'].insert(fetch_anchor,{'id':'fetch-retained-actual261-capture-proof','name':'gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0','entrypoint':'bash','args':['-ceu',actual_capture]})
    actual_env=['BUILD_ID=${BUILD_ID}','I5_ACTUAL_REQUEST_SHA='+inputs['sha256'],'I5_FIXTURE_EXECUTOR_SOURCE_REVISION='+inputs['sourceRevision']]
    for key,raw in [('BASELINE',baseline_raw),('SCOPE',actual_scope),('PLAN',actual_plan)]:
        encoded=base64.b64encode(raw).decode()
        if len(encoded)>9000:raise ValueError('I5_ACTUAL_FLOOR_INPUT_TOO_LARGE')
        actual_env+=['I5_ACTUAL_'+key+'_B64='+encoded,'I5_ACTUAL_'+key+'_SHA='+hashlib.sha256(raw).hexdigest()]
    actual=r'''set +e
    printf 1 > /workspace/results/actual-floor.status
    ( set -e
    test "$$(cat /workspace/results/unit.status)" = 0
    umask 077; mkdir -p /workspace/inputs/actual-floor
    python3 - <<'PY'
    import base64,hashlib,importlib.util,json,os,pathlib,subprocess
    folder=pathlib.Path('/workspace/inputs/actual-floor');pins={}
    for key,name in [('BASELINE','baseline.json'),('SCOPE','scope.json'),('PLAN','qualification-plan.json')]:
        raw=base64.b64decode(os.environ['I5_ACTUAL_'+key+'_B64'],validate=True);assert hashlib.sha256(raw).hexdigest()==os.environ['I5_ACTUAL_'+key+'_SHA'];path=folder/name;path.write_bytes(raw);pins[key]={'path':str(path),'sha256':hashlib.sha256(raw).hexdigest()}
    original=pathlib.Path('/workspace/inputs/original.json');plan=json.loads((folder/'qualification-plan.json').read_bytes())
    revision=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()
    if revision!=os.environ['I5_FIXTURE_EXECUTOR_SOURCE_REVISION']:raise ValueError('I5_FIXTURE_EXECUTOR_SOURCE_CHANGED')
    path=pathlib.Path('/workspace/tools/deploy/i5-original17/build-vertical-config.py');spec=importlib.util.spec_from_file_location('i5_actual_fixture_factory',path);factory=importlib.util.module_from_spec(spec);spec.loader.exec_module(factory)
    source={'source':plan['source'],'serviceAccount':'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com'}
    recipe={'baseline':pins['BASELINE'],'scope':pins['SCOPE'],'originalRequest':{'path':str(original),'sha256':hashlib.sha256(original.read_bytes()).hexdigest()}}
    admission=factory._fixture_admission(source,recipe,revision)
    (folder/'request-admission.json').write_text(json.dumps(admission))
    PY
    python3 tools/deploy/i5-original17/actual-floor-qualification.test.py > /run/veyviz-private/actual-floor-$$BUILD_ID.log 2>&1
    ) > /run/veyviz-private/actual-floor-bootstrap-$$BUILD_ID.log 2>&1
    rc=$$?; printf %s "$$rc" > /workspace/results/actual-floor.status; exit 0'''
    actual='\n'.join(line[4:] if line.startswith('    ') else line for line in actual.split('\n'))
    node='node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8'
    anchor=next(i for i,s in enumerate(request['steps']) if s['id']=='cleanup')
    request['steps'].insert(anchor,{'id':'actual261-request-validation','name':node,'entrypoint':'bash','args':['-c',actual],'env':actual_env,'waitFor':['original-wrapper-execution'],'volumes':[{'name':'veyviz-private','path':'/run/veyviz-private'}]})
    request['steps'][anchor+1]['waitFor']=['actual261-request-validation']
    anchor=next(i for i,s in enumerate(request['steps']) if s['id']=='retain-originals')
    proof_join='set +e; printf 1 > /workspace/results/actual-floor-proof.status; ( set -e; test "$$(cat /workspace/results/source-proof.status)" = 0; python3 tools/deploy/i5-original17/actual-floor-proof.py ) > /run/veyviz-private/actual-floor-proof-$$BUILD_ID.log 2>&1; printf %s "$$?" > /workspace/results/actual-floor-proof.status; exit 0'
    request['steps'].insert(anchor,{'id':'join-actual261-and-representative259-proofs','name':node,'entrypoint':'bash','args':['-c',proof_join],'env':['BUILD_ID=${BUILD_ID}','I5_ACTUAL_REQUEST_SHA='+inputs['sha256'],'I5_ACTUAL_PLAN_SHA='+recipe['qualificationPlan']['sha256'],'I5_ACTUAL_BASELINE_SHA='+recipe['baseline']['sha256'],'I5_ACTUAL_SCOPE_SHA='+recipe['scope']['sha256'],'I5_EXECUTOR_REVISION='+inputs['sourceRevision'],'I5_EXECUTOR_TREE='+recipe['executorTree'],'I5_REPRESENTATIVE_PLAN_SHA='+representative['qualificationPlan']['sha256'],'I5_REPRESENTATIVE_REQUEST_SHA='+representative['requestSha256']],'volumes':[{'name':'veyviz-private','path':'/run/veyviz-private'}]})
    request['steps'][-1]['args']=['-ceu','test "$$(cat /workspace/results/source-proof.status)" = 0; test "$$(cat /workspace/results/actual-floor.status)" = 0; test "$$(cat /workspace/results/actual-floor-proof.status)" = 0; test -s /workspace/results/proof.json; test -s /workspace/results/representative259-proof.json; test -s /workspace/results/representative259-binding.json']
    return _attach_successor_image_proof(request,admission)


def build_phase_qualification_request(admission, inputs):
    """Qualify the unchanged FLOOR oracle and the closed phase source in one job."""
    floor=admission['recipe']['floorQualification']
    if type(floor) is not dict or set(floor)!={'baseline','scope','qualificationPlan','requestSha256'} or not re.fullmatch('[a-f0-9]{64}',floor['requestSha256']):raise ValueError('I5_PHASE_FLOOR_FIXTURE_REQUIRED')
    current=admission.get('currentPrerequisite') is not None
    legacy=copy.deepcopy(admission)
    if not current:legacy.pop('imageBinding',None);legacy['recipe'].pop('imageBinding',None)
    legacy['recipe'].update({k:floor[k] for k in ('baseline','scope','qualificationPlan')});legacy_inputs=dict(inputs);legacy_inputs['sha256']=floor['requestSha256']
    request=build_qualification_request(legacy,legacy_inputs)
    fetch_anchor=next(i for i,x in enumerate(request['steps']) if x['id']=='fetch-pinned-inputs')+1
    request['steps'].insert(fetch_anchor,{'id':'fetch-pinned-native-hooks-fixture','name':'gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0','entrypoint':'bash','args':['-ceu',"gcloud storage cp 'gs://veyviz-staging-release-evidence/release-evidence/i5-original17-source-qualification/6162df82-70ee-4346-b4da-2e8cd594637b/results/projected259/hooks.before.yaml#1793718097940419' /workspace/inputs/native-hooks.fixture.yaml --project=veyviz-staging --quiet; printf '%s  %s\\n' 8e96034e8be5a75e3997aa29f583c77f70a69858197f80421fa8965c60e24bb7 /workspace/inputs/native-hooks.fixture.yaml | sha256sum --check --strict"],'env':['BUILD_ID=${BUILD_ID}'],'volumes':[{'name':'veyviz-private','path':'/run/veyviz-private'}]})
    for step in request['steps']:
        if step['id']=='start-disposable-mongo':step['args']=[x.replace('--network cloudbuild --name ledger-floor-owned-mongo','--network cloudbuild --network-alias i5-ledger-owned-mongo --name ledger-floor-owned-mongo') for x in step['args']]
    phase_plan=pathlib.Path(admission['recipe']['qualificationPlan']['path']).read_bytes()
    if hashlib.sha256(phase_plan).hexdigest()!=admission['recipe']['qualificationPlan']['sha256'] or len(base64.b64encode(phase_plan))>9000:raise ValueError('I5_PHASE_QUALIFICATION_PLAN_CHANGED')
    phase_test=r"""set +e
( set -e
 export I5_ORIGINAL17_REQUEST=/workspace/inputs/original.json I5_ORIGINAL_REQUEST_FIXTURE=/workspace/inputs/original.json I5_E176_SOURCE_ARCHIVE=/workspace/i5-ledger-fixtures/source.tar.gz I5_NATIVE_HOOKS_FIXTURE=/workspace/inputs/native-hooks.fixture.yaml I5_DISPOSABLE_MONGO_URI=mongodb://i5-ledger-owned-mongo:27017 I5_ASSEMBLED_REQUEST=/workspace/inputs/release-request.json I5_PROJECTED_FIXTURE_DIR=/workspace/results/projected259 I5_RESTORE_PROOF_FIXTURE=/workspace/inputs/restore-proof.json I5_PHASE_FIXTURE_OUTPUT=/run/veyviz-private/i5-phase-fixture-$$BUILD_ID.json
 node --test tools/deploy/i5-original17/ledger-phase-scope.test.cjs tools/deploy/i5-original17/i5-owner-read-post-floor.test.cjs tools/deploy/i5-original17/i5-owner-read-drain.test.cjs tools/deploy/i5-original17/alerts-owner-barrier.test.cjs > /run/veyviz-private/phase-node-$$BUILD_ID.tap 2>/run/veyviz-private/phase-node-$$BUILD_ID.stderr
 node - <<'NODE'
 const fs=require('fs'),assert=require('assert/strict'),s=fs.readFileSync('/run/veyviz-private/phase-node-'+process.env.BUILD_ID+'.tap','utf8');if(!/# fail 0(?:\r?\n|$)/.test(s)||!/# skipped 0(?:\r?\n|$)/.test(s)||!/# todo 0(?:\r?\n|$)/.test(s))throw Error('I5_PHASE_NODE_FAILURE');const titles=['representative pinned chart and assembler-generated Job','post-floor fact classifier','post-floor task classifier','active scope uses fresh post-drain floor'];for(const title of titles)if(!s.includes(title))throw Error('I5_PHASE_NODE_TITLE_MISSING');const count=Number((s.match(/# tests (\d+)/)||[])[1]);if(!Number.isSafeInteger(count)||count<=0)throw Error('I5_PHASE_NODE_COUNT_MISSING');fs.writeFileSync('/workspace/results/phase-node-summary.json',JSON.stringify({passed:true,count,requiredTitles:titles})+'\n');
 NODE
 python3 - 2>/run/veyviz-private/phase-python-$$BUILD_ID.stderr <<'PY'
 import importlib.util,pathlib,unittest
 names=['phase-qualification.test.py','phase-custody.test.py','phase-controller.test.py','i5-active-observation.test.py','original17-step5-drain.test.py','original17-step9-drain.test.py'];suite=unittest.TestSuite()
 for i,name in enumerate(names):
  path=pathlib.Path('tools/deploy/i5-original17')/name;spec=importlib.util.spec_from_file_location('i5_phase_test_'+str(i),path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);suite.addTests(unittest.defaultTestLoader.loadTestsFromModule(module))
 result=unittest.TextTestRunner(verbosity=2).run(suite);assert result.wasSuccessful() and result.testsRun==24 and not result.skipped
 PY
 ) >/workspace/results/phase-fixtures.log 2>&1
 printf %s "$$?" > /workspace/results/phase-fixtures.status; exit 0"""
    phase_test='\n'.join(line[1:] if line.startswith(' ') else line for line in phase_test.split('\n'))
    anchor=next(i for i,x in enumerate(request['steps']) if x['id']=='actual-carrier-execution')
    request['steps'].insert(anchor,{'id':'phase-source-fixtures','name':'node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8','entrypoint':'bash','args':['-c',phase_test],'waitFor':['real-mongo-jest','real-mongo-native-runner'],'env':['BUILD_ID=${BUILD_ID}','I5_PROSPECTIVE_NONCE='+json.loads(pathlib.Path(floor['baseline']['path']).read_bytes())['reservationNonce']],'volumes':[{'name':'veyviz-private','path':'/run/veyviz-private'}]})
    for step in request['steps']:
        if step['id']=='actual-carrier-execution':step['waitFor']=['phase-source-fixtures'];step['env'].append('I5_PHASE_FIXTURE_INPUT=/run/veyviz-private/i5-phase-fixture-${BUILD_ID}.json')
    phase_proof=r"""set -euo pipefail
 test "$$(cat /workspace/results/source-proof.status)" = 0; test "$$(cat /workspace/results/phase-fixtures.status)" = 0
 python3 - <<'PY'
 import base64,hashlib,importlib.util,json,os,pathlib
 raw=base64.b64decode(os.environ['I5_PHASE_PLAN_B64'],validate=True);assert hashlib.sha256(raw).hexdigest()==os.environ['I5_PHASE_PLAN_SHA'];spec=importlib.util.spec_from_file_location('q','tools/deploy/i5-original17/qualification.py');q=importlib.util.module_from_spec(spec);spec.loader.exec_module(q);plan=json.loads(raw);assert plan['requestSha256']==os.environ['I5_PHASE_REQUEST_SHA'];old=json.loads(pathlib.Path('/workspace/results/proof.json').read_bytes());assert old['kind']=='i5-original17-source-qualification-v2' and old['allOriginalGuardsQualified'] is True;handoff=json.loads(pathlib.Path('/workspace/results/phase-handoff.json').read_bytes());assert handoff=={'kind':'i5-original17-phase-handoff-source-fixture-v1','sourceFixtureOnly':True,'runtimeAcceptance':False,'passed':True,'cases':['drain-actual-step0-and-step7-bound-bytes','active-actual-step0-and-step7-bound-bytes']}
 result={'kind':'i5-original17-phase-source-qualification-v1','buildId':os.environ['BUILD_ID'],'phase':plan['phase'],'stableQualificationPlanSha256':q.stable_phase_plan_sha256(raw,json.loads(base64.b64decode(os.environ['I5_PHASE_IMAGE_BINDING_B64'])) if os.environ.get('I5_PHASE_IMAGE_BINDING_B64') else None),'requestSha256':os.environ['I5_PHASE_REQUEST_SHA'],'originalFloorProofSha256':hashlib.sha256(pathlib.Path('/workspace/results/proof.json').read_bytes()).hexdigest(),'phaseFixturesPassed':True,'runtimeWrites':0}
 pathlib.Path('/workspace/results/phase-proof.json').write_text(json.dumps(result)+'\n')
 PY"""
    phase_proof='\n'.join(line[1:] if line.startswith(' ') else line for line in phase_proof.split('\n'))
    anchor=next(i for i,x in enumerate(request['steps']) if x['id']=='retain-originals')
    request['steps'].insert(anchor,{'id':'write-strict-phase-proof','name':'node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8','entrypoint':'bash','args':['-ceu',phase_proof],'env':['BUILD_ID=${BUILD_ID}','I5_PHASE_PLAN_B64='+base64.b64encode(phase_plan).decode(),'I5_PHASE_PLAN_SHA='+admission['recipe']['qualificationPlan']['sha256'],'I5_PHASE_REQUEST_SHA='+inputs['sha256']],'volumes':[{'name':'veyviz-private','path':'/run/veyviz-private'}]})
    for step in request['steps']:
        if step['id']=='write-strict-phase-proof' and admission.get('imageBinding') is not None:
            binding_raw=pathlib.Path(admission['imageBinding']['binding']['path']).read_bytes()
            if hashlib.sha256(binding_raw).hexdigest()!=admission['imageBinding']['binding']['sha256']:raise ValueError('I5_SUCCESSOR_REVIEWED_BINDING_REQUIRED')
            step['env'].append('I5_PHASE_IMAGE_BINDING_B64='+base64.b64encode(binding_raw).decode())
            step['args'][-1]='test "$$(cat /workspace/results/successor-image-proof.status)" = 0\n'+step['args'][-1]
        if step['id']=='require-complete-source-proof':
            phase_gate='test "$$(cat /workspace/results/phase-fixtures.status)" = 0; test -s /workspace/results/phase-proof.json'
            step['args']=['-ceu',(step['args'][-1]+'; '+phase_gate) if current else 'test "$$(cat /workspace/results/source-proof.status)" = 0; '+phase_gate+'; test -s /workspace/results/proof.json']
    if current:
        for step in request['steps']:
            if step['id']=='write-strict-phase-proof':
                step['args'][-1]+='\npython3 - <<\'PY\'\nimport base64,hashlib,json,os,pathlib\np=pathlib.Path("/workspace/results/phase-proof.json");v=json.loads(p.read_bytes());b=json.loads(base64.b64decode(os.environ["I5_PHASE_IMAGE_BINDING_B64"],validate=True));canon=lambda x:json.dumps(x,sort_keys=True,separators=(",",":"),ensure_ascii=False).encode();v["imageBindingSha256"]=hashlib.sha256(canon(b)).hexdigest();floor=json.loads(pathlib.Path("/workspace/results/proof.json").read_bytes());v["currentPrerequisiteSha256"]=floor["currentPrerequisiteSha256"];p.write_text(json.dumps(v)+"\\n")\nPY'
        return request
    return _attach_successor_image_proof(request,admission,phase=True)
