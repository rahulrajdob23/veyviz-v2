"""Join the reviewed qualification recipe, official provider and retained output."""
import copy
import datetime
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re


def require(condition, code):
    if not condition:
        raise ValueError(code)


def decoded(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, 'I5_QUALIFICATION_DUPLICATE_JSON_KEY')
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=unique)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf-8')


def pinned(binding):
    require(type(binding) is dict and set(binding) == {'path', 'sha256'}, 'I5_QUALIFICATION_LOCAL_PIN_REQUIRED')
    path = Path(binding['path'])
    require(path.is_file() and not path.is_symlink() and path.stat().st_size <= 4 << 20, 'I5_QUALIFICATION_LOCAL_FILE_REQUIRED')
    raw = path.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == binding['sha256'], 'I5_QUALIFICATION_LOCAL_BYTES_CHANGED')
    return raw


def stamp(value):
    require(isinstance(value, str), 'I5_QUALIFICATION_PROVIDER_TIME_REQUIRED')
    value = datetime.datetime.fromisoformat(value.replace('Z', '+00:00'))
    require(value.tzinfo is not None, 'I5_QUALIFICATION_PROVIDER_TIME_REQUIRED')
    return value


def verify_original17_executed_steps(request, provider):
    """Native original17 closed substitutions only; report-owner normalization is unchanged."""
    keys = {'_I1_BACKUP_EFFECT_ENABLED', '_I1_RESERVATION_NONCE', '_I1_RESERVATION_URI', '_SOURCE_REVISION', '_SOURCE_TREE'}
    subs = request.get('substitutions')
    require(type(subs) is dict, 'I5_SUBSTITUTION_MAP_REQUIRED')
    require(set(subs) == keys, 'I5_SUBSTITUTION_KEYS_CHANGED')
    require(all(type(v) is str for v in subs.values()), 'I5_SUBSTITUTION_VALUE_SHAPE_CHANGED')
    require(provider.get('substitutions') == subs, 'I5_PROVIDER_SUBSTITUTIONS_CHANGED')
    revision = 'eb62eeb1e67c9424d347e3d6fee26c4a02fe90b5'
    require(subs['_SOURCE_REVISION'] == revision, 'I5_PROVIDER_SOURCE_REVISION_CHANGED')
    require(subs['_SOURCE_TREE'] == '36aab6afa6844afe0dcf0a03b119baf5ab31a8f2', 'I5_PROVIDER_SOURCE_TREE_CHANGED')
    require(subs['_I1_BACKUP_EFFECT_ENABLED'] == 'ROOT_REVIEWED_ENABLED', 'I5_BACKUP_EFFECT_CHANGED')
    nonce = subs['_I1_RESERVATION_NONCE']
    require(re.fullmatch('[A-Za-z0-9_-]{24,128}', nonce) and subs['_I1_RESERVATION_URI'] ==
            'gs://veyviz-staging-release-evidence/readiness/I1-backup-reservations/' + nonce + '.json', 'I5_RESERVATION_BINDING_CHANGED')
    require(request.get('source') == {'connectedRepository': {'repository':
            'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2',
            'revision': revision}}, 'I5_PROVIDER_SOURCE_REQUIRED')
    require(provider.get('source') == request['source'], 'I5_PROVIDER_SOURCE_CHANGED')
    require(provider.get('sourceProvenance', {}) in ({}, {'resolvedConnectedRepository': request['source']['connectedRepository']}), 'I5_PROVIDER_RESOLVED_SOURCE_CHANGED')
    require(type(request.get('serviceAccount')) is str and request['serviceAccount'], 'I5_PROVIDER_ACCOUNT_REQUIRED')
    require(provider.get('serviceAccount') == request['serviceAccount'], 'I5_PROVIDER_ACCOUNT_CHANGED')
    require(type(provider.get('id')) is str and re.fullmatch('[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', provider['id']), 'I5_PROVIDER_REFUSED')
    wanted, actual = request.get('steps'), provider.get('steps')
    require(type(wanted) is list and type(actual) is list and len(wanted) == len(actual) == 17, 'I5_ORIGINAL17_STEPS_REQUIRED')
    require(all(type(s) is dict and not s.get('secretEnv') for s in wanted) and
            all(type(s) is dict and s.get('status') == 'SUCCESS' and s.get('exitCode', 0) == 0 and not s.get('secretEnv') for s in actual), 'I5_PROVIDER_STEPS_FAILED')
    allowed = set('name id entrypoint args env dir waitFor volumes timeout allowFailure allowExitCodes script secretEnv automapSubstitutions'.split())
    output = {'status', 'timing', 'pullTiming', 'exitCode'}
    def normalize(rows, executed):
        result = []
        for step in rows:
            require(set(step) <= allowed | (output if executed else set()), 'I5_PROVIDER_STEP_FIELDS_CHANGED')
            row = {k: v for k, v in step.items() if k not in output}
            row.setdefault('allowFailure', False)
            result.append(row)
        return result
    values = dict(subs, PROJECT_ID='veyviz-staging', BUILD_ID=provider['id'])
    token = r'\$(?:\{(PROJECT_ID|BUILD_ID|_SOURCE_REVISION|_SOURCE_TREE|_I1_BACKUP_EFFECT_ENABLED|_I1_RESERVATION_NONCE|_I1_RESERVATION_URI)\}|(PROJECT_ID|BUILD_ID|_SOURCE_REVISION|_SOURCE_TREE|_I1_BACKUP_EFFECT_ENABLED|_I1_RESERVATION_NONCE|_I1_RESERVATION_URI)\b)'
    def expand(value):
        if type(value) is str:
            escaped = value.replace('$$', '\x00')
            expanded = re.sub(token, lambda m: values[m.group(1) or m.group(2)], escaped)
            require(not re.search(r'\$(?:\{[A-Z_][A-Z0-9_]*\}|[A-Z_][A-Z0-9_]*\b)', expanded), 'I5_UNKNOWN_SUBSTITUTION')
            return expanded.replace('\x00', '$')
        if type(value) is list:
            return [expand(item) for item in value]
        if type(value) is dict:
            return {k: expand(v) for k, v in value.items()}
        return value
    wanted, actual = normalize(wanted, False), normalize(actual, True)
    expanded = expand(wanted)  # Validate tokens even when raw provider steps compare equal.
    require(actual == wanted or actual == expanded, 'I5_PHASE_PRODUCER_EXECUTED_STEPS_CHANGED')
    return True


