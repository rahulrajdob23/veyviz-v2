import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const sourceUrl = new URL('./NativeApp.tsx', import.meta.url);
const entryUrl = new URL('../../index.js', import.meta.url);
const liveScreenUrl = new URL('./screens/LiveScreen.tsx', import.meta.url);
const livePreviewCardUrl = new URL('./components/LivePreviewCard.tsx', import.meta.url);
const metroConfigUrl = new URL('../../metro.config.js', import.meta.url);

test('native entry initializes React Native globals before Expo runtime patches', async () => {
  const entry = await readFile(entryUrl, 'utf8');

  assert.ok(entry.indexOf("import 'react-native';") < entry.indexOf("from 'expo'"));
});

test('release Metro keeps the Gradle entry and monorepo server root aligned', async () => {
  const metroConfig = await readFile(metroConfigUrl, 'utf8');

  assert.match(metroConfig, /EXPO_NO_METRO_WORKSPACE_ROOT = '1'/);
  assert.match(metroConfig, /const projectRoot = __dirname/);
  assert.match(metroConfig, /workspaceRoot/);
  assert.match(metroConfig, /externalPackageStoreCandidate/);
  assert.match(metroConfig, /path\.parse\(externalPackageStoreCandidate\)\.root/);
  assert.match(metroConfig, /path\.join\(workspaceRoot, 'node_modules'\)/);
});

test('native coordinator passes every authorized site through without fixed slots', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /sites=\{mapSiteSelectionSites\(sites\)\}/);
  assert.match(source, /selectedSiteId=\{pendingSiteId\}/);
  assert.match(source, /onSelectSite=\{setPendingSiteId\}/);
  assert.match(source, /sites\.some\(\(site\) => site\.id === pendingSiteId\)/);
  assert.doesNotMatch(source, /SITE_SLOTS|site-a01|site-b04|site-w01/);
});

test('native coordinator loads and renders each mobile v1 detail resource', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  for (const method of [
    'getAlertDetail',
    'getCameraDetail',
    'getLnprVisitDetail',
    'getRecordingDetail',
  ]) {
    assert.match(
      source,
      new RegExp(`dependencies\\.api\\.${method}\\(currentSession, route\\.id\\)`),
    );
  }
  for (const screen of [
    'AlertDetailScreen',
    'CameraDetailScreen',
    'LnprEventDetailScreen',
    'RecordingDetailScreen',
  ]) {
    assert.match(source, new RegExp(`<${screen}`));
  }
  assert.match(source, /setDetailState\(detailStateFromError\(result\.error\)\)/);
  assert.match(source, /onRetry: \(\) => void loadDetail\(detailRoute\)/);
});

test('native coordinator validates tenant authority before persisting a session', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /responseTenantId\.toLowerCase\(\) !== tenant\.tenantId\.toLowerCase\(\)/);
  assert.match(source, /authentication response did not match the approved tenant/);
  assert.match(
    source,
    /!received\.deviceId\?\.trim\(\)\s*\|\|\s*!received\.sessionId\?\.trim\(\)\s*\|\|\s*!received\.principalId\?\.trim\(\)/,
  );
  assert.match(source, /await dependencies\.sessions\.clearLocalState\(\)/);
  const validationIndex = source.indexOf(
    'authentication response did not match the approved tenant',
  );
  const persistenceIndex = source.indexOf('await dependencies.sessions.saveSession(received)');
  assert.ok(validationIndex >= 0 && persistenceIndex > validationIndex);
  assert.match(source, /await dependencies\.sessions\.clearLocalState\(\)/);
});

test('native coordinator keeps PKCE compatibility but renders native sign-in as the active action', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /dependencies\.api\.getAuthConfig\(tenant\.tenantId\)/);
  assert.match(source, /dependencies\.auth\.startLogin\(\{/);
  assert.match(source, /issuer: config\.issuer/);
  assert.match(source, /tenantId: tenant\.tenantId/);
  assert.match(source, /onSignIn=\{\(\) => void signInWithCredentials\(\)\}/);
  assert.match(source, /dependencies\.api\.signIn\(\{/);
  assert.match(source, /password,/);
  assert.doesNotMatch(source, /onContinue=\{\(\) => void signInWithSso\(\)\}/);
  assert.doesNotMatch(source, /onSso=/);
  assert.doesNotMatch(source, /authorization flow when it becomes available/);
});

test('native authentication rejects concurrent submissions, supports cancellation, and clears the password', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.ok(source.includes('if (authRequestInFlightRef.current) return;'));
  assert.ok(source.includes('authRequestInFlightRef.current = true;'));
  assert.ok(source.includes('authRequestInFlightRef.current = false;'));
  assert.ok(source.includes('requestId !== authRequestGenerationRef.current'));
  assert.ok(source.includes('function cancelPendingAuthRequest()'));
  assert.ok(source.includes('tabHistoryRef.current = []'));
  assert.match(source, /const password = authorizationKey/);
  assert.match(source, /setAuthorizationKey\(''\)/);
  assert.match(source, /nextState !== 'active'[\s\S]*setAuthorizationKey\(''\)/);
  assert.doesNotMatch(source, /saveSession\([^)]*password/);
  assert.doesNotMatch(source, /verifyMfa|stage === 'mfa'/);
});

test('native coordinator requires an explicit choice when discovery returns multiple tenants', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /if \(approved\.length > 1\)/);
  assert.match(source, /setDiscoveredTenants\(approved\)/);
  assert.match(source, /Choose an authorized workspace to continue/);
  assert.match(source, /selectedWorkspaceId=\{selectedDiscoveredTenantId\}/);
  assert.doesNotMatch(source, /function tenantFromDiscovery/);
});

