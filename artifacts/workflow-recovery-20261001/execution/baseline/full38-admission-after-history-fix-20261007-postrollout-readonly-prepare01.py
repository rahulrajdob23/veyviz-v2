from pathlib import Path
import json, hashlib
b=Path(__file__).parent
prefix='full38-admission-after-history-fix-20261007-'
pin=lambda p:{'path':str(p),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}
original=b/'readonly-staging-route-sweep.cjs'
s=original.read_text(encoding='utf-8')
needle="const cookies = JSON.parse(process.env.STAGING_QA_COOKIES || '[]');"
assert s.count(needle)==1
reader="""const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto'),custody=require('../permissions/P02-native-graph-inverse-custody20-20261006.cjs');
assert.equal(process.env.ROOT_POSTROLLOUT_READONLY,'approved');
assert.equal(baseURL,'https://staging.veyviz.com');
assert.equal(process.env.E2E_DEFAULT_TENANT,'gated-community');
const sessionPath='C:/secure/desktop-accessibility-20261007-session.dpapi.json',sessionHash='7bbf600a3e34cbdff00b75b3e84a781ed1c62e200f5bbc0bf91f1ad884b0962c',sealed=fs.readFileSync(sessionPath);
assert.equal(crypto.createHash('sha256').update(sealed).digest('hex'),sessionHash);
const envelope=JSON.parse(sealed);assert.equal(envelope.kind,'desktop-staging-browser-storage-state');assert.equal(envelope.protection,'DPAPI-CurrentUser');
const clear=custody.protect(Buffer.from(envelope.protectedBase64,'base64'),true);let storageState;try{storageState=JSON.parse(clear.toString());}finally{clear.fill(0);}
"""
s=s.replace(needle,reader)
s=s.replace('    baseURL,\n    ignoreHTTPSErrors:', '    baseURL,\n    storageState,\n    ignoreHTTPSErrors:')
s=s.replace('  await context.addCookies(cookies);','  storageState=null;')
s=s.replace("    if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return route.continue();", "    if (['GET', 'HEAD', 'OPTIONS'].includes(method) && new URL(route.request().url()).origin === new URL(baseURL).origin) return route.continue();")
s=s.replace('      baseURL,\n      tenant:', "      kind:'genuine-postrollout-readonly-one-human-route-observation',\n      familyAccepted:false,\n      duplicateLoginFlows:0,\n      session:{path:sessionPath,sha256:sessionHash},\n      nativeStorageStateReused:true,\n      noSessionOrRoleMutation:true,\n      noNaturalExpiryOrWriteRecoveryClaim:true,\n      baseURL,\n      tenant:")
out=b/(prefix+'postrollout-genuine-readonly-routes01.cjs')
out.open('x',encoding='utf-8').write(s)
repo=Path('C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2')
prep={'schema':1,'kind':'genuine-postrollout-readonly-checks-preparation','rootReviewed':False,'executionLaunched':False,'candidateSource':'c7e7c7a235681b5e8f3da07a730035cf073a77ed','genuineSession':{'path':'C:/secure/desktop-accessibility-20261007-session.dpapi.json','sha256':'7bbf600a3e34cbdff00b75b3e84a781ed1c62e200f5bbc0bf91f1ad884b0962c'},'existingReaderSource':pin(b.parent/'reports/R18-independent-20261007-staging-keyboard.cjs'),'existingDpapiReader':pin(b.parent/'permissions/P02-native-graph-inverse-custody20-20261006.cjs'),'existingRouteProgram':pin(original),'newRouteReaderOnlyDerivative':pin(out),'canonicalRuntimeSmoke':pin(repo/'tools/quality/runtime-slo-security-check.mjs'),'environment':{'E2E_WEB_NO_SERVER':'1','E2E_WEB_BASE_URL':'https://staging.veyviz.com','E2E_IGNORE_HTTPS_ERRORS':'1','E2E_DEFAULT_TENANT':'gated-community','RUNTIME_BASE_URL':'https://staging.veyviz.com','RUNTIME_GATEWAY_HEALTH_URL':'https://staging.veyviz.com/api/healthz','RUNTIME_LOGIN_URL':'https://staging.veyviz.com/login','ROOT_POSTROLLOUT_READONLY':'ROOT sets approved only after actual final runtime custody/convergence'},'executionCommandsAfterRootLaunch':['node tools/quality/runtime-slo-security-check.mjs','node '+str(out)],'credentialValuesIncluded':False,'newSigninFlows':0,'businessWrites':0,'sends':0,'fixtures':0,'rolesOrSessionsSeeded':0,'familyMappings':[{'key':'B01','prepared':'11 genuine protected read routes using full retained storage state after final deployed digest/source custody','remaining':'Cold/reload affected routes and actual UI/backend release mapping remain to be recorded; simple sweep does not close family'},{'key':'B03','prepared':'Existing genuine session direct protected navigation/legal admission; actual expiry denial is preserved if session naturally expired','remaining':'Genuine logout/login destination and natural expiry during read/write recovery need ROOT-authorized actual session flows; no synthetic session replacement'},{'key':'B04','prepared':'Canonical GET-only runtime smoke plus pinned deployed release/actual restart and browser response comparison','remaining':'Actual rollout convergence/restart identities/cold comparison and canonical auth-entry/protected matrix must be observed'},{'key':'P01','prepared':'One existing human principal genuine GET route/IAM response observation under exact gated-community','remaining':'Full real-role/read-write/direct-URL matrix requires its native principals/scopes; one human session cannot prove all roles'},{'key':'P03','prepared':'Preserve genuine expired/denied recovery observations without resetting sessions or granting roles','remaining':'Actual expiry/revocation during edit/save/publish/download/socket with draft preservation and no duplicate action still required'}],'canonicalTestBoundaries':{'authEntrySourceRegressionUsesRouteFixtures':True,'prodMatrixCanSigninAndPostLegalAcceptance':True,'neitherAutomaticallyCountedAsGenuineFamilyClosure':True,'thoseFlowsRemainRootLaunchControlled':True},'familyAcceptanceClaim':False,'executionHeldUntilActualRuntimeRootAdoptionAndConvergence':True}
p=b/(prefix+'postrollout-genuine-readonly-preparation01.json')
p.open('x',encoding='utf-8').write(json.dumps(prep,indent=2)+'\n')
print(json.dumps({'preparation':pin(p),'routeProgram':pin(out),'newSigninFlows':0,'businessWrites':0,'executionLaunched':False}))
