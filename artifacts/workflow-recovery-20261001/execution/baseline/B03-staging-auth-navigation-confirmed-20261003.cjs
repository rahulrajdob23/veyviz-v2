'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const OUT=path.join(__dirname,'B03-staging-auth-navigation-confirmed-20261003.json');
const CREDENTIALS='C:/secure/staging-creds.txt';
const BASE='https://staging.veyviz.com';
const TARGET='/en/alerts?severity=high';
const startedAt=new Date().toISOString();
const raw=fs.readFileSync(CREDENTIALS,'utf8');
const creds={};
for(const line of raw.split(/\r?\n/)){
  const m=line.match(/^\s*(Tenant|username|password)\s*:\s*(.*?)\s*$/i);
  if(m){const key=m[1].toLowerCase()==='tenant'?'Tenant':m[1].toLowerCase();creds[key]=m[2].replace(/^(['"])(.*)\1$/,'$2');}
}
const usernameEmailCompatible=typeof creds.username==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(creds.username);
assert.ok(creds.Tenant&&creds.username&&creds.password&&usernameEmailCompatible,'Credential field shape is incompatible with work-email login');
const proof={
  schema:'veyviz.b03.staging-auth-navigation-confirmed.v1',status:'running',startedAt,
  environment:'staging.veyviz.com',mode:'fresh isolated browser; real OIDC login and profile logout; protected read-only Alerts route',
  usernameEmailCompatible,credentialValuesRecorded:false,targetPath:TARGET,timings:[],redirectChecks:[],authChecks:[],safeResponses:[],
  buildQualification:{nextStaticBuildIds:[],releaseCommitMapping:'not established'},
  limitations:['No natural clock expiry was observed; this is own-session application logout/relogin only.']
};
const target=new URL(TARGET,BASE);
let browser,context,page,currentStage='launch',browserClosed=false,contextClosed=false;
function safePath(value){
  const u=new URL(value,BASE),q=new URLSearchParams();
  if(u.searchParams.has('severity'))q.set('severity',u.searchParams.get('severity'));
  return u.pathname+(q.size?'?'+q.toString():'');
}
function isTarget(u){return u.origin===BASE&&u.pathname===target.pathname&&u.searchParams.get('severity')===target.searchParams.get('severity');}
function scrub(value){
  let s=String(value??'');
  for(const v of [creds.username,creds.password,creds.Tenant])if(typeof v==='string'&&v)s=s.split(v).join('<redacted>');
  return s.replace(/[A-Za-z]:\\Users\\[^\\\s]+/g,'<user-path>')
    .replace(/([?&](?:code|state|token|ticket|password)=)[^&\s]+/ig,'$1<redacted>')
    .split(/\r?\n/,1)[0].slice(0,320);
}
async function timed(name,fn){
  const start=Date.now();currentStage=name;
  try{const value=await fn();proof.timings.push({stage:name,status:'passed',durationMs:Date.now()-start});return value;}
  catch(e){proof.timings.push({stage:name,status:'failed',durationMs:Date.now()-start});throw e;}
}
async function authState(stage){
  const response=await context.request.get(BASE+'/api/auth/session',{timeout:15000});
  const data=await response.json().catch(()=>null);
  const authenticated=Boolean(response.ok()&&data&&typeof data==='object'&&data.user&&typeof data.user==='object');
  proof.authChecks.push({stage,status:response.status(),authenticated});
  return authenticated;
}
async function assertLoginCallback(stage){
  const u=new URL(page.url());
  assert.equal(u.origin,BASE,'Expected staging login origin');
  assert.equal(u.pathname,'/en/login','Expected localized login page');
  const callback=u.searchParams.get('callbackUrl');
  const callbackPath=callback?safePath(callback):null;
  proof.redirectChecks.push({stage,loginPath:'/en/login',callbackPath,callbackMatchesTarget:callbackPath===TARGET});
  assert.equal(callbackPath,TARGET,'Protected route callback changed');
}
async function signin(stage){
  await assertLoginCallback(stage+' redirect');
  await page.getByLabel(/work email/i).fill(creds.username);
  await page.getByRole('button',{name:/continue/i}).click();
  const next=await Promise.race([
    page.waitForURL(isTarget,{timeout:30000}).then(()=> 'returned'),
    page.waitForFunction(()=>Boolean(document.querySelector('input[name="username"]')&&document.querySelector('input[name="password"]')),{timeout:30000}).then(()=> 'provider'),
  ]);
  if(next==='provider'){
    const u=new URL(page.url());
    proof.redirectChecks[proof.redirectChecks.length-1].providerOrigin=u.origin;
    await page.locator('input[name="username"]').first().fill(creds.username);
    await page.locator('input[name="password"]').first().fill(creds.password);
    await page.locator('#kc-login, button[type="submit"], input[type="submit"]').first().click();
  }else{
    proof.redirectChecks[proof.redirectChecks.length-1].providerPrompt='existing IdP session completed redirect';
  }
  await page.waitForURL(isTarget,{timeout:45000});
  const returned=safePath(page.url());
  proof.redirectChecks[proof.redirectChecks.length-1].returnedPath=returned;
  proof.redirectChecks[proof.redirectChecks.length-1].returnMatched=returned===TARGET;
  assert.equal(returned,TARGET,'Authenticated browser did not return to intended Alerts route');
  const authenticated=await authState(stage+' authenticated session read');
  assert.ok(authenticated,'Staging session endpoint did not report an authenticated session');
}
async function signout(stage){
  await page.getByRole('button',{name:/open profile menu/i}).click();
  await page.getByRole('menuitem',{name:/sign out/i}).click();
  await page.waitForURL(u=>u.origin===BASE&&u.pathname==='/en/login',{timeout:45000});
  const authenticated=await authState(stage+' after profile sign out');
  proof.authChecks[proof.authChecks.length-1].authenticatedAfterLogout=authenticated;
  assert.ok(!authenticated,'Application logout left this isolated browser session authenticated');
}
(async()=>{
  try{
    currentStage='browser launch';
    const {chromium}=require(path.resolve('apps/web/node_modules/@playwright/test'));
    browser=await chromium.launch({headless:true});
    context=await browser.newContext({ignoreHTTPSErrors:true,locale:'en',timezoneId:'Asia/Kolkata',viewport:{width:1366,height:900}});
    page=await context.newPage();
    page.on('response',response=>{
      try{
        const u=new URL(response.url()),request=response.request();
        if(u.origin===BASE&&request.method()==='GET'&&['document','xhr','fetch'].includes(request.resourceType())&&
           ['/en/alerts','/en/login','/api/auth/session','/web-api/iam/me','/web-api/alerts'].includes(u.pathname))
          proof.safeResponses.push({path:u.pathname,resourceType:request.resourceType(),status:response.status()});
        const m=u.origin===BASE&&u.pathname.match(/\/_next\/static\/([^/]+)\//);
        if(m&&!proof.buildQualification.nextStaticBuildIds.includes(m[1]))proof.buildQualification.nextStaticBuildIds.push(m[1]);
      }catch{}
    });
    await timed('initial direct protected route',async()=>{
      const response=await page.goto(BASE+TARGET,{waitUntil:'domcontentloaded',timeout:30000});
      proof.initialNavigationStatus=response?.status()??null;
      await page.waitForURL(u=>u.origin===BASE&&u.pathname==='/en/login',{timeout:20000});
    });
    await timed('initial real sign in and callback return',()=>signin('initial sign in'));
    await timed('profile-menu own-session sign out',()=>signout('first isolated session'));
    await timed('same protected URL after logout',async()=>{
      const response=await page.goto(BASE+TARGET,{waitUntil:'domcontentloaded',timeout:30000});
      proof.postLogoutNavigationStatus=response?.status()??null;
      await page.waitForURL(u=>u.origin===BASE&&u.pathname==='/en/login',{timeout:20000});
    });
    await timed('real sign in returns to original protected destination',()=>signin('post-logout sign in'));
    await timed('final own-session cleanup sign out',()=>signout('final isolated session'));
    proof.status='passed';
  }catch(error){
    proof.status='incomplete';
    proof.failureStage=currentStage;
    proof.errorName=error&&typeof error.name==='string'?scrub(error.name):'Error';
    if(error&&typeof error.code==='string')proof.errorCode=scrub(error.code);
    proof.errorFirstLine=scrub(error&&error.message);
  }finally{
    try{if(context){await context.close();contextClosed=true;}}catch{}
    try{if(browser){await browser.close();browserClosed=true;}}catch{}
    proof.browserClosed=browserClosed;proof.contextClosed=contextClosed;proof.completedAt=new Date().toISOString();
    fs.writeFileSync(OUT,JSON.stringify(proof,null,2)+'\n',{encoding:'utf8',mode:0o600});
    process.stdout.write(JSON.stringify({status:proof.status,failureStage:proof.failureStage??null,errorName:proof.errorName??null,errorCode:proof.errorCode??null,errorFirstLine:proof.errorFirstLine??null,redirectChecks:proof.redirectChecks.map(x=>({stage:x.stage,callbackMatchesTarget:x.callbackMatchesTarget,returnMatched:x.returnMatched??false})),authChecks:proof.authChecks,signouts:proof.timings.filter(x=>x.stage.includes('sign out')).length,browserClosed:proof.browserClosed,contextClosed:proof.contextClosed,receipt:path.basename(OUT)})+'\n');
    if(proof.status!=='passed')process.exitCode=1;
  }
})();
