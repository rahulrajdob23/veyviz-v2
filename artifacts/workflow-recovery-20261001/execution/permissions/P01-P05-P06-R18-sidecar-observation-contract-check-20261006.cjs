'use strict';
// Preparation control check only. No browser, IAM, database, authentication or runtime is opened.
const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const sidecarPath=require.resolve('./P01-P05-P06-R18-native-browser-sidecar-20261006.cjs');
const sidecar=require(sidecarPath),checks=require('./P02-native-attached-checks-20261006.cjs');
async function main(){
 const declared=sidecar.declarations();assert.equal(declared.productWrites,0);assert.equal(declared.optionalOwnRoles,1);assert.equal(declared.optionalOwnBindings,1);assert.deepEqual(declared.familiesAccepted,[]);
 // Exercise the real run entry: its original root lease guard must precede session/owner access.
 let sessionAccesses=0;const state={get sessions(){sessionAccesses++;throw Error('owner/session access forbidden by control check');}};
 const previousLease=process.env.ROOT_P02_EXCLUSIVE_LEASE;try{delete process.env.ROOT_P02_EXCLUSIVE_LEASE;await assert.rejects(sidecar.run({state,lease:{uiSidecar:{grantExistingWatchlistRead:true}}}),{code:'ERR_ASSERTION'});}finally{if(previousLease===undefined)delete process.env.ROOT_P02_EXCLUSIVE_LEASE;else process.env.ROOT_P02_EXCLUSIVE_LEASE=previousLease;}assert.equal(sessionAccesses,0);
 const contracts=sidecar.sourceContracts(),config=contracts.server.resolveTenantMenuConfig({},'observation-control-check'),empty={permissions:[],scopedPermissions:[]};
 const denied={id:'lnpr',route:'/lnpr',expectedAccess:contracts.menu.isTopLevelMenuVisible(config,empty,'lnpr')};assert.equal(denied.expectedAccess,false);
 const result=sidecar.directContract(contracts,config,empty,denied);assert.equal(result.kind,'menu-redirect');assert.equal(result.route,contracts.menu.getFirstAllowedTopLevelRoute(config,empty)??contracts.menu.getFirstEnabledTopLevelRoute(config));
 const allowed={permissions:['analytics.lnpr.read'],scopedPermissions:[]};assert.equal(contracts.menu.isTopLevelMenuVisible(config,allowed,'lnpr'),true);assert.deepEqual(sidecar.directContract(contracts,config,allowed,{...denied,expectedAccess:true}),{kind:'same-route',route:'/lnpr'});
 const repo=path.resolve(__dirname,'../../../..'),messages=require(path.join(repo,'apps/web/i18n/messages/en.json'));
 const deniedTitles={watchlist:messages.watchlist.workspace.accessDenied.title,reports:messages.reports.page.noAccessTitle,devices:messages.settings.devices.accessDenied.title,drawings:messages.drawingTool.accessDenied.title};
 for(const [id,title] of Object.entries(deniedTitles)){
  const route=contracts.menu.TOP_LEVEL_MENU_ROUTES[id],mod={id,route,expectedAccess:false};assert.equal(contracts.menu.isTopLevelMenuVisible(config,empty,id),false);
  const contract=sidecar.directContract(contracts,config,empty,mod);assert.equal(contract.kind,'route-denial');assert.equal(contract.route,route);assert(contract.titles.includes(title));
  const shell={pathname:'/en'+route,visibleTitles:[title],iamLoaded:true};assert.equal(sidecar.deniedRouteObservationMatches(contract,shell),true);assert.equal(sidecar.deniedRouteObservationMatches(contract,{...shell,iamLoaded:false}),false);assert.equal(sidecar.deniedRouteObservationMatches(contract,{...shell,visibleTitles:['unrelated']}),false);assert.equal(sidecar.deniedRouteObservationMatches(contract,{...shell,pathname:'/en/unrelated'}),false);
  if(contract.redirectRoute){const redirect={pathname:'/en'+(contract.redirectRoute==='/'?'':contract.redirectRoute),visibleTitles:[],iamLoaded:true};assert.equal(sidecar.deniedRouteObservationMatches(contract,redirect),true);assert.equal(sidecar.deniedRouteObservationMatches(contract,{...redirect,iamLoaded:false}),false);}else assert(['reports','devices'].includes(id));
  assert.deepEqual(sidecar.directContract(contracts,config,empty,{...mod,expectedAccess:true}),{kind:'same-route',route});
 }
 assert.equal(contracts.menu.TOP_LEVEL_MENU_ROUTES.drawings,'/admin/tools/drawing');assert.throws(()=>sidecar.directContract(contracts,config,empty,{id:'drawings',route:'/drawing',expectedAccess:false}));
 const readSource=relative=>fs.readFileSync(path.join(repo,relative),'utf8');
 assert(readSource('apps/web/components/providers/effective-access-provider.tsx').includes('/web-api/iam/me'));
 const watchlistSource=readSource('apps/web/components/watchlist/watchlist-workspace.tsx');assert(watchlistSource.includes('!accessLoading && !watchlistReadable')&&watchlistSource.includes('<MenuRouteGate menuId="watchlist">')&&watchlistSource.includes('<AccessDeniedState'));
 for(const relative of ['apps/web/app/[locale]/reports/page.tsx','apps/web/app/[locale]/devices/page.tsx','apps/web/app/[locale]/admin/tools/drawing/page.tsx']){const actual=readSource(relative);assert(actual.includes('accessLoading')&&actual.includes('<AccessDeniedState'));}
 const plan=checks.cases({registryId:'control-camera',ruleId:'control-rule',visitId:'control-visit',visitCameraId:'control-visit-camera',recordingCameraId:'control-recording-camera',searchId:'control-search',recordingId:'control-recording',reportId:'control-report',alertId:'control-alert'});assert.equal(plan.reads.length,10);assert.equal(plan.writes.length,12);
 const pending=sidecar.attachedWriteCoverage({},undefined,plan);assert.equal(pending.length,12);assert(pending.every(row=>row.positiveAnchor===null&&row.denialObservations.length===0&&row.attachedOwnerOraclesPassed===false&&row.positiveActorScopeNotEstablishedBySidecar===true));
 const source=fs.readFileSync(sidecarPath,'utf8');assert(source.includes('checks.positiveOracle(packet,spec)')&&source.includes('checks.emptyOracle(packet,spec)')&&source.includes('checks.denyOracle(packet,spec,lease.sensitiveTokens)'));assert(source.includes('for(const planned of plan.reads)'));assert(source.includes('out.apiMatrixComplete=false'));assert(source.includes('roleMatrixComplete:false,panelMatrixComplete:false'));assert(source.includes("getByRole('button',{name:'Cancel',exact:true})"));
 const branchStart=source.indexOf('  // Optional read-only Watchlist grant:'),branchEnd=source.indexOf('  for(const row of state.sessions)',branchStart);assert(branchStart>=0&&branchEnd>branchStart);const optionalGrantBranchSHA256=crypto.createHash('sha256').update(source.slice(branchStart,branchEnd)).digest('hex');assert.equal(optionalGrantBranchSHA256,'f7f423bb9190c3622a68c79ae9e84d0555516bb1162b8347912d911192ffbac5','preserved d2dacc optional grant/inverse branch bytes');
 console.log(JSON.stringify({kind:'P01-P05-P06-R18-sidecar-preparation-control-check',passed:true,sidecarSHA256:crypto.createHash('sha256').update(source).digest('hex'),actualRunLeaseGuardBeforeSessionAccess:true,optionalGrantBranchSHA256,actualSourceMenuGateControl:true,fourDeniedRouteContracts:true,iamLoadingCannotQualify:true,actualDrawingRoute:true,pendingWriteEvidenceCannotQualify:true,readSpecs:10,writeSpecs:12,businessEffects:0,runtimeStarted:false,familiesAccepted:[]}));
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
