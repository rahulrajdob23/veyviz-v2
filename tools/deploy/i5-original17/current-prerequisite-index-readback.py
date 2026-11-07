import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def main():
    build = os.environ['BUILD_ID']
    require(re.fullmatch(r'[a-f0-9-]{36}', build), 'BUILD_ID')
    root = pathlib.Path('/run/veyviz-private/capture-' + build)
    proof = pathlib.Path('/run/veyviz-private/capture-proof-' + build)
    control = pathlib.Path('/run/veyviz-private/i5-control-' + build)
    require(control.is_dir() and not control.is_symlink() and (control / 'owner').read_text() == build, 'CONTROL_OWNER')
    require(root.is_dir() and not root.is_symlink() and proof.is_dir() and not proof.is_symlink(), 'CAPTURE_SCOPE')
    node = '/workspace/artifacts/i5-real-helm/node'
    hooks = json.loads(subprocess.check_output([node, '-e', "const y=require('js-yaml'),f=require('fs');process.stdout.write(JSON.stringify(y.loadAll(f.readFileSync(process.argv[1],'utf8'))))", str(root / 'hooks.before.yaml')], cwd='/workspace'))
    jobs = [x for x in hooks if isinstance(x, dict) and x.get('kind') == 'Job' and x.get('metadata', {}).get('name') == 'mongodb-index-migrations']
    require(len(jobs) == 1, 'INDEX_JOB_IDENTITY')
    job = jobs[0]
    spec = job['spec']['template']['spec']
    require(spec.get('serviceAccountName') == 'mongodb' and len(spec['containers']) == 1, 'INDEX_AUTHORITY')
    container = spec['containers'][0]
    digest = 'sha256:42ce5d6669b76e9b31d33263f3ce88f8044a49cfcacb5219432433b132e599a6'
    require(container['name'] == 'migrate-indexes' and container['image'].endswith('@' + digest) and container['command'] == ['/bin/sh', '-ec'] and len(container['args']) == 1, 'INDEX_CONTAINER')
    script = container['args'][0]
    require(hashlib.sha256(script.encode()).hexdigest() == 'db2c1165bf77f659b71b01089b26e8a496fb9c3c1c458f26c1d00d7df3976d4e', 'INDEX_SCRIPT_CHANGED')
    declarations = re.findall(r"cat >/tmp/migrations-([a-z-]+)\.json <<'JSON'\n([^\n]+)\nJSON\nAUTHORITY_URI=\"\$\(cat /run/secrets/veyviz/([A-Z_]+)\)\"", script)
    require([(a, p) for a, _, p in declarations] == [('alerts', 'ALERTS_URI'), ('reports', 'REPORTS_URI'), ('mobile-experience', 'MOBILE_EXPERIENCE_URI'), ('alerts-incidents', 'ALERTS_URI')], 'INDEX_DECLARATION_SCOPE')
    declarations = [dict(payload=json.loads(raw), path=path) for _, raw, path in declarations]
    # Reuse only the retained hook's pure planner and read helper, never its migration runner.
    functions = script[script.index('const COMPARED_OPTIONS = ['):script.index('function optionsOfLive(')]
    require(all(token not in functions for token in ['.createIndex(', '.dropIndex(', '.updateOne(', '.deleteOne(', '.runCommand(']), 'INDEX_READONLY_SOURCE')
    runtime = json.loads((root / 'runtime.before.private.json').read_bytes())['items']
    pod = next(x for x in runtime if x.get('kind') == 'Pod' and x['metadata']['name'] == 'mongodb-0')
    ns = 'veyviz-staging'
    require(pod['metadata']['namespace'] == ns, 'INDEX_NAMESPACE')
    command = ['kubectl', '--kubeconfig', '/run/veyviz-private/bootstrap-' + build + '/kubeconfig', '--context', 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1', '-n', ns, '--request-timeout=25s']

    def read(kind, name):
        return json.loads(subprocess.check_output(command + ['get', kind, name, '-o', 'json'], stderr=subprocess.DEVNULL, timeout=40))

    current = read('pod', pod['metadata']['name'])
    require(current['metadata']['uid'] == pod['metadata']['uid'] and current['spec'] == pod['spec'], 'INDEX_POD_CHANGED')
    require(current['spec'].get('serviceAccountName') == 'mongodb', 'INDEX_POD_AUTHORITY')
    pc = [c for c in current['spec']['containers'] if c['name'] == 'mongodb' and c['image'] == container['image']]
    states = [s for s in current['status'].get('containerStatuses', []) if s['name'] == 'mongodb']
    require(len(pc) == len(states) == 1 and states[0].get('ready') is True and states[0].get('imageID', '').endswith('@' + digest), 'INDEX_RUNTIME_IMAGE')
    csi = next(v for v in spec['volumes'] if v['name'] == 'secret-manager-csi')
    require(csi.get('csi', {}).get('driver') == 'secrets-store-gke.csi.k8s.io' and csi['csi'].get('readOnly') is True and csi['csi']['volumeAttributes']['secretProviderClass'] == 'mongodb-authority-secret-manager', 'INDEX_CSI')
    require(csi in current['spec']['volumes'] and dict(name='secret-manager-csi', mountPath='/run/secrets/veyviz', readOnly=True) in pc[0]['volumeMounts'], 'INDEX_MOUNT')
    dependencies = []
    for kind, name in [('ServiceAccount', 'mongodb'), ('SecretProviderClass', 'mongodb-authority-secret-manager')]:
        matches = [x for x in runtime if x.get('kind') == kind and x['metadata']['namespace'] == ns and x['metadata']['name'] == name]
        require(len(matches) == 1, 'INDEX_DEPENDENCY_CAPTURE')
        before = matches[0]
        live = read(kind, name)
        require(live['metadata']['uid'] == before['metadata']['uid'] and live['metadata']['resourceVersion'] == before['metadata']['resourceVersion'] and live.get('spec') == before.get('spec') and live['metadata'].get('annotations') == before['metadata'].get('annotations'), 'INDEX_DEPENDENCY_CHANGED')
        dependencies.append(dict(kind=kind, name=name, uid=live['metadata']['uid'], resourceVersion=live['metadata']['resourceVersion'], spec=live.get('spec'), annotations=live['metadata'].get('annotations')))
    policies = [x for x in runtime if x.get('kind') == 'NetworkPolicy' and x['metadata']['namespace'] == ns]
    live_policies = json.loads(subprocess.check_output(command + ['get', 'networkpolicy', '-o', 'json'], stderr=subprocess.DEVNULL, timeout=40))['items']
    project = lambda x: dict(name=x['metadata']['name'], uid=x['metadata']['uid'], resourceVersion=x['metadata']['resourceVersion'], spec=x['spec'])
    require(sorted(map(project, policies), key=lambda x: x['name']) == sorted(map(project, live_policies), key=lambda x: x['name']), 'INDEX_DEPENDENCY_CHANGED')
    labels = job['spec']['template']['metadata']['labels']
    for policy in live_policies:
        selector = policy['spec'].get('podSelector', {})
        require(not selector.get('matchExpressions'), 'INDEX_NETWORK_SCOPE')
        selected = all(labels.get(k) == value for k, value in selector.get('matchLabels', {}).items())
        require(not selected, 'INDEX_NETWORK_SCOPE')
    ingress = [x for x in policies if x['metadata']['name'] == 'mongodb-index-migrations-ingress']
    require(len(ingress) == 1, 'INDEX_NETWORK_SCOPE')
    network = ingress[0]['spec']
    require(network.get('policyTypes') == ['Ingress'] and all(current['metadata']['labels'].get(k) == v for k, v in network['podSelector']['matchLabels'].items()), 'INDEX_NETWORK_SCOPE')
    require(any(any(p.get('port') == 27017 and p.get('protocol', 'TCP') == 'TCP' for p in rule.get('ports', [])) and any(set(peer) == {'podSelector'} and not peer['podSelector'].get('matchExpressions') and all(labels.get(k) == v for k, v in peer['podSelector'].get('matchLabels', {}).items()) for peer in rule.get('from', [])) for rule in network.get('ingress', [])), 'INDEX_NETWORK_SCOPE')
    dependencies.extend(map(project, live_policies))
    driver = "const fs=require('fs');\n" + functions + '\n' + r'''
function requireRead(value) { if (!value) throw new Error('INDEX_READBACK_REFUSED'); }
const declared={name:'fixed',key:[['tenantId',1],['id',1]],options:{unique:true}};
const live={name:'fixed',key:{tenantId:1,id:1},unique:true};
requireRead(planCollection([live],[declared])[0].action==='skip');
requireRead(planCollection([{...live,unique:false}],[declared])[0].action==='recreate');
requireRead(planCollection([{...live,name:'other'}],[declared])[0].drop[0].name==='other');
requireRead(planCollection([{name:'unrelated',key:{other:1}}],[declared])[0].drop.length===0);
requireRead(planCollection([],[declared])[0].action==='create');
const inputs=DECLARATIONS;
const rows=[];
for (const input of inputs) {
  const connection=connect(fs.readFileSync('/run/secrets/veyviz/'+input.path,'utf8').trim());
  requireRead(!['admin','local','config','test',''].includes(connection.getName()));
  requireRead(connection.hello().isWritablePrimary===true);
  for(const migration of input.payload.migrations) for(const collection of migration.collections) {
    const indexes=liveIndexesOf(connection.getCollection(collection.name));
    const steps=planCollection(indexes,collection.indexes);
    rows.push({authority:input.payload.authority,database:connection.getName(),migration:migration.id,collection:collection.name,indexes,steps});
  }
}
print('I5_INDEX_READONLY_RESULT '+JSON.stringify({kind:'i5-index-readonly-result-v1',selfChecks:5,rows}));
'''.replace('DECLARATIONS', json.dumps(declarations, separators=(',', ':')))
    result = subprocess.run(command + ['exec', '-i', pod['metadata']['name'], '-c', 'mongodb', '--', 'mongosh', '--quiet', '--nodb', '--eval', driver], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=150)
    require(result.returncode == 0, 'INDEX_READBACK_FAILED')
    lines = [line[len(b'I5_INDEX_READONLY_RESULT '):] for line in result.stdout.splitlines() if line.startswith(b'I5_INDEX_READONLY_RESULT ')]
    require(len(lines) == 1, 'INDEX_READBACK_SHAPE')
    output = json.loads(lines[0])
    require(output.get('kind') == 'i5-index-readonly-result-v1' and output.get('selfChecks') == 5 and len(output['rows']) == 7, 'INDEX_READBACK_SHAPE')
    after = read('pod', pod['metadata']['name'])
    require(after['metadata']['uid'] == current['metadata']['uid'] and after['spec'] == current['spec'], 'INDEX_POD_CHANGED')
    output.update(buildId=build, sourceRevision=os.environ['SOURCE_REVISION'], observedAtUtc=__import__('datetime').datetime.now(__import__('datetime').timezone.utc).isoformat(), podUid=current['metadata']['uid'], imageId=states[0]['imageID'], dependencies=dependencies, scriptSha256=hashlib.sha256(script.encode()).hexdigest(), writesPerformed=False)
    raw = json.dumps(output, sort_keys=True, separators=(',', ':')).encode()
    fd = os.open(proof / 'index-readonly-binding.private.json', os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(raw)
    changes = [s for row in output['rows'] for s in row['steps'] if s['action'] != 'skip']
    print(json.dumps(dict(kind='i5-index-readonly-audit-v1', readbackPassed=True, authorities=4, collections=7, selfChecks=5, changesRequired=len(changes), indexDropsPlanned=sum(len(s['drop']) for s in changes), writesPerformed=False, bindingSha256=hashlib.sha256(raw).hexdigest())))


try:
    main()
except Exception as error:
    reasons = {'INDEX_SCRIPT_CHANGED', 'INDEX_DECLARATION_SCOPE', 'INDEX_POD_CHANGED', 'INDEX_DEPENDENCY_CHANGED', 'INDEX_READBACK_FAILED', 'INDEX_READBACK_SHAPE'}
    print(json.dumps(dict(kind='i5-index-readonly-audit-v1', readbackPassed=False, reason=str(error) if isinstance(error, ValueError) and str(error) in reasons else 'INDEX_AUDIT_UNAVAILABLE', writesPerformed=False)))
    sys.exit(1)