test('native tenant discovery fails clearly for invalid input and an older server contract', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /if \(!validWorkEmail\(value\)\)/);
  assert.match(source, /use organization code first/);
  assert.match(source, /error\.status === 404/);
  assert.match(source, /deploy and enable the current mobile API/);
  assert.match(source, /submitting=\{busy\}/);
  assert.match(source, /errorMessage=\{error\}/);
});

test('cold launch scrubs stale protected media before restoring session authority', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(
    source,
    /Promise\.allSettled\(\[\s*media\.clearSession\(\),\s*liveGridPool\.stopAll\(\),\s*evidenceMedia\.clear\(\),\s*thumbnailCache\.clear\(\),?\s*\]\)\s*\.then\(\(\) => dependencies\.sessions\.bootstrapForLaunch\(\)\)/,
  );
});

test('active sessions schedule refresh and preserve retryable offline state', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /expiresAt - Date\.now\(\) - 60_000/);
  assert.match(source, /setTimeout\(\(\) => void refreshActiveSession\(session\), delay\)/);
  assert.match(source, /result\.status === 'error' && result\.error\.retryable/);
  assert.match(source, /Your secure session will retry automatically/);
});

test('foreground refresh revalidates access and tears down protected state on change', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.ok(source.includes('const accessResult = await dependencies.api.me(result.session)'));
  assert.ok(
    source.includes(
      'accessFingerprint(accessRef.current) !== accessFingerprint(accessResult.data)',
    ),
  );
  assert.ok(source.includes('await invalidateProtectedOperationalState()'));
  assert.match(source, /Your access changed. Authorized sites and data were refreshed/);
  assert.ok(source.includes('await dependencies.sessions.clearLocalState()'));
});

test('settings mutations are serialized, session-bound, and push opt-in fails closed', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.ok(source.includes('preferenceMutationQueueRef.current.then(async () =>'));
  assert.ok(source.includes('generation !== preferenceMutationGenerationRef.current'));
  assert.ok(source.includes('!sameSessionScope(activeSessionRef.current, currentSession)'));
  assert.ok(source.includes('if (!registration || !registration.ok)'));
  assert.match(source, /Background push permission or device registration was not granted/);
});

test('all-session logout clears local authority first and never logs out twice', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  const start = source.indexOf('async function signOutAllSessions()');
  const end = source.indexOf('async function markNotificationIdsRead', start);
  const logoutAllSource = source.slice(start, end);

  assert.ok(logoutAllSource.includes('await dependencies.sessions.clearLocalAuthorityForLogout()'));
  assert.ok(
    logoutAllSource.indexOf('await dependencies.sessions.clearLocalAuthorityForLogout()') <
      logoutAllSource.indexOf('resetTenantScopedUiState()'),
  );
  assert.ok(logoutAllSource.includes('push.logout(sessionToRevoke)'));
  assert.ok(logoutAllSource.includes('dependencies.api.logoutAll(sessionToRevoke, false)'));
  assert.ok(!logoutAllSource.includes('await logout()'));
  assert.doesNotMatch(logoutAllSource, /logoutCurrentSession/);
});

test('site metadata falls back only for retryable offline failures', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /const cached = isOfflineError\(siteResult\.error\)/);
  assert.doesNotMatch(
    source,
    /const cached = await dependencies\.sessions\.readCachedMetadata<CanonicalSite\[\]>/,
  );
});

test('detail errors fail closed into explicit access and connectivity states', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /status: 'denied'/);
  assert.match(source, /status: 'empty'/);
  assert.match(source, /status: 'offline'/);
  assert.match(source, /status: 'error'/);
  assert.match(source, /outside your current tenant, role, or camera scope/);
});

test('native coordinator delegates detail media controls to secure native runtimes', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /void startFullscreenLive\(detailRoute\.id\)/);
  assert.match(source, /const target = requireLiveCameraTarget\(dataState, identity\)/);
  assert.match(
    source,
    /const result = await media\.startLive\(\s*target,\s*`mobile-fullscreen:\$\{surface\.cameraId\}:\$\{requestId\}`/,
  );
  assert.match(source, /media\.prepareRecordingPlayback\(detailRoute\.id\)/);
  assert.match(source, /function openExportFlow\(\)/);
  assert.match(source, /media\.exportOrDownloadRecording\(current\.recordingId\)/);
  assert.match(source, /setTimeout\(\(\) => void refreshExportFlow\(\), EXPORT_POLL_INTERVAL_MS\)/);
  assert.match(source, /EXPORT_POLL_MAX_DURATION_MS = 10 \* 60 \* 1000/);
  assert.match(
    source,
    /if \(requestId === exportRequestRef\.current\) exportPollingRef\.current = false/,
  );
  assert.doesNotMatch(source, /media\.shareRecording\(detailRoute\.id\)/);
  assert.match(source, /runEvidenceAction\('share'\)/);
  assert.match(source, /streamUrl=\{remoteStreamUrl\}/);
  assert.doesNotMatch(source, /playback is ready for the secure media handoff/);
  assert.doesNotMatch(source, /Sharing becomes available after an authorized export/);
});

test('LNPR evidence consumes metadata-only captures and authenticated opaque owner references', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /function evidenceTargetFromDetail/);
  assert.match(source, /evidence\?\.state !== 'available'/);
  assert.match(source, /alertId: evidence\.ownerRef/);
  assert.match(source, /event\?\.evidence\?\.state === 'available'/);
  assert.match(source, /mapNativeLnprMedia\(visit\)/);
  assert.match(source, /media\.captures\.map/);
  assert.match(source, /evidenceMedia\.loadPreview\(\{/);
});

