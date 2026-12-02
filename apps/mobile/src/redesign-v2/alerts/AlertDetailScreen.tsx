import { useAppLanguage } from '../i18n';
import { alertText } from '../i18n/catalogs/alerts';
import { useTranslation } from 'react-i18next';
// apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx
//
// Self-fetching, like RecordingPlayerScreen: this is the entry point a push
// notification or a deep link lands on directly, with only `route.params` to
// go on - it must render correctly mounted straight at AlertDetail, not only
// when reached by tapping through the app.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Image, ScrollView, Text, TextInput, View } from 'react-native';

import type { NativeAlertEvidenceVideoSurface as NativeAlertEvidenceVideoSurfaceComponent } from '../../native/media/NativeAlertEvidenceVideoSurface';
import {
  AppShell,
  HumanLocationLabel,
  PrimaryButton,
  ResourceBoundary,
  SecondaryButton,
  StatusPill,
  type StatusTone,
} from '../design-system/components';
import { ThemeProvider, useTheme } from '../design-system/theme';
import { useCapability } from '../state/CapabilityContext';
import { useScope } from '../state/ScopeContext';
import { useServices, type Services } from '../state/ServicesContext';
import { useResource, type LoaderResult } from '../state/useResource';
import {
  isAlertAcknowledged,
  projectAlertDetail,
  terminalStatusLabel,
  type AlertDetailModel,
} from './alertDetailProjection';
// `FreshnessLabel`'s words ("Last seen") are true for a camera's liveness and
// false for an incident's own timestamp - it read "Last seen 4 minutes ago"
// on a break-in alert, which sounds like the camera checked in four minutes
// ago rather than that the intrusion happened then. `formatOccurredAt` is the
// alert's own clock, already exported for the card that faces the same fact.
import { formatOccurredAt } from './alertProjection';
// Type-only, so the viewer's own module (and the native video surface it
// lazily reaches for) is never pulled into this screen's graph.
import type { EvidenceViewerAlert } from './EvidenceViewerScreen';
import { navigateToTabScreen } from '../navigation/crossTabNavigation';
import { TicketActions } from './components/TicketActions';
import { useAlertEvidence } from './useAlertEvidence';

declare const require: (specifier: string) => unknown;

// ponytail: lazily required, exactly like RecordingPlayerScreen's own native
// media surface. A top-level import drags expo-video into every module that
// imports this screen - including this render test's module graph - and
// there is no mock for it there. Only an actual "View Video" press needs it.
function loadEvidenceVideoSurface(): typeof NativeAlertEvidenceVideoSurfaceComponent {
  const mod = require('../../native/media/NativeAlertEvidenceVideoSurface') as {
    NativeAlertEvidenceVideoSurface: typeof NativeAlertEvidenceVideoSurfaceComponent;
  };
  return mod.NativeAlertEvidenceVideoSurface;
}

// The photo is a still, not a live feed, and the rewrite that moved the image
// to the top of the screen (see the ScrollView note below) dropped the label
// that used to say so as a caption above it - the design puts it back on the
// image itself (dc.html:696). Forcing the dark scheme is the same trick
// CameraPreviewCard already uses for its own media scrim: the badge sits on a
// photograph, so it needs reliably light text and dot regardless of which app
// theme the owner has chosen, not whatever `text` happens to resolve to.
function StillEvidenceBadge() {
  const { t } = useTranslation('alerts');
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: theme.color.scrim,
        paddingHorizontal: theme.spacing.xs,
        paddingVertical: 4,
        borderRadius: theme.radius.pill,
      }}
    >
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: theme.color.text }} />
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.caption,
          fontWeight: theme.fontWeight.bold,
          fontFamily: theme.fontFamily.bold,
        }}
      >
        {t('stillEvidence')}
      </Text>
    </View>
  );
}

