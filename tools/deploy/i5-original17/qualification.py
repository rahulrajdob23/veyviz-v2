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


def stable_qualification_plan_sha256(raw):
    """V2 source-plan representation; actual runtime authority remains separately pinned."""
    plan = decoded(raw)
    fields = set('kind phase baselineRevision baselineHashes gatewayBaselineDigest images indexes guards operationBudget requestSha256 source floorClosure'.split())
    require(type(plan) is dict and set(plan) == fields and plan['kind'] == 'i5-257-two-phase-plan-v1' and plan['phase'] in ['floor', 'active'], 'I5_QUALIFICATION_CLOSED_PLAN_REQUIRED')
    budget = plan['operationBudget']
    require(type(budget) is dict and set(budget) == {'reserveSeconds', 'maximumPreEffectAgeSeconds', 'helmTimeoutSeconds', 'rollbackTimeoutSeconds', 'hardDeadlineUtc'} and {k:v for k,v in budget.items() if k != 'hardDeadlineUtc'} == {'reserveSeconds':4470, 'maximumPreEffectAgeSeconds':930, 'helmTimeoutSeconds':1800, 'rollbackTimeoutSeconds':1800}, 'I5_QUALIFICATION_PLAN_BUDGET_CHANGED')
    stamp(budget['hardDeadlineUtc'])
    stable = copy.deepcopy(plan)
    del stable['operationBudget']['hardDeadlineUtc']
    return hashlib.sha256(json.dumps(stable, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode('utf-8')).hexdigest()


def validate_i5_original17_qualification(admission, inputs, repo, run, steps_sha256):
    revision = inputs['sourceRevision']
    require(re.fullmatch('[a-f0-9]{40}', revision), 'I5_QUALIFICATION_EXECUTOR_REQUIRED')
    root = Path(repo)
    for name in ['qualification.py', 'build-vertical-config.py']:
        relative = 'tools/deploy/i5-original17/' + name
        path = root / relative
        require(path.is_file() and not path.is_symlink() and path.read_bytes() == run(['git', '-C', str(root), 'show', revision + ':' + relative]), 'I5_QUALIFICATION_RECIPE_SOURCE_CHANGED')
    spec = importlib.util.spec_from_file_location('i5_qualification_factory', root / 'tools/deploy/i5-original17/build-vertical-config.py')
    factory = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(factory)
    require(callable(getattr(factory, 'build_qualification_request', None)), 'I5_QUALIFICATION_FACTORY_REQUIRED')
    expected = factory.build_qualification_request(admission, inputs)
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
    prefix = 'gs://veyviz-staging-release-evidence/release-evidence/i5-original17-source-qualification/' + build_id + '/results/proof.json'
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
    if 'imageBinding' in admission:
        require(proof.get('imageBindingSha256') == 'b5f7ddef14caf2e6d56c8676df28035df29867b3feb81984f9e6a39539390bb7', 'I5_QUALIFICATION_IMAGE_BINDING_CHANGED')
    else:
        require('imageBindingSha256' not in proof, 'I5_QUALIFICATION_LEGACY_BINDING_REFUSED')
    source_plan = pinned(admission['recipe']['qualificationPlan'])
    actual_plan = pinned(admission['capsulePlan'])
    stable = stable_qualification_plan_sha256(source_plan)
    require(stable_qualification_plan_sha256(actual_plan) == stable, 'I5_QUALIFICATION_NONCLOCK_PLAN_CHANGED')
    require(proof.get('kind') == 'i5-original17-source-qualification-v2' and proof.get('buildId') == build_id and proof.get('requestSha256') == inputs['sha256'] and proof.get('stableQualificationPlanSha256') == stable, 'I5_QUALIFICATION_OUTPUT_JOIN_CHANGED')
    return {'buildId': build_id, 'proofSha256': output['sha256'], 'proofGeneration': output['generation'], 'executedRecipeMatched': True}
