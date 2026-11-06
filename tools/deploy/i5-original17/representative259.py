"""Closed, already projected historical source fixture; never a runtime baseline."""
import hashlib
import json
from pathlib import Path

BUILD_ID = '6162df82-70ee-4346-b4da-2e8cd594637b'
SOURCE_REVISION = '9a3f26d0c3933c9c27eb4c0cdde47c3e646eb25c'
PREFIX = ('gs://veyviz-staging-release-evidence/release-evidence/'
          'i5-original17-source-qualification/' + BUILD_ID + '/results/projected259/')
# These bytes are the historical producer's output, not a second projection.
MEMBERS = {
    'values.before.json': ('1793718098487698', 55937, '6a9d42b1f9f633586846f34fec458eb9427b89bff306019c46f5fe69916fa72b'),
    'manifest.before.yaml': ('1793718097949118', 699309, 'cae8a7a512bc07c14d73eb887e2bcb99722c3a4f1cf053cc087a4d5c30ca28fd'),
    'hooks.before.yaml': ('1793718097940419', 155107, '8e96034e8be5a75e3997aa29f583c77f70a69858197f80421fa8965c60e24bb7'),
    'stored-release.before.private.json': ('1793718098450261', 3357166, '4f91b18750692edba2efcdd0ea2362bd262af21c98601e2fa5dd8c4a2a1b6067'),
    'runtime.before.private.json': ('1793718098479282', 1915828, '1af9cd74f6aa07382339a3096dcf1efb30b499ce468a91ec5d56a2195d58e5b1'),
    'projection-representation.json': ('1793718098499230', 16991, 'e513828572a9bfffb12b0eae652c558f83b82bc4d835d770261ef78005b55c05'),
}


def require(condition, code):
    if not condition:
        raise ValueError(code)


def validate(directory, provider):
    directory = Path(directory)
    require(directory.is_dir() and not directory.is_symlink(), 'I5_REPRESENTATIVE259_DIRECTORY_REQUIRED')
    require(set(p.name for p in directory.iterdir()) == set(MEMBERS), 'I5_REPRESENTATIVE259_MEMBERS_CHANGED')
    raw = {}
    for name, (_, size, digest) in MEMBERS.items():
        path = directory / name
        require(path.is_file() and not path.is_symlink() and path.stat().st_size == size,
                'I5_REPRESENTATIVE259_MEMBER_SHAPE_CHANGED')
        raw[name] = path.read_bytes()
        require(hashlib.sha256(raw[name]).hexdigest() == digest, 'I5_REPRESENTATIVE259_MEMBER_BYTES_CHANGED')
    representation = json.loads(raw['projection-representation.json'])
    require(representation.get('kind') == 'i5-secret-sha-projection-v1' and
            representation.get('byteOriginal') is False and representation.get('runtimeComparison') is False and
            representation.get('algorithm') == 'sha256-of-exact-utf8-scalar' and
            len(representation.get('secrets', [])) == 70, 'I5_REPRESENTATIVE259_REPRESENTATION_CHANGED')
    release = json.loads(raw['stored-release.before.private.json'])
    require(release.get('version') == 259 and release.get('name') == 'veyviz-staging' and
            release.get('namespace') == 'veyviz-staging' and
            release.get('manifest', '').encode() == raw['manifest.before.yaml'],
            'I5_REPRESENTATIVE259_RELEASE_CHANGED')
    require(provider.get('id') == BUILD_ID and provider.get('projectId') == 'veyviz-staging' and
            provider.get('source', {}).get('connectedRepository', {}).get('revision') == SOURCE_REVISION,
            'I5_REPRESENTATIVE259_PROVIDER_CHANGED')
    steps = {step.get('id'): step for step in provider.get('steps', [])}
    for name in ['verify-connected-git-source', 'protected259-read-only-capture', 'fixture-projection', 'retain-originals']:
        require(steps.get(name, {}).get('status') == 'SUCCESS' and steps[name].get('exitCode', 0) == 0,
                'I5_REPRESENTATIVE259_PRODUCER_NOT_SUCCESSFUL')
    return {'kind': 'i5-retained-representative259-binding-v1', 'producerBuildId': BUILD_ID,
            'producerSourceRevision': SOURCE_REVISION, 'sourceFixtureOnly': True,
            'byteOriginal': False, 'runtimeComparison': False,
            'representationSha256': MEMBERS['projection-representation.json'][2],
            'members': {name: {'uri': PREFIX + name, 'generation': generation,
                               'bytes': size, 'sha256': digest}
                        for name, (generation, size, digest) in MEMBERS.items()}}


if __name__ == '__main__':
    provider = json.loads(Path('/workspace/inputs/representative259.provider.json').read_bytes())
    binding = validate('/workspace/results/projected259', provider)
    Path('/workspace/results/representative259-binding.json').write_text(json.dumps(binding) + '\n')
