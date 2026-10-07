'use strict';
// Reuse only cookies issued by a genuine callback; native refresh is the sole session mutation.
const assert=require('node:assert/strict');
async function resume({browser,human,webUrl,keycloakBase,nextAuthSecret,authRedisUrl,receipt,storageState,callbackProof,onObservedState}){
 assert(callbackProof&&callbackProof.human===human.key&&callbackProof.sub===human.sub&&callbackProof.realm===human.realm&&callbackProof.sessionFromNativeCallback);
 assert(callbackProof.exchangePaths.some(row=>row.path==='/api/auth/callback/keycloak'));
 assert(storageState&&Array.isArray(storageState.cookies)&&Array.isArray(storageState.origins));
 const context=await browser.newContext({viewport:{width:1366,height:900},serviceWorkers:'block',storageState}),page=await context.newPage();page.setDefaultTimeout(15000);
 try{
  const legal=await context.request.get(new URL('web-api/legal/me',webUrl).href,{maxRedirects:0});assert.equal(legal.status(),200,'P02_native_refresh_denied');assert.equal((await legal.json()).productAccessAllowed,true);
  const response=await context.request.get(new URL('api/auth/session',webUrl).href,{maxRedirects:0});assert.equal(response.status(),200);const session=await response.json();assert.equal(session.authMode,'oidc');assert.equal(session.tenant,human.realm);assert.equal(session.error,undefined);assert(session.roles.includes('admin'),'P02_actual_signed_admin_required');
  const cookies=await context.cookies(),base=cookies.some(row=>row.name==='next-auth.session-token'||row.name.startsWith('next-auth.session-token.'))?'next-auth.session-token':'__Secure-next-auth.session-token',cookie=cookies.filter(row=>row.name===base||row.name.startsWith(base+'.')).sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true})).map(row=>row.value).join('');assert(cookie);
  const{decode}=require('next-auth/jwt'),token=await decode({token:cookie,secret:nextAuthSecret});assert.equal(token.authMode,'oidc');assert.equal(typeof token.sessionHandle,'string');assert.equal(token.accessToken,undefined);assert.equal(new URL(authRedisUrl).pathname,'/15');
  const Redis=require('ioredis'),redis=new Redis(authRedisUrl,{lazyConnect:true,maxRetriesPerRequest:1});let stored;
  try{await redis.connect();const raw=await redis.get('auth:session:v1:'+token.sessionHandle);assert(raw);stored=JSON.parse(raw);}finally{await redis.quit();}
  require('../analytics/Analytics-A02-ready-private-checkpoint-20261005.cjs').assertNativeLifecycle(stored);assert.equal(stored.tenant,human.realm);assert.equal(stored.authMode,'oidc');
  const{JwtAssertionVerifierService}=require('../ai-sync/runtime.cjs').product('api-gateway','security/jwt-assertion-verifier.service.js'),issuer=keycloakBase+'/realms/'+human.realm,verified=await new JwtAssertionVerifierService().verifyAssertion({token:stored.accessToken,issuer,audience:'hub-api',jwksUrl:issuer+'/protocol/openid-connect/certs',allowedAlgorithms:['RS256'],expectedTokenUse:'access'});
  assert.equal(verified.ok,true,'P02_native_jwks_signature_issuer_audience');assert.equal(verified.payload.sub,human.sub);assert(verified.payload.realm_access.roles.includes('admin'));
  const header=JSON.parse(Buffer.from(stored.accessToken.split('.')[0],'base64url'));receipt.auth.push({human:human.key,sub:human.sub,realm:human.realm,authMode:'oidc',signedAdminRole:true,algorithm:header.alg,kid:header.kid,issuer:verified.payload.iss,audience:verified.payload.aud,sessionFromNativeCallback:true,reusedGenuineAuth:true,codeFlows:0,exchangePaths:callbackProof.exchangePaths,nativeRefreshStatus:legal.status()});
  const initialization=Promise.all([page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname==='/web-api/alerts'&&url.searchParams.get('view')==='incidents';}),page.waitForResponse(response=>new URL(response.url()).pathname==='/web-api/live/cameras')]);
  await page.goto(new URL('dashboard',webUrl).href);const initialized=await initialization;for(const response of initialized){assert.equal(response.status(),200,'P02_genuine_authorized_dashboard_initialization');await response.finished();}await page.waitForLoadState('networkidle',{timeout:15000});
  (receipt.authorizedResumeInitialization??=[]).push({human:human.key,genuineCallbackBinding:true,legalMeStatus:legal.status(),dashboardReadPaths:initialized.map(response=>new URL(response.url()).pathname),dashboardReadStatuses:initialized.map(response=>response.status()),responseBodiesCompleted:true,initializationFinished:true});
  assert.equal(new URL(page.url()).origin,new URL(webUrl).origin);const parked=await page.goto(new URL('api/auth/session',webUrl).href);assert(parked);assert.equal(parked.status(),200,'P02_same_origin_native_session_parking');assert.equal(new URL(page.url()).origin,new URL(webUrl).origin);receipt.authorizedResumeInitialization.at(-1).parkedAtNativeSessionEndpoint=true;if(onObservedState)await onObservedState(await context.storageState());return{context,page};
 }catch(error){let stateError;try{if(onObservedState)await onObservedState(await context.storageState());}catch(failedState){stateError=failedState;}finally{await context.close();}throw Object.assign(error,{stateError});}
}
module.exports={resume};