test('native coordinator does not expose inert authentication controls', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.doesNotMatch(source, /=> undefined/);
  assert.doesNotMatch(source, /onRecover=\{/);
  assert.doesNotMatch(source, /onResend=\{/);
  assert.match(
    source,
    /onTerms=\{\(\) => void openProductPage\('\/en\/legal\/docs\?document=terms_and_conditions'\)\}/,
  );
  assert.match(
    source,
    /onPrivacy=\{\(\) => void openProductPage\('\/en\/legal\/docs\?document=privacy_policy'\)\}/,
  );
  assert.match(source, /url\.protocol !== 'https:'/);
});

test('native coordinator routes LNPR controls to real tenant-scoped operations', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(
    source,
    /dependencies\.api\.getVehicleHistory\(\s*currentSession,\s*currentDetail\.model\.id,\s*\{ page, limit: 50, siteId:/,
  );
  assert.match(source, /lnprTriage\.triage\(currentSession, route\.id, \{/);
  assert.match(
    source,
    /new NativeMobileLnprTriageRuntime\(\{[\s\S]*api: dependencies\.api,[\s\S]*secureStorage: dependencies\.secureStorage/,
  );
  assert.match(source, /decision: 'escalated'/);
  assert.match(source, /void startFullscreenLive\(detailData\.model\.cameraId\)/);
  assert.doesNotMatch(source, /Vehicle triage requires an approved decision workflow/);
  assert.doesNotMatch(source, /Vehicle history remains scoped/);
  assert.doesNotMatch(source, /Sharing requires an authorized export handoff/);
});

test('dashboard critical actions exclude alerts that are already complete', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /const activeAlerts = data\.availability\.alerts \? data\.alerts\.filter/);
  assert.match(source, /return !isCompletedAlertStatus\(status\)/);
  assert.match(source, /const critical = activeAlerts\.filter/);
});
test('Android Back unwinds transient and nested native states before allowing root exit', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /BackHandler\.addEventListener\('hardwareBackPress'/);
  const backSource = source.slice(
    source.indexOf("BackHandler.addEventListener('hardwareBackPress'"),
  );
  const orderedStates = [
    'if (remoteStreamUrl)',
    'if (recordingPlaybackSource)',
    'if (filterSheetOpen)',
    'if (evidenceOpen)',
    'if (exportFlow && session)',
    'if (cameraDiagnosticsOpen)',
    'if (detailRoute)',
    'if (utilityRoute)',
    "if (stage === 'auth' && authRequestInFlightRef.current)",
    "if (stage === 'auth')",
    "if (stage === 'sites')",
    "if (stage === 'discovery' && discoveryMode === 'organization')",
    "stage === 'tabs'",
  ];
  let previousIndex = -1;
  for (const state of orderedStates) {
    const index = backSource.indexOf(state);
    assert.ok(index > previousIndex, `${state} must be handled in Back precedence order`);
    previousIndex = index;
  }
  assert.match(source, /confirmSiteSelectionExit\(\)/);
  assert.match(source, /setDiscoveryMode\('email'\)/);
  assert.match(source, /activeTab !== 'Dashboard' \|\| tabHistoryRef\.current\.length > 0/);
  assert.match(source, /tabHistoryRef\.current\.pop\(\) \?\? 'Dashboard'/);
  assert.match(source, /Alert\.alert\(\s*'Sign out\?'/);
  assert.match(source, /return \(\) => subscription\.remove\(\)/);
  assert.match(source, /Android may exit only from a true root[\s\S]*return false/);
});

// The shell used to be locked to dark. It no longer is, and the change is
// deliberate: every EAS build profile now ships the v2 interface, whose own
// default is light and whose only override is the owner's Settings choice. A
// dark native shell meant the phone drew a dark splash and dark system bars and
// then handed over to a light app, so the first thing anyone saw was a flash of
// the wrong colour. The shell now matches the interface it launches.
test('mobile shell is adaptive and matches the light appearance the app launches into', async () => {
  const config = JSON.parse(await readFile(new URL('../../app.json', import.meta.url), 'utf8'));

  assert.equal(config.expo.orientation, 'default');
  assert.equal(config.expo.userInterfaceStyle, 'light');
  assert.equal(config.expo.ios.supportsTablet, true);
  assert.deepEqual(config.expo.ios.associatedDomains, ['applinks:hub.veyviz.com']);
  assert.equal(config.expo.android.intentFilters[0].autoVerify, true);
  assert.equal(config.expo.android.intentFilters[0].data[0].host, 'hub.veyviz.com');
});

test('editing discovery input invalidates an older tenant lookup', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(source, /const requestId = \+\+discoveryRequestGenerationRef\.current/);
  assert.match(source, /requestId !== discoveryRequestGenerationRef\.current/);
  assert.match(
    source,
    /onEmailChange=\{\(value\) => \{[\s\S]*discoveryRequestGenerationRef\.current \+= 1/,
  );
});

test('native authentication is browser-free at the active UI boundary', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(source, /signInWithCredentials/);
  assert.match(source, /authorizationKey/);
  assert.match(source, /password,/);
  assert.doesNotMatch(source, /onContinue=\{\(\) => void signInWithSso\(\)\}/);
  assert.doesNotMatch(source, /verifyMfa|MfaScreen|stage === 'mfa'/);
  assert.match(source, /onSignIn=\{\(\) => void signInWithCredentials\(\)\}/);
});

test('native navigation wires OS app links and clears tenant-scoped UI atomically', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(source, /Linking.getInitialURL()/);
  assert.ok(source.includes("Linking.addEventListener('url'"));
  assert.match(source, /setPendingNavigationTarget/);
  assert.match(source, /function resetTenantScopedUiState()/);
  for (const reset of [
    "setLnprSearch('')",
    "setRecordingSearch('')",
    "setSearchQuery('')",
    "setAlertSeverityFilter('all')",
    "setSettingsSection('home')",
  ])
    assert.ok(source.includes(reset), reset);
  assert.match(source, /utilityRoute === 'settings' && settingsSection !== 'home'/);
});

test('alert acknowledgement is durable, authority scoped, confirmed by owner detail, and has no weak randomness', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(
    source,
    /new NativeMobileAlertAcknowledgementRuntime\(\{[\s\S]*api: dependencies\.api,[\s\S]*secureStorage: dependencies\.secureStorage/,
  );
  assert.match(source, /alertAcknowledgements\.acknowledge\(currentSession, alert\.id\)/);
  assert.match(source, /alertAcknowledgements\.acknowledge\(currentSession, route\.id\)/);
  assert.match(source, /confirmAcknowledgementFromDetail/);
  assert.match(source, /confirmTerminalReceipt\([\s\S]*route\.id,[\s\S]*result\.data/);
  assert.match(source, /purgeMutationAuthority\(currentSession\)/);
  assert.doesNotMatch(
    source,
    /alertAckKeysRef|alertAckInFlightRef|alertAcknowledgementCommand|Math\.random/,
  );
  assert.match(source, /'pending-confirmation'/);
  assert.match(source, /'unauthorized'/);
  assert.match(source, /'forbidden'/);
  assert.match(source, /'retryable-error'/);
  assert.match(source, /'rejected'/);
  assert.match(source, /'local-error'/);
  assert.match(source, /\['ack', 'acknowledged', 'closed', 'resolved'\]/);
  assert.match(source, /alert && !alert\.completed \? input\.onAcknowledgeAlert : undefined/);
});

test('protected alert evidence separates preview, clip, download, and share with terminal auth handling', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(source, /evidenceMedia\.loadPreview/);
  assert.match(source, /evidenceMedia\.prepareClipPlayback/);
  assert.match(source, /evidenceMedia\[action\]/);
  assert.match(source, /runEvidenceAction\('download'\)/);
  assert.match(source, /runEvidenceAction\('share'\)/);
  assert.match(source, /clipSource=\{evidenceClipSource\}/);
  assert.match(source, /previewState=\{evidencePreviewState\}/);
  assert.match(source, /handleTerminalSessionError\(result\.error, currentSession\)/);
  assert.match(source, /result\.error\.status === 403/);
});

test('evidence cleanup unmounts the native player before protected files are deleted', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  const resetStart = source.indexOf('function resetEvidenceUi()');
  const resetEnd = source.indexOf('function releaseEvidenceAfterUnmount()', resetStart);
  const reset = source.slice(resetStart, resetEnd);
  assert.ok(resetStart >= 0);
  assert.match(reset, /setEvidenceOpen\(false\)/);
  assert.match(reset, /setEvidenceClipSource\(undefined\)/);
  assert.doesNotMatch(reset.slice(reset.indexOf('{') + 1), /resetEvidenceUi\(\)/);
  assert.match(
    source,
    /async function unmountAndClearEvidence\(\)[\s\S]*resetEvidenceUi\(\);[\s\S]*setTimeout\(resolve, 0\)[\s\S]*evidenceMedia\.handleNavigationAway\(\)/,
  );
  assert.match(
    source,
    /nextState !== 'active'[\s\S]*resetEvidenceUi\(\);[\s\S]*releaseEvidenceAfterUnmount\(\)/,
  );
  assert.match(
    source,
    /async function openEvidenceLive\(cameraId: string\)[\s\S]*await unmountAndClearEvidence\(\);[\s\S]*await startFullscreenLive\(cameraId\)/,
  );
});

test('LNPR async work is session and route bound and uses authoritative policy disposition', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(source, /lnprRequestRef = useRef\(0\)/);
  assert.match(source, /sameSessionScope\(activeSessionRef\.current, currentSession\)/);
  assert.match(source, /sameDetailRoute\(detailRouteRef\.current, route\)/);
  assert.match(source, /stringField\(visit, 'policyStatus', 'watchlistStatus'/);
  assert.match(source, /visit\.restrictEntry === true/);
  assert.match(source, /visit\.alertOnDetection === true/);
});

test('all fullscreen Live entry points require exact resource, agent, and transport identity', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.ok(source.includes('function requireLiveCameraTarget('));
  assert.ok(source.includes("return { resourceId: '', cameraId: '', agentId: '' }"));
  assert.ok(source.includes('async function startFullscreenLive(identity: string)'));
  assert.ok(source.includes('const currentSession = activeSessionRef.current'));
  assert.match(
    source,
    /startFullscreenLiveRef\.current = startFullscreenLive;[\s\S]*const restart = startFullscreenLiveRef\.current;[\s\S]*void restart\(current\.resourceId\)/,
  );
  assert.doesNotMatch(source, /void startFullscreenLive\(current\.resourceId\)/);
  assert.ok(source.includes('const target = requireLiveCameraTarget(dataState, identity)'));
  assert.match(
    source,
    /setActiveLiveSurface\(\{ \.\.\.surface, sessionState: 'connecting' \}\);[\s\S]*const result = await media\.startLive\([\s\S]*mobile-fullscreen:[\s\S]*await stopAllLiveGrid\(\)/,
  );
  assert.ok(source.includes('void startFullscreenLive(cameraId)'));
  assert.ok(source.includes('onCameraPress={(camera) => input.onStartLive(camera.id)}'));
  assert.ok(source.includes('setRecordingCameraResourceId(surface.resourceId)'));
  assert.doesNotMatch(
    source,
    /setRecordingSearch\(surface\.cameraLabel \|\| surface\.resourceId\)/,
  );
  assert.ok(source.includes('void openEvidenceLive(alert.cameraId as string)'));
  assert.ok(source.includes("setActiveLiveSurface({ ...surface, sessionState: 'connecting' })"));
  assert.ok(source.includes("? { ...current, sessionState: 'live' }"));
  assert.ok(source.includes('setActiveLiveSurface(null)'));
  assert.ok(source.includes('activeLiveSurface ? ('));
  assert.ok(source.includes('livePreviewEnabled: appIsActive && !activeLiveSurface'));
  assert.match(
    source,
    /locationLabel: camera[\s\S]*stringField\(camera, 'siteName'\)[\s\S]*stringField\(camera, 'floorName'\)[\s\S]*stringField\(camera, 'zoneName'\)/,
  );
});

test('customer camera detail hides diagnostics and uses exact camera intents', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.doesNotMatch(source, /onDiagnostics=\{input\.onOpenDiagnostics\}/);
  assert.match(source, /type CameraOperationalIntent/);
  assert.match(source, /cameraResourceId: camera\.id/);
  assert.match(source, /setRecordingCameraResourceId\(intent\.cameraResourceId\)/);
  assert.match(source, /setAlertCameraFilter\(intent\.cameraResourceId\)/);
  assert.match(source, /const authorizedAlerts =/);
  assert.match(source, /mapCameraDetailData\(result\.data as CanonicalCamera, authorizedAlerts\)/);
  assert.match(source, /void inspectResource\('alert', alertId, null, detailRoute\)/);
  assert.match(source, /cameraLabel=\{activeLiveSurface\?\.cameraLabel\}/);
  assert.match(source, /onOpenHistory=\{activeLiveSurface \? openActiveLiveHistory : undefined\}/);
  assert.doesNotMatch(source, /onSnapshot=/);
  assert.doesNotMatch(source, /onToggleAudio=/);
  assert.doesNotMatch(source, /onQualityPress=/);
  assert.match(source, /onLiveStopReason/);
  assert.match(source, /pausedLiveSurfaceRef/);
});
test('operational shell renders progressively while independent owner reads settle', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  const start = source.indexOf('async function loadOperationalData');
  const end = source.indexOf('async function loadMoreOperational', start);
  const loader = source.slice(start, end);
  assert.ok(loader.includes("setDataState({ status: 'ready', data: initial })"));
  assert.ok(loader.includes('const dashboardPromise = capture('));
  assert.ok(loader.includes('const camerasPromise = capture('));
  assert.ok(loader.includes('const alertsPromise = Promise.all(['));
  assert.ok(loader.includes('const visitsPromise = Promise.all(['));
  assert.ok(loader.includes('visitResults: result.ok ? result.data : []'));
  assert.ok(loader.includes('visitAggregate: aggregate'));
  assert.ok(loader.includes('const recordingsPromise = capture('));
  assert.ok(
    loader.indexOf("setDataState({ status: 'ready', data: initial })") <
      loader.indexOf('await Promise.all'),
  );
});

test('owner reads cannot render loading or failed resources as legitimate empty tabs', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(source, /settled: OperationalAvailability/);
  assert.match(source, /settle\('alerts'\)/);
  assert.match(source, /settle\('cameras'\)/);
  assert.match(source, /settle\('visits'\)/);
  assert.match(source, /settle\('recordings'\)/);
  assert.match(source, /if \(!input\.data\.settled\[key\]\)/);
  assert.match(source, /if \(!input\.data\.availability\[key\]\)/);
  assert.match(source, /Loading \${label}/);
  assert.match(source, /unavailable/);
});

