"""Package exact pinned Git source and explicit overlays; never executes product code locally."""
from pathlib import Path,PurePosixPath
import hashlib,json,subprocess
root=Path.cwd()
controls=root/'docs/operations/reports-acceptance-20261020/controls'
manifest=json.loads((controls/'event-remaining.closure.json').read_text())
destination=root/'artifacts/reports-acceptance-20261020/root/remaining/event-cloud-source'
destination.mkdir(parents=True,exist_ok=True)
revision=manifest['sourceRevision'];files=manifest['files']
git_paths=set(subprocess.check_output(['git','ls-tree','-r','--name-only',revision],text=True).splitlines())
tracked=[p for p in files if p in git_paths]
process=subprocess.Popen(['git','cat-file','--batch'],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
overlay_paths=set(manifest.get('rootOwnedExplicitOverlays',[]))|set(manifest.get('ownedNewTestOverlays',[]))
if not overlay_paths:
    overlay_paths={p for p in files if p not in git_paths}
for name,expected in files.items():
    path=PurePosixPath(name);assert not path.is_absolute() and '..' not in path.parts
    local=root/name
    # A current file is admissible only when its bytes match the pinned manifest.
    current=local.read_bytes() if local.exists() else None
    if current is not None and hashlib.sha256(current).hexdigest()==expected['sha256']:
        data=current
    else:
        assert name in git_paths,'PINNED_SOURCE_MISSING: '+name
        process.stdin.write((revision+':'+name+'\n').encode());process.stdin.flush()
        header=process.stdout.readline().decode().strip().split();assert len(header)==3 and header[1]=='blob',name
        data=process.stdout.read(int(header[2]));assert process.stdout.read(1)==b'\n'
    assert len(data)==expected['sizeBytes'] and hashlib.sha256(data).hexdigest()==expected['sha256'],name
    target=destination/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
process.stdin.close();assert process.wait(timeout=15)==0
for name in ['event-remaining.cloudbuild.json','event-remaining.closure.json']:
    target=destination/'docs/operations/reports-acceptance-20261020/controls'/name
    target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes((controls/name).read_bytes())
(destination/'.gcloudignore').write_text('.git\nnode_modules\n')
print(json.dumps({'sourceRevision':revision,'verifiedFiles':len(files),'source':str(destination),'productExecution':False}))
