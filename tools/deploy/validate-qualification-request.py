"""Structural guard for the existing per-file Mongo Cloud qualification recipe.

This does not interpret arbitrary shell, validate application behavior or replace
the recipe's source/count/hash checks. Unsupported recipe changes require review.
"""
import base64
import json
from pathlib import Path
import re
import sys

ORDER = ['init-status', 'prepare', 'init-private', 'fetch-retention-key', 'source-check',
         'mongo-check', 'report-preflight', 'seal-before-driver-cleanup',
         'retain-before-driver-cleanup', 'mongo-original-cleanup', 'mongo-recovery-cleanup',
         'result-gates', 'seal-predicate-private', 'retain-before-cleanup',
         'cleanup-predicate-private', 'retain', 'require-success']
EXECUTED = {
    'source-check': ['source-check.sh', 'derive-catalog.sh', 'verify-source.cjs'],
    'mongo-check': ['mongo-check.sh', 'inspect-stopped-reports.sh', 'per-file-driver.cjs'],
    'report-preflight': ['per-file-custody.cjs', 'report-preflight.cjs'],
    'mongo-original-cleanup': ['mongo-cleanup.sh'],
    'mongo-recovery-cleanup': ['mongo-cleanup.sh'],
    'result-gates': ['gates.cjs', 'safe-summary.cjs'],
}
PAYLOAD = set(name for names in EXECUTED.values() for name in names) | {'selection.json'}
PRIVATE = {'name': 'predicate-private', 'path': '/run/veyviz-private'}


class RequestError(ValueError):
    pass


def _object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise RequestError('duplicate_json_key')
        result[key] = value
    return result


def _json(raw):
    return json.loads(raw, object_pairs_hook=_object)


def validate_request_bytes(raw):
    try:
        request = _json(raw)
        sequence = request['steps']
        ids = [step['id'] for step in sequence]
        if len(ids) != len(set(ids)):
            raise RequestError('duplicate_step')
        if set(ids) != set(ORDER):
            raise RequestError('unsupported_recipe_steps')
        steps = dict(zip(ids, sequence))
        args = steps['prepare']['args']
        encoded = _json(base64.b64decode(''.join(args[2:]), validate=True))
        if set(encoded) != PAYLOAD:
            raise RequestError('unsupported_payload')
        payload = {name: base64.b64decode(value, validate=True).decode('utf-8') for name, value in encoded.items()}
        ancestors = {}
        for index, step in enumerate(sequence):
            dependencies = step.get('waitFor', ids[:index])
            if dependencies == ['-']:
                dependencies = []
            if not isinstance(dependencies, list) or len(dependencies) != len(set(dependencies)):
                raise RequestError('invalid_dependencies')
            if any(name not in ancestors for name in dependencies):
                raise RequestError('invalid_dependencies')
            ancestors[step['id']] = set(dependencies)
            for name in dependencies:
                ancestors[step['id']].update(ancestors[name])
            env = step.get('env', [])
            if not isinstance(env, list) or any(not isinstance(item, str) or '=' not in item for item in env):
                raise RequestError('invalid_environment')
            names = [item.split('=', 1)[0] for item in env]
            if len(names) != len(set(names)):
                raise RequestError('duplicate_environment_key')
            text = '\n'.join(step.get('args', [])) + '\n' + '\n'.join(payload[name] for name in EXECUTED.get(step['id'], []))
            if ('/run/veyviz-private' in text or any('/run/veyviz-private' in item for item in env)) and PRIVATE not in step.get('volumes', []):
                raise RequestError('private_volume_missing')
            if re.search(r'(?:\$\$?BUILD_ID\b|process\.env\.BUILD_ID\b)', text) and not {'BUILD_ID=$BUILD_ID', 'BUILD_ID=${BUILD_ID}'}.intersection(env):
                raise RequestError('build_id_missing')
        # Every mandatory phase retains its earlier prerequisite chain, including
        # implicit Cloud Build sequencing when waitFor is absent.
        for before, after in zip(ORDER, ORDER[1:]):
            if before not in ancestors[after]:
                raise RequestError('unsafe_phase_order')
        for key in ('env', 'volumes'):
            if steps['seal-before-driver-cleanup'].get(key) != steps['seal-predicate-private'].get(key):
                raise RequestError('pre_driver_seal_bindings_differ')
        return {'valid': True, 'recipe': 'generic-mongo-per-file', 'steps': len(sequence)}
    except RequestError:
        raise
    except Exception:
        raise RequestError('malformed_request') from None


def checked_submit(raw, submit):
    """The caller still owns exclusive reservation, identity checks and recovery."""
    validate_request_bytes(raw)
    return submit(raw)


if __name__ == '__main__':
    try:
        result = validate_request_bytes(Path(sys.argv[1]).read_bytes())
    except (RequestError, OSError, IndexError) as error:
        code = str(error) if isinstance(error, RequestError) else 'request_unavailable'
        print(json.dumps({'valid': False, 'error': code}))
        sys.exit(1)
    print(json.dumps(result))