test('a partial protected owner 401 revokes local authority and enters the repository session-expired state', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /if \(!result\.ok && isSessionExpiredError\(result\.error\)\)/);
  assert.match(source, /handleTerminalSessionError\(result\.error, currentSession\)/);
  assert.match(
    source,
    /activeSessionRef\.current = null;[\s\S]*resetTenantScopedUiState\(\);[\s\S]*clearLocalAuthorityForLogout\(\)/,
  );
  assert.match(source, /setStage\('session-expired'\)/);
  assert.match(source, /<FailureStateScreen[\s\S]*kind="session-expired"/);
  assert.match(
    source,
    /if \(stage === 'session-expired'\)[\s\S]*setStage\('discovery'\);[\s\S]*return true/,
  );
  const classifierStart = source.indexOf('function isSessionExpiredError');
  const classifierEnd = source.indexOf('function detailStateFromError', classifierStart);
  assert.doesNotMatch(source.slice(classifierStart, classifierEnd), /error\.status === 403/);
});

test('detail navigation restores its utility origin and cannot strand the global busy overlay', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(source, /detailReturnUtilityRef = useRef<UtilityRoute | null>(null)/);
  assert.match(
    source,
    /inspectResource\(target\.resourceType, target\.resourceId, returnUtility \?\? undefined\)/,
  );
  assert.match(source, /inspectResource\('camera', id, 'analytics'\)/);
  assert.match(
    source,
    /function closeDetail\(\)[\s\S]*setBusy\(false\)[\s\S]*setUtilityRoute\(returnUtility\)/,
  );
});

