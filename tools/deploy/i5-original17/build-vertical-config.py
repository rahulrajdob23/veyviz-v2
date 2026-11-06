# Deterministic source-check packet factory. No Cloud calls or staging effects.
import base64,copy,hashlib,importlib.util,json,pathlib,re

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
    assembled=json.loads((root/'inputs/release-request.json').read_bytes())
    (root/'results/fixture-admission.json').write_text(json.dumps({'kind':'qualified-i5-original17-ledger-floor-v2','source':assembled['source'],'buildServiceAccount':assembled['serviceAccount'],'recipe':recipe}))
    PY
python3 tools/deploy/i5-original17/check-original17-assembly.py /workspace/inputs/original.json /workspace/results/assembled-fixture.json
I5_ASSEMBLED_REQUEST=/workspace/results/assembled-fixture.json python3 tools/deploy/i5-original17/check-original17-assembly.test.py > /workspace/results/assembly-negative.log 2>&1
printf 0 > /workspace/results/assembly-negative.status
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
    ( set -e; test "$$(cat /workspace/results/deps.status)" = 0; node --test tools/deploy/i5-original17/fixture-projection.test.cjs; python3 tools/deploy/i5-original17/representative259.test.py; python3 tools/deploy/i5-original17/representative259.py ) >/workspace/results/fixture-projection.log 2>&1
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
        retained_provider=json.loads(q.pinned(image['providerNative']))
        if retained_provider.get('id')!=binding['providerId']:raise ValueError('I5_SUCCESSOR_OFFICIAL_PROVIDER_CHANGED')
        provider_canonical_sha=hashlib.sha256(json.dumps(retained_provider,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()
    payload=base64.b64encode(json.dumps(binding,sort_keys=True,separators=(',',':')).encode()).decode()
    if len(payload)>9000:raise ValueError('I5_SUCCESSOR_BINDING_TOO_LARGE')
    cloud='gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0'
    node='node@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8'
    fetch=r"""set +e
printf 1 > /workspace/results/successor-image-fetch.status
( set -e; [[ "$$BUILD_ID" =~ ^[a-f0-9-]{36}$$ ]]; umask 077; base=/run/veyviz-private/i5-successor-image-$$BUILD_ID; test ! -e "$$base" && test ! -L "$$base"; mkdir -m 700 "$$base"
gcloud storage cat 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/81b98614-aaf1-4731-9bed-0a7258509404/image-build-request.original.json#1793943678780244' --project=veyviz-staging --quiet > "$$base/request.json"
printf '%s  %s\n' e535bb01c511094a17b97d6f250f3d133d44bf1c7d22954aed03120bdff86328 "$$base/request.json" | sha256sum --check --strict
gcloud builds describe 81b98614-aaf1-4731-9bed-0a7258509404 --project=veyviz-staging --region=asia-south1 --format=json > "$$base/provider.json"
gcloud storage cat 'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/81b98614-aaf1-4731-9bed-0a7258509404/image-defaults.safe.json#1793941824268062' --project=veyviz-staging --quiet > "$$base/proof.json"
printf '%s  %s\n' ad0f7b93a9d502efff1e3375885d58084b97fa74527f3fd44c0b01f4f3bdf20b "$$base/proof.json" | sha256sum --check --strict
) >/dev/null 2>&1
printf %s "$$?" > /workspace/results/successor-image-fetch.status; exit 0"""
    verify=r"""set +e
printf 1 > /workspace/results/successor-image-proof.status
( set -e; test "$$(cat /workspace/results/successor-image-fetch.status)" = 0
node --test --test-reporter=tap tools/deploy/i5-original17/i5-successor-image-verifier.test.cjs tools/deploy/i5-original17/i5-ledger-image-binding.test.cjs > /run/veyviz-private/i5-successor-image-$$BUILD_ID.tests.log 2>&1
grep -Eq '^# tests [1-9][0-9]*$$' /run/veyviz-private/i5-successor-image-$$BUILD_ID.tests.log
grep -Fx '# skipped 0' /run/veyviz-private/i5-successor-image-$$BUILD_ID.tests.log >/dev/null
node - <<'NODE'
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const base='/run/veyviz-private/i5-successor-image-'+process.env.BUILD_ID,expected=JSON.parse(Buffer.from(process.env.I5_SELECTED_BINDING_B64,'base64'));
const provider=JSON.parse(fs.readFileSync(base+'/provider.json'));
const actual=require('./tools/deploy/i5-original17/i5-successor-image-verifier.cjs').verify({requestBytes:fs.readFileSync(base+'/request.json'),requestSha256:expected.requestSha256,provider,proofBytes:fs.readFileSync(base+'/proof.json'),proofSha256:expected.proofSha256,proofGeneration:expected.proofGeneration,sourceRevision:expected.sourceRevision,sourceTree:expected.sourceTree});
const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);if(process.env.I5_SELECTED_PROVIDER_CANONICAL_SHA)assert.equal(crypto.createHash('sha256').update(canonical(provider)).digest('hex'),process.env.I5_SELECTED_PROVIDER_CANONICAL_SHA,'I5_SUCCESSOR_OFFICIAL_PROVIDER_CHANGED');assert.equal(canonical(actual),canonical(expected));assert.equal(crypto.createHash('sha256').update(canonical(actual)).digest('hex'),'b5f7ddef14caf2e6d56c8676df28035df29867b3feb81984f9e6a39539390bb7');
fs.writeFileSync('/workspace/results/successor-image-binding.json',canonical(actual)+'\n',{flag:'wx',mode:384});
NODE
) > /run/veyviz-private/i5-successor-image-$$BUILD_ID.verify.log 2>&1
rc=$$?; printf %s "$$rc" > /workspace/results/successor-image-proof.status; exit 0"""
    anchor_name='write-strict-phase-proof' if phase else 'complete262-native-derivation-and-request-validation'
    anchor=next(i for i,item in enumerate(request['steps']) if item['id']==anchor_name)
    volume=[{'name':'veyviz-private','path':'/run/veyviz-private'}]
    request['steps'].insert(anchor,{'id':'fetch-official-successor-image','name':cloud,'entrypoint':'bash','args':['-c',fetch],'env':['BUILD_ID=${BUILD_ID}'],'volumes':volume})
    request['steps'].insert(anchor+1,{'id':'bind-official-successor-image','name':node,'entrypoint':'bash','args':['-c',verify],'env':['BUILD_ID=${BUILD_ID}','I5_SELECTED_BINDING_B64='+payload,'I5_SELECTED_PROVIDER_CANONICAL_SHA='+provider_canonical_sha],'volumes':volume})
    marker=r"""set +e
printf 1 > /workspace/results/successor-image-marker.status
( set -e; test "$$(cat /workspace/results/successor-image-proof.status)" = 0
node - <<'NODE'
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');const selected=JSON.parse(fs.readFileSync('/workspace/results/successor-image-binding.json'));const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);assert.equal(crypto.createHash('sha256').update(canonical(selected)).digest('hex'),'b5f7ddef14caf2e6d56c8676df28035df29867b3feb81984f9e6a39539390bb7');
const path='/workspace/results/'+process.env.I5_SELECTED_PROOF_NAME,record=JSON.parse(fs.readFileSync(path));assert(!Object.hasOwn(record,'imageBindingSha256'));record.imageBindingSha256='b5f7ddef14caf2e6d56c8676df28035df29867b3feb81984f9e6a39539390bb7';const raw=Buffer.from(JSON.stringify(record)+'\n');fs.writeFileSync(path,raw);
for(const name of ['complete262-floor-profile.json','actual-floor-profile.json']){const profile='/workspace/results/'+name;if(fs.existsSync(profile)&&process.env.I5_SELECTED_PROOF_NAME==='proof.json'){const value=JSON.parse(fs.readFileSync(profile));value.qualifiedProofSha256=crypto.createHash('sha256').update(raw).digest('hex');fs.writeFileSync(profile,JSON.stringify(value)+'\n');}}
NODE
) > /run/veyviz-private/i5-successor-image-$$BUILD_ID.marker.log 2>&1
rc=$$?; base=/run/veyviz-private/i5-successor-image-$$BUILD_ID
if ! [[ "$$BUILD_ID" =~ ^[a-f0-9-]{36}$$ ]]; then rc=1; elif test -e "$$base" || test -L "$$base"; then test -d "$$base" && test ! -L "$$base" && rm -r -- "$$base" && test ! -e "$$base" || rc=1; fi
printf %s "$$rc" > /workspace/results/successor-image-marker.status; exit 0"""
    anchor=next(i for i,item in enumerate(request['steps']) if item['id']=='retain-originals')
    request['steps'].insert(anchor,{'id':'mark-verified-successor-image','name':node,'entrypoint':'bash','args':['-c',marker],'env':['BUILD_ID=${BUILD_ID}','I5_SELECTED_PROOF_NAME='+('phase-proof.json' if phase else 'proof.json')],'volumes':volume})
    for step in request['steps']:
        if step['id']=='require-complete-source-proof':step['args'][-1]+='; test "$$(cat /workspace/results/successor-image-fetch.status)" = 0; test "$$(cat /workspace/results/successor-image-proof.status)" = 0; test "$$(cat /workspace/results/successor-image-marker.status)" = 0'
    return request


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
    actual_env=['BUILD_ID=${BUILD_ID}','I5_ACTUAL_REQUEST_SHA='+inputs['sha256']]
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
    import base64,hashlib,json,os,pathlib
    folder=pathlib.Path('/workspace/inputs/actual-floor');pins={}
    for key,name in [('BASELINE','baseline.json'),('SCOPE','scope.json'),('PLAN','qualification-plan.json')]:
        raw=base64.b64decode(os.environ['I5_ACTUAL_'+key+'_B64'],validate=True);assert hashlib.sha256(raw).hexdigest()==os.environ['I5_ACTUAL_'+key+'_SHA'];path=folder/name;path.write_bytes(raw);pins[key]={'path':str(path),'sha256':hashlib.sha256(raw).hexdigest()}
    original=pathlib.Path('/workspace/inputs/original.json');plan=json.loads((folder/'qualification-plan.json').read_bytes())
    admission={'kind':'qualified-i5-original17-ledger-floor-v2','source':plan['source'],'buildServiceAccount':'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com','recipe':{'baseline':pins['BASELINE'],'scope':pins['SCOPE'],'originalRequest':{'path':str(original),'sha256':hashlib.sha256(original.read_bytes()).hexdigest()}}}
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
    legacy=copy.deepcopy(admission);legacy.pop('imageBinding',None);legacy['recipe'].pop('imageBinding',None);legacy['recipe'].update({k:floor[k] for k in ('baseline','scope','qualificationPlan')});legacy_inputs=dict(inputs);legacy_inputs['sha256']=floor['requestSha256']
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
        if step['id']=='require-complete-source-proof':step['args']=['-ceu','test "$$(cat /workspace/results/source-proof.status)" = 0; test "$$(cat /workspace/results/phase-fixtures.status)" = 0; test -s /workspace/results/proof.json; test -s /workspace/results/phase-proof.json']
    return _attach_successor_image_proof(request,admission,phase=True)
