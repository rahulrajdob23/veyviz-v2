#!/usr/bin/env python3
"""Offline private central archive stage; not an admission or a Cloud submission."""
import argparse,gzip,hashlib,importlib.util,io,json,os,pathlib,re,subprocess,tarfile

def digest(raw):return hashlib.sha256(raw).hexdigest()
def fail(code):raise ValueError(code)
def git_identity_members(repo,revision,tree):
 """Use the admission owner's one canonical detached Git metadata derivation."""
 path=pathlib.Path(__file__).with_name('central-connected-admission.py')
 if path.is_symlink() or not path.is_file() or path.read_bytes()!=subprocess.check_output(['git','-C',str(repo),'show',revision+':tools/deploy/central-connected-admission.py']):fail('CENTRAL_ADMISSION_GIT_BYTES_CHANGED')
 spec=importlib.util.spec_from_file_location('central_preparation_admission',path)
 if spec is None or spec.loader is None:fail('CENTRAL_ADMISSION_MODULE_REQUIRED')
 module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
 result=module.runtime_git_metadata(repo,revision,tree,lambda args:subprocess.check_output(args))
 return {name:(raw,0o644) for name,raw in result.items()}
def main():
 parser=argparse.ArgumentParser();parser.add_argument('--spec',required=True);parser.add_argument('--output',required=True);args=parser.parse_args()
 spec=json.loads(pathlib.Path(args.spec).read_bytes());required={'revision','tree','repository','members'}
 if type(spec) is not dict or set(spec)!=required or not re.fullmatch('[a-f0-9]{40}',spec['revision']) or not re.fullmatch('[a-f0-9]{40}',spec['tree']):fail('CENTRAL_ARCHIVE_SPEC_REFUSED')
 repo=pathlib.Path(spec['repository']).resolve(strict=True)
 if subprocess.check_output(['git','-C',str(repo),'rev-parse',spec['revision']+'^{tree}'],text=True).strip()!=spec['tree']:fail('CENTRAL_ARCHIVE_TREE_CHANGED')
 if type(spec['members']) is not list or not spec['members']:fail('CENTRAL_ARCHIVE_MEMBERS_REQUIRED')
 members={}
 for item in spec['members']:
  if type(item) is not dict or set(item)!={'name','kind','path','sha256'} or item['kind'] not in ('git','file') or not re.fullmatch('[a-f0-9]{64}',item['sha256']):fail('CENTRAL_ARCHIVE_MEMBER_REFUSED')
  name=item['name']
  if not isinstance(name,str) or not re.fullmatch('[A-Za-z0-9._/-]+',name) or name.startswith('/') or any(x in ('','.','..') for x in name.split('/')) or name in members or name=='.git' or name.startswith('.git/') or name in ('source-manifest.json','request.json','admission.json'):fail('CENTRAL_ARCHIVE_MEMBER_PATH_REFUSED')
  if item['kind']=='git':
   if name!=item['path']:fail('CENTRAL_ARCHIVE_GIT_PATH_CHANGED')
   raw=subprocess.check_output(['git','-C',str(repo),'show',spec['revision']+':'+name]);line=subprocess.check_output(['git','-C',str(repo),'ls-tree',spec['revision'],'--',name],text=True).strip();mode=line.split(' ',1)[0]
   if mode not in ('100644','100755'):fail('CENTRAL_ARCHIVE_GIT_MODE_REFUSED')
   mode=0o755 if mode=='100755' else 0o644
  else:
   path=pathlib.Path(item['path']);st=path.lstat()
   if path.is_symlink() or not path.is_file() or st.st_size>64<<20:fail('CENTRAL_ARCHIVE_INPUT_REFUSED')
   raw=path.read_bytes();mode=0o600
  if len(raw)>64<<20 or digest(raw)!=item['sha256']:fail('CENTRAL_ARCHIVE_MEMBER_HASH_CHANGED')
  members[name]=(raw,mode)
 for name,value in git_identity_members(repo,spec['revision'],spec['tree']).items():
  if name in members:fail('CENTRAL_GIT_METADATA_COLLISION')
  members[name]=value
 if sum(len(v[0]) for v in members.values())>512<<20:fail('CENTRAL_ARCHIVE_TOO_LARGE')
 output=pathlib.Path(args.output);output.mkdir(parents=True,exist_ok=False,mode=0o700);os.chmod(output,0o700);archive=output/'central-source.tar.gz';inventory=output/'central-source-inventory.json';source=output/'source';source.mkdir(mode=0o700)
 for name,(raw,mode) in sorted(members.items()):
  target=source.joinpath(*name.split('/'));target.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
  fd=os.open(target,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
  with os.fdopen(fd,'wb') as stream:stream.write(raw)
  os.chmod(target,mode if name.startswith('.git/') else 0o700 if mode==0o755 else 0o600)
 fd=os.open(archive,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
 with os.fdopen(fd,'wb') as target:
  with gzip.GzipFile(filename='',mode='wb',fileobj=target,mtime=0) as compressed:
   with tarfile.open(fileobj=compressed,mode='w',format=tarfile.PAX_FORMAT) as tf:
    for name,(raw,mode) in sorted(members.items()):
     info=tarfile.TarInfo(name);info.size=len(raw);info.mode=mode;info.uid=info.gid=0;info.uname=info.gname='';info.mtime=0;tf.addfile(info,io.BytesIO(raw))
 result={'kind':'central-private-archive-preparation-v1','revision':spec['revision'],'tree':spec['tree'],'archiveSha256':digest(archive.read_bytes()),'members':[{'path':n,'sha256':digest(v[0]),'bytes':len(v[0])} for n,v in sorted(members.items())],'readyForSubmission':False,'officialStorageGeneration':None,'runtimeAcceptance':False}
 fd=os.open(inventory,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
 with os.fdopen(fd,'w',encoding='utf8',newline='\n') as stream:json.dump(result,stream,indent=2);stream.write('\n')
 os.chmod(archive,0o600);os.chmod(inventory,0o600)
if __name__=='__main__':main()