test('notification center uses the authoritative inbox and opaque server identities', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(source, /dependencies\.api\.listNotifications\(expectedSession/);
  assert.match(source, /dependencies\.api\.markNotificationsRead\(currentSession, normalized\)/);
  assert.match(source, /dependencies\.api\.markAllNotificationsRead\(currentSession, cutoff\)/);
  assert.match(source, /push\.handleIntent\(\{ notificationId: notification\.id \}, 'warm'\)/);
  assert.match(source, /const nextCursor = stringField\(result\.meta, 'nextCursor'\)/);
  assert.match(source, /loadNotifications\('more'\)/);
  assert.doesNotMatch(source, /function mapNotifications\(/);
  assert.doesNotMatch(source, /function notificationReadIds\(/);
  assert.doesNotMatch(source, /readNotificationIds:/);
  assert.doesNotMatch(
    source,
    /onMarkAllRead=\{\(\) =>[\s\S]*notificationCenter\.rows\.filter\([\s\S]*markNotificationIdsRead/,
  );
  assert.match(
    source,
    /\['alert', 'camera', 'recording', 'lnpr', 'report-delivery'\]\.includes\(target\)/,
  );
  assert.match(source, /target === 'lnpr'/);
  assert.match(source, /reportDeliveryPresentation\(notification\)/);
  assert.match(source, /result\.status === 'informational'/);
  assert.match(source, /notification\.category\?\.trim\(\)\.toLowerCase\(\) === 'system'/);
});

test('mark-all notifications is cutoff-bound, session-stale guarded, and authoritatively refreshed', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  const start = source.indexOf('async function markAllNotificationsRead()');
  const end = source.indexOf('function handleNotificationTapResult', start);
  const markAll = source.slice(start, end);

  assert.ok(start >= 0);
  assert.match(markAll, /const cutoff = new Date\(\)\.toISOString\(\)/);
  assert.match(markAll, /const requestId = \+\+notificationRequestRef\.current/);
  assert.match(markAll, /requestId !== notificationRequestRef\.current/);
  assert.match(markAll, /!sameSessionScope\(activeSessionRef\.current, currentSession\)/);
  assert.match(markAll, /dependencies\.api\.markAllNotificationsRead\(currentSession, cutoff\)/);
  assert.match(markAll, /await loadNotifications\('refresh', currentSession\)/);
  assert.doesNotMatch(markAll, /set\(normalized\)|rows: current\.rows\.map/);
  assert.match(source, /onMarkAllRead=\{\(\) => void markAllNotificationsRead\(\)\}/);
});

test('authenticated operational entry loads inbox independently for an honest unread badge', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(
    source,
    /if \(!session \|\| stage !== 'tabs'\) return;[\s\S]*loadNotifications\('initial', session\)/,
  );
  assert.match(source, /requestId !== notificationRequestRef\.current/);
  assert.match(source, /!sameSessionScope\(activeSessionRef\.current, expectedSession\)/);
});

test('notification lifecycle refreshes, resolves through one coordinator, and clears tenant state', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(source, /push\.handleIntent\(url, 'cold'\)/);
  assert.match(source, /push\.handleIntent\(url, 'warm'\)/);
  assert.match(source, /push\.handleIntent\(\{ notificationId: notification\.id \}, 'warm'\)/);
  assert.match(source, /push\.resumeAfterSiteSwitch\(currentSession, targetSiteId\)/);
  assert.match(source, /currentSiteId: \(\) => selectedSiteRef\.current/);
  assert.doesNotMatch(source, /notificationTap\.handleColdStartTap|notificationTap\.handleWarmTap/);
  assert.match(source, /onForegroundNotification:[\s\S]*loadNotifications\('refresh'\)/);
  assert.match(source, /nextState === 'active'[\s\S]*resumeForeground\(session\)/);
  assert.match(
    source,
    /async function resumeForeground[\s\S]*await refreshActiveSession\(currentSession\)[\s\S]*loadNotifications\('refresh', refreshed\)/,
  );
  assert.match(source, /function openNotificationCenter\(\)[\s\S]*loadNotifications/);
  assert.match(
    source,
    /setNotificationCenter\(\{ status: 'idle', rows: \[\], loadingMore: false \}\)/,
  );
  assert.match(source, /setNotificationResolver\(null\)/);
});

test('notification resolution renders explicit cancel, retry, denied, and unavailable states', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(source, /<NotificationResolverScreen/);
  assert.match(source, /onCancel=\{cancelNotificationResolution\}/);
  assert.match(source, /retryNotificationResolution/);
  assert.match(source, /state: 'deferred-auth'/);
  assert.match(source, /state: 'site-switch-required'/);
  assert.match(source, /confirmNotificationSiteSwitch/);
  assert.match(source, /notificationResolverFailureFromError\(error\)\.state/);
  assert.match(source, /notificationResolverCanRetry\(notificationResolver\.state\)/);
  assert.match(source, /result\.reason === 'cross-tenant-target'/);
  assert.match(source, /state: 'wrong-tenant'/);
  assert.match(source, /notificationResolveRequestRef\.current \+= 1/);
  assert.match(
    source,
    /if \(notificationResolver\) \{[\s\S]*cancelNotificationResolution\(\)[\s\S]*return true/,
  );
  assert.match(source, /notificationUnreadCount=\{notificationCenter\.rows\.filter/);
});

test('native mutation controls follow authoritative capability data', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(source, /hasAccessPermission\(access, 'alerts\.alerts\.write'\)/);
  assert.match(source, /hasAccessPermission\(access, 'recording\.signed_urls\.export'\)/);
  assert.match(source, /hasAccessPermission\(access, 'lpr\.visits\.annotate'\)/);
  assert.match(source, /confirmEscalateLnprVisit\(detailRoute\)/);
});

test('Settings and protected export operations fail closed and site selection is transactional', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  const settingsStart = source.indexOf('async function openSettings()');
  const settingsEnd = source.indexOf('async function persistSettings', settingsStart);
  const settings = source.slice(settingsStart, settingsEnd);
  assert.match(settings, /isAuthorizationError\(result\.error\)/);
  assert.match(settings, /invalidateExpiredSession\(currentSession\)/);

  const othersStart = source.indexOf('async function signOutOtherSessions()');
  const othersEnd = source.indexOf('async function signOutAllSessions()', othersStart);
  const others = source.slice(othersStart, othersEnd);
  assert.match(others, /handleTerminalSessionError\(result\.error, currentSession\)/);
  assert.match(others, /finally/);

  const exportStart = source.indexOf('async function refreshExportFlow');
  const exportEnd = source.indexOf('useEffect(() => {', exportStart);
  const exports = source.slice(exportStart, exportEnd);
  assert.ok(
    (exports.match(/handleTerminalSessionError\(result\.error, currentSession\)/g) ?? []).length >=
      2,
  );

  assert.match(source, /siteSelectionReturnRef = useRef<'settings' \| 'tabs' \| null>/);
  assert.match(source, /const returnRoute = siteSelectionReturnRef\.current/);
  assert.match(source, /setUtilityRoute\(returnRoute === 'settings' \? 'settings' : null\)/);
  assert.match(
    source,
    /siteSelectionReturnRef\.current = selectedSiteRef\.current \? 'settings' : null/,
  );
  assert.match(
    source,
    /siteSelectionReturnRef\.current = selectedSiteRef\.current \? 'tabs' : null/,
  );
});

