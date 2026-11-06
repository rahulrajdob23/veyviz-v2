"""Synthetic-key source tests; no installed or live custody is asserted."""
import base64,datetime,hashlib,importlib.util,json,os,unittest,subprocess,shutil
from pathlib import Path
from cryptography.hazmat.primitives import hashes,serialization
from cryptography.hazmat.primitives.asymmetric import padding,rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
spec=importlib.util.spec_from_file_location('current_capture',Path(__file__).with_name('current-capture-material.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
raw=lambda v:json.dumps(v,sort_keys=True,separators=(',',':')).encode()
class CurrentCaptureTest(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.key=rsa.generate_private_key(public_exponent=65537,key_size=2048);cls.private=cls.key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption());cls.public=cls.key.public_key().public_bytes(serialization.Encoding.PEM,serialization.PublicFormat.SubjectPublicKeyInfo);cls.old=m.KEY_SHA;m.KEY_SHA=m.sha(cls.public)
 @classmethod
 def tearDownClass(cls):m.KEY_SHA=cls.old
 def fixture(self):
  build='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';run='i5-prerequisite-'+'a'*32;source={'revision':'b'*40,'tree':'c'*40};chart={'metadata':{'name':'fixture'}};chart_raw=json.dumps(chart,sort_keys=True).encode();gateway='sha256:aa4d3ed8660026c619a5170ac6b51541b1fbbaa812e86d491e647c14bc76a31a';history=raw([])
  values={'mongodb':{'backup':{'proofJob':{'enabled':False}}},'images':{'api-gateway':{'digest':gateway}}};release={'version':263,'name':'veyviz-staging','namespace':'veyviz-staging','info':{'status':'deployed'},'chart':chart}
  files={'history.before.json':history,'history.after.json':history,'values.before.json':raw(values),'manifest.before.yaml':b'fixture manifest','hooks.before.yaml':b'fixture hooks','workloads.before.json':raw({'items':[]}),'runtime.before.private.json':raw({'items':[]}),'stored-release.before.private.json':raw(release)}
  binding={'kind':'i5-current-prerequisite-final-capture-v1','producerBuildId':build,'runId':run,'source':source,'revision':263,'proofJobEnabled':False,'beforeAfterHistoryIdentical':True,'chartSha256':m.sha(chart_raw),'members':[{'name':n,'sha256':m.sha(v),'bytes':len(v)} for n,v in files.items()]};files['complete-capture-binding.json']=raw(binding)
  self.fixture_files=files
  rows=[];encoded=[]
  for name,value in files.items():
   row={'root':'/run/veyviz-private/'+('capture-final-proof-' if name=='complete-capture-binding.json' else 'capture-final-')+build,'relative':name,'sha256':m.sha(value),'bytes':len(value)};rows.append(row);encoded.append({**row,'base64':base64.b64encode(value).decode()})
  aad=raw({'kind':'canonical-cloud-runtime-sealed-originals-v1','buildId':build,'attempt':run});plain=raw({'buildId':build,'attempt':run,'files':encoded});secret=os.urandom(32);iv=os.urandom(12);encrypted=AESGCM(secret).encrypt(iv,plain,aad);enc=lambda b:base64.b64encode(b).decode()
  sealed={'kind':'canonical-cloud-runtime-sealed-originals-v1','algorithm':'RSA-OAEP-SHA256+AES-256-GCM','buildId':build,'attempt':run,'atUtc':'2026-11-06T12:00:01Z','publicKeySHA256':m.KEY_SHA,'iv':enc(iv),'tag':enc(encrypted[-16:]),'aad':enc(aad),'wrappedKey':enc(self.key.public_key().encrypt(secret,padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),algorithm=hashes.SHA256(),label=None))),'ciphertext':enc(encrypted[:-16]),'plaintextSHA256':m.sha(plain),'inventory':rows,'accepted':False};blob=raw(sealed);uri='gs://fixture/current/originals.sealed.json';descriptor={'capture':{'uri':uri,'generation':'123','sha256':m.sha(blob),'revision':263,'gatewayDigest':gateway,'chartSha256':m.sha(chart_raw)},'producer':{'id':build},'runId':run,'source':source};metadata={'generation':'123','storage_url':uri,'size':len(blob),'md5_hash':enc(hashlib.md5(blob).digest()),'creation_time':'2026-11-06T12:00:02Z'};provider={'id':build,'status':'SUCCESS','source':{'connectedRepository':{'revision':source['revision']}},'startTime':'2026-11-06T12:00:00Z','finishTime':'2026-11-06T12:01:00Z'};return blob,metadata,provider,descriptor
 def test_valid_capture_and_changed_generation_refusal(self):
  blob,metadata,provider,descriptor=self.fixture();out,chart=m.authenticate(blob,metadata,provider,descriptor,self.private,self.public);self.assertEqual(len(out),9);self.assertEqual(m.sha(chart),descriptor['capture']['chartSha256']);metadata['generation']='124'
  with self.assertRaisesRegex(ValueError,'I5_CURRENT_SEALED_OBJECT_CHANGED'):m.authenticate(blob,metadata,provider,descriptor,self.private,self.public)
 def test_valid_capture_then_old_producer_refused(self):
  blob,metadata,provider,descriptor=self.fixture();m.authenticate(blob,metadata,provider,descriptor,self.private,self.public);provider['id']='99999999-9999-4999-8999-999999999999'
  with self.assertRaisesRegex(ValueError,'I5_CURRENT_CAPTURE_PROVIDER_CHANGED'):m.authenticate(blob,metadata,provider,descriptor,self.private,self.public)
 def test_valid_capture_then_changed_revision_refused(self):
  blob,metadata,provider,descriptor=self.fixture();m.authenticate(blob,metadata,provider,descriptor,self.private,self.public);descriptor['capture']['revision']=264
  with self.assertRaisesRegex(ValueError,'I5_CURRENT_CAPTURE_BINDING_CHANGED'):m.authenticate(blob,metadata,provider,descriptor,self.private,self.public)
 def test_authenticated_plaintext_is_opt_in(self):
  blob,metadata,provider,descriptor=self.fixture();out,chart,plain=m.authenticate(blob,metadata,provider,descriptor,self.private,self.public,include_plaintext=True);self.assertEqual(m.sha(plain),json.loads(blob)['plaintextSHA256']);self.assertEqual(len(out),9);self.assertEqual(len(m.authenticate(blob,metadata,provider,descriptor,self.private,self.public)),2)
 def test_valid_capture_then_foreign_private_key_refused(self):
  blob,metadata,provider,descriptor=self.fixture();m.authenticate(blob,metadata,provider,descriptor,self.private,self.public);other=rsa.generate_private_key(public_exponent=65537,key_size=2048).private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption())
  with self.assertRaisesRegex(ValueError,'I5_CURRENT_PRIVATE_KEY_OWNER_CHANGED'):m.authenticate(blob,metadata,provider,descriptor,other,self.public)
 def test_real_current_sealer_loader_and_tamper(self):
  _,_,provider,descriptor=self.fixture();build=descriptor['producer']['id'];run=descriptor['runId'];capture=Path('/run/veyviz-private/capture-final-'+build);proof=Path('/run/veyviz-private/capture-final-proof-'+build)
  self.assertFalse(capture.exists());self.assertFalse(proof.exists());capture.mkdir(mode=0o700);proof.mkdir(mode=0o700)
  try:
   for name,value in self.fixture_files.items():
    (proof if name=='complete-capture-binding.json' else capture).joinpath(name).write_bytes(value)
   pub=capture.parent/('test-public-'+build+'.pem');self.assertFalse(pub.exists());pub.write_bytes(self.public)
   try:
    module=Path(__file__).resolve().parents[1]/'cloud-runtime'/'seal-runtime-originals.mjs'
    script="import fs from 'node:fs';import {sealCurrentPrerequisiteOriginals as seal} from "+json.dumps(module.as_uri())+";const x=JSON.parse(fs.readFileSync(0,'utf8'));x.publicKey=fs.readFileSync(x.publicKey,'utf8');process.stdout.write(JSON.stringify(seal(x)));"
    request={'roots':[str(capture),str(proof)],'publicKey':str(pub),'buildId':build,'runId':run}
    blob=subprocess.check_output(['node','--input-type=module','-e',script],input=json.dumps(request).encode());sealed=json.loads(blob);now=datetime.datetime.now(datetime.timezone.utc);provider['startTime']=(now-datetime.timedelta(minutes=1)).isoformat();provider['finishTime']=(now+datetime.timedelta(minutes=1)).isoformat();metadata={'generation':descriptor['capture']['generation'],'storage_url':descriptor['capture']['uri'],'size':len(blob),'md5_hash':base64.b64encode(hashlib.md5(blob).digest()).decode(),'creation_time':now.isoformat()};descriptor['capture']['sha256']=m.sha(blob)
    def accept(raw=blob):return m.authenticate(raw,metadata,provider,descriptor,self.private,self.public)
    self.assertEqual(len(accept()[0]),9)
    for key,value in [('roots',[str(capture),str(capture)]),('runId','i5-prerequisite-INVALID'),('buildId','not-a-uuid')]:
     self.assertEqual(len(accept()[0]),9);invalid=dict(request);invalid[key]=value
     refused=subprocess.run(['node','--input-type=module','-e',script],input=json.dumps(invalid).encode(),stdout=subprocess.PIPE,stderr=subprocess.PIPE);self.assertNotEqual(refused.returncode,0)
    for mutation in ('root','run','build','cipher'):

     self.assertEqual(len(accept()[0]),9);bad=json.loads(blob)
     if mutation=='root':bad['inventory'][0]['root']='/run/veyviz-private/capture-'+build
     elif mutation=='run':bad['attempt']='i5-prerequisite-'+'b'*32
     elif mutation=='build':bad['buildId']='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
     else:
      v=bytearray(base64.b64decode(bad['ciphertext']));v[0]^=1;bad['ciphertext']=base64.b64encode(v).decode()
     data=json.dumps(bad,separators=(',',':')).encode();previous=(metadata['size'],metadata['md5_hash'],descriptor['capture']['sha256']);metadata.update(size=len(data),md5_hash=base64.b64encode(hashlib.md5(data).digest()).decode());descriptor['capture']['sha256']=m.sha(data)
     with self.assertRaises(Exception):accept(data)
     metadata['size'],metadata['md5_hash'],descriptor['capture']['sha256']=previous
   finally:pub.unlink(missing_ok=True)
  finally:shutil.rmtree(capture);shutil.rmtree(proof)
if __name__=='__main__':unittest.main()
