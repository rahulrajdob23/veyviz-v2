'use strict';
// Read-only device/runtime/source evidence; never submits credentials or launches a service.
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process'), crypto = require('node:crypto');
const root = 'E:/vw/veyviz-mobile-app-v2', out = path.join(__dirname, 'native-actual-auth-readiness-20261008.actual.json');
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const adb = 'C:/Users/rahul/AppData/Local/Android/Sdk/platform-tools/adb.exe';
const command = args => {
  const r = cp.spawnSync(adb, args, {encoding:'utf8', timeout:10000, windowsHide:true, maxBuffer:32768});
  return {exitCode:r.status, text:((r.stdout || '') + (r.stderr || '')).trim()};
};
(async () => {
  if (fs.existsSync(out)) throw new Error('immutable_receipt_already_exists');
  const inventory = command(['devices','-l']), device = command(['-s','RZ8RB02EZ6B','get-state']);
  const prior = JSON.parse(fs.readFileSync(path.join(__dirname, 'native-runtime-source-provenance-20261008.actual.json'),'utf8'));
  const files = prior.files.map(f => {
    const primary = digest(path.join(root, f.file)), workspace = digest(path.join(__dirname,'dependency-workspace',f.file));
    return {file:f.file, primarySHA256:primary, workspaceSHA256:workspace, matchesPinned:primary === f.primarySHA256 && workspace === f.workspaceSHA256};
  });
  const get = async url => {
    try {
      const response = await fetch(url, {signal:AbortSignal.timeout(15000), redirect:'manual'});
      const text = await response.text();
      if (text.length > 1024 * 1024) throw new Error('response_bound');
      let data; try {data=JSON.parse(text);} catch {}
      return {status:response.status, data:data?.data ?? data, text};
    } catch {return {transportFailure:true};}
  };
  const metro = await get('http://127.0.0.1:8081/status');
  const config = await get('https://staging.veyviz.com/api/mobile/v1/auth/config?tenantId=gated-community');
  const discovery = await get('https://staging.veyviz.com/keycloak/realms/gated-community/.well-known/openid-configuration');
  const c = config.data || {}, d = discovery.data || {};
  const receipt = {
    kind:'actual-native-readonly-device-and-public-contract-readiness', capturedAt:new Date().toISOString(),
    device:{serial:'RZ8RB02EZ6B', exitCode:device.exitCode, available:device.exitCode === 0 && device.text === 'device', safeStatus:device.text.includes('not found')?'device_not_found':device.text === 'device'?'device':'device_unavailable', inventoryEmpty:!inventory.text.split(/\r?\n/).some(line=>/\sdevice\b/.test(line) && !line.startsWith('List of devices'))},
    metro:{status:metro.status, running:metro.text === 'packager-status:running', expectedListenerPid:6772, restarted:false},
    source:{selectedFiles:files.length, allMatchPinned:files.every(f=>f.matchesPinned), files},
    publicNativeConfig:{status:config.status, transportFailure:config.transportFailure || false, tenantId:c.tenantId, issuer:c.issuer, clientId:c.clientId, redirectUri:c.redirectUri, scopes:c.scopes, pkceMethod:c.pkceMethod, provesConfidentialBrokerClient:false},
    oidcDiscovery:{status:discovery.status, transportFailure:discovery.transportFailure || false, issuer:d.issuer, grantTypes:d.grant_types_supported, provesClientRegistration:false},
    canonicalNativeFlow:{decision:'AUTH-001', consumer:'installed ai.veyviz.mobile.v1', entry:'in-app credential form', route:'POST /api/mobile/v1/auth/login', brokerClient:'MOBILE_OIDC_NATIVE_CLIENT_ID', brokerSecret:'server-side secret file; not read', requires:'enabled native login, admitted tenant, confidential client, healthy Keycloak'},
    dependency:{device:'authorized physical device currently absent', keycloak:'ROOT read-only snapshot 2026-10-08T01:35:18Z: container not ready, restartCount2, lastExit1; no independent readiness assertion'},
    loginSubmissions:0, credentialFileRead:false, credentialValuesEmitted:false, deviceMutations:0, identityOrGrantChanges:0, sourceChanges:0, deployActions:0, acceptanceAwarded:false,
    remaining:['genuine installed-app sign-in and authenticated landing','existing approved native recording/live playback','navigation/back, focus and media lifecycle','failure/retry, accessibility and tenant/session boundary checks']
  };
  fs.writeFileSync(out, JSON.stringify(receipt,null,2)+'\n', {flag:'wx'});
  console.log(JSON.stringify({path:out, sha256:digest(out), device:receipt.device.safeStatus, metroRunning:receipt.metro.running, pinnedFiles:files.length, allMatchPinned:receipt.source.allMatchPinned, publicConfigStatus:config.status, oidcDiscoveryStatus:discovery.status, loginSubmissions:0, acceptanceAwarded:false}));
})().catch(()=>{console.error('bounded_readonly_native_receipt_failed'); process.exitCode=1;});