test('LNPR list search, disposition, ordering, totals and pagination remain server authoritative', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(source, /async function loadLnprResults/);
  assert.match(source, /buildMobileLnprRequest\(\s*mergeMobileLnprQueryIntent/);
  assert.match(source, /filterIntent=\{input\.lnprFilterIntent\}/);
  assert.match(source, /onAnalyticsPress=\{input\.onOpenLnprAnalytics\}/);
  for (const field of [
    'siteId',
    'floorId',
    'zoneId',
    'cameraResourceId',
    'status',
    'from',
    'to',
    'search',
    'order',
  ])
    assert.match(source, new RegExp(field));
  assert.match(source, /cameraResourceId: values\.camera === 'all' \? undefined : values\.camera/);
  assert.match(
    source,
    /getLnprVisits\([\s\S]*request\.siteId,[\s\S]*request\.page,[\s\S]*request\.filters/,
  );
  assert.match(source, /lnprActiveQueryRef\.current = filters/);
  assert.match(source, /lnprAggregateFromMeta\(result\.meta\)/);
  assert.match(source, /visitResults: result\.data/);
  assert.match(source, /getLnprVisits\([\s\S]*nextPage,[\s\S]*lnprActiveQueryRef\.current/);
  assert.match(source, /input\.data\.visitResults\.map/);
  assert.doesNotMatch(source, /visit\.plate\.toLowerCase\(\)\.includes\(input\.lnprSearch/);
});

test('utility routes use their repository screen header without a duplicate operational header', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  const start = source.indexOf('if (utilityRoute)');
  const end = source.indexOf('const tabContent = renderTab', start);
  const utility = source.slice(start, end);
  assert.match(utility, /<View style={styles.app}>/);
  assert.doesNotMatch(utility, /<OperationalShell/);
});

test('analytics navigation is controller-owned and never fabricates occupancy or all-page totals', async () => {
  const source = await readFile(new URL('./NativeApp.tsx', import.meta.url), 'utf8');
  assert.match(source, /useState<AnalyticsSection>\('Overview'\)/);
  assert.match(source, /section=\{analyticsSection\}/);
  assert.match(source, /onSectionChange=\{setAnalyticsSection\}/);
  for (const section of ['Overview', 'Alerts', 'LNPR', 'Cameras', 'Occupancy'])
    assert.match(source, new RegExp(`input\\.onOpenAnalytics\\('${section}'\\)`));
  assert.match(source, /label: 'Alerts loaded'/);
  assert.match(source, /label: 'Cameras loaded'/);
  assert.match(source, /label: 'LNPR visits loaded'/);
  assert.match(source, /occupancy: undefined/);
  assert.doesNotMatch(source, /label: 'Operational coverage'/);
});

test('Lane 5 capabilities are authoritative at the native shell boundary', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  assert.match(source, /mobileCapabilities=\{analyticsCapabilitiesFrom/);
  assert.match(source, /section\.status !== 'unavailable'/);
  assert.match(source, /pushProviderCapability=\{mobilePushProviderCapability\(data\)\}/);
  assert.match(source, /record\(data\.dashboard\.capabilities\)\.push/);
  assert.match(source, /pushAvailable=\{false\}/);
});

test('dashboard cannot report optimal health while a required owner is incomplete or unavailable', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  for (const owner of ['dashboard', 'cameras', 'alerts', 'visits', 'recordings']) {
    assert.match(source, new RegExp(`'${owner}'`));
  }
  assert.match(source, /data\.settled\[owner\] && data\.availability\[owner\]/);
  assert.match(source, /const healthComplete = ownerDataComplete && cameraDataKnown/);
  assert.match(source, /const systemHealthLabel = !healthComplete[\s\S]*\? 'UNKNOWN'/);
  assert.match(source, /ownerReportsDegraded \|\| needsAttention > 0/);
});

test('Live surface recovery awaits shutdown and directly restarts current visible cameras once', async () => {
  const [source, liveScreenSource, livePreviewCardSource] = await Promise.all([
    readFile(sourceUrl, 'utf8'),
    readFile(liveScreenUrl, 'utf8'),
    readFile(livePreviewCardUrl, 'utf8'),
  ]);
  assert.match(
    source,
    /stage === 'tabs' &&\s*\(activeTab === 'Live' \|\| activeTab === 'Dashboard'\) &&\s*!utilityRoute &&\s*!detailRoute &&\s*!activeLiveSurface &&\s*appIsActive/,
  );
  assert.match(source, /livePreviewEnabled: appIsActive && !activeLiveSurface/);
  assert.doesNotMatch(
    source,
    /livePreviewEnabled: appIsActive && activeLiveSurface\?\.sessionState !== 'live'/,
  );
  assert.doesNotMatch(
    source,
    /stage === 'tabs' && activeTab === 'Live' && !utilityRoute && !detailRoute && appIsActive/,
  );
  assert.match(
    source,
    /setLivePreviewMode\(settingsPreferencesFrom\(preferences\)\.autoStartLive \? 'live' : 'off'\)/,
  );
  assert.doesNotMatch(
    source,
    /setLivePreviewMode\(settingsPreferencesFrom\(preferences\)\.autoStartLive \? 'live' : 'data-saver'\)/,
  );
  assert.match(source, /`dashboard-card:\$\{feed\.id\}`/);
  assert.match(
    source,
    /previewEnabled=\{input\.livePreviewEnabled && input\.livePreviewMode === 'live'\}/,
  );
  assert.match(source, /liveGridShutdownRef\.current = stopAllLiveGrid\(\)\.then/);
  assert.match(source, /void liveGridShutdownRef\.current\.then/);
  assert.match(source, /generation !== liveGridLifecycleGenerationRef\.current/);
  assert.match(source, /const liveGridRestartRequiredRef = useRef\(false\)/);
  assert.match(
    source,
    /const activeTabRef = useRef\(activeTab\);\s*activeTabRef\.current = activeTab;/,
  );
  assert.match(
    source,
    /live_shutdown_started[\s\S]*activeTab: activeTabRef\.current[\s\S]*live_shutdown_completed[\s\S]*activeTab: activeTabRef\.current/,
  );
  assert.match(source, /\}, \[liveGridPool, liveGridStopArbiter\]\);/);
  assert.match(
    source,
    /if \(wasActive && !liveGridSurfaceActive\) \{[\s\S]*liveGridRestartRequiredRef\.current = true;[\s\S]*liveGridVisibilityFrozenRef\.current = true;[\s\S]*liveGridShutdownRef\.current = stopAllLiveGrid/,
  );
  assert.match(
    source,
    /else if \(!wasActive && liveGridSurfaceActive\) \{\s*liveGridRestartRequiredRef\.current = false;[\s\S]*void liveGridShutdownRef\.current\.then/,
  );
  assert.doesNotMatch(
    source,
    /if \(!liveGridRestartRequiredRef\.current\) \{\s*liveGridVisibilityFrozenRef\.current = false;\s*return;/,
  );
  assert.equal(
    Array.from(source.matchAll(/liveGridRestartRequiredRef\.current = true/g)).length,
    1,
  );
  assert.equal(Array.from(source.matchAll(/visible_camera_restart_requested/g)).length, 1);
  assert.match(source, /visibleLiveGridCamerasRef\.current/);
  assert.match(source, /startLiveGridPreview\([\s\S]*live-lifecycle-coordinator:/);
  assert.match(
    source,
    /owner\.startsWith\('live-card-'\)[\s\S]*if \(!liveGridSurfaceActiveRef\.current\) \{[\s\S]*liveGridVisibilityFrozenRef\.current = true;[\s\S]*visibleLiveGridCamerasRef\.current =/,
  );
  assert.match(source, /visible_camera_ownership_acquired[\s\S]*visibilityFrozen:/);
  assert.match(
    source,
    /owner\.startsWith\('live-card-'\)[\s\S]*visibleLiveGridCamerasRef\.current =\s*[\s\S]*visible_camera_ownership_acquired[\s\S]*visibleCameraCount:/,
  );
  assert.doesNotMatch(
    source,
    /visible_camera_ownership_acquired[\s\S]{0,240}canonicalCameraResourceId/,
  );
  assert.match(
    source,
    /if \(!nextIsActive\) liveGridVisibilityFrozenRef\.current = true;[\s\S]*appIsActiveRef\.current = nextIsActive;[\s\S]*setAppIsActive\(nextIsActive\)/,
  );
  assert.match(
    source,
    /const retainedVisibleCameras = visibleLiveGridCamerasRef\.current;[\s\S]*for \(const camera of retainedVisibleCameras\)[\s\S]*startLiveGridPreview\([\s\S]*liveGridVisibilityFrozenRef\.current = false;/,
  );
  assert.doesNotMatch(
    source,
    /if \(appIsActiveRef\.current\) \{[\s\S]*visibleLiveGridCamerasRef\.current = \[\];[\s\S]*liveGridVisibilityFrozenRef\.current = false;/,
  );
  assert.match(source, /if \(mode === 'off'\) \{[\s\S]*visibleLiveGridCamerasRef\.current = \[\];/);
  assert.doesNotMatch(source, /reportVisibleLiveGridCameras|onVisibleLiveGridCamerasChange/);
  assert.doesNotMatch(liveScreenSource, /onVisiblePreviewCamerasChange|visiblePreviewCameras/);
  assert.match(
    source,
    /owner\.startsWith\('live-card-'\) && !liveGridVisibilityFrozenRef\.current[\s\S]*visibleLiveGridCamerasRef\.current = visibleLiveGridCamerasRef\.current\.filter/,
  );
  assert.match(
    livePreviewCardSource,
    /onStartStreamPreviewRef\.current = props\.onStartStreamPreview;[\s\S]*onStopStreamPreviewRef\.current = props\.onStopStreamPreview;[\s\S]*cameraRef\.current = props\.camera;/,
  );
  assert.match(
    livePreviewCardSource,
    /void startStreamPreview[\s\S]*return \(\) => \{\s*active = false;\s*setStreamUrl\(undefined\);\s*\};[\s\S]*useEffect\(\(\) => \{\s*if \(!streamPreviewActive\) return;\s*const ownedCamera = cameraRef\.current;[\s\S]*onStopStreamPreviewRef\.current\?\.\(ownedCamera, ownerIdRef\.current\)/,
  );
  assert.doesNotMatch(
    livePreviewCardSource,
    /\[[^\]]*props\.onStartStreamPreview[^\]]*\]|\[[^\]]*props\.onStopStreamPreview[^\]]*\]/,
  );
  assert.doesNotMatch(source, /liveGridLifecycleEpoch/);
  assert.match(source, /visible_camera_restart_requested/);
  assert.match(source, /visible_camera_restart_started/);
  assert.match(source, /visible_camera_restart_completed/);
});
