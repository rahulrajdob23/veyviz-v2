import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
export function sealOriginals({roots,publicKey,buildId,attempt}) {
  assert(/^[a-f0-9-]{36}$/.test(buildId)&&/^stg133-20261010-[a-f0-9-]{36}$/.test(attempt),'Exact runtime/build identity required');
  return sealCore({roots,publicKey,buildId,attempt});
}
export function sealCurrentPrerequisiteOriginals({roots,publicKey,buildId,runId}) {
  assert(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(buildId)&&/^i5-prerequisite-[a-f0-9]{32}$/.test(runId),'Exact current producer identity required');
  const capture='/run/veyviz-private/capture-final-'+buildId,proof='/run/veyviz-private/capture-final-proof-'+buildId;
  assert.deepEqual(roots,[capture,proof],'Exact current capture roots required');
  const sealed=sealCore({roots,publicKey,buildId,attempt:runId});
  const members=['history.before.json','history.after.json','values.before.json','manifest.before.yaml','hooks.before.yaml','workloads.before.json','runtime.before.private.json','stored-release.before.private.json','complete-capture-binding.json'];
  assert.equal(sealed.inventory.length,members.length,'Exact current capture members required');
  assert.deepEqual(sealed.inventory.map(x=>x.relative).sort(),members.sort(),'Exact current capture members required');
  for(const row of sealed.inventory)assert.equal(row.root,row.relative==='complete-capture-binding.json'?proof:capture,'Current capture member root changed');
  return sealed;
}
function sealCore({roots,publicKey,buildId,attempt}) {
  assert(Array.isArray(roots)&&roots.length>0&&roots.length<=4,'Explicit evidence roots required');
  const key=crypto.randomBytes(32),iv=crypto.randomBytes(12),files=[];let total=0;
  const walk=(directory,root)=>{
    const stat=fs.lstatSync(directory);assert(stat.isDirectory()&&!stat.isSymbolicLink(),'Evidence directory cannot be linked');
    for(const entry of fs.readdirSync(directory,{withFileTypes:true})) {
      const absolute=path.join(directory,entry.name),relative=path.relative(root,absolute);
      assert(!entry.isSymbolicLink(),'Evidence cannot contain symbolic links');
      if(entry.isDirectory()){walk(absolute,root);continue;}
      assert(entry.isFile(),'Unexpected evidence filesystem object');
      if(entry.name==='runtime.private.json'||/\.(value|token|pem|key)$/.test(entry.name)||/credential|access-token|refresh-token/i.test(entry.name))continue;
      const bytes=fs.readFileSync(absolute);total+=bytes.length;
      assert(files.length<1024&&total<=128*1024*1024,'Original evidence retention exceeds bounded scope');
      assert(!bytes.includes(Buffer.from('-----BEGIN PRIVATE KEY-----'))&&!bytes.includes(Buffer.from('-----BEGIN RSA PRIVATE KEY-----')),'Private keys must never enter evidence retention');
      if(entry.name.endsWith('.json')) {
        const data=JSON.parse(bytes);
        const deny=value=>{if(value&&typeof value==='object')for(const [name,child]of Object.entries(value)){assert(!['private_key','private_key_id','runtimeSecretValueOverrides'].includes(name),'Private credentials/config must never enter evidence retention');deny(child);}};
        deny(data);
      }
      files.push({root,relative,sha256:hash(bytes),bytes:bytes.length,base64:bytes.toString('base64')});
    }
  };
  for(const root of roots) {
    assert(typeof root==='string'&&(root.startsWith('/run/veyviz-private/capture-')||root.startsWith('/run/veyviz-private/issued-')||root.startsWith('/run/veyviz-private/controller-')||/^\/workspace\/artifacts\/deploy\/veyviz-staging-greenfield\/[^/]+\/unsigned-iterations\/stg133-20261010-[a-f0-9-]{36}$/.test(root))&&!root.includes('..'),'Explicit runtime evidence root refused');
    if(fs.existsSync(root))walk(root,root);
  }
  const plaintext=Buffer.from(JSON.stringify({buildId,attempt,files})),aad=Buffer.from(JSON.stringify({kind:'canonical-cloud-runtime-sealed-originals-v1',buildId,attempt}));
  const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(aad);
  const ciphertext=Buffer.concat([cipher.update(plaintext),cipher.final()]);
  const wrappedKey=crypto.publicEncrypt({key:publicKey,padding:crypto.constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},key);key.fill(0);
  return {kind:'canonical-cloud-runtime-sealed-originals-v1',algorithm:'RSA-OAEP-SHA256+AES-256-GCM',buildId,attempt,atUtc:new Date().toISOString(),publicKeySHA256:hash(Buffer.from(publicKey)),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),aad:aad.toString('base64'),wrappedKey:wrappedKey.toString('base64'),ciphertext:ciphertext.toString('base64'),plaintextSHA256:hash(plaintext),inventory:files.map(({root,relative,sha256,bytes})=>({root,relative,sha256,bytes})),accepted:false};
}
if(path.resolve(process.argv[1]??'')===fileURLToPath(import.meta.url)) {
  try{
    assert(process.argv.length===4,'Exact input and output arguments required');
    const input=JSON.parse(fs.readFileSync(process.argv[2],'utf8')),publicKey=fs.readFileSync(input.publicKey.path,'utf8');
    assert(hash(Buffer.from(publicKey))===input.publicKey.sha256,'Retention public key changed');
    const sealed=sealOriginals({...input,publicKey});fs.writeFileSync(process.argv[3],JSON.stringify(sealed)+'\n',{flag:'wx',mode:0o600});
    console.log(JSON.stringify({kind:sealed.kind,sha256:hash(fs.readFileSync(process.argv[3])),files:sealed.inventory.length,accepted:false}));
  }catch{console.error('CLOUD_RUNTIME_ORIGINAL_RETENTION_REFUSED');process.exitCode=1;}
}