const TONE_ICON: Record<StatusTone, string> = {
  healthy: 'check-circle',
  warning: 'notifications-active',
  danger: 'error',
  // The same glyph the queue card gives High (AlertCard.tsx), so the pill an
  // owner tapped is the pill they land on. It has to differ from Critical's disc
  // for the same reason it does there: in the light palette the two accents sit
  // at nearly the same darkness, so hue alone separates them for some owners and
  // not for others.
  dangerHigh: 'priority-high',
  intel: 'person-search',
  neutral: 'notifications',
};

export type AlertDetailRouteParams = { alertId: string; returnTab?: 'Home'; cameraOrigin?: { cameraId: string; returnTab?: 'Home' | 'Alerts' } };

type DetailTicketControls = React.ComponentProps<typeof TicketActions>;
type DetailTicketAdapter = {
  alertId: string;
  session: Services['session'];
  access: Services['access'];
  controls: DetailTicketControls;
};
type DetailModel = AlertDetailModel & { ticketSiteId?: string };

// The parent stack (AlertsNavigator) is built by a sibling task and is not
// typed here - this screen only ever needs `route.params` and a way back,
// same shape RecordingPlayerScreen already uses for the same reason.
export type AlertDetailNavigation = {
  goBack: () => void;
  getParent?: () => { navigate: (name: string, params?: unknown) => void } | undefined;
};

export function returnFromAlertDetail(navigation: AlertDetailNavigation, params: AlertDetailRouteParams): void {
  const parent = navigation.getParent?.();
  if (params.cameraOrigin && parent) {
    navigateToTabScreen(navigation, 'Live', 'CameraDetail', params.cameraOrigin);
  } else if (params.returnTab === 'Home' && parent) parent.navigate('Home');
  else navigation.goBack();
}

function openLiveCamera(navigation: AlertDetailNavigation, cameraId: string): void {
  navigateToTabScreen(navigation, 'Live', 'LiveGrid', { openCameraId: cameraId, returnTab: 'Alerts' });
}

// The evidence viewer takes an already-human record and resolves nothing for
// itself, so the location chain is joined here from names that are already
// names. It must never be handed an identifier to look up.
export function toEvidence(model: AlertDetailModel): EvidenceViewerAlert {
  const location = [model.site, model.zone].filter(Boolean).join(' · ');
  return {
    alertId: model.id,
    title: model.title,
    testReplay: model.testReplay,
    cameraName: model.camera,
    location: location || null,
    occurredAt: model.occurredAt,
    hasPreview: model.hasPreview,
    hasClip: model.hasClip,
  };
}

