import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('live camera status is independent from preview availability', async () => {
  const [source, card, preview, pool] = await Promise.all([
    readFile(new URL('./LiveScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/LivePreviewCard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../hooks/useNativeSdPreview.ts', import.meta.url), 'utf8'),
    readFile(new URL('../media/nativeLiveGridPlaybackPool.ts', import.meta.url), 'utf8'),
  ]);

  assert.match(source, /<LivePreviewCard/);
  assert.match(source, /PHONE_PREVIEW_BUDGET = 4/);
  assert.match(source, /TABLET_PREVIEW_BUDGET = 6/);
  assert.match(source, /calculateLiveGridLayout\(width, fontScale\)/);
  assert.match(source, /minimumReadableCardWidth = fontScale >= 1\.5 \? 264/);
  assert.match(source, /viewAreaCoveragePercentThreshold: 1/);
  assert.doesNotMatch(source, /itemVisiblePercentThreshold/);
  assert.match(source, /if \(!row\.isViewable\) continue/);
  assert.match(card, /previewPaused = !offline && !props\.activePreview/);
  assert.match(source, /onViewableItemsChanged=/);
  assert.match(source, /const pinnedSolePreviewKey = soleEligiblePreviewKey\(sections\)/);
  assert.match(
    source,
    /rows\.length !== 1[\s\S]*eligible\.length === 1 && camerasFromRow\(rows\[0\]\)\.length === 1/,
  );
  assert.match(
    source,
    /pinnedSolePreviewKey === previewKey\(camera\)[\s\S]*activePreviewKeys\.has\(previewKey\(camera\)\)/,
  );
  assert.match(source, /camerasFromRow\(row\)/);
  assert.match(source, /camerasFromRow\(item\)/);
  assert.match(card, /active: imagePreviewActive/);
  assert.match(card, /Preview paused outside the visible grid/);
  assert.match(card, /props\.camera\.status === 'offline'/);
  assert.match(card, /preview\.status === 'live'/);
  assert.match(card, /MOTION/);
  assert.doesNotMatch(card, /SECURE PREVIEW CONNECTING/);
  assert.match(card, /measuredCardStyle/);
  assert.match(card, /const renderedStreamUrl = props\.externalStreamUrl \|\| streamUrl/);
  assert.match(card, /if \(result\.ok\) \{[\s\S]*setStreamState\(\{ status: 'live' \}\)/);
  assert.doesNotMatch(
    card,
    /onStartStreamPreview\(props\.camera, \(next\) => \{[^}]*setStreamState\(\{ status: 'live' \}\)/,
  );
  assert.match(card, /<NativeRtcView/);
  assert.match(card, /props\.onStartStreamPreview/);
  assert.match(card, /props\.onStopStreamPreview/);
  assert.match(preview, /requestTicket/);
  assert.match(preview, /new WebSocket\(endpoint, \[`ticket\.\$\{ticket\.data\.ticket\}`\]\)/);
  assert.match(pool, /DEFAULT_MAX_SESSIONS = 6/);
  assert.match(pool, /Math\.min\(8,/);
  assert.match(pool, /resourceId: camera\.resourceId/);
  assert.match(pool, /agentId: camera\.agentId/);
  assert.match(pool, /cameraId/);
  assert.match(pool, /createReactNativeWebRtcVideoAdapter/);
  assert.match(pool, /Promise\.allSettled/);
  assert.match(source, /playbackEvent={props\.playbackEvents\?\.\[camera\.id\]}/);
  assert.match(card, /props\.playbackEvent\?\.state === 'recovering'[\s\S]*'RECOVERING'/);
  assert.match(card, /props\.playbackEvent\?\.state === 'unavailable'[\s\S]*'UNAVAILABLE'/);
  assert.match(card, /renderedStreamUrl[\s\S]*'LIVE'/);
  assert.match(card, /playbackReason\(props\.playbackEvent\.reason/);
  assert.match(card, /: 'CONNECTING'/);
  const playbackEventContract =
    card.match(/readonly playbackEvent\?: \{[\s\S]*?\n  \};/)?.[0] ?? '';
  assert.ok(playbackEventContract);
  assert.doesNotMatch(playbackEventContract, /streamToken|whepEndpoint|sdp|bearer/i);

  assert.doesNotMatch(card, /!preview\.imageUri[^\n]+offline/);
});

test('dashboard and operational counts describe complete active scope', async () => {
  const [app, dashboard, alerts] = await Promise.all([
    readFile(new URL('../NativeApp.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./DashboardScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./AlertsScreen.tsx', import.meta.url), 'utf8'),
  ]);

  assert.match(app, /const useAggregateHealth = Boolean/);
  assert.match(app, /snapshotTotal > data\.cameras\.length/);
  assert.match(app, /systemHealthLabel = !healthComplete/);
  assert.match(
    app,
    /stage === 'tabs'[\s\S]*activeTab === 'Live'[\s\S]*!utilityRoute[\s\S]*!detailRoute[\s\S]*appIsActive/,
  );
  assert.match(app, /wasActive && !liveGridSurfaceActive[\s\S]*stopAllLiveGrid\(\)/);
  assert.doesNotMatch(app, /nextState !== 'active'\) void stopAllLiveGrid\(\)/);
  assert.match(app, /cameraStatus\(camera\) === 'live'/);
  assert.match(app, /feedCount: cameraDataKnown\s*\? \(numberField\(dashboardCameras, 'total'\)/);
  assert.match(app, /activeAlerts\.slice\(0, 5\)/);
  assert.match(app, /\.filter\(isActiveAlert\)/);
  assert.match(app, /vehicle events loaded/);
  assert.match(app, /mergeCanonicalRows/);
  assert.match(dashboard, /VIEW ALL \(\{props\.feedCount\}\)/);
  assert.match(
    dashboard,
    /dashboardCountPresentation\(\{\s*total: props\.feedCount,\s*returned: props\.feedReturnedCount/,
  );
  assert.match(dashboard, /feedCounts\.label\.toUpperCase\(\)/);
  assert.match(dashboard, /incidentCounts\.label\.toUpperCase\(\)/);
  assert.match(dashboard, /props\.incidentCount/);
  assert.match(dashboard, /<DashboardRtcView/);
  assert.match(
    dashboard,
    /<View style=\{styles\.feedMedia\}[\s\S]*?<\/View>\s*<View style=\{styles\.feedLabel\}/,
  );
  const feedLabelStyle = dashboard.match(/feedLabel: \{[\s\S]*?\n  \},/)?.[0] ?? '';
  assert.ok(feedLabelStyle);
  assert.doesNotMatch(feedLabelStyle, /position: 'absolute'/);
  assert.match(feedLabelStyle, /borderTopWidth: 1/);
  assert.match(dashboard, /onStartFeedPreview/);
  assert.match(dashboard, /const startPreviewRef = useRef\(onStartPreview\)/);
  assert.match(dashboard, /const stopPreviewRef = useRef\(onStopPreview\)/);
  assert.doesNotMatch(
    dashboard,
    /\[feed\.agentId, feed\.cameraId, feed\.id, feed\.online, onStartPreview/,
  );
  assert.match(dashboard, /accessibilityRole="button"[\s\S]*action\.onPress/);
  for (const callback of [
    'onAnalyticsOverview',
    'onAnalyticsAlerts',
    'onAnalyticsLnpr',
    'onAnalyticsCameras',
    'onAnalyticsOccupancy',
  ])
    assert.match(dashboard, new RegExp(callback));
  assert.match(dashboard, /<ScrollView[\s\S]*contentContainerStyle=\{styles\.analyticsRow\}/);
  assert.match(alerts, /No matching alerts/);
  assert.match(alerts, /complete total unavailable/);
  assert.match(alerts, /props\.totalCount/);
  assert.match(alerts, /Search alerts/);
  assert.match(alerts, /All statuses/);
  assert.match(alerts, /Sort oldest alerts first/);
});

test('alert filters use an isolated authoritative result set and never filter dashboard analytics rows', async () => {
  const app = await readFile(new URL('../NativeApp.tsx', import.meta.url), 'utf8');

  assert.match(app, /alerts: CanonicalAlert\[\];[\s\S]*alertResults: CanonicalAlert\[\]/);
  assert.match(app, /dependencies\.api\.getAlerts\(currentSession, siteId\)/);
  assert.match(app, /dependencies\.api\.getAlerts\(currentSession, siteId, 1, alertFilters\)/);
  assert.match(app, /dependencies\.api\.getAlertAggregate\(currentSession, siteId, alertFilters\)/);
  assert.match(app, /const alerts = input\.data\.alertResults/);
  assert.match(app, /const activeAlerts = data\.availability\.alerts[\s\S]*data\.alerts\.filter/);
  assert.match(app, /loadAlertResults\('reset'/);
  assert.doesNotMatch(app, /loadAlertResults[\s\S]{0,250}getDashboard/);
  assert.match(app, /alertQueryRequestRef/);
  assert.match(app, /buildAlertFilters\(alertFilterStateRef\.current, Date\.now\(\)\)/);
});

test('recordings empty state appears only when there are no rows', async () => {
  const source = await readFile(new URL('./RecordingsScreen.tsx', import.meta.url), 'utf8');

  assert.match(source, /props\.recordings\.length === 0 && props\.emptyMessage/);
  assert.match(source, /useWindowDimensions/);
  assert.match(source, /width >= 768 \? 2 : 1/);
  assert.match(source, /<ScrollView[\s\S]*horizontal/);
  assert.match(source, /MaterialIcon name="corporate-fare"/);
  assert.doesNotMatch(source, /ÃƒÂ¢|ÃƒÆ’|Ã¯Â¿Â½/);
});

test('optional controls are not rendered as inert buttons', async () => {
  const [live, alerts, dashboard, lnpr, recordings] = await Promise.all([
    readFile(new URL('./LiveScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./AlertsScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./DashboardScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./LnprScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./RecordingsScreen.tsx', import.meta.url), 'utf8'),
  ]);

  assert.match(live, /onPress=\{\(\) => setFloorSheetOpen\(true\)\}/);
  assert.match(live, /onPress=\{\(\) => setZoneSheetOpen\(true\)\}/);
  assert.match(live, /accessibilityLabel="Search live cameras"/);
  assert.match(live, /accessibilityLabel="Clear live camera search"/);
  assert.match(live, /<OperationalFilterSheet/);
  assert.match(alerts, /props\.onSeverityPress \? \(/);
  assert.match(alerts, /props\.onAlertAction && item\.actionLabel !== 'Acknowledged'/);
  assert.match(dashboard, /props\.onViewAllFeeds \? \(/);
  assert.doesNotMatch(dashboard, /`r`n/);
  assert.match(lnpr, /props\.onPrimaryAction \|\| props\.onSecondaryAction/);
  assert.match(lnpr, /props\.onFilterPress \? \(\s*<Pressable/);
  assert.match(lnpr, /const loadMore = props\.onLoadMore \?\? props\.onLoadArchived/);
  assert.match(lnpr, /ListFooterComponent=\{[\s\S]*loadMore \? \(/);
  assert.match(lnpr, /LOAD MORE VISITS/);
  assert.match(recordings, /props\.onScopePress \? \(\s*<Pressable/);
});

test('LNPR feed is an authoritative query surface with responsive and failure-state contracts', async () => {
  const [lnpr, history, screenIndex] = await Promise.all([
    readFile(new URL('./LnprScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./VehicleHistoryScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./index.ts', import.meta.url), 'utf8'),
  ]);

  assert.match(lnpr, /totalCount\?: number/);
  assert.match(lnpr, /'refreshing'[\s\S]*'partial'[\s\S]*'unavailable'/);
  assert.match(lnpr, /onDispositionChange\?:/);
  assert.match(lnpr, /onOrderChange\?:/);
  assert.match(lnpr, /<RefreshControl/);
  assert.match(lnpr, /dimensions\.minimumTouchTarget/);
  assert.doesNotMatch(lnpr, /ÃƒÆ’Ã‚Â¢|ÃƒÆ’Ã†â€™|ÃƒÂ¯Ã‚Â¿Ã‚Â½/);

  assert.match(history, /export function VehicleHistoryScreen/);
  assert.match(history, /width >= 768 && fontScale < 1\.5 \? 2 : 1/);
  assert.match(history, /totalCount\?: number/);
  assert.match(history, /onOpenSighting\?:/);
  assert.match(history, /Image unavailable/);
  assert.match(history, /Access restricted/);
  assert.match(history, /dimensions\.minimumTouchTarget/);
  assert.doesNotMatch(history, /ÃƒÆ’Ã‚Â¢|ÃƒÆ’Ã†â€™|ÃƒÂ¯Ã‚Â¿Ã‚Â½/);
  assert.match(screenIndex, /VehicleHistoryScreen/);
});

test('tenant discovery exposes busy and validation state accessibly', async () => {
  const [screen, field] = await Promise.all([
    readFile(new URL('./TenantDiscoveryScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/TextField.tsx', import.meta.url), 'utf8'),
  ]);

  assert.match(screen, /loading=\{submitting\}/);
  assert.match(screen, /editable=\{!submitting\}/);
  assert.match(screen, /errorMessage=\{errorMessage \?\? undefined\}/);
  assert.match(screen, /Use organization code/);
  assert.match(screen, /Use work email/);
  assert.match(screen, /Secure workspace discovery/);
  assert.doesNotMatch(screen, /All systems operational/);
  assert.match(screen, /accessibilityRole="link" onPress=\{onTerms\}/);
  assert.match(screen, /accessibilityRole="link" onPress=\{onPrivacy\}/);
  assert.match(screen, /behavior=\{Platform\.OS === 'ios' \? 'padding' : 'height'\}/);
  assert.match(screen, /scrollResponderScrollNativeHandleToKeyboard/);
  assert.match(screen, /Keyboard\.addListener/);
  assert.match(screen, /event\.endCoordinates\.height/);
  assert.match(screen, /keyboardInset \+ dimensions\.largeActionHeight/);
  assert.match(
    screen,
    /dimensions\.actionHeight \+ dimensions\.largeActionHeight \+ spacing\.stackLg/,
  );
  assert.match(screen, /style=\{styles\.legalLink\}/);
  assert.match(screen, /minHeight: dimensions\.actionHeight/);
  assert.match(screen, /minWidth: dimensions\.actionHeight/);
  assert.match(field, /accessibilityLiveRegion="polite"/);
  assert.match(field, /accessibilityRole="alert"/);
});

test('authentication screen uses browser-free native credentials with secure input', async () => {
  const auth = await readFile(new URL('./AuthScreen.tsx', import.meta.url), 'utf8');
  assert.match(auth, /TextInput/);
  assert.match(auth, /accessibilityLabel="Operator ID or email"/);
  assert.match(auth, /accessibilityLabel="Password"/);
  assert.match(auth, /secureTextEntry/);
  assert.match(auth, /autoComplete="password"/);
  assert.match(auth, /accessibilityLabel="Sign in"/);
  assert.match(auth, /KeyboardAvoidingView/);
  assert.match(auth, /keyboardShouldPersistTaps="handled"/);
  assert.doesNotMatch(auth, /system browser|open_in_browser|Continue securely/i);
  assert.match(auth, /accessibilityLabel="Back, change workspace"/);
  assert.match(auth, /onBack/);
  assert.match(auth, /disabled=\{submitting \|\| !operatorId\.trim\(\) \|\| !authorizationKey\}/);
  assert.match(auth, /maxWidth: 420/);
  assert.ok(auth.includes('© 2024 Veyviz Intelligence Systems. All rights reserved.'));
  assert.match(auth, /<MaterialIcon name="security"/);
});

test('dashboard alerts and LNPR adapt to narrow screens and large text', async () => {
  const [dashboard, alerts, lnpr] = await Promise.all([
    readFile(new URL('./DashboardScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./AlertsScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./LnprScreen.tsx', import.meta.url), 'utf8'),
  ]);
  for (const source of [dashboard, alerts, lnpr]) {
    assert.match(source, /useWindowDimensions/);
    assert.match(source, /fontScale >= 1\.5/);
    assert.match(source, /compact && styles\.stackColumn/);
  }
  assert.match(dashboard, /criticalImageCompact/);
  assert.match(alerts, /imageCompact/);
  assert.match(lnpr, /imageCompact/);
});

test('operational header overflow and logout remain reachable with large text', async () => {
  const source = await readFile(
    new URL('../components/OperationalNavigation.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /compactActions = width < 520 \|\| fontScale >= 1\.3/);
  assert.match(source, /accessibilityLabel="More actions"/);
  assert.match(source, /accessibilityRole="menu"/);
  assert.match(source, /<ScrollView[\s\S]*accessibilityViewIsModal/);
  assert.match(source, /animationType=\{reduceMotion \? ['"]none['"] : ['"]fade['"]\}/);
  assert.match(source, /confirmationActionsCompact/);
  assert.match(source, /\{onOpenAnalytics \? \(/);
  assert.match(source, /height - spacing\.gutterMobile \* 2/);
});

test('live grid, fullscreen, and diagnostics expose production UI contracts without inert controls', async () => {
  const [live, card, fullscreen, diagnostics, screenIndex] = await Promise.all([
    readFile(new URL('./LiveScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/LivePreviewCard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../media/NativeLiveVideoSurface.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./CameraDiagnosticsScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./index.ts', import.meta.url), 'utf8'),
  ]);

  assert.match(live, /previewMode\?: LivePreviewMode/);
  assert.match(
    live,
    /reduceLiveViewablePreviewKeys\(current, next, eligiblePreviewKeyCountRef\.current\)/,
  );
  assert.match(live, /next\.size === 0 && eligiblePreviewKeyCount > 0/);
  assert.match(live, /if \(!current\.has\(key\)\) changed = true/);
  assert.doesNotMatch(live, /setTimeout[\s\S]{0,160}activePreviewKeys/);
  assert.match(live, /onPreviewModeChange\?: \(mode: LivePreviewMode\)/);
  assert.match(live, /compareOptionalOrder\(left\.displayOrder, right\.displayOrder\)/);
  assert.match(live, /cameraRow: \{ alignItems: 'flex-start'/);
  assert.match(
    card,
    /minHeight: props\.cardWidth \* \(9 \/ 16\) \+ dimensions\.minimumTouchTarget/,
  );
  assert.match(card, /streamState\.status === 'unavailable' \|\| !props\.onStartStreamPreview/);
  assert.doesNotMatch(card, /SECURE PREVIEW CONNECTING/);

  const mediaEnd = card.indexOf('<View style={styles.footer}>');
  const footerEnd = card.indexOf('</Pressable>', mediaEnd);
  assert.ok(mediaEnd > card.indexOf('<View style={styles.mediaFrame}>'));
  assert.doesNotMatch(card.slice(0, mediaEnd), /styles\.fullscreenGlyph/);
  assert.match(card.slice(mediaEnd, footerEnd), /styles\.fullscreenGlyph/);

  assert.match(fullscreen, /cameraLabel\?: string/);
  assert.match(fullscreen, /sessionState\?: NativeLiveSessionState/);
  assert.match(fullscreen, /BackHandler\.addEventListener\('hardwareBackPress'/);
  assert.match(fullscreen, /onTeardown\?: \(\) => void/);
  assert.match(fullscreen, /<Modal[\s\S]*presentationStyle="fullScreen"/);
  assert.match(fullscreen, /accessibilityLabel="Live stream status"/);
  assert.doesNotMatch(fullscreen, /accessibilityLabel="Live playback position"/);
  assert.doesNotMatch(fullscreen, /position: 'absolute'[\s\S]*liveStatus/);
  assert.match(fullscreen, /props\.onSnapshot \? \([\s\S]*<FullscreenControl/);
  assert.match(fullscreen, /props\.onOpenHistory \? \([\s\S]*<FullscreenControl/);
  assert.doesNotMatch(fullscreen, /Snapshot unavailable/);
  assert.doesNotMatch(fullscreen, /Audio unavailable/);

  assert.match(diagnostics, /No authoritative diagnostics were supplied/);
  assert.match(diagnostics, /recentErrors === undefined/);
  assert.match(diagnostics, /availableValue\(value\.value\)/);
  assert.match(diagnostics, /BackHandler\.addEventListener\('hardwareBackPress'/);
  assert.match(diagnostics, /disabled=\{!action\.onPress\}/);
  assert.match(screenIndex, /CameraDiagnosticsScreen/);
});

test('filters remain reachable and MFA stays browser-owned rather than a native route', async () => {
  const [filter, mfa, screenIndex] = await Promise.all([
    readFile(new URL('../components/OperationalFilterSheet.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./MfaScreen.tsx', import.meta.url), 'utf8'),
    readFile(new URL('./index.ts', import.meta.url), 'utf8'),
  ]);
  assert.match(filter, /<ScrollView/);
  assert.ok(filter.includes("edges={['top', 'right', 'bottom', 'left']}"));
  assert.match(filter, /AccessibilityInfo.isReduceMotionEnabled/);
  assert.match(filter, /sections\.map/);
  assert.match(filter, /selectedValues/);
  assert.match(filter, /onApplyValues/);
  assert.match(filter, /Reset all/);
  assert.match(filter, /dimensions\.minimumTouchTarget/);
  assert.match(mfa, /@deprecated Design reference only/);
  assert.match(mfa, /system-browser OIDC\/PKCE/);
  assert.match(mfa, /scopeLabel = 'HQ > Sector A'/);
  assert.match(mfa, /sent to your registered email address/);
  assert.match(mfa, /maxWidth: 448/);
  assert.match(mfa, /minHeight: 56/);
  assert.doesNotMatch(screenIndex, /MfaScreen/);
});

test('native JSX does not emit horizontal whitespace as a structural text child', async () => {
  const files = [
    './LnprScreen.tsx',
    './VehicleHistoryScreen.tsx',
    './RecordingsScreen.tsx',
    './details/AlertDetailScreen.tsx',
    './details/LnprEventDetailScreen.tsx',
  ];
  for (const file of files) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /<\/[A-Za-z][^>]*>[ \t]+(?=[<{])/, file);
    assert.doesNotMatch(source, /\}[ \t]+\{/, file);
  }
});