I5_SELECTED_IMAGE_BINDING_SHA256 = '7c84ad49bb2eeb43ec37638d02699a32366eeb22a4677562d60d32a759af66eb'
I5_SELECTED_IMAGE_BINDING_FILE_SHA256 = '9414b2f5ca04a9d23430966e3017b99c1377753151e41f9f69d2d1c4efc0bf31'
I5_SELECTED_IMAGE_REQUEST_SHA256 = '56e0c42bf391d78499713f0599f7fb16fa54e8291d4bf6a3014a9ffe1381fae7'
I5_SELECTED_IMAGE_REQUEST = {'uri':'gs://veyviz-staging-release-evidence/release-evidence/i5-final-ledger-dual/a105c302-25d6-4ddc-bea8-191f598bc34b/image-build-request.original.json','generation':'1793957825203113','sha256':I5_SELECTED_IMAGE_REQUEST_SHA256}


def selected_image_descriptor(descriptor, scope):
    """Validate the immutable reviewed descriptor; official provider is joined by the outer owner."""
    require(type(descriptor) is dict and set(descriptor)=={'binding','request','requestNative'},'I5_SUCCESSOR_BINDING_MEMBERS_REQUIRED')
    raw=pinned(descriptor['binding']);binding=decoded(raw)
    require(hashlib.sha256(raw).hexdigest()==I5_SELECTED_IMAGE_BINDING_FILE_SHA256 and
            hashlib.sha256(json.dumps(binding,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()==I5_SELECTED_IMAGE_BINDING_SHA256 and
            binding.get('kind')=='i5-ledger-image-binding-v1' and binding.get('variant')=='qualified_successor',
            'I5_SUCCESSOR_REVIEWED_BINDING_REQUIRED')
    request=pinned(descriptor['request'])
    require(hashlib.sha256(request).hexdigest()==I5_SELECTED_IMAGE_REQUEST_SHA256==binding.get('requestSha256') and
            descriptor['requestNative']==I5_SELECTED_IMAGE_REQUEST,'I5_SUCCESSOR_REVIEWED_REQUEST_CHANGED')
    require(type(scope) is dict and scope.get('imageBinding')==binding and scope.get('imageBindingSha256')==I5_SELECTED_IMAGE_BINDING_SHA256,
            'I5_SUCCESSOR_SCOPE_IMAGE_BINDING_CHANGED')
    return descriptor['requestNative']


def verify_phase_producer_request(name, request, provider, recipe, repo, run, executor_revision, steps_sha256):
    """Reconstruct all original17 producer steps from qualified executor bytes."""
    require(name in ('floor', 'drain', 'postDrain') and type(recipe) is dict and
            set(recipe) == ({'baseline', 'scope', 'originalRequest', 'phaseInput', 'executorRevision', 'executorTree'} | ({'imageBinding'} if 'imageBinding' in recipe else set()) | ({'currentPrerequisite'} if 'currentPrerequisite' in recipe else set()) | ({'runtimeCaptureMembers'} if 'runtimeCaptureMembers' in recipe else set())) and
            recipe['executorRevision'] == executor_revision and re.fullmatch('[a-f0-9]{40}',recipe['executorTree']) and
            run(['git','-C',str(repo),'rev-parse',executor_revision+'^{tree}']).decode().strip()==recipe['executorTree'],
            'I5_PHASE_PRODUCER_RECIPE_REQUIRED')
    root = Path(repo); relative = 'tools/deploy/i5-original17/assemble-original17-ledger.py'
    module_path = root / relative
    require(module_path.is_file() and not module_path.is_symlink() and
            module_path.read_bytes() == run(['git', '-C', str(root), 'show', executor_revision + ':' + relative]),
            'I5_PHASE_PRODUCER_EXECUTOR_CHANGED')
    members = ['original17-step0-ledger.sh','original17-step2-ledger.mjs','original17-step3-ledger.sh',
               'original17-step4-ledger.mjs','original17-step6-ledger.sh','original17-step8-ledger.sh',
               'original17-step9-ledger.py','original17-step12-ledger.sh','original17-step16-ledger.cjs',
               'original17-runtime-ledger.mjs','original17-verify-ledger-native.py','ledger-migration.cjs',
               'ledger-compare.cjs','ledger-original17-adapter.cjs','original17-ledger-comparator.cjs',
               'ledger-index-authority.json','i5-owner-read-floor.cjs','i5-owner-read-post-floor.cjs',
               'i5-owner-read-drain.cjs','alerts-owner-barrier.cjs','original17-step5-drain.py',
                'captured262.py','capture-material.py']
    if 'currentPrerequisite' in recipe:members.append('i5-current-prerequisite-verifier.cjs')
    if 'runtimeCaptureMembers' in recipe:members.append('current-runtime-capsule.py')
    for name_part in members:
        member = 'tools/deploy/i5-original17/' + name_part
        path = root / member
        require(path.is_file() and not path.is_symlink() and
                path.read_bytes() == run(['git', '-C', str(root), 'show', executor_revision + ':' + member]),
                'I5_PHASE_PRODUCER_MEMBER_CHANGED')
    original = pinned(recipe['originalRequest'])
    require(hashlib.sha256(original).hexdigest() == '233f080e38e18686550a85cd420a299cfdba7d22773d3af4905eceef50a83aa3', 'I5_PHASE_PRODUCER_ORIGINAL_CHANGED')
    baseline, scope_bytes = decoded(pinned(recipe['baseline'])), pinned(recipe['scope'])
    scope = decoded(scope_bytes)
    require((scope.get('phase') in (None, 'floor') if name == 'floor' else scope.get('phase') == 'drain'),
            'I5_PHASE_PRODUCER_PHASE_CHANGED')
    require((recipe['phaseInput'] is None) if name=='floor' else type(recipe['phaseInput']) is dict, 'I5_PHASE_PRODUCER_INPUT_REQUIRED')
    phase_input=None if recipe['phaseInput'] is None else pinned(recipe['phaseInput'])
    image_request=selected_image_descriptor(recipe['imageBinding'],scope) if 'imageBinding' in recipe else None
    if image_request is None:require('imageBinding' not in scope and 'imageBindingSha256' not in scope,'I5_PHASE_LEGACY_IMAGE_BINDING_REFUSED')
    if 'currentPrerequisite' in recipe:
        require(image_request is not None, 'I5_CURRENT_IMAGE_BINDING_REQUIRED')
        descriptor=decoded(pinned(recipe['currentPrerequisite']));current=scope.get('currentPrerequisite')
        canonical=lambda x:json.dumps(x,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
        require(type(current) is dict and current.get('kind')=='i5-current-prerequisite-binding-v1' and current.get('descriptorSha256')==hashlib.sha256(canonical(descriptor)).hexdigest() and scope.get('currentPrerequisiteSha256')==hashlib.sha256(canonical(current)).hexdigest(),'I5_CURRENT_PRODUCER_BINDING_CHANGED')
    else:require('currentPrerequisite' not in scope and 'currentPrerequisiteSha256' not in scope,'I5_CURRENT_BINDING_REFUSED')
    if 'runtimeCaptureMembers' in recipe:
        require('currentPrerequisite' in recipe,'I5_RUNTIME_CAPSULE_CURRENT_REQUIRED')
    spec = importlib.util.spec_from_file_location('i5_phase_reviewed_assembler', module_path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    try:
        expected = (module.assemble(baseline, scope_bytes, original, phase_input, image_request, recipe.get('runtimeCaptureMembers')) if image_request is not None
                    else module.assemble(baseline, scope_bytes, original, phase_input))
    except (AssertionError, KeyError, TypeError, ValueError) as error:
        raise ValueError('I5_PHASE_PRODUCER_RECONSTRUCTION_REFUSED') from error
    require(request == expected, 'I5_PHASE_PRODUCER_REQUEST_CHANGED')
    require(provider.get('source') == expected.get('source') and
            provider.get('serviceAccount') == expected.get('serviceAccount') and
            provider.get('timeout') == expected.get('timeout') and len(provider.get('steps', [])) == 17,
            'I5_PHASE_PRODUCER_BUILD_SCOPE_CHANGED')
    repository=expected.get('source',{}).get('connectedRepository')
    require(isinstance(repository,dict) and provider.get('sourceProvenance',{}) in ({},{'resolvedConnectedRepository':repository}),
            'I5_PHASE_PRODUCER_RESOLVED_SOURCE_CHANGED')
    for key in ('substitutions','tags','images','secrets','availableSecrets','artifacts','logsBucket','queueTtl','gitConfig'):
        empty = '3600s' if key == 'queueTtl' else {} if key in ('substitutions','availableSecrets','artifacts','gitConfig') else [] if key in ('tags','images','secrets') else None
        require(provider.get(key, empty) == expected.get(key, empty), 'I5_PHASE_PRODUCER_BUILD_SCOPE_CHANGED')
    options = dict(provider.get('options', {})); wanted_options = dict(expected.get('options', {}))
    require(set(options) <= set(wanted_options) | {'pool','workerRelease','requestedVerifyOption'} and
            options.pop('pool', {}) == {} and isinstance(options.pop('workerRelease', ''), str),
            'I5_PHASE_PRODUCER_BUILD_OPTIONS_CHANGED')
    options.setdefault('requestedVerifyOption', 'NOT_VERIFIED'); wanted_options.setdefault('requestedVerifyOption', 'NOT_VERIFIED')
    require(options == wanted_options, 'I5_PHASE_PRODUCER_BUILD_OPTIONS_CHANGED')
    revision = expected.get('source', {}).get('connectedRepository', {}).get('revision')
    require(isinstance(revision, str) and re.fullmatch('[a-f0-9]{40}', revision), 'I5_PHASE_PRODUCER_SOURCE_REQUIRED')
    verify_original17_executed_steps(expected, provider)
    return True


def stable_qualification_plan_sha256(raw, image_binding=None, current_binding=None):
    """V2 source-plan representation; actual runtime authority remains separately pinned."""
    plan = decoded(raw)
    fields = set('kind phase baselineRevision baselineHashes gatewayBaselineDigest images indexes guards operationBudget requestSha256 source floorClosure'.split())
    if type(plan) is dict and plan.get('kind') == 'i5-original17-current-floor-plan-v1':
        module_path = Path(__file__).with_name('captured262.py')
        spec = importlib.util.spec_from_file_location('i5_qualification_current_floor', module_path)
        profile = importlib.util.module_from_spec(spec); spec.loader.exec_module(profile)
        profile.validate_plan_shape(plan,image_binding,current_binding)
    elif type(plan) is dict and plan.get('kind') == 'i5-original17-captured262-floor-plan-v1':
        require(current_binding is None,'I5_CURRENT_PLAN_BINDING_REFUSED')
        module_path = Path(__file__).with_name('captured262.py')
        spec = importlib.util.spec_from_file_location('i5_qualification_captured262', module_path)
        profile = importlib.util.module_from_spec(spec); spec.loader.exec_module(profile)
        profile.validate_plan_shape(plan,image_binding)
    else:
        require(current_binding is None,'I5_CURRENT_PLAN_BINDING_REFUSED')
        require(image_binding is None,'I5_QUALIFICATION_IMAGE_BINDING_REFUSED')
        require(type(plan) is dict and set(plan) == fields and plan['kind'] == 'i5-257-two-phase-plan-v1' and plan['phase'] in ['floor', 'active'], 'I5_QUALIFICATION_CLOSED_PLAN_REQUIRED')
    budget = plan['operationBudget']
    require(type(budget) is dict and set(budget) == {'reserveSeconds', 'maximumPreEffectAgeSeconds', 'helmTimeoutSeconds', 'rollbackTimeoutSeconds', 'hardDeadlineUtc'} and {k:v for k,v in budget.items() if k != 'hardDeadlineUtc'} == {'reserveSeconds':4470, 'maximumPreEffectAgeSeconds':930, 'helmTimeoutSeconds':1800, 'rollbackTimeoutSeconds':1800}, 'I5_QUALIFICATION_PLAN_BUDGET_CHANGED')
    stamp(budget['hardDeadlineUtc'])
    stable = copy.deepcopy(plan)
    del stable['operationBudget']['hardDeadlineUtc']
    return hashlib.sha256(json.dumps(stable, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode('utf-8')).hexdigest()


def stable_phase_plan_sha256(raw, image_binding=None):
    active_digest='sha256:fb58b785f361db07d4be309119649858a79c432bc46d677dc601bb852f3b2af6'
    if image_binding is not None:
        require(type(image_binding) is dict and hashlib.sha256(json.dumps(image_binding,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()==I5_SELECTED_IMAGE_BINDING_SHA256 and image_binding.get('kind')=='i5-ledger-image-binding-v1' and image_binding.get('variant')=='qualified_successor', 'I5_PHASE_IMAGE_BINDING_REFUSED')
        active_digest=image_binding['activeDigest']
    plan = decoded(raw)
    fields = {'kind','phase','baselineRevision','baselineHashes','overlay','retainedJob',
              'floorMemberSha256','drainMemberSha256','observationSha256','source','requestSha256','operationBudget'}
    require(type(plan) is dict and set(plan) == fields and plan['kind'] == 'i5-original17-phase-plan-v1' and
            plan['phase'] in ('drain','active') and type(plan['baselineRevision']) is int and plan['baselineRevision'] > 257,
            'I5_PHASE_PLAN_FIELDS_REFUSED')
    hashes = plan['baselineHashes']
    require(type(hashes) is dict and set(hashes) == {'history','values','manifest','hooks','workloads','chart'} and
            all(isinstance(x,str) and re.fullmatch('[a-f0-9]{64}',x) for x in hashes.values()), 'I5_PHASE_PLAN_BASELINE_REFUSED')
    require(all(isinstance(plan[k],str) and re.fullmatch('[a-f0-9]{64}',plan[k]) for k in ('floorMemberSha256','requestSha256')),
            'I5_PHASE_PLAN_HASH_REQUIRED')
    if plan['phase']=='drain':
        require(plan['drainMemberSha256'] is None and plan['observationSha256'] is None and
                type(plan['overlay']) is dict and set(plan['overlay']) == {'i5LedgerDrain'} and
                type(plan['overlay']['i5LedgerDrain']) is dict and set(plan['overlay']['i5LedgerDrain']) == {'alertsNonce'} and
                isinstance(plan['overlay']['i5LedgerDrain']['alertsNonce'],str) and
                re.fullmatch('[A-Za-z0-9_-]{24,128}',plan['overlay']['i5LedgerDrain']['alertsNonce']), 'I5_PHASE_DRAIN_SCOPE_CHANGED')
    else:
        require(all(isinstance(plan[k],str) and re.fullmatch('[a-f0-9]{64}',plan[k]) for k in ('drainMemberSha256','observationSha256')) and
                plan['overlay'] == {'images':{'operations-ledger-service':{'digest':active_digest}}}, 'I5_PHASE_ACTIVE_SCOPE_CHANGED')
    require(type(plan['retainedJob']) is dict and set(plan['retainedJob']) == {'name','jobUid','jobSpecSha256','podSpecs'} and
            isinstance(plan['retainedJob']['name'],str) and re.fullmatch('ledger-reservation-indexes-[a-f0-9]{16}',plan['retainedJob']['name']) and
            isinstance(plan['retainedJob']['jobUid'],str) and plan['retainedJob']['jobUid'] and
            isinstance(plan['retainedJob']['podSpecs'],dict) and plan['retainedJob']['podSpecs'] and
            all(isinstance(x,str) and re.fullmatch('[a-f0-9]{64}',x) for x in [plan['retainedJob']['jobSpecSha256'],*plan['retainedJob']['podSpecs'].values()]), 'I5_PHASE_RETAINED_JOB_REQUIRED')
    budget=plan['operationBudget']
    require(type(budget) is dict and set(budget)=={'reserveSeconds','maximumPreEffectAgeSeconds','helmTimeoutSeconds','rollbackTimeoutSeconds','hardDeadlineUtc'} and
            {k:v for k,v in budget.items() if k!='hardDeadlineUtc'}=={'reserveSeconds':4470,'maximumPreEffectAgeSeconds':930,'helmTimeoutSeconds':1800,'rollbackTimeoutSeconds':1800}, 'I5_PHASE_PLAN_BUDGET_CHANGED')
    stamp(budget['hardDeadlineUtc']);stable=copy.deepcopy(plan);del stable['operationBudget']['hardDeadlineUtc']
    return hashlib.sha256(json.dumps(stable,sort_keys=True,separators=(',',':'),ensure_ascii=True).encode()).hexdigest()


def require_complete262_summary(summary):
    require(summary=={'kind':'i5-complete262-source-fixture-summary-v1','passed':True,'testsRun':11,
            'expectedTests':11,'skipped':0,'failedCaseIds':[],'sourceFixtureOnly':True,
            'runtimeAcceptance':False},'I5_CAPTURED262_ELEVEN_CASES_REQUIRED')


def validate_i5_original17_qualification(admission, inputs, repo, run, steps_sha256, phase_profile=False, current_binding=None):
    revision = inputs['sourceRevision']
    require(re.fullmatch('[a-f0-9]{40}', revision), 'I5_QUALIFICATION_EXECUTOR_REQUIRED')
    root = Path(repo)
    members=['qualification.py', 'build-vertical-config.py']
    if not phase_profile and (decoded(pinned(admission['recipe']['baseline']))['baselineRevision']==262 or current_binding is not None):
        members+=['capture-material.py','captured262.py','captured262-factory.py',
                  'captured262-qualification.test.py','captured262-proof.py',
                  'derive-captured-inputs.cjs','derive-ledger-scope.cjs','prepare-captured262-cloud-inputs.cjs']
    if current_binding is not None:
        members+=['current-capture-material.py','current-source-capsule.cjs','current-runtime-capsule.py','prepare-current-cloud-inputs.cjs',
                  'current-floor-source-fixture.cjs','current-floor-drain.test.py','carrier-execution-fixture.cjs',
                  'current-factory.test.py','i5-current-prerequisite-verifier.cjs','fixture-projection.cjs',
                  'assemble-original17-ledger.py','ledger-phase-scope.cjs','original17-step2-ledger.mjs',
                  'original17-runtime-ledger.mjs','qualification-proof.cjs']
    for name in members:
        relative = 'tools/deploy/i5-original17/' + name
        path = root / relative
        require(path.is_file() and not path.is_symlink() and path.read_bytes() == run(['git', '-C', str(root), 'show', revision + ':' + relative]), 'I5_QUALIFICATION_RECIPE_SOURCE_CHANGED')
    spec = importlib.util.spec_from_file_location('i5_qualification_factory', root / 'tools/deploy/i5-original17/build-vertical-config.py')
    factory = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(factory)
    require(callable(getattr(factory, 'build_qualification_request', None)), 'I5_QUALIFICATION_FACTORY_REQUIRED')
    expected = (factory.build_phase_qualification_request(admission, inputs) if phase_profile
                else factory.build_qualification_request(admission, inputs))
    require(type(expected) is dict and expected.get('steps'), 'I5_QUALIFICATION_RECIPE_REQUIRED')
    source_check = expected['steps'][0]
    require(source_check.get('id') == 'verify-connected-git-source' and source_check.get('env') == ['EXPECTED_REVISION=' + revision, 'EXPECTED_TREE=' + admission['recipe']['executorTree']], 'I5_QUALIFICATION_GIT_CHECK_REQUIRED')
    q = admission['qualification']
    provider = decoded(pinned(q['providerNative']))
    build_id = provider.get('id', '')
    require(re.fullmatch('[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', build_id) and provider.get('projectId') == 'veyviz-staging' and provider.get('status') == 'SUCCESS', 'I5_QUALIFICATION_SUCCESSFUL_PROVIDER_REQUIRED')
    gcloud = 'gcloud.cmd' if os.name == 'nt' else 'gcloud'
    actual = decoded(run([gcloud, 'builds', 'describe', build_id, '--project=veyviz-staging', '--region=asia-south1', '--format=json']))
    require(actual == provider, 'I5_QUALIFICATION_OFFICIAL_PROVIDER_CHANGED')
    repository = {'repository': 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2', 'revision': revision}
    source = {'connectedRepository': repository}
    require(expected.get('source') == source and provider.get('source') == source and provider.get('sourceProvenance', {}) in [{}, {'resolvedConnectedRepository': repository}], 'I5_QUALIFICATION_SOURCE_CHANGED')
    require(provider.get('serviceAccount') == expected.get('serviceAccount') == admission['buildServiceAccount'], 'I5_QUALIFICATION_ACCOUNT_CHANGED')
    for key in ['timeout', 'substitutions', 'tags', 'images', 'secrets', 'availableSecrets', 'artifacts', 'logsBucket', 'queueTtl', 'gitConfig']:
        empty = '3600s' if key == 'queueTtl' else {} if key in ['substitutions', 'availableSecrets', 'artifacts', 'gitConfig'] else [] if key in ['tags', 'images', 'secrets'] else None
        require(provider.get(key, empty) == expected.get(key, empty), 'I5_QUALIFICATION_BUILD_SCOPE_CHANGED')
    options = dict(provider.get('options', {}))
    require(set(options) <= set(expected.get('options', {})) | {'pool', 'workerRelease', 'requestedVerifyOption'}, 'I5_QUALIFICATION_BUILD_OPTIONS_CHANGED')
    require(options.pop('pool', {}) == {} and isinstance(options.pop('workerRelease', ''), str), 'I5_QUALIFICATION_WORKER_SCOPE_CHANGED')
    options.setdefault('requestedVerifyOption', 'NOT_VERIFIED')
    wanted_options = dict(expected.get('options', {}))
    wanted_options.setdefault('requestedVerifyOption', 'NOT_VERIFIED')
    require(options == wanted_options, 'I5_QUALIFICATION_BUILD_OPTIONS_CHANGED')
    steps = provider.get('steps')
    require(type(steps) is list and steps and all(s.get('status') == 'SUCCESS' and s.get('exitCode', 0) == 0 and not s.get('secretEnv') for s in steps), 'I5_QUALIFICATION_STEPS_NOT_SUCCESSFUL')
    require(steps_sha256(expected['steps'], revision) == steps_sha256(steps, revision, build_id), 'I5_QUALIFICATION_EXECUTED_RECIPE_CHANGED')
    output = admission['recipe']['qualificationOutput']
    prefix = 'gs://veyviz-staging-release-evidence/release-evidence/i5-original17-source-qualification/' + build_id + ('/results/phase-proof.json' if phase_profile else '/results/proof.json')
    require(type(output) is dict and set(output) == {'uri', 'generation', 'sha256'} and output['uri'] == prefix and re.fullmatch('[0-9]+', output['generation']), 'I5_QUALIFICATION_OUTPUT_PIN_REQUIRED')
    remote_uri = output['uri'] + '#' + output['generation']
    metadata = decoded(run([gcloud, 'storage', 'objects', 'describe', remote_uri, '--project=veyviz-staging', '--format=json']))
    require(str(metadata.get('generation')) == output['generation'] and metadata.get('storage_url') in [output['uri'], remote_uri], 'I5_QUALIFICATION_OUTPUT_GENERATION_CHANGED')
    created = stamp(metadata.get('creation_time'))
    started, finished = stamp(provider.get('startTime')), stamp(provider.get('finishTime'))
    # gcloud's object creation_time has second resolution; provider times retain fractions.
    require(int(started.timestamp()) <= int(created.timestamp()) <= int(finished.timestamp()), 'I5_QUALIFICATION_OUTPUT_OUTSIDE_BUILD')
    remote = run([gcloud, 'storage', 'cat', remote_uri, '--project=veyviz-staging'])
    local = pinned(q['proof'])
    require(remote == local and hashlib.sha256(remote).hexdigest() == output['sha256'] == q['proof']['sha256'] and int(metadata.get('size', -1)) == len(remote), 'I5_QUALIFICATION_RETAINED_OUTPUT_CHANGED')
    proof = decoded(remote)
    image_descriptor=admission.get('imageBinding')
    if image_descriptor is not None:
        require(admission['recipe'].get('imageBinding')==image_descriptor,'I5_QUALIFICATION_IMAGE_DESCRIPTOR_CHANGED')
        if phase_profile:
            producers=admission['recipe'].get('producerRecipes');require(type(producers) is dict and producers,'I5_PHASE_PRODUCER_RECIPE_REQUIRED')
            for producer in producers.values():
                require(type(producer) is dict and producer.get('imageBinding')==image_descriptor,'I5_QUALIFICATION_IMAGE_DESCRIPTOR_CHANGED')
                selected_image_descriptor(image_descriptor,decoded(pinned(producer['scope'])))
        else:selected_image_descriptor(image_descriptor,decoded(pinned(admission['recipe']['scope'])))
        require(proof.get('imageBindingSha256')==I5_SELECTED_IMAGE_BINDING_SHA256,'I5_QUALIFICATION_IMAGE_BINDING_CHANGED')
    else:require('imageBindingSha256' not in proof,'I5_QUALIFICATION_LEGACY_BINDING_REFUSED')
    current_pin=admission.get('currentPrerequisite')
    if current_pin is not None:
        require(current_binding is not None and proof.get('currentPrerequisiteSha256')==hashlib.sha256(canonical(current_binding)).hexdigest(), 'I5_QUALIFICATION_CURRENT_BINDING_CHANGED')
    else:require(current_binding is None and 'currentPrerequisiteSha256' not in proof,'I5_QUALIFICATION_LEGACY_CURRENT_BINDING_REFUSED')
    source_plan = pinned(admission['recipe']['qualificationPlan'])
    actual_plan = pinned(admission['capsulePlan'])
    phase_image=decoded(pinned(image_descriptor['binding'])) if phase_profile and image_descriptor is not None else None
    selected_image=decoded(pinned(image_descriptor['binding'])) if image_descriptor is not None else None
    stable_fn=(lambda raw:stable_phase_plan_sha256(raw,phase_image)) if phase_profile else (lambda raw:stable_qualification_plan_sha256(raw,selected_image,current_binding))
    stable = stable_fn(source_plan)
    require(stable_fn(actual_plan) == stable, 'I5_QUALIFICATION_NONCLOCK_PLAN_CHANGED')
    expected_kind='i5-original17-phase-source-qualification-v1' if phase_profile else 'i5-original17-source-qualification-v2'
    require(proof.get('kind') == expected_kind and proof.get('buildId') == build_id and proof.get('requestSha256') == inputs['sha256'] and proof.get('stableQualificationPlanSha256') == stable, 'I5_QUALIFICATION_OUTPUT_JOIN_CHANGED')
    if current_binding is not None and not phase_profile:
        representative=admission['recipe'].get('representative259')
        require(type(representative) is dict and set(representative)=={'baseline','scope','qualificationPlan','requestSha256'} and decoded(pinned(representative['baseline']))['baselineRevision']==259,'I5_CURRENT_REPRESENTATIVE_REQUIRED')
        def current_retained(name):
            uri=prefix.removesuffix('proof.json')+name
            meta=decoded(run([gcloud,'storage','objects','describe',uri,'--project=veyviz-staging','--format=json']))
            generation=str(meta.get('generation',''));require(re.fullmatch('[1-9][0-9]*',generation) and meta.get('storage_url') in [uri,uri+'#'+generation],'I5_CURRENT_QUALIFICATION_MEMBER_GENERATION_CHANGED')
            created=stamp(meta.get('creation_time'));require(int(started.timestamp())<=int(created.timestamp())<=int(finished.timestamp()),'I5_CURRENT_QUALIFICATION_MEMBER_OUTSIDE_BUILD')
            data=run([gcloud,'storage','cat',uri+'#'+generation,'--project=veyviz-staging']);require(len(data)<=4<<20 and int(meta.get('size',-1))==len(data),'I5_CURRENT_QUALIFICATION_MEMBER_SIZE_CHANGED');return data
        old=decoded(current_retained('representative259-proof.json'))
        require(old.get('kind')=='i5-original17-source-qualification-v2' and old.get('buildId')==build_id and old.get('allOriginalGuardsQualified') is True and old.get('runtimeWrites')==0 and old.get('requestSha256')==representative['requestSha256'] and old.get('stableQualificationPlanSha256')==stable_qualification_plan_sha256(pinned(representative['qualificationPlan'])),'I5_CURRENT_REPRESENTATIVE_PROOF_CHANGED')
        current_sha=hashlib.sha256(canonical(current_binding)).hexdigest();expected=dict(old);expected.update(requestSha256=inputs['sha256'],stableQualificationPlanSha256=stable,imageBindingSha256=I5_SELECTED_IMAGE_BINDING_SHA256,currentPrerequisiteSha256=current_sha)
        require(proof==expected,'I5_CURRENT_ORIGINAL_ORACLE_CHANGED')
        profile=decoded(current_retained('current-floor-profile.json'))
        require(profile=={'kind':'i5-current-floor-source-profile-v1','sourceFixtureOnly':True,'runtimeAcceptance':False,'buildId':build_id,'requestSha256':inputs['sha256'],'stableQualificationPlanSha256':stable,'currentPrerequisiteSha256':current_sha,'captureSha256':current_binding['capture']['sha256'],'originalCarrierCases':18,'currentCarrierCases':18,'floorStep2Passed':True,'drainStep2Passed':True,'oldUidRejected':True,'missingLineageRejected':True},'I5_CURRENT_FLOOR_PROFILE_CHANGED')
    if current_binding is None and not phase_profile and decoded(actual_plan)['baselineRevision'] in (261,262):
        representative = admission['recipe'].get('representative259')
        require(type(representative) is dict and set(representative) == {'baseline','scope','qualificationPlan','requestSha256'},
                'I5_ACTUAL_FLOOR_REPRESENTATIVE_REQUIRED')
        require(decoded(pinned(representative['baseline']))['baselineRevision'] == 259,
                'I5_QUALIFICATION_CAPTURE_BASELINE_CHANGED')
        def retained_member(name):
            uri = prefix.removesuffix('proof.json') + name
            meta = decoded(run([gcloud, 'storage', 'objects', 'describe', uri, '--project=veyviz-staging', '--format=json']))
            generation = str(meta.get('generation', ''))
            require(re.fullmatch('[1-9][0-9]*', generation) and meta.get('storage_url') in [uri, uri+'#'+generation],
                    'I5_ACTUAL_FLOOR_MEMBER_GENERATION_CHANGED')
            created = stamp(meta.get('creation_time'))
            require(int(started.timestamp()) <= int(created.timestamp()) <= int(finished.timestamp()),
                    'I5_ACTUAL_FLOOR_MEMBER_OUTSIDE_BUILD')
            data = run([gcloud, 'storage', 'cat', uri+'#'+generation, '--project=veyviz-staging'])
            require(len(data) <= 4 << 20 and int(meta.get('size', -1)) == len(data),
                    'I5_ACTUAL_FLOOR_MEMBER_SIZE_CHANGED')
            return data
        original_proof = retained_member('representative259-proof.json')
        old = decoded(original_proof)
        require(old.get('kind') == 'i5-original17-source-qualification-v2' and old.get('buildId') == build_id and
                old.get('allOriginalGuardsQualified') is True and old.get('runtimeWrites') == 0 and
                old.get('requestSha256') == representative['requestSha256'] and
                old.get('stableQualificationPlanSha256') == stable_qualification_plan_sha256(pinned(representative['qualificationPlan'])),
                'I5_ACTUAL_FLOOR_REPRESENTATIVE_PROOF_CHANGED')
        expected = dict(old); expected['requestSha256'] = inputs['sha256']; expected['stableQualificationPlanSha256'] = stable
        if image_descriptor is not None:expected['imageBindingSha256']=I5_SELECTED_IMAGE_BINDING_SHA256
        require(proof == expected, 'I5_ACTUAL_FLOOR_ORIGINAL_ORACLE_CHANGED')
        binding_raw = retained_member('representative259-binding.json')
        binding = decoded(binding_raw)
        module_path = root / 'tools/deploy/i5-original17/representative259.py'
        require(module_path.read_bytes() == run(['git','-C',str(root),'show',revision+':tools/deploy/i5-original17/representative259.py']),
                'I5_QUALIFICATION_RECIPE_SOURCE_CHANGED')
        spec = importlib.util.spec_from_file_location('i5_actual_representative_binding', module_path)
        representative_module = importlib.util.module_from_spec(spec); spec.loader.exec_module(representative_module)
        require(binding == {'kind':'i5-retained-representative259-binding-v1','producerBuildId':representative_module.BUILD_ID,
                'producerSourceRevision':representative_module.SOURCE_REVISION,'sourceFixtureOnly':True,'byteOriginal':False,'runtimeComparison':False,
                'representationSha256':representative_module.MEMBERS['projection-representation.json'][2],
                'members':{name:{'uri':representative_module.PREFIX+name,'generation':generation,'bytes':size,'sha256':digest}
                           for name,(generation,size,digest) in representative_module.MEMBERS.items()}},
                'I5_ACTUAL_FLOOR_REPRESENTATIVE_BINDING_CHANGED')
        if decoded(actual_plan)['baselineRevision'] == 261:
            module_path = root / 'tools/deploy/i5-original17/actual261.py'
            require(module_path.read_bytes() == run(['git','-C',str(root),'show',revision+':tools/deploy/i5-original17/actual261.py']),
                    'I5_QUALIFICATION_RECIPE_SOURCE_CHANGED')
            spec = importlib.util.spec_from_file_location('i5_actual261_binding', module_path)
            actual261 = importlib.util.module_from_spec(spec); spec.loader.exec_module(actual261)
            profile = decoded(retained_member('actual-floor-profile.json'))
            require(profile == {'kind':'i5-original17-actual-floor-profile-v1','buildId':build_id,'phase':'floor','baselineRevision':261,
                    'runtimeWrites':0,'requestSha256':inputs['sha256'],'stableQualificationPlanSha256':stable,
                    'representative259ProofSha256':hashlib.sha256(original_proof).hexdigest(),
                    'representative259BindingSha256':hashlib.sha256(binding_raw).hexdigest(),
                    'representative259PlanSha256':representative['qualificationPlan']['sha256'],
                    'representative259RequestSha256':representative['requestSha256'],'actualRequestValidatorCases':5,
                    'allOriginalGuardsQualified':True,'qualifiedProofSha256':hashlib.sha256(remote).hexdigest(),
                    'carrierSource':decoded(actual_plan)['source'],'executorSourceRevision':revision,
                    'executorTree':admission['recipe']['executorTree'],
                    'actualInputSha256':{key:admission['recipe'][key]['sha256'] for key in ['baseline','scope','qualificationPlan']},
                    'actual261Capture':{'uri':actual261.CAPTURE_URI,'generation':actual261.CAPTURE_GENERATION,
                        'sha256':actual261.CAPTURE_SHA256,'producerBuildId':actual261.BUILD_ID,
                        'sourceFixtureOnly':True,'runtimeAcceptance':False},
                    'sourceFixtureOnly':True,'runtimeAcceptance':False}, 'I5_ACTUAL_FLOOR_PROFILE_CHANGED')
        else:
            plan=decoded(actual_plan)
            binding262_raw=retained_member('complete262-binding.json')
            binding262=decoded(binding262_raw)
            require(binding262 == {'kind':'i5-authentic-complete262-fixture-binding-v1','baselineRevision':262,
                    'capture':plan['provenance']['capture'],'gateway':plan['provenance']['gateway'],
                    'baselineSha256':admission['recipe']['baseline']['sha256'],
                    'scopeSha256':admission['recipe']['scope']['sha256'],
                    'privateMembersChecked':9,'nativeKindsChecked':8,'protectedKindsChecked':12,
                    'canonicalNativeYamlDerivation':True,'capturedHelmMetadataUnmodified':True,
                    'sourceFixtureOnly':True,'runtimeAcceptance':False}, 'I5_CAPTURED262_RETAINED_BINDING_CHANGED')
            for status in ['complete262-fetch','complete262','complete262-private-cleanup','complete262-proof']:
                require(retained_member(status+'.status').strip()==b'0','I5_CAPTURED262_RETAINED_STATUS_REQUIRED')
            summary=decoded(retained_member('complete262-summary.json'))
            require_complete262_summary(summary)
            step2_raw=retained_member('complete262-step2-validation.json')
            identity_raw=retained_member('complete262-step2-identity-validation.json')
            script_sha=hashlib.sha256((root/'tools/deploy/i5-original17/original17-step2-ledger.mjs').read_bytes()).hexdigest()
            require(decoded(step2_raw)=={'kind':'i5-complete262-actual-step2-validation-v1',
                    'scriptSha256':script_sha,'genuineBaselinePositive':True,'wrongGatewaySpecificallyRefused':True,
                    'fullChartScopeAndIndexChecksExecuted':True,'privateFixturesRemoved':True,
                    'runtimeWrites':0,'sourceFixtureOnly':True},'I5_CAPTURED262_ACTUAL_STEP2_PROOF_REQUIRED')
            require(decoded(identity_raw)=={'kind':'i5-complete262-step2-identity-validation-v1',
                    'scriptSha256':script_sha,'variants':2,'validBaselineBeforeEach':True,
                    'missingAndAlteredIdentityRefused':True,'expectedRefusal':'I5_CAPTURED262_BASELINE_IDENTITY_REQUIRED',
                    'privateFixturesRemoved':True,'runtimeWrites':0,'sourceFixtureOnly':True},
                    'I5_CAPTURED262_STEP2_IDENTITY_PROOF_REQUIRED')
            phase_proof_hashes={}
            assembler_sha=hashlib.sha256((root/'tools/deploy/i5-original17/assemble-original17-ledger.py').read_bytes()).hexdigest()
            for phase in ('drain','active'):
                raw=retained_member('complete262-'+phase+'-gateway-validation.json');item=decoded(raw)
                require(item=={'kind':'i5-successor-gateway-structural-validation-v1','phase':phase,'passed':True,
                        'scriptSha256':script_sha,'assemblerSha256':assembler_sha,'specificNegatives':4,'validBaselineBeforeEach':True,
                        'fullStep2Executed':True,'privateFixturesRemoved':True,'sourceFixtureOnly':True,'runtimeAcceptance':False,'runtimeWrites':0},
                        'I5_CAPTURED262_STRUCTURAL_PHASE_STEP2_REQUIRED')
                phase_proof_hashes[phase]=hashlib.sha256(raw).hexdigest()
            phase_summary_raw=retained_member('complete262-phase-source-summary.json');phase_summary=decoded(phase_summary_raw)
            require(set(phase_summary)=={'kind','nodeCases','controllerCases','passed','skipped','sourceFixtureOnly','runtimeAcceptance'} and
                    phase_summary['kind']=='i5-successor-gateway-source-summary-v1' and type(phase_summary['nodeCases']) is int and
                    phase_summary['nodeCases']>=12 and phase_summary['controllerCases']==5 and phase_summary['passed'] is True and
                    phase_summary['skipped']==0 and phase_summary['sourceFixtureOnly'] is True and phase_summary['runtimeAcceptance'] is False,
                    'I5_CAPTURED262_STRUCTURAL_PHASE_SOURCE_REQUIRED')
            profile=decoded(retained_member('complete262-floor-profile.json'))
            require(profile=={'kind':'i5-original17-complete262-floor-profile-v1','buildId':build_id,
                    'phase':'floor','baselineRevision':262,'sourceFixtureOnly':True,'runtimeAcceptance':False,
                    'executorSourceRevision':revision,'executorTree':admission['recipe']['executorTree'],
                    'carrierSource':plan['source'],'actualRequestValidatorCases':9,'allOriginalGuardsQualified':True,
                    'requestSha256':inputs['sha256'],'stableQualificationPlanSha256':stable,
                    'representative259ProofSha256':hashlib.sha256(original_proof).hexdigest(),
                    'representative259BindingSha256':hashlib.sha256(binding_raw).hexdigest(),
                    'representative259PlanSha256':representative['qualificationPlan']['sha256'],
                    'representative259RequestSha256':representative['requestSha256'],
                    'complete262BindingSha256':hashlib.sha256(binding262_raw).hexdigest(),
                    'actualStep2ProofSha256':hashlib.sha256(step2_raw).hexdigest(),
                    'actualStep2IdentityProofSha256':hashlib.sha256(identity_raw).hexdigest(),
                    'actualStep2Executed':True,'structuralSuccessorCases':2,
                    'structuralSuccessorStep2ProofSha256':phase_proof_hashes,
                    'structuralPhaseSourceSummarySha256':hashlib.sha256(phase_summary_raw).hexdigest(),
                    'qualifiedProofSha256':hashlib.sha256(remote).hexdigest(),'runtimeWrites':0,
                    'actualInputSha256':{key:admission['recipe'][key]['sha256'] for key in ['baseline','scope','qualificationPlan']}},
                    'I5_CAPTURED262_RETAINED_PROFILE_CHANGED')
    if phase_profile:
        require(proof.get('phase') == decoded(actual_plan)['phase'] and proof.get('phaseFixturesPassed') is True and proof.get('runtimeWrites') == 0 and isinstance(proof.get('originalFloorProofSha256'),str) and re.fullmatch('[a-f0-9]{64}',proof['originalFloorProofSha256']), 'I5_PHASE_QUALIFICATION_OUTPUT_REFUSED')
    return {'buildId': build_id, 'proofSha256': output['sha256'], 'proofGeneration': output['generation'], 'executedRecipeMatched': True}


def validate_i5_phase_qualification(admission, inputs, repo, run, steps_sha256, current_binding=None):
    return validate_i5_original17_qualification(admission, inputs, repo, run, steps_sha256, phase_profile=True, current_binding=current_binding)
