'use strict';
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{spawn}=require('node:child_process');
const root=process.cwd(),dir=__dirname,web=path.join(root,'apps/web');
const r=require('node:module').createRequire(path.join(web,'package.json'));
const pins=JSON.parse(fs.readFileSync(path.join(dir,'DA05-media-mapped-authority-after-Web-pins.json')));
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const verify=()=>{assert.equal(fs.readFileSync(path.join(web,'.next/BUILD_ID'),'utf8').trim(),pins.buildId);for(const x of pins.records)assert.equal(hash(x.path),x.sha256);};
(async()=>{
 verify();const socket=net.createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
 const base='http://127.0.0.1:'+port,stamp=new Date().toISOString().replaceAll(':','-'),out=path.join(dir,'DA05-media-mapped-authority-after-focused-regression-'+stamp);fs.mkdirSync(out);
 const env={...process.env,NODE_ENV:'production',E2E_AUTH_MODE:'local',E2E_DEFAULT_TENANT:'demo',KEYCLOAK_ALLOWED_TENANTS:'demo',NEXTAUTH_SECRET:'playwright-smoke-secret-2026',NEXTAUTH_URL:base,E2E_WEB_BASE_URL:base,E2E_WEB_NO_SERVER:'1'};
 const fd=fs.openSync(path.join(out,'web.log'),'wx');let child,testChild,exitCode;
 try{
  child=spawn(process.execPath,[r.resolve('next/dist/bin/next'),'start','-p',String(port),'-H','127.0.0.1'],{cwd:web,env,windowsHide:true,stdio:['ignore',fd,fd]});
  let ready=false;for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error('Web exited');try{const res=await fetch(base+'/en',{signal:AbortSignal.timeout(1000)});if(res.status<500){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,200));}assert(ready);
  testChild=spawn(process.execPath,[r.resolve('@playwright/test/cli'),'test','tests/e2e/alerts-media-dialog.spec.ts','--project=chromium','--reporter=list','--output='+path.join(out,'results')],{cwd:web,env,windowsHide:true,stdio:'inherit'});
  exitCode=await new Promise((resolve,reject)=>{testChild.once('error',reject);testChild.once('exit',resolve);});
 }finally{
  if(testChild&&testChild.exitCode===null)testChild.kill();
  if(child&&child.exitCode===null){const closed=new Promise(resolve=>child.once('exit',resolve));child.kill();await closed;}
  fs.closeSync(fd);verify();
  fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify({closedAt:new Date().toISOString(),exitCode,buildId:pins.buildId,webPort:port,sourceSha256:hash('apps/web/tests/e2e/alerts-media-dialog.spec.ts'),qualification:'Focused UI regression uses explicitly mocked metadata/media in existing adjacent spec; native product proof is separate.',webClosed:true},null,2));
 }
 process.exitCode=exitCode??1;
})().catch(e=>{console.error(e);process.exitCode=1;});
