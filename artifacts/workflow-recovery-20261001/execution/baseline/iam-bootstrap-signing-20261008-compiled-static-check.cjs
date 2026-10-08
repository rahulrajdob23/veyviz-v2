'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),crypto=require('crypto'),ts=require('typescript');
const prefix=path.join(__dirname,'iam-bootstrap-signing-20261008-compiled-');
const read=p=>JSON.parse(fs.readFileSync(p)),sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const extraction=read(prefix+'extraction.actual.json'),copied=read(prefix+'copied-files.actual.json');
assert.equal(extraction.imageRef,'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/iam-service@sha256:1fa2ad3d9a8793644aa431a7624ae962cd140487cec8b023310fcee9eaaac644');
for(const k of ['neverStarted','containerRemoved','originalContainersPreserved','metroSessionPreserved'])assert.equal(extraction[k],true,k);
assert.equal(extraction.contextsStarted,0);assert.equal(extraction.databaseWrites,0);assert.equal(extraction.volumesRemoved,0);assert.equal(extraction.imagesRemoved,0);
assert.equal(sha(prefix+'copied-files.actual.json'),extraction.copiedFileReceiptSHA256);assert.equal(copied.imageRef,extraction.imageRef);assert.equal(copied.nativePid,0);assert.equal(copied.filesCopied,5);
const sources={};
for(const [file,hash] of Object.entries(copied.compiledSHA256)){const absolute=path.join(prefix+'extract',file);assert.equal(sha(absolute),hash);if(file.endsWith('.js')){const source=ts.createSourceFile(file,fs.readFileSync(absolute,'utf8'),ts.ScriptTarget.ES2021,true,ts.ScriptKind.JS);assert.equal(source.parseDiagnostics.length,0,file+' native JS parse');sources[file]=source;}}
function nodes(root,predicate){const matches=[];function walk(n){if(predicate(n))matches.push(n);ts.forEachChild(n,walk);}walk(root);return matches;}
function property(object,name){assert(ts.isObjectLiteralExpression(object));return object.properties.find(p=>ts.isPropertyAssignment(p)&&p.name.getText().replace(/^['"]|['"]$/g,'')===name)?.initializer;}
function imported(root,suffix){return nodes(root,n=>ts.isVariableDeclaration(n)&&n.initializer&&ts.isCallExpression(n.initializer)&&n.initializer.expression.getText()==='require'&&ts.isStringLiteral(n.initializer.arguments[0])&&n.initializer.arguments[0].text.endsWith(suffix)).map(n=>n.name.getText());}
function propertyValue(node,alias,name){return ts.isPropertyAccessExpression(node)&&node.expression.getText()===alias&&node.name.text===name;}
const moduleSource=sources['dist/operator-realm-bootstrap.module.js'];
const moduleAlias=imported(moduleSource,'/topology-camera-references.client');assert.equal(moduleAlias.length,1);
const metadata=nodes(moduleSource,n=>ts.isCallExpression(n)&&n.arguments[0]&&ts.isObjectLiteralExpression(n.arguments[0])&&property(n.arguments[0],'providers'));
assert.equal(metadata.length,1);const providers=property(metadata[0].arguments[0],'providers');assert(ts.isArrayLiteralExpression(providers));
assert.equal(providers.elements.filter(n=>propertyValue(n,moduleAlias[0],'TopologyCameraReferencesClient')).length,1,'compiled module registers exact imported existing provider');
const service=sources['dist/domain/iam.service.js'],serviceAlias=imported(service,'/topology-camera-references.client');assert.equal(serviceAlias.length,1);
const decorate=nodes(service,n=>ts.isCallExpression(n)&&n.expression.getText()==='__decorate'&&n.arguments[1]?.getText()==='IamService');assert.equal(decorate.length,1);
const params=nodes(decorate[0].arguments[0],n=>ts.isCallExpression(n)&&n.expression.getText()==='__metadata'&&n.arguments[0]?.text==='design:paramtypes');assert.equal(params.length,1);const types=params[0].arguments[1];assert(ts.isArrayLiteralExpression(types));
const slots=types.elements.map((n,i)=>propertyValue(n,serviceAlias[0],'TopologyCameraReferencesClient')?i:-1).filter(i=>i>=0);assert.deepEqual(slots,[7]);
const optional=nodes(decorate[0].arguments[0],n=>ts.isCallExpression(n)&&n.expression.getText()==='__param'&&n.arguments[0]?.getText()==='7'&&nodes(n.arguments[1],x=>ts.isPropertyAccessExpression(x)&&x.name.text==='Optional').length>0);assert.equal(optional.length,0,'mandatory native topology injection preserved');
const main=sources['dist/tenant-client-reconcile.main.js'];
const contexts=nodes(main,n=>ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==='createApplicationContext');assert.equal(contexts.length,1);
assert.equal(property(contexts[0].arguments[1],'abortOnError').kind,ts.SyntaxKind.FalseKeyword);
const declaration=nodes(main,n=>ts.isVariableDeclaration(n)&&n.initializer&&nodes(n.initializer,x=>x===contexts[0]).length===1);assert.equal(declaration.length,1);const contextName=declaration[0].name.getText();
const cleanup=nodes(main,n=>ts.isTryStatement(n)&&n.finallyBlock&&nodes(n.finallyBlock,x=>ts.isCallExpression(x)&&ts.isPropertyAccessExpression(x.expression)&&x.expression.expression.getText()===contextName&&x.expression.name.text==='close').length>0);assert.equal(cleanup.length,1,'actual finally context cleanup retained');
assert(nodes(main,n=>ts.isBinaryExpression(n)&&n.left.getText()==='process.exitCode'&&n.right.getText()==='1').length>0,'existing failure exit code retained');
const topology=sources['dist/clients/topology-camera-references.client.js'];assert(nodes(topology,n=>ts.isClassDeclaration(n)&&n.name?.text==='TopologyCameraReferencesClient').length>0);
assert.equal(read(path.join(prefix+'extract','package.json')).name,'@veyviz/iam');
const result={checkedAt:new Date().toISOString(),kind:'actual-exact-image-compiled-IAM-bootstrap-static-proof',valid:true,imageRef:extraction.imageRef,extraction:{path:prefix+'extraction.actual.json',sha256:sha(prefix+'extraction.actual.json')},copiedFiles:{path:prefix+'copied-files.actual.json',sha256:sha(prefix+'copied-files.actual.json')},compiledSHA256:copied.compiledSHA256,checks:{registeredExistingNativeTopologyProvider:true,mandatoryConstructorMetadataTopologySlot:7,optionalDecoratorAbsent:true,abortOnErrorFalse:true,finallyContextCleanupRetained:true,failureExitCodeRetained:true,compiledClientClassPresent:true},compiledJSParsedAsDataOnly:true,compiledJSRequiredOrImported:false,contextsStarted:0,maintenanceExecuted:false,databaseWrites:0,runtimeAcceptance:false,limits:['Actual signed image bytes/static metadata are qualified; real DI module initialization/dependency health/client reconciliation/native authentication remain separate gates.']};
const out=prefix+'static-proof.actual.json';fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({valid:true,imageRef:result.imageRef,proof:out,sha256:sha(out),contextsStarted:0,runtimeAcceptance:false}));
