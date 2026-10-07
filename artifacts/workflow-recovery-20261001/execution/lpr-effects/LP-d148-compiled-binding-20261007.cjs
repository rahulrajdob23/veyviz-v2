'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),Module=require('node:module');
const root=path.resolve(__dirname,'../../../..'),extracted='C:/secure/acceptance-lpr-7320aeb8-compiled-20261007-extract01',sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const refs={extraction:{path:extracted+'/extraction-receipt.json',sha256:'c291ad1feb00fbb4addc66ddaa651b3c8dcf9810e8297ecbd9d809135103f6f6'},security:{path:root+'/artifacts/workflow-recovery-20261001/execution/baseline/full38-admission-after-history-fix-20261007-lpr-d148-native-security-component01.json',sha256:'f974dcd6da03aa4355944c9c6f91441fc6a38875e35935d8bebd910789503ec9'}};
function checked(ref){assert.equal(sha(fs.readFileSync(ref.path)),ref.sha256);return JSON.parse(fs.readFileSync(ref.path));}
const extraction=checked(refs.extraction),security=checked(refs.security),manifest=new Map(extraction.files.map(row=>[path.resolve(extracted,row.path),row])),consumed=new Set();
assert(extraction.completed&&extraction.containerRemoved&&extraction.containerStarts===0);assert.equal(extraction.imageRef,security.imageRef);assert(security.nativeImportedSelectionSecurityPassed&&security.exact14NativeStepsPassed&&security.scanner.database.valid);assert.equal(security.activeCritical,0);
for(const[file,row]of manifest){assert.equal(fs.statSync(file).size,row.bytes);assert.equal(sha(fs.readFileSync(file)),row.sha256);}
for(const row of security.threeNativeGenerationContentBindings){assert.equal(sha(fs.readFileSync(row.contentPath)),row.sha256);const meta=JSON.parse(fs.readFileSync(row.metadataPath));assert.equal(String(meta.generation),row.generation);assert.equal(meta.md5_hash,row.md5);}
const originalResolve=Module._resolveFilename,hostRequire=Module.createRequire(path.join(root,'package.json'));
const sourcePins={};function collectSource(directory){for(const row of fs.readdirSync(directory,{withFileTypes:true})){const file=path.join(directory,row.name);if(row.isDirectory())collectSource(file);else if(/\.(ts|json)$/.test(file))sourcePins[path.relative(root,file).replaceAll('\\','/')]=sha(fs.readFileSync(file));}}for(const folder of ['services/lpr/src','libs/shared/src','libs/contracts/src'])collectSource(path.join(root,folder));for(const file of ['services/lpr/package.json','services/lpr/tsconfig.json','libs/shared/package.json','libs/contracts/package.json'])sourcePins[file]=sha(fs.readFileSync(path.join(root,file)));
function nativePath(file){const target=path.resolve(file);assert(manifest.has(target),'only extracted manifest native files:'+target);assert.equal(sha(fs.readFileSync(target)),manifest.get(target).sha256);consumed.add(target);return target;}
Module._resolveFilename=function(request,parent,isMain,options){
 if(typeof request==='string'){
  for(const key of ['shared','contracts'])if(request==='@veyviz/'+key||request.startsWith('@veyviz/'+key+'/')){const rest=request==='@veyviz/'+key?'index':request.slice(('@veyviz/'+key+'/').length).replace(/^dist\//,'');return nativePath(path.join(extracted,key,rest.endsWith('.js')?rest:rest+'.js'));}
  const candidate=path.isAbsolute(request)?request:null,physical=path.join(root,'services/lpr/dist')+path.sep;
  if(candidate&&path.resolve(candidate).startsWith(physical)){const relative=path.relative(physical,candidate);return nativePath(path.join(extracted,'lpr',relative.endsWith('.js')?relative:relative+'.js'));}
  if(parent?.filename?.startsWith(path.resolve(extracted)+path.sep)){
   if(request.startsWith('.'))return nativePath(Reflect.apply(originalResolve,this,arguments));
   if(!path.isAbsolute(request)&&!Module.isBuiltin(request))return hostRequire.resolve(request);
  }
 }
 const resolved=Reflect.apply(originalResolve,this,arguments);if(manifest.has(resolved))nativePath(resolved);return resolved;
};
function proof(){const nativeConsumedBytePins=Object.fromEntries([...consumed].sort().map(file=>[file,manifest.get(file).sha256]));for(const[file,pin]of Object.entries(nativeConsumedBytePins))assert.equal(sha(fs.readFileSync(file)),pin);for(const[file,pin]of Object.entries(sourcePins))assert.equal(sha(fs.readFileSync(path.join(root,file))),pin);const hostDependencyPins=Object.fromEntries(Object.keys(require.cache).filter(file=>file.includes(path.sep+'node_modules'+path.sep)&&!file.includes(path.sep+'@veyviz'+path.sep)).sort().map(file=>[file,sha(fs.readFileSync(file))]));return{nativeConsumedBytePins,sourcePins,hostDependencyPins,security:refs.security,extraction:refs.extraction,imageRef:extraction.imageRef,sourceCommit:security.sourceCommit,limitation:'Native image first-party bytes executed with Windows host Node and third-party dependencies; not whole-container execution',node:process.version,platform:process.platform};}
module.exports={root,extracted,refs,sha,proof};
