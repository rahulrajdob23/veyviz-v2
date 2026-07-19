import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const source = (name) => readFile(path.join(root, name), 'utf8');

test('phase-one additional screens are native repository-design implementations', async () => {
  const [
    analytics,
    notifications,
    resolver,
    settings,
    evidence,
    evidenceVideo,
    exports,
    failure,
    confirmation,
    screenIndex,
  ] = await Promise.all([
    source('AnalyticsScreen.tsx'),
    source('NotificationsScreen.tsx'),
    source('NotificationResolverScreen.tsx'),
    source('SettingsScreen.tsx'),
    source('EvidenceViewerScreen.tsx'),
    source('../media/NativeAlertEvidenceVideoSurface.tsx'),
    source('ExportWorkflowScreen.tsx'),
    source('FailureStateScreen.tsx'),
    source('../components/ConfirmationDialog.tsx'),
    source('index.ts'),
  ]);
  assert.match(analytics, /Overview.*Alerts.*Cameras.*Occupancy.*LNPR/s);
  assert.match(analytics, /section: AnalyticsSection/);
  assert.match(analytics, /onSectionChange: \(section: AnalyticsSection\) => void/);
  assert.doesNotMatch(analytics, /useState<AnalyticsSection>/);
  assert.match(analytics, /props\.alertCounts/);
  assert.match(analytics, /props\.cameras/);
  assert.match(analytics, /props\.visits/);
  assert.match(analytics, /Camera online status is not occupancy and is never substituted here/);
  assert.match(analytics, /no activity ranking is inferred/);
  assert.match(analytics, /currently loaded alert results/);
  assert.match(analytics, /analyticsColumnCount\(width, fontScale\)/);
  assert.match(analytics, /dimensions\.minimumTouchTarget/);
  assert.match(analytics, /Alert Frequency/);
  assert.match(analytics, /Alert Volume Trend/);
  assert.match(analytics, /Traffic Trend/);
  assert.match(analytics, /Zone Breakdown/);
  assert.match(analytics, /Plate Category Breakdown/);
  assert.match(analytics, /Busiest Traffic Lanes/);
  assert.match(analytics, /OperationalNavigation/);
  assert.match(analytics, /notifications-none/);
  assert.doesNotMatch(analytics, /Busiest cameras|Operational coverage/);
  assert.doesNotMatch(analytics, /Math\.random|fake|mockData/i);
  assert.match(notifications, /onMarkAllRead/);
  assert.match(notifications, /onNotificationPress\(item\)/);
  assert.match(notifications, /SectionList/);
  assert.match(notifications, /scrollEnabled=\{false\}/);
  assert.match(notifications, /Mark all as read/);
  assert.doesNotMatch(notifications, /Mark loaded as read/);
  assert.match(notifications, /const canMarkAll = unread > 0 \|\| Boolean\(props\.hasMore\)/);
  assert.match(notifications, /'Today', 'Yesterday', 'Earlier'/);
  assert.match(notifications, /'loading'.*'refreshing'.*'partial'.*'offline'.*'error'/s);
  assert.match(notifications, /notifications\.mark-all/);
  assert.match(notifications, /notifications\.load-more/);
  assert.match(notifications, /accessibilityValue=\{\{ text: item\.read \? 'Read' : 'Unread' \}\}/);
  assert.match(notifications, /useWindowDimensions/);
  assert.doesNotMatch(notifications, /server push provider|device registration|Â/);
  assert.match(
    resolver,
    /'resolving'.*'deferred-auth'.*'site-switch-required'.*'retryable-error'.*'denied'.*'unavailable'/s,
  );
  assert.match(resolver, /notification-resolver\.switch-site/);
  assert.match(resolver, /Resolving secure link\.\.\./);
  assert.match(
    resolver,
    /Notification details appear only after your current workspace and permissions are\s+verified/,
  );
  assert.match(resolver, /notification-resolver\.cancel/);
  assert.match(resolver, /notification-resolver\.retry/);
  assert.match(resolver, /AccessibilityInfo\.isReduceMotionEnabled/);
  assert.match(resolver, /ScrollView/);
  assert.doesNotMatch(resolver, /Â|Ã|â€¦/);
  assert.match(await source('index.ts'), /export \* from '\.\/NotificationResolverScreen';/);
  for (const intent of [
    'onUpdatePreferences',
    'onClearCache',
    'onSignOutOthers',
    'onSignOutAll',
    'onSignOut',
  ])
    assert.match(settings, new RegExp(intent));
  assert.match(settings, /pushAvailable/);
  assert.match(settings, /SettingsConfirmation/);
  for (const confirmationKind of ['sign-out', 'sign-out-others', 'sign-out-all', 'clear-cache'])
    assert.match(settings, new RegExp(confirmationKind));
  assert.match(settings, /props\.onChangeSite \? \(/);
  assert.doesNotMatch(settings, /onPress=\{props\.onSignOut\}/);
  assert.doesNotMatch(settings, /onPress=\{props\.onClearCache\}/);
  assert.match(confirmation, /accessibilityViewIsModal/);
  assert.match(confirmation, /confirmation-dialog\.confirm/);
  for (const kind of [
    'session-expired',
    'maintenance',
    'permission-denied',
    'offline',
    'storage-full',
    'generic-error',
  ])
    assert.match(failure, new RegExp(kind));
  assert.match(failure, /accessibilityRole="alert"/);
  assert.match(failure, /accessibilityLiveRegion="assertive"/);
  assert.match(failure, /useWindowDimensions/);
  assert.match(screenIndex, /FailureStateScreen/);
  assert.doesNotMatch(screenIndex, /MfaScreen/);
  assert.match(evidence, /onDownload/);
  assert.match(evidence, /onShare/);
  assert.match(evidence, /onPlayClip/);
  assert.match(evidence, /onOpenRecordings/);
  assert.match(evidence, /<Image/);
  assert.match(evidence, /previewUri/);
  assert.match(evidence, /NativeAlertEvidenceVideoSurface/);
  assert.match(evidence, /Still \+ video evidence/);
  assert.match(evidence, /This alert has no still or video evidence/);
  assert.match(evidence, /Playback, download, and sharing are separate permission-checked actions/);
  assert.match(evidence, /Event timeline/);
  assert.doesNotMatch(evidence, /\bREC\b|Capture sequence|event frame/);
  assert.match(evidenceVideo, /useVideoPlayer\(props\.source/);
  assert.match(evidenceVideo, /nativeControls/);
  assert.match(evidenceVideo, /allowsFullscreen/);
  assert.match(evidenceVideo, /staysActiveInBackground = false/);
  assert.match(evidenceVideo, /surfaceType="textureView"/);
  assert.match(exports, /'setup'.*'queued'.*'running'.*'downloaded'.*'shared'.*'failed'/s);
  for (const intent of ['onInitiate', 'onRefresh', 'onDownloadAgain', 'onShare'])
    assert.match(exports, new RegExp(intent));
  assert.doesNotMatch(exports, /https?:\/\/|Bearer |accessToken/);
});

test('additional screen shell scrolls dynamic content above system navigation', async () => {
  const primitives = await source('AdditionalScreenPrimitives.tsx');
  assert.match(primitives, /ScrollView/);
  assert.match(primitives, /paddingBottom: spacing\.xl/);
  assert.match(primitives, /dimensions\.minimumTouchTarget/);
  assert.doesNotMatch(primitives, /position:\s*'absolute'.*bottom:/s);
});