export function AlertDetailScreen({
  navigation,
  onOpenEvidence,
  route,
  ticketing,
}: {
  navigation: AlertDetailNavigation;
  // Supplied by the route wrapper in AlertsNavigator. Optional because this
  // screen is also mounted straight from a push notification or a deep link,
  // where there may be no evidence route above it.
  onOpenEvidence?: (evidence: EvidenceViewerAlert) => void;
  route: { params: AlertDetailRouteParams };
  ticketing?: { enabled: boolean; adapter?: DetailTicketAdapter };
}) {
  const { t } = useTranslation('alerts');
  const { locale, isRTL } = useAppLanguage();
  const theme = useTheme();
  const services = useServices();
  const checkingForegroundAccess = services.checkingForegroundAccess === true;
  const { scopeGeneration } = useScope();
  const liveEnabled = useCapability('live');
  const alertsReadEnabled = useCapability('notifications');
  const alertId = route.params.alertId;
  const adapter = ticketing?.enabled === true && alertsReadEnabled ? ticketing.adapter : undefined;
  const ticketScope = adapter?.controls.scope;
  const session = services.session;
  const ticketAvailable = adapter?.alertId === alertId && adapter.session === session && adapter.access === services.access &&
    typeof session.accessToken === 'string' && Boolean(session.accessToken.trim()) &&
    Boolean(session.tenantId && session.principalId && session.sessionId) && session.tenantId === services.activeWorkspaceId &&
    ticketScope?.tenantId === session.tenantId && ticketScope?.principalId === session.principalId && ticketScope?.sessionId === session.sessionId;
  const onBack = useCallback(() => {
    returnFromAlertDetail(navigation, route.params);
  }, [navigation, route.params]);
  const canAcknowledge = services.access?.canAcknowledge === true;

  const loader = useCallback(async (): Promise<LoaderResult<DetailModel | null>> => {
    if (checkingForegroundAccess) return { ok: true, data: null };
    const result = await services.api.getAlertDetail(services.session, alertId);
    if (!result.ok) return { ok: false, error: result.error };
    const model = projectAlertDetail(services.names, result.data.alert);
    if (!model || model.id !== alertId) {
      return {
        ok: false,
        error: {
          code: 'alert_not_found',
          message: t('notFound'),
          retryable: false,
        },
      };
    }
    return { ok: true, data: { ...model, ticketSiteId: result.data.alert.siteId } };
  }, [services, alertId, scopeGeneration, t, checkingForegroundAccess]);

  const resource = useResource(loader);
  const pendingLoader = useCallback(async () => {
    if (checkingForegroundAccess || !canAcknowledge) return { ok: true as const, data: { intent: null } };
    const result = await services.acknowledgement.pending(services.session, alertId);
    return result.ok
      ? { ok: true as const, data: { intent: result.intent } }
      : { ok: false as const, error: { code: 'saved_acknowledgement_check_failed', message: t('savedAcknowledgementFailed'), retryable: true } };
  }, [services.acknowledgement, services.session, services.activeWorkspaceId, alertId, canAcknowledge, scopeGeneration, t, checkingForegroundAccess]);
  const pendingResource = useResource<{ intent: { note?: string } | null }>(pendingLoader);
  const pendingChecked = pendingResource.status === 'ready' && !pendingResource.refreshing && !pendingResource.stale;
  const savedIntent = pendingChecked ? pendingResource.data?.intent : undefined;

  const detailCurrent = resource.status === 'ready' && !resource.refreshing && !resource.stale && resource.data?.id === alertId;
  const { active: evidenceActive, preview, clip, loadPreview, startClip } = useAlertEvidence(alertId, detailCurrent);
  const hasPreview = detailCurrent && resource.data?.hasPreview;
  useEffect(() => { if (hasPreview) loadPreview(); }, [hasPreview, loadPreview]);
  const previewUri = preview.status === 'ready' ? preview.data.uri : null;
  const previewFailed = preview.status === 'error';
  const [failedPlayback, setFailedPlayback] = useState<unknown>();
  const playbackFailed = clip.status === 'ready' && failedPlayback === clip.data.source;
  const clipSource = clip.status === 'ready' && !playbackFailed ? clip.data.source : null;
  const clipLoading = clip.status === 'preparing';
  const clipFailed = clip.status === 'error' || playbackFailed;

  const EvidenceVideoSurface = clipSource ? loadEvidenceVideoSurface() : null;

  // Acknowledging is how the triage queue is actually worked, and until now the
  // action existed nowhere in v2 - the runtime was built, threaded onto every
  // screen through services, and never called, so an alert could be read but
  // never cleared.
  const [acknowledging, setAcknowledging] = useState(false);
  const [acknowledgedLocally, setAcknowledgedLocally] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState({ session: services.session, alertId, value: '' });
  const note = savedIntent ? savedIntent.note ?? '' : noteDraft.session === services.session && noteDraft.alertId === alertId ? noteDraft.value : '';
  const [noteLocked, setNoteLocked] = useState(false);
  const reload = resource.reload;
  const workspaceId = services.activeWorkspaceId;
  const allowed = canAcknowledge && pendingChecked && detailCurrent && evidenceActive && !acknowledging &&
    !acknowledgedLocally && Boolean(resource.data && !isAlertAcknowledged(resource.data));
  const authority = useMemo(() => ({ session, workspaceId, scopeGeneration, alertId, allowed, checkingForegroundAccess }),
    [session, workspaceId, scopeGeneration, alertId, services.access, pendingResource.data, allowed, checkingForegroundAccess]);
  const actionAuthority = useRef({
    active: true,
    foreground: AppState.currentState === 'active',
    authority,
    prompt: 0,
  });
  actionAuthority.current.authority = authority;
  useEffect(() => {
    const state = actionAuthority.current;
    state.active = true;
    const listener = AppState.addEventListener('change', next => {
      state.foreground = next === 'active';
      if (!state.foreground) state.prompt += 1;
    });
    return () => {
      state.active = false;
      state.prompt += 1;
      listener.remove();
    };
  }, []);
  const ownsAction = useCallback(() => {
    const current = actionAuthority.current;
    const owner = current.authority;
    return current.active && owner.session === session && owner.workspaceId === workspaceId &&
      owner.scopeGeneration === scopeGeneration && owner.alertId === alertId;
  }, [session, workspaceId, scopeGeneration, alertId]);
  useEffect(() => {
    setAcknowledging(false);
    setAcknowledgedLocally(false);
    setActionNotice(null);
    setActionError(null);
    setNoteDraft({ session: services.session, alertId, value: '' });
    setNoteLocked(false);
  }, [services.session, workspaceId, scopeGeneration, alertId]);

  // The server accepted the request without saying so in its reply. Re-reading
  // the alert and letting the runtime judge that answer is also what releases
  // the pending record this phone is holding: sixteen unreleased ones and the
  // device stops accepting acknowledgements at all.
  const confirmPending = useCallback(async () => {
    if (!ownsAction() || actionAuthority.current.authority.checkingForegroundAccess) return false;
    const detail = await services.api.getAlertDetail(services.session, alertId);
    if (!ownsAction() || actionAuthority.current.authority.checkingForegroundAccess || !detail.ok) return false;
    const { tenantId, principalId } = services.session;
    if (!tenantId || !principalId) return false;
    const confirmation = await services.acknowledgement.confirmTerminalReceipt(
      { tenantId, principalId },
      alertId,
      detail.data,
    );
    return confirmation.status === 'acknowledged';
  }, [services, alertId, ownsAction]);

  // Every branch's wording is the v1 app's, which has been in front of real
  // owners: a second set of words here would let two screens describe the same
  // failure differently, and one of them would be the wrong one.
  const runAcknowledge = useCallback(async (confirmedNote?: string) => {
    setAcknowledging(true);
    setNoteLocked(true);
    setNoteDraft({ session: services.session, alertId, value: confirmedNote ?? '' });
    setActionError(null);
    setActionNotice(null);
    // Optimistic: the action reads "Acknowledged" immediately and is rolled back
    // below if the acknowledgement did not actually happen. Waiting for the
    // round trip left the owner pressing a control that looked inert.
    setAcknowledgedLocally(true);
    try {
      const result = confirmedNote
        ? await services.acknowledgement.acknowledge(services.session, alertId, { note: confirmedNote })
        : await services.acknowledgement.acknowledge(services.session, alertId);
      if (!ownsAction()) return;
      if (result.status === 'acknowledged') {
        setActionNotice('acknowledgedNotice');
        reload();
        return;
      }
      if (result.status === 'pending-confirmation') {
        const confirmed = await confirmPending();
        if (!ownsAction()) return;
        // Never claims the alert was cleared when nothing has confirmed it.
        setAcknowledgedLocally(confirmed);
        setActionNotice(
          confirmed ? 'acknowledgedNotice' : 'acknowledgementPending',
        );
        reload();
        return;
      }
      setAcknowledgedLocally(false);
      if (result.status === 'unauthorized') {
        setActionError('acknowledgeSessionEnded');
        void services.onRequestReauth();
        return;
      }
      if (result.status === 'forbidden') {
        setActionError('acknowledgePermissionLost');
        return;
      }
      if (result.status === 'retryable-error') {
        setActionError('acknowledgementUnconfirmed');
        return;
      }
      if (result.status === 'rejected') {
        setActionError('alertChanged');
        return;
      }
      // Everything above narrowed the server-side outcomes away, so the only
      // arm left is the device's own protected-storage failure - the one that
      // carries `reason`. Checking the tag rather than falling through keeps
      // the union honest if a new server status is ever added.
      if (result.status === 'local-error') {
        if (result.reason === 'invalid-note') {
          setNoteLocked(false);
          setActionError('noteTooLong');
          return;
        }
        if (result.reason === 'namespace-full') {
          // This one really does mean nothing was sent: too many acknowledgements
          // are already queued for confirmation, and `prepare()` refuses to add
          // one more before any request goes out
          // (mobileAlertAcknowledgementRuntime.ts's `perform`).
          setActionError(
            'pendingLimit',
          );
          return;
        }
        // Every other local-error reason can come from either side of the
        // network call: the same shape is returned when writing the pending
        // intent fails up front, and when the server has already accepted the
        // acknowledgement and only the local cleanup afterwards fails
        // (mobileAlertAcknowledgementRuntime.ts:153-155). Claiming "no alert
        // change was sent" here would be a guess that is wrong exactly when it
        // matters most - reload the alert and let the server's own record
        // answer instead of this device's broken bookkeeping.
        setActionError(
          'checkingRecorded',
        );
        reload();
        return;
      }
      setActionError('acknowledgeFailed');
    } finally {
      if (ownsAction()) setAcknowledging(false);
    }
  }, [services, alertId, confirmPending, reload, ownsAction]);

  // Recorded and not undoable, so it is confirmed before anything is sent.
  const confirmAcknowledge = useCallback(() => {
    const current = actionAuthority.current;
    if (!current.active || !current.foreground || !authority.allowed || current.authority !== authority) return;
    const prompt = ++current.prompt;
    Alert.alert(
      t('acknowledgeConfirmTitle'),
      t('acknowledgeConfirmBody'),
      [
        { text: t('cancel'), style: 'cancel' },
        { text: t('acknowledge'), onPress: () => {
          const latest = actionAuthority.current;
          if (!latest.active || !latest.foreground || latest.prompt !== prompt ||
            latest.authority !== authority || !latest.authority.allowed ||
            AppState.currentState !== 'active') return;
          latest.prompt += 1;
          void runAcknowledge(note.trim() || undefined);
        } },
      ],
    );
  }, [authority, runAcknowledge, note, t]);

  if (checkingForegroundAccess) return null;
  return (
    // The bar names the screen, not the record (dc.html:690). Putting the
    // alert's own headline up here printed it twice: once in the bar and
    // again as the heading below the photograph. The heading below is the
    // one the design has, and it is the first thing read after the image.
    <AppShell title={t('alertDetailTitle')} onBack={onBack}>
      <ScrollView
        contentContainerStyle={{ gap: theme.spacing.md, paddingBottom: theme.spacing.md }}
      >
        <ResourceBoundary
          state={resource}
          emptyTitle={t('notFound')}
          emptyBody={t('outsideScope')}
          onRetry={resource.reload}
          onReauthenticate={services.onRequestReauth}
        >
          {(model) => model && (
            <View style={{ gap: theme.spacing.md }}>
              {model.testReplay ? <Text accessibilityLabel="TEST REPLAY" style={{ paddingHorizontal: theme.spacing.md, color: theme.color.warning, fontFamily: theme.fontFamily.bold, fontSize: theme.fontSize.label }}>TEST REPLAY</Text> : null}
              {/* The photograph of what happened leads the screen, edge to
                  edge, with the workflow pill overlaid on it - the design's
                  own layout. Four lines of grey text used to sit above the
                  image and push it past the middle of the phone; the one
                  thing that answers "what happened" was the last thing
                  reached. */}
              {model.hasPreview ? (
                <View>
                  {previewUri ? (
                    <>
                      <Image
                        accessibilityLabel={t('stillEvidenceA11y', { title: (model.titleKey ? alertText(model.titleKey, t) : model.title) })}
                        resizeMode="cover"
                        source={{ uri: previewUri }}
                        style={{
                          width: '100%',
                          aspectRatio: 16 / 9,
                          backgroundColor: theme.color.surface2,
                        }}
                      />
                      {/* It is a photograph, not a live feed - dc.html:696 puts this
                          label on the image itself, bottom-right. */}
                      <View
                        style={{
                          position: 'absolute',
                          bottom: theme.spacing.sm,
                          end: theme.spacing.sm,
                        }}
                      >
                        <ThemeProvider scheme="dark">
                          <StillEvidenceBadge />
                        </ThemeProvider>
                      </View>
                    </>
                  ) : (
                    <View
                      style={{
                        width: '100%',
                        aspectRatio: 16 / 9,
                        backgroundColor: theme.color.surface2,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Text
                        style={{
                          color: theme.color.text3,
                          fontSize: theme.fontSize.label,
                          fontFamily: theme.fontFamily.regular,
                        }}
                      >
                        {previewFailed
                          ? t('evidenceLoadFailed')
                          : t('loadingEvidence')}
                      </Text>
                    </View>
                  )}
                  <View
                    style={{ position: 'absolute', top: theme.spacing.sm, start: theme.spacing.md }}
                  >
                    <StatusPill
                      icon={TONE_ICON[model.tone]}
                      label={(model.toneKey ? alertText(model.toneKey, t) : model.toneLabel)}
                      tone={model.tone}
                    />
                  </View>
                </View>
              ) : (
                <View style={{ paddingHorizontal: theme.spacing.md }}>
                  <StatusPill
                    icon={TONE_ICON[model.tone]}
                    label={(model.toneKey ? alertText(model.toneKey, t) : model.toneLabel)}
                    tone={model.tone}
                  />
                </View>
              )}

              {!model.hasPreview && !model.hasClip ? <Text style={{ paddingHorizontal: theme.spacing.md, color: theme.color.text2, fontSize: theme.fontSize.label, fontFamily: theme.fontFamily.regular }}>{t('noImageOrClip')}</Text> : null}

              <View style={{ paddingHorizontal: theme.spacing.md, gap: theme.spacing.md }}>
                {/* Title and its own time read as one fact, not two lines an
                    even 16px apart from everything else on the screen. */}
                <View style={{ gap: theme.spacing.xxs }}>
                  {/* The bar above says "Alert detail" - the same words for every
                      alert. This is the only heading naming which one an owner
                      landed on, so a screen-reader user needs it marked as a
                      heading too, not only made to look like one. */}
                  <Text
                    accessibilityRole="header"
                    style={{
                      color: theme.color.text,
                      fontSize: theme.fontSize.title,
                      fontWeight: theme.fontWeight.bold,
                      fontFamily: theme.fontFamily.bold,
                    }}
                  >
                    {(model.titleKey ? alertText(model.titleKey, t) : model.title)}
                  </Text>
                  {/* The alert's own clock, not the camera's - see the import
                      note above. An alert with no timestamp reads "Time
                      unknown", never a blank. */}
                  <Text
                    style={{
                      color: theme.color.text3,
                      fontSize: theme.fontSize.caption,
                      fontFamily: theme.fontFamily.regular,
                    }}
                  >
                    {formatOccurredAt(model.occurredAt, t, locale)}
                  </Text>
                </View>

                {model.site || model.zone || model.camera ? (
                  <View style={{ gap: theme.spacing.xs }}>
                    {model.site || model.zone ? (
                      <HumanLocationLabel site={model.site ?? ''} zone={model.zone ?? undefined} />
                    ) : null}
                    {model.camera ? (
                      <Text
                        style={{
                          color: theme.color.text2,
                          fontSize: theme.fontSize.label,
                          fontFamily: theme.fontFamily.medium,
                        }}
                      >
                        {model.camera}
                      </Text>
                    ) : null}
                  </View>
                ) : null}

                {/* Watchlist person name only - never a match score. */}
                {model.watchlistPersonName ? (
                  <Text
                    style={{
                      color: theme.color.intel,
                      fontSize: theme.fontSize.body,
                      fontWeight: theme.fontWeight.semibold,
                      fontFamily: theme.fontFamily.semibold,
                    }}
                  >
                    {model.watchlistPersonName}
                  </Text>
                ) : null}

                {EvidenceVideoSurface ? (
                  <EvidenceVideoSurface
                    label={(model.titleKey ? alertText(model.titleKey, t) : model.title)}
                    onPlaybackError={() => setFailedPlayback(clipSource)}
                    source={clipSource!}
                  />
                ) : clipFailed ? (
                  <Text
                    style={{
                      color: theme.color.warning,
                      fontSize: theme.fontSize.label,
                      fontFamily: theme.fontFamily.regular,
                    }}
                  >
                    {t('videoLoadFailed')}
                  </Text>
                ) : null}

                {canAcknowledge && !isAlertAcknowledged(model) && !acknowledgedLocally ? (
                  <View style={{ gap: theme.spacing.xs }}>
                    <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label, fontFamily: theme.fontFamily.semibold }}>{t('noteOptional')}</Text>
                    <TextInput
                      accessibilityLabel={t('noteOptional')}
                      accessibilityState={{ disabled: acknowledging || noteLocked || Boolean(savedIntent) || !pendingChecked }}
                      editable={!acknowledging && !noteLocked && !savedIntent && pendingChecked}
                      maxLength={1000}
                      multiline
                      onChangeText={(value) => { if (!noteLocked && !acknowledging && !savedIntent && pendingChecked) setNoteDraft({ session: services.session, alertId, value }); }}
                      style={{ minHeight: theme.touch.minimum, borderWidth: 1, borderColor: theme.color.border, borderRadius: theme.radius.md, padding: theme.spacing.sm, color: theme.color.text, backgroundColor: theme.color.surface, fontSize: theme.fontSize.body, fontFamily: theme.fontFamily.regular, textAlignVertical: 'top', textAlign: isRTL ? 'right' : 'left', writingDirection: isRTL ? 'rtl' : 'ltr' }}
                      value={note}
                    />
                    <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.caption, fontFamily: theme.fontFamily.regular }}>{t('noteIncluded')}</Text>
                    {savedIntent ? <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.caption, fontFamily: theme.fontFamily.regular }}>{t('noteSaved')}</Text> : null}
                    {pendingResource.status === 'error' || pendingResource.stale ? <View>
                      <Text style={{ color: theme.color.warning, fontSize: theme.fontSize.caption, fontFamily: theme.fontFamily.regular }}>{t('savedAcknowledgementFailed')}</Text>
                      <SecondaryButton disabled={pendingResource.refreshing} disabledHint={t('checkingSaved')} label={t('checkSaved')} onPress={pendingResource.reload} />
                    </View> : null}
                  </View>
                ) : null}
                <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
                  {liveEnabled && model.cameraId ? (
                    <View style={{ flex: 1 }}>
                      <PrimaryButton
                        label={t('openLive')}
                        onPress={() => openLiveCamera(navigation, model.cameraId!)}
                      />
                    </View>
                  ) : null}
                  {/* The design's secondary action here is "View evidence" - the
                      full viewer, still and clip together, with pinch-zoom. It
                      was built and no navigator mounted it, so the owner could
                      never look at the evidence for an alert at all. */}
                  {onOpenEvidence && (model.hasPreview || model.hasClip) ? (
                    <View style={{ flex: 1 }}>
                      <SecondaryButton
                        label={t('viewEvidence')}
                        disabled={!evidenceActive}
                        onPress={() => { if (evidenceActive) onOpenEvidence(toEvidence(model)); }}
                      />
                    </View>
                  ) : model.hasClip ? (
                    // Only reachable when this screen is mounted with no evidence
                    // route above it - a push notification landing straight here.
                    // Plays the clip in place, which is all there is without the
                    // viewer.
                    <View style={{ flex: 1 }}>
                      <SecondaryButton
                        disabled={!evidenceActive || clipLoading}
                        disabledHint={t('openingVideo')}
                        label={t('viewVideo')}
                        onPress={startClip}
                      />
                    </View>
                  ) : null}
                  {/* One stable region, not a button that vanishes and a pill
                      that appears in its place: `accessibilityLiveRegion`
                      announces the swap to a screen reader even though the two
                      states are different components underneath - without it,
                      the control a screen-reader owner had their finger on just
                      disappears with no word about what replaced it. */}
                  <View accessibilityLiveRegion="polite" style={{ flex: 1 }}>
                    {isAlertAcknowledged(model) || acknowledgedLocally ? (
                      <StatusPill
                        icon="check-circle"
                        label={terminalStatusLabel(model, t) ?? t('acknowledged')}
                        tone="healthy"
                      />
                    ) : (
                      <SecondaryButton
                        disabled={!canAcknowledge || acknowledging || !pendingChecked}
                        disabledHint={canAcknowledge
                          ? pendingChecked ? t('sendingAcknowledgement') : t('checkingSaved')
                          : t('acknowledgeNoPermission')}
                        label={t('acknowledge')}
                        onPress={confirmAcknowledge}
                      />
                    )}
                  </View>
                </View>

                {ticketAvailable && adapter && ticketScope && model.id === alertId &&
                  model.ticketSiteId === ticketScope.siteId && model.cameraId === ticketScope.registryId &&
                  resource.status === 'ready' && !resource.refreshing && !resource.stale ? (
                    <LinkedTicketControls alertId={alertId} controls={adapter.controls} services={services} />
                  ) : null}

                {/* What actually happened, in the owner's own terms. A failure is
                    never silent and a success is never claimed for one. Acknowledging
                    is recorded and cannot be undone, so both outcomes are announced
                    the moment they are known - polite for a plain notice, assertive
                    for a failure the owner needs to act on. */}
                {actionNotice ? (
                  <Text
                    accessibilityLiveRegion="polite"
                    style={{
                      color: theme.color.text2,
                      fontSize: theme.fontSize.label,
                      fontFamily: theme.fontFamily.regular,
                    }}
                  >
                    {actionNotice ? t(actionNotice) : null}
                  </Text>
                ) : null}
                {actionError ? (
                  <Text
                    accessibilityLiveRegion="assertive"
                    style={{
                      color: theme.color.warning,
                      fontSize: theme.fontSize.label,
                      fontFamily: theme.fontFamily.regular,
                    }}
                  >
                    {actionError ? t(actionError) : null}
                  </Text>
                ) : null}
              </View>
            </View>
          )}
        </ResourceBoundary>
      </ScrollView>
    </AppShell>
  );
}

function LinkedTicketControls({ alertId, controls, services }: {
  alertId: string; controls: DetailTicketControls; services: Services;
}) {
  const { api, session } = services;
  const { incidentId, registryId, siteId } = controls.scope ?? {};
  const hasRead = controls.read !== null;
  const load = useCallback(async (signal: AbortSignal): Promise<LoaderResult<boolean>> => {
    if (!incidentId || !registryId || !siteId || !hasRead) return { ok: true, data: false };
    const result = await api.getIncident(session, incidentId, signal);
    if (!result.ok) return result;
    const incident = result.data;
    return { ok: true, data: incident.id === incidentId && incident.incidentId === incidentId &&
      incident.siteId === siteId && incident.cameraId === registryId && incident.sourceEvents.some(event => event.id === alertId) };
  }, [alertId, api, session, incidentId, registryId, siteId, hasRead]);
  const link = useResource(load);
  return link.status === 'ready' && link.data === true && !link.refreshing && !link.stale ? <TicketActions {...controls} /> : null;
}
