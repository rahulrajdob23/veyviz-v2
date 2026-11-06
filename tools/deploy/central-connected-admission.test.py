"""Cloud-only tamper checks for the central release admission boundary."""
import hashlib
import importlib.util
import io
from pathlib import Path
import tarfile
import tempfile
import subprocess
import json
import sys
import unittest

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('central_admission',HERE/'central-connected-admission.py')
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

def archive(items):
    out=io.BytesIO()
    with tarfile.open(fileobj=out,mode='w:gz') as tf:
        for name,data,kind in items:
            info=tarfile.TarInfo(name)
            if kind=='file':info.size=len(data);tf.addfile(info,io.BytesIO(data))
            else:info.type=tarfile.SYMTYPE;info.linkname='outside';tf.addfile(info)
    return out.getvalue()

def member(name,data):return {name:{'path':name,'sha256':hashlib.sha256(data).hexdigest(),'bytes':len(data)}}

class CentralAdmissionTest(unittest.TestCase):
    def test_bridge_requires_explicit_matching_central_mode(self):
        bridge_spec=importlib.util.spec_from_file_location('central_bridge',HERE/'mobile-csa-bridge-control.py')
        bridge=importlib.util.module_from_spec(bridge_spec);bridge_spec.loader.exec_module(bridge)
        with self.assertRaises(Exception):bridge.validate({'centralConnectedOnly':False},{'kind':'central-connected-cloud-submission-v1'},HERE,None)
        with self.assertRaises(Exception):bridge.validate({'centralConnectedOnly':True},{'kind':'unrelated'},HERE,None)
    def test_bridge_refuses_modified_helper_before_import(self):
        bridge_spec=importlib.util.spec_from_file_location('central_bridge_preimport',HERE/'mobile-csa-bridge-control.py')
        bridge=importlib.util.module_from_spec(bridge_spec);bridge_spec.loader.exec_module(bridge)
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);helper=root/'tools/deploy/central-connected-admission.py';helper.parent.mkdir(parents=True);marker=root/'executed';helper.write_text("open("+repr(str(marker))+",'w').write('bad')")
            revision='a'*40
            def run(args):return (revision+'\n').encode() if 'rev-parse' in args else b'trusted helper bytes'
            with self.assertRaises(Exception):bridge.validate({'centralConnectedOnly':True,'sourceRevision':revision},{'kind':'central-connected-cloud-submission-v1'},root,None,run)
            self.assertFalse(marker.exists())
    def test_exact_archive_member(self):
        body=b'control';module.verify_archive(archive([('tools/a',body,'file')]),member('tools/a',body))
        repo=HERE.parent.parent
        run=lambda args:subprocess.check_output(args)
        revision=run(['git','-C',str(repo),'rev-parse','HEAD^{commit}']).decode().strip()
        tree=run(['git','-C',str(repo),'rev-parse','HEAD^{tree}']).decode().strip()
        expected=module.runtime_git_metadata(repo,revision,tree,run)
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);output=root/'prepared';name='tools/deploy/central-connected-profile.cjs'
            raw=run(['git','-C',str(repo),'show',revision+':'+name])
            request={'revision':revision,'tree':tree,'repository':str(repo),
                     'members':[{'name':name,'kind':'git','path':name,'sha256':module.sha(raw)}]}
            spec=root/'spec.json';spec.write_text(json.dumps(request))
            result=subprocess.run([sys.executable,str(HERE/'central-connected-prepare.py'),'--spec',str(spec),'--output',str(output)],capture_output=True)
            self.assertEqual(result.returncode,0,result.stderr.decode())
            inventory=json.loads((output/'central-source-inventory.json').read_bytes())
            self.assertFalse(inventory['readyForSubmission']);self.assertIsNone(inventory['officialStorageGeneration'])
            members={row['path']:row for row in inventory['members']};directory=output/'source'
            archive_raw=(output/'central-source.tar.gz').read_bytes()
            self.assertEqual(module.sha(archive_raw),inventory['archiveSha256'])
            module.verify_archive(archive_raw,members)
            module.verify_runtime_git(members,directory,repo,revision,tree,run)
            self.assertEqual(run(['git','-C',str(directory),'rev-parse','--verify','HEAD^{commit}']).decode().strip(),revision)
            self.assertEqual(run(['git','-C',str(directory),'rev-parse','--verify','HEAD^{tree}']).decode().strip(),tree)
            # Coherently rehashing operator configuration still cannot replace the admitted metadata.
            changed=expected['.git/config']+b'[core]\n\thooksPath = /foreign\n'
            (directory/'.git/config').write_bytes(changed);members.update(member('.git/config',changed))
            with self.assertRaisesRegex(ValueError,'^CENTRAL_RUNTIME_GIT_CHANGED$'):
                module.verify_runtime_git(members,directory,repo,revision,tree,run)
    def test_rejects_changed_missing_extra_duplicate_traversal_and_symlink(self):
        body=b'control';members=member('tools/a',body)
        cases=[archive([('tools/a',b'changed','file')]),archive([]),archive([('tools/a',body,'file'),('extra',b'x','file')]),archive([('tools/a',body,'file'),('tools/a',body,'file')]),archive([('../tools/a',body,'file')]),archive([('tools/a',b'','link')])]
        for raw in cases:
            with self.subTest(raw=hashlib.sha256(raw).hexdigest()),self.assertRaises(ValueError):module.verify_archive(raw,members)
    def test_runner_recipe_has_exact_template_and_closed_fields(self):
        commit='a'*40;step={'id':'verify','name':'node@sha256:'+'b'*64,'args':['$EXECUTOR_SOURCE']};role={'sourceRevision':'$EXECUTOR_SOURCE','region':'global','stepIds':['verify'],'steps':[step]};actual={'id':'verify','name':step['name'],'args':[commit],'status':'SUCCESS'}
        self.assertEqual(module.verify_recipe('qualification',role,[actual],commit,'global',commit,commit),module.sha(module.canonical([{k:v for k,v in actual.items() if k!='status'}])))
        for changed in [dict(actual,allowFailure=True),dict(actual,args=['other'])]:
            with self.assertRaises(ValueError):module.verify_recipe('qualification',role,[changed],commit,'global',commit,commit)
        self.assertEqual(module.resolve_template('prefix-$EXECUTOR_SOURCE',commit,commit),'prefix-'+commit)
        with self.assertRaises(ValueError):module.resolve_template('$APPLICATION_SOURCE',commit,commit)

if __name__=='__main__':unittest.main()
