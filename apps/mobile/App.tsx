import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as Notifications from 'expo-notifications';
import { AppState, BackHandler, Platform, SafeAreaView, StatusBar, StyleSheet } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';

import {
  START_SCREEN_ID,
  getScreen,
  getScreenActions,
  resolveBottomTab,
} from './src/stitch/screenRegistry';
import {
  buildExactScreenSource,
  buildNavigationBridgeScript,
  buildScreenStateBridgeScript,
} from './src/stitch/screenHost';
import { createBridgeNonce, parseVeyvizWebViewMessage } from './src/stitch/bridgeRuntime';
import type { ScreenId, ScreenStatePayload } from './src/stitch/types';
import { resolveProofStartScreen } from './src/stitch/proofStartScreen';
import { VeyvizApiPorts, createVeyvizApiFromEnv } from './src/services/veyvizPorts';
import {
  NativeMobileSessionRuntime,
  createExpoSecureSessionStorage,
} from './src/services/mobileSessionRuntime';
import {
  NativePkceAuthRuntime,
  createExpoPkceAuthorizationClient,
  createPkceConfigFromEnv,
} from './src/services/mobilePkceAuthRuntime';
import { getOrCreateMobileDeviceInfo } from './src/services/mobileDeviceIdentity';
import {
  NativeMobileDeviceRegistrationRuntime,
  createOptionalExpoPushTokenProvider,
} from './src/services/mobileDeviceRegistrationRuntime';
import {
  MobileScreenStateRuntime,
  screenStateForInjection,
} from './src/services/mobileScreenState';
import {
  NativeMobileWhepSessionRuntime,
  createNativeWhepSessionRuntimeFromEnv,
} from './src/services/mobileWhepSessionRuntime';
import {
  NativeMobileMediaHandoffRuntime,
  stripSensitiveExportState,
} from './src/services/mobileMediaHandoffRuntime';
import {
  ExpoRecordingExportDownloadRuntime,
  createExpoRecordingExportDownloadRuntimeFromEnv,
} from './src/services/mobileRecordingExportDownloadRuntime';
import type { SafeRecordingExportState } from './src/services/mobileMediaHandoffRuntime';
import type { MobileApiError } from './src/services/mobileApiClient';
import { createAsyncStorageMetadataStorage } from './src/services/mobileMetadataCache';
import {
  NativeNotificationTapRuntime,
  type NativeNotificationTapResult,
} from './src/services/mobileNotificationTapRuntime';
import { createReactNativeWebRtcVideoAdapter } from './src/services/mobileReactNativeWebRtcAdapter';
import {
  NativeMediaSelectionRuntime,
  type NativeSelectionContext,
  type NativeSelectionResourceType,
} from './src/services/mobileMediaSelectionRuntime';

declare const require: (specifier: string) => {
  RTCView?: React.ComponentType<{
    streamURL: string;
    style?: unknown;
    objectFit?: 'contain' | 'cover';
    mirror?: boolean;
    zOrder?: number;
    pointerEvents?: 'none';
  }>;
};

export default function App() {
  const [screenId, setScreenId] = useState<ScreenId>(() => resolveProofStartScreen());
  const [screenState, setScreenState] = useState<ScreenStatePayload | null>(null);
  const historyRef = useRef<ScreenId[]>([]);
  const bridgeNonceRef = useRef(createBridgeNonce());
  const screenLoadGenerationRef = useRef(0);
  const currentScreenLoadRef = useRef<{ screenId: ScreenId; generation: number } | null>(null);
  const webViewRef = useRef<WebView>(null);
  const apiRef = useRef<VeyvizApiPorts | null>(null);
  const sessionRuntimeRef = useRef<NativeMobileSessionRuntime | null>(null);
  const authRuntimeRef = useRef<NativePkceAuthRuntime | null>(null);
  const deviceRegistrationRuntimeRef = useRef<NativeMobileDeviceRegistrationRuntime | null>(null);
  const screenStateRuntimeRef = useRef<MobileScreenStateRuntime | null>(null);
  const whepRuntimeRef = useRef<NativeMobileWhepSessionRuntime | null>(null);
  const mediaRuntimeRef = useRef<NativeMobileMediaHandoffRuntime | null>(null);
  const notificationTapRuntimeRef = useRef<NativeNotificationTapRuntime | null>(null);
  const mediaSelectionRuntimeRef = useRef(
    new NativeMediaSelectionRuntime({ nonceFactory: createBridgeNonce }),
  );
  const activeMediaSelectionRef = useRef<Partial<Record<NativeSelectionResourceType, string>>>({});
  const exportDownloadRuntimeRef =
    useRef<ExpoRecordingExportDownloadRuntime | null>(null);
  const secureStorageRef = useRef(createExpoSecureSessionStorage());
  const metadataStorageRef = useRef(createAsyncStorageMetadataStorage());
  const activeExportJobRef = useRef<{ recordingId: string; exportId: string } | null>(null);
  const mutationKeysRef = useRef(new Map<string, string>());
  const [activeExportStatus, setActiveExportStatus] = useState<SafeRecordingExportState | null>(null);
  const [remoteStreamUrl, setRemoteStreamUrl] = useState<string | undefined>();
  const nativeRtcView = useMemo(resolveNativeRtcView, []);

  const screen = getScreen(screenId);
  const screenActions = useMemo(() => getScreenActions(screenId), [screenId]);
  const webViewSource = useMemo(() => buildExactScreenSource(screen), [screen]);

  const stopLivePlayback = () => {
    const runtime = whepRuntimeRef.current;
    if (runtime) void runtime.handleNavigationAway();
    setRemoteStreamUrl(undefined);
  };

  const navigate = (target: ScreenId) => {
    if (screenId === 'd06-fullscreen-live-camera' && target !== screenId) {
      stopLivePlayback();
    }
    historyRef.current = [...historyRef.current, screenId];
    setScreenId(target);
  };

  const authRuntime = () => {
    if (!authRuntimeRef.current) {
      authRuntimeRef.current = new NativePkceAuthRuntime({
        api: api(),
        sessionRuntime: sessionRuntime(),
        authorizationClient: createExpoPkceAuthorizationClient(),
      });
    }

    return authRuntimeRef.current;
  };

  const api = () => {
    if (!apiRef.current) {
      apiRef.current = createVeyvizApiFromEnv();
    }
    return apiRef.current;
  };

  const sessionRuntime = () => {
    if (!sessionRuntimeRef.current) {
      sessionRuntimeRef.current = new NativeMobileSessionRuntime({
        api: api(),
        secureStorage: secureStorageRef.current,
        cacheStorage: metadataStorageRef.current,
      });
    }
    return sessionRuntimeRef.current;
  };

  const deviceRegistrationRuntime = () => {
    if (!deviceRegistrationRuntimeRef.current) {
      deviceRegistrationRuntimeRef.current = new NativeMobileDeviceRegistrationRuntime({
        api: api(),
        secureStorage: secureStorageRef.current,
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
        appVersion: process.env.EXPO_PUBLIC_MOBILE_APP_VERSION ?? '0.1.0',
        osVersion: process.env.EXPO_PUBLIC_MOBILE_OS_VERSION,
        pushTokenProvider: createOptionalExpoPushTokenProvider(),
      });
    }
    return deviceRegistrationRuntimeRef.current;
  };

  const screenStateRuntime = () => {
    if (!screenStateRuntimeRef.current) {
      screenStateRuntimeRef.current = new MobileScreenStateRuntime({
        api: api(),
        sessionRuntime: sessionRuntime(),
      });
    }
    return screenStateRuntimeRef.current;
  };

  const mediaRuntime = () => {
    if (!mediaRuntimeRef.current) {
      mediaRuntimeRef.current = new NativeMobileMediaHandoffRuntime({
        api: api(),
        sessionRuntime: sessionRuntime(),
        liveWhepRuntime: whepRuntime(),
        exportDownloadRuntime: exportDownloadRuntime(),
        selectionRuntime: mediaSelectionRuntimeRef.current,
      });
    }
    return mediaRuntimeRef.current;
  };

  const exportDownloadRuntime = () => {
    if (!exportDownloadRuntimeRef.current) {
      exportDownloadRuntimeRef.current =
        createExpoRecordingExportDownloadRuntimeFromEnv();
    }
    return exportDownloadRuntimeRef.current;
  };

  const whepRuntime = () => {
    if (!whepRuntimeRef.current) {
      whepRuntimeRef.current = createNativeWhepSessionRuntimeFromEnv({
        mediaAdapter: createReactNativeWebRtcVideoAdapter({
          onRemoteStreamUrl: setRemoteStreamUrl,
        }),
      });
    }
    return whepRuntimeRef.current;
  };

  const notificationTapRuntime = () => {
    if (!notificationTapRuntimeRef.current) {
      notificationTapRuntimeRef.current = new NativeNotificationTapRuntime({
        api: api(),
        sessionRuntime: sessionRuntime(),
      });
    }
    return notificationTapRuntimeRef.current;
  };

  const bindOrderedMediaState = async (
    currentScreenId: ScreenId,
    data: unknown,
    context: NativeSelectionContext,
  ) => {
    for (const resourceType of selectionResourceTypesForScreen(currentScreenId)) {
      const resourceIds = orderedSelectionResourceIds(currentScreenId, data, resourceType);
      if (resourceIds.length === 0) continue;
      const result = await mediaSelectionRuntimeRef.current.replaceOrderedBffState(
        resourceType,
        resourceIds,
        context,
      );
      if (result.ok) delete activeMediaSelectionRef.current[resourceType];
    }
  };

  const captureMediaSelection = async (
    actionKey: string,
    selectionIndex: number | undefined,
  ) => {
    const resourceType = selectionResourceTypeForAction(actionKey);
    if (!resourceType) return true;
    const context = currentScreenLoadRef.current;
    if (!context || context.screenId !== screenId) return false;
    if (selectionIndex === undefined) return Boolean(activeMediaSelectionRef.current[resourceType]);
    const result = await mediaSelectionRuntimeRef.current.createSelectionHandle(
      resourceType,
      selectionIndex,
      context,
    );
    if (!result.ok) return false;
    activeMediaSelectionRef.current[resourceType] = result.data.selectionHandle;
    for (const linkedType of linkedSelectionTypesForAction(actionKey)) {
      const linked = await mediaSelectionRuntimeRef.current.createSelectionHandle(
        linkedType,
        selectionIndex,
        context,
      );
      if (linked.ok) activeMediaSelectionRef.current[linkedType] = linked.data.selectionHandle;
    }
    return true;
  };

  const injectedJavaScript = useMemo(
    () => {
      const initialState = screenStateRuntime().initial(screenId);
      return `${buildNavigationBridgeScript(screenActions, screenId, bridgeNonceRef.current)}\n${buildScreenStateBridgeScript(
        screenStateForInjection(screenId, screenState, initialState),
      )}`;
    },
    [screenActions, screenId, screenState],
  );

  const goBack = () => {
    if (screenId === 'd06-fullscreen-live-camera') {
      stopLivePlayback();
    }
    const previous = historyRef.current.at(-1);
    if (previous) {
      historyRef.current = historyRef.current.slice(0, -1);
      setScreenId(previous);
      return true;
    }

    const tabRoot = resolveBottomTab(screenId);
    if (tabRoot && tabRoot !== screenId) {
      setScreenId(tabRoot);
      return true;
    }

    if (screenId !== START_SCREEN_ID) {
      setScreenId(START_SCREEN_ID);
      return true;
    }

    return false;
  };

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', goBack);
    return () => subscription.remove();
  }, [screenId]);

  const applyNotificationTapResult = (result: NativeNotificationTapResult) => {
    if (result.status !== 'resolved') return;
    setScreenId((current) => {
      historyRef.current = [...historyRef.current, current];
      return result.target.screenId;
    });
  };

  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    let disposed = false;

    const applyBootstrap = async (
      bootstrap: Awaited<ReturnType<NativeMobileSessionRuntime['bootstrapForLaunch']>>,
    ) => {
      if (disposed) return;
      if (bootstrap.status === 'authenticated') {
        const pending = await notificationTapRuntime().resumeDeferredTapAfterAuthentication(
          bootstrap.session,
        );
        if (!disposed) applyNotificationTapResult(pending);
        setScreenId((current) =>
          current === START_SCREEN_ID ? 'a07-site-selection' : current,
        );
      } else if (bootstrap.status === 'error') {
        setScreenId((current) =>
          current === START_SCREEN_ID ? 'i06-session-expired' : current,
        );
      }
    };

    void sessionRuntime().bootstrapForLaunch().then(applyBootstrap);
    void Notifications.getLastNotificationResponseAsync().then(async (response) => {
      const notificationId = notificationIdFromResponse(response);
      if (!notificationId || disposed) return;
      const result = await notificationTapRuntime().handleColdStartTap({ notificationId });
      if (!disposed) applyNotificationTapResult(result);
    });

    const notificationSubscription = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        const notificationId = notificationIdFromResponse(response);
        if (!notificationId) return;
        void notificationTapRuntime()
          .handleWarmTap({ notificationId })
          .then((result) => {
            if (!disposed) applyNotificationTapResult(result);
          });
      },
    );
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void sessionRuntime().bootstrapForForeground().then(applyBootstrap);
      } else if (state === 'background' || state === 'inactive') {
        void whepRuntimeRef.current?.handleAppStateChange(state);
        setRemoteStreamUrl(undefined);
      }
    });

    return () => {
      disposed = true;
      notificationSubscription.remove();
      appStateSubscription.remove();
      void whepRuntimeRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const generation = ++screenLoadGenerationRef.current;
    currentScreenLoadRef.current = { screenId, generation };
    const runtime = screenStateRuntime();
    const initialState = runtime.initial(screenId);
    setScreenState(initialState);

    void (async () => {
      const loadedState = await runtime.load(screenId);
      const next = await screenStateWithActiveExport(screenId, loadedState);
      if (
        cancelled ||
        currentScreenLoadRef.current?.screenId !== screenId ||
        currentScreenLoadRef.current?.generation !== generation
      ) {
        return;
      }
      await bindOrderedMediaState(screenId, next.screenState.data, { screenId, generation });
      if (
        cancelled ||
        currentScreenLoadRef.current?.screenId !== screenId ||
        currentScreenLoadRef.current?.generation !== generation
      ) return;
      setScreenState(next.screenState);
      setActiveExportStatus(next.exportStatus);
      webViewRef.current?.injectJavaScript(buildScreenStateBridgeScript(next.screenState));
    })();

    return () => {
      cancelled = true;
    };
  }, [screenId]);

  useEffect(() => {
    if (
      screenId === 'd06-fullscreen-live-camera' &&
      remoteStreamUrl &&
      webViewRef.current
    ) {
      webViewRef.current.injectJavaScript(buildLiveVideoTransparencyScript());
    }
  }, [remoteStreamUrl, screenId]);

  const handleMessage = (event: WebViewMessageEvent) => {
    const message = parseVeyvizWebViewMessage(
      event.nativeEvent.data,
      screenId,
      bridgeNonceRef.current,
      screenActions,
    );

    if (!message) {
      return;
    }

    if (message.type === 'navigate') {
      void captureMediaSelection(message.action.key, message.selectionIndex).then(
        (captured) => navigate(captured ? message.target : 'i04-api-error-retry'),
      );
      return;
    }

    if (message.type === 'back') {
      goBack();
      return;
    }

    if (message.type === 'disabled') {
      navigate('i05-permission-denied');
      return;
    }

    if (message.type === 'native') {
      void handleNativeAction(
        message.nativeAction,
        message.action.key,
        message.selectionIndex,
      );
    }
  };

  const handleNativeAction = async (
    nativeAction: NonNullable<(typeof screenActions)[number]['nativeAction']>,
    actionKey: string,
    selectionIndex?: number,
  ) => {
    if (!(await captureMediaSelection(actionKey, selectionIndex))) {
      navigate('i04-api-error-retry');
      return;
    }
    if (nativeAction === 'auth.startPkceLogin') {
      const device = await getOrCreateMobileDeviceInfo({
        secureStorage: secureStorageRef.current,
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
        appVersion: process.env.EXPO_PUBLIC_MOBILE_APP_VERSION ?? '0.1.0',
        osVersion: process.env.EXPO_PUBLIC_MOBILE_OS_VERSION,
      });
      const result = await authRuntime().startLogin(
        createPkceConfigFromEnv(device),
      );
      if (result.ok) {
        const registration = await deviceRegistrationRuntime().registerCurrentDevice(result.data);
        if (!registration.ok) {
          navigate(errorScreenForMobileAction(registration.error, 'action'));
          return;
        }
        await clearDownloadedExports();
        screenStateRuntimeRef.current = null;
        mediaRuntimeRef.current = null;
        exportDownloadRuntimeRef.current = null;
        mediaSelectionRuntimeRef.current.clear();
        activeMediaSelectionRef.current = {};
        activeExportJobRef.current = null;
        setActiveExportStatus(null);
        const pending = await notificationTapRuntime().resumeDeferredTapAfterAuthentication(
          result.data,
        );
        if (pending.status === 'resolved') {
          applyNotificationTapResult(pending);
        } else {
          navigate('a07-site-selection');
        }
      }
      return;
    }

    if (nativeAction === 'session.logout' || nativeAction === 'session.logoutAll') {
      if (nativeAction === 'session.logout') {
        await sessionRuntime().logoutCurrentSession();
      } else {
        await sessionRuntime().logoutAllSessions();
      }
      await whepRuntimeRef.current?.dispose();
      notificationTapRuntimeRef.current?.clearDeferredTap();
      mediaSelectionRuntimeRef.current.clear();
      activeMediaSelectionRef.current = {};
      screenStateRuntimeRef.current = null;
      whepRuntimeRef.current = null;
      setRemoteStreamUrl(undefined);
      mediaRuntimeRef.current = null;
      await clearDownloadedExports();
      exportDownloadRuntimeRef.current = null;
      activeExportJobRef.current = null;
      setActiveExportStatus(null);
      setScreenId(START_SCREEN_ID);
      historyRef.current = [];
      return;
    }

    if (nativeAction === 'cache.clearLocalState') {
      await sessionRuntime().clearLocalState();
      await whepRuntimeRef.current?.dispose();
      notificationTapRuntimeRef.current?.clearDeferredTap();
      mediaSelectionRuntimeRef.current.clear();
      activeMediaSelectionRef.current = {};
      screenStateRuntimeRef.current = null;
      whepRuntimeRef.current = null;
      setRemoteStreamUrl(undefined);
      mediaRuntimeRef.current = null;
      await clearDownloadedExports();
      exportDownloadRuntimeRef.current = null;
      activeExportJobRef.current = null;
      setActiveExportStatus(null);
      navigate('b07-confirmation-sheets');
      return;
    }

    if (nativeAction === 'alert.acknowledge') {
      const alertHandle = activeMediaSelectionRef.current.alert;
      const resolvedAlert = alertHandle
        ? mediaSelectionRuntimeRef.current.resolveSelectionHandle(alertHandle, 'alert')
        : null;
      const alertId = resolvedAlert?.ok ? resolvedAlert.data : undefined;
      if (!alertId) {
        navigate('i04-api-error-retry');
        return;
      }
      const session = await sessionRuntime().loadSession();
      if (!session) {
        navigate('i06-session-expired');
        return;
      }
      const result = await api().acknowledgeAlert(session, alertId, {
        idempotencyKey: mobileMutationKey('ack', alertId),
        note: 'Acknowledged from native mobile app.',
      });
      if (result.ok) {
        await refreshCurrentScreenState();
        navigate('b07-confirmation-sheets');
      } else {
        navigate(errorScreenForMobileAction(result.error, 'action'));
      }
      return;
    }

    if (nativeAction === 'lnpr.triage') {
      const hitHandle = activeMediaSelectionRef.current.lnpr;
      const resolvedHit = hitHandle
        ? mediaSelectionRuntimeRef.current.resolveSelectionHandle(hitHandle, 'lnpr')
        : null;
      const hitId = resolvedHit?.ok ? resolvedHit.data : undefined;
      if (!hitId) {
        navigate('i04-api-error-retry');
        return;
      }
      const session = await sessionRuntime().loadSession();
      if (!session) {
        navigate('i06-session-expired');
        return;
      }
      const result = await api().triageLnprHit(session, hitId, {
        decision: 'denied_entry',
        notes: 'Triaged from native mobile app.',
      });
      if (result.ok) {
        await refreshCurrentScreenState();
        navigate('b07-confirmation-sheets');
      } else {
        navigate(errorScreenForMobileAction(result.error, 'action'));
      }
      return;
    }
    if (nativeAction === 'media.prepareLivePlayback') {
      const selectionHandle = activeMediaSelectionRef.current.camera;
      const selected = selectionHandle
        ? mediaSelectionRuntimeRef.current.resolveSelectionHandle(
            selectionHandle,
            'camera',
          )
        : null;
      if (!selected?.ok) {
        navigate('i04-api-error-retry');
        return;
      }

      const result = await mediaRuntime().prepareLivePlayback({
        cameraId: selected.data,
        quality: 'auto',
      });
      navigate(result.ok ? 'd06-fullscreen-live-camera' : errorScreenForMobileAction(result.error, 'live'));
      return;
    }

    if (nativeAction === 'media.prepareRecordingPlayback') {
      const selectionHandle = activeMediaSelectionRef.current.recording;
      if (!selectionHandle) {
        navigate('g13-recording-empty-error-expired-states');
        return;
      }

      const result = await mediaRuntime().prepareRecordingPlayback({
        selectionHandle,
      });
      navigate(result.ok ? 'g01-recordings-browser' : errorScreenForMobileAction(result.error, 'recording'));
      return;
    }

    if (nativeAction === 'recording.startExport') {
      const selectionHandle = activeMediaSelectionRef.current.recording;
      const selected = selectionHandle
        ? mediaSelectionRuntimeRef.current.resolveSelectionHandle(
            selectionHandle,
            'recording',
          )
        : null;
      if (!selected?.ok) {
        navigate('g13-recording-empty-error-expired-states');
        return;
      }

      const result = await mediaRuntime().startRecordingExport({
        recordingId: selected.data,
        format: 'mp4',
        includeWatermark: true,
      });
      if (result.ok) {
        activeExportJobRef.current = {
          recordingId: result.data.recordingId,
          exportId: result.data.exportId,
        };
        setActiveExportStatus(result.data);
        navigate('g08-export-job-progress');
      } else {
        navigate(errorScreenForMobileAction(result.error, 'recording'));
      }
      return;
    }

    if (
      nativeAction === 'recording.refreshExportStatus' ||
      nativeAction === 'recording.completeExport'
    ) {
      const result = await loadActiveExportStatus();
      if (!result.ok) {
        navigate(errorScreenForMobileAction(result.error, 'recording'));
        return;
      }
      const nextState = activeExportScreenState(screenId, result.data, result.meta);
      setActiveExportStatus(result.data);
      setScreenState(nextState);
      webViewRef.current?.injectJavaScript(buildScreenStateBridgeScript(nextState));
      if (nativeAction === 'recording.completeExport' && result.data.status === 'completed') {
        navigate('g09-export-complete-share');
      }
      return;
    }

    if (nativeAction === 'recording.downloadExport') {
      const active = activeExportJobRef.current;
      if (!active) {
        navigate('g13-recording-empty-error-expired-states');
        return;
      }
      const statusResult = await loadActiveExportStatus();
      if (!statusResult.ok) {
        navigate(errorScreenForMobileAction(statusResult.error, 'recording'));
        return;
      }
      setActiveExportStatus(statusResult.data);
      if (statusResult.data.status !== 'completed') {
        navigate('g08-export-job-progress');
        return;
      }
      const result = await mediaRuntime().downloadCompletedRecordingExport(active);
      navigate(
        result.ok
          ? 'b07-confirmation-sheets'
          : errorScreenForMobileAction(result.error, 'recording'),
      );
      return;
    }

    if (nativeAction === 'recording.shareExport') {
      const active = activeExportJobRef.current;
      if (!active) {
        navigate('g13-recording-empty-error-expired-states');
        return;
      }
      const statusResult = await loadActiveExportStatus();
      if (!statusResult.ok) {
        navigate(errorScreenForMobileAction(statusResult.error, 'recording'));
        return;
      }
      setActiveExportStatus(statusResult.data);
      if (statusResult.data.status !== 'completed') {
        navigate('g08-export-job-progress');
        return;
      }
      const result = await mediaRuntime().shareCompletedRecordingExport(active);
      navigate(
        result.ok
          ? 'b07-confirmation-sheets'
          : errorScreenForMobileAction(result.error, 'recording'),
      );
      return;
    }
  };

  const refreshCurrentScreenState = async () => {
    const loadedState = await screenStateRuntime().load(screenId);
    const next = await screenStateWithActiveExport(screenId, loadedState);
    setScreenState(next.screenState);
    setActiveExportStatus(next.exportStatus);
    webViewRef.current?.injectJavaScript(buildScreenStateBridgeScript(next.screenState));
  };

  const mobileMutationKey = (action: string, resourceId: string) => {
    const cacheKey = `${action}:${resourceId}`;
    const existing = mutationKeysRef.current.get(cacheKey);
    if (existing) {
      return existing;
    }
    const next = createMobileMutationKey(action, resourceId);
    mutationKeysRef.current.set(cacheKey, next);
    return next;
  };

  const clearDownloadedExports = async () => {
    await exportDownloadRuntimeRef.current
      ?.clearDownloadedExports()
      .catch(() => undefined);
  };

  const loadActiveExportStatus = async () => {
    const active = activeExportJobRef.current;
    if (!active) {
      return {
        ok: false as const,
        error: {
          code: 'MOBILE_NOT_FOUND',
          message: 'No active recording export is available.',
          retryable: false,
        },
        meta: {},
      };
    }
    return mediaRuntime().getRecordingExportStatus(active);
  };

  const screenStateWithActiveExport = async (
    currentScreenId: ScreenId,
    loadedState: ScreenStatePayload,
  ): Promise<{
    screenState: ScreenStatePayload;
    exportStatus: SafeRecordingExportState | null;
  }> => {
    if (currentScreenId !== 'g08-export-job-progress' || !activeExportJobRef.current) {
      return { screenState: loadedState, exportStatus: null };
    }

    const result = await loadActiveExportStatus();
    if (!result.ok) {
      return {
        screenState: {
          screenId: currentScreenId,
          status: 'error',
          resource: 'recording-export',
          data: null,
          meta: {
            generatedAt: new Date().toISOString(),
            requestId:
              typeof result.meta.requestId === 'string'
                ? result.meta.requestId
                : undefined,
            retryable: result.error.retryable,
          },
          error: {
            code: result.error.code,
            message: result.error.message,
            retryable: result.error.retryable,
          },
        },
        exportStatus: null,
      };
    }

    return {
      screenState: activeExportScreenState(currentScreenId, result.data, result.meta),
      exportStatus: result.data,
    };
  };

  if (Platform.OS === 'web') {
    return (
      <SafeAreaView style={styles.root}>
        <StatusBar barStyle="light-content" />
        {React.createElement('iframe', {
          key: screenId,
          title: screen.title,
          src: 'uri' in webViewSource ? webViewSource.uri : undefined,
          srcDoc: 'html' in webViewSource ? webViewSource.html : undefined,
          style: styles.webPreviewFrame,
          sandbox: 'allow-scripts allow-forms',
        })}
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle="light-content" />
      {nativeRtcView &&
      remoteStreamUrl &&
      screenId === 'd06-fullscreen-live-camera'
        ? React.createElement(nativeRtcView, {
            streamURL: remoteStreamUrl,
            style: styles.liveVideo,
            objectFit: 'cover',
            mirror: false,
            zOrder: 0,
            pointerEvents: 'none',
          })
        : null}
      <WebView
        ref={webViewRef}
        key={screenId}
        originWhitelist={stitchOriginWhitelist(webViewSource)}
        source={webViewSource}
        injectedJavaScript={injectedJavaScript}
        onMessage={handleMessage}
        javaScriptEnabled
        domStorageEnabled={false}
        mixedContentMode="never"
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        onShouldStartLoadWithRequest={(request) =>
          isAllowedStitchNavigation(request.url, webViewSource)
        }
        bounces={false}
        allowsBackForwardNavigationGestures
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        style={[
          styles.webView,
          remoteStreamUrl && screenId === 'd06-fullscreen-live-camera'
            ? styles.transparentWebView
            : undefined,
        ]}
      />
    </SafeAreaView>
  );
}

function resolveNativeRtcView() {
  if (Platform.OS === 'web') return null;
  try {
    return require('react-native-webrtc').RTCView ?? null;
  } catch {
    return null;
  }
}

type WebViewSource = ReturnType<typeof buildExactScreenSource>;

function stitchOriginWhitelist(source: WebViewSource) {
  if ('html' in source) return ['about:blank'];
  try {
    return [`${new URL(source.uri).origin}/*`];
  } catch {
    return [];
  }
}

export function isAllowedStitchNavigation(url: string, source: WebViewSource) {
  if ('html' in source) return url === 'about:blank';
  try {
    const requested = new URL(url);
    const expected = new URL(source.uri);
    return (
      requested.protocol === expected.protocol &&
      requested.origin === expected.origin &&
      requested.pathname === expected.pathname &&
      requested.search === expected.search
    );
  } catch {
    return false;
  }
}

function notificationIdFromResponse(response: Notifications.NotificationResponse | null) {
  const data = response?.notification.request.content.data;
  const candidate = data?.notificationId ?? data?.id;
  return typeof candidate === 'string' ? candidate.trim() : '';
}

function buildLiveVideoTransparencyScript() {
  return `
(function () {
  document.documentElement.style.background = 'transparent';
  document.body.style.background = 'transparent';
  var canvas = document.querySelector('[data-alt]');
  if (canvas) {
    canvas.style.backgroundImage = 'none';
    canvas.style.backgroundColor = 'transparent';
  }
})();
true;
`;
}

const SELECTION_RESOURCE_BY_ACTION: Record<string, NativeSelectionResourceType> = {
  'dashboard.review-footage': 'alert',
  'dashboard.critical-alert-check': 'alert',
  'alerts.review': 'alert',
  'alert.acknowledge': 'alert',
  'dashboard.plate-standard': 'lnpr',
  'dashboard.plate-critical': 'lnpr',
  'lnpr.standard': 'lnpr',
  'lnpr.triage': 'lnpr',
  'triage.record-decision': 'lnpr',
  'dashboard.active-feed': 'camera',
  'live.camera': 'camera',
  'alert.camera': 'camera',
  'resolver.camera': 'camera',
  'plate.live-feed': 'camera',
  'triage.live-feed': 'camera',
  'camera.open-live': 'camera',
  'evidence.open-live': 'camera',
  'recordings.export': 'recording',
  'alert.recordings': 'recording',
  'evidence.open-recording': 'recording',
  'resolver.recording': 'recording',
  'export.initiate': 'recording',
};

const LINKED_SELECTION_TYPES_BY_ACTION: Partial<
  Record<string, NativeSelectionResourceType[]>
> = {
  'alerts.review': ['camera', 'recording'],
  'lnpr.standard': ['camera'],
  'lnpr.triage': ['camera'],
};

const CAMERA_SELECTION_SCREENS = new Set<ScreenId>([
  'c01-dashboard-operator-center',
  'd01-live-grid-high-visibility',
  'e01-alert-inbox-live-queue',
  'e03-alert-detail-investigation',
  'e04-evidence-viewer-sector-a-breach',
  'f01-lnpr-visit-list',
  'f04-plate-hit-triage-critical-hit',
  'b06-notification-resolver',
]);

const RECORDING_SELECTION_SCREENS = new Set<ScreenId>([
  'g01-recordings-browser',
  'e01-alert-inbox-live-queue',
  'e03-alert-detail-investigation',
  'e04-evidence-viewer-sector-a-breach',
  'b06-notification-resolver',
]);

const ALERT_SELECTION_SCREENS = new Set<ScreenId>([
  'c01-dashboard-operator-center',
  'e01-alert-inbox-live-queue',
]);

const LNPR_SELECTION_SCREENS = new Set<ScreenId>([
  'c01-dashboard-operator-center',
  'f01-lnpr-visit-list',
]);

function selectionResourceTypeForAction(actionKey: string) {
  return SELECTION_RESOURCE_BY_ACTION[actionKey];
}

function linkedSelectionTypesForAction(actionKey: string) {
  return LINKED_SELECTION_TYPES_BY_ACTION[actionKey] ?? [];
}

function selectionResourceTypesForScreen(screenId: ScreenId) {
  const result: NativeSelectionResourceType[] = [];
  if (CAMERA_SELECTION_SCREENS.has(screenId)) result.push('camera');
  if (RECORDING_SELECTION_SCREENS.has(screenId)) result.push('recording');
  if (ALERT_SELECTION_SCREENS.has(screenId)) result.push('alert');
  if (LNPR_SELECTION_SCREENS.has(screenId)) result.push('lnpr');
  return result;
}

function orderedSelectionResourceIds(
  screenId: ScreenId,
  value: unknown,
  resourceType: NativeSelectionResourceType,
) {
  const root = selectionObject(value);
  const sections = selectionObject(root.sections);
  let selectedRows: Record<string, unknown>[] = [];

  if (screenId === 'c01-dashboard-operator-center') {
    if (resourceType === 'camera') selectedRows = selectionRows(sections.quickLive);
    if (resourceType === 'recording') selectedRows = selectionRows(sections.recentRecordings);
    if (resourceType === 'alert') selectedRows = selectionRows(sections.criticalEvents, sections.activeAlerts);
    if (resourceType === 'lnpr') selectedRows = selectionRows(sections.lnprHits);
  } else if (screenId === 'd01-live-grid-high-visibility' && resourceType === 'camera') {
    const live = selectionObject(root.liveGroups ?? value);
    const shortcuts = dedupeSelectionRows([
      ...selectionRows(live.needsAttention),
      ...selectionRows(live.pinned),
      ...selectionRows(live.recentlyActive),
    ], resourceType).slice(0, 2);
    const sites = selectionRows(live.sites);
    const floors = selectionRows(selectionObject(sites[0]).floors);
    const zones = selectionRows(selectionObject(floors[0]).zones);
    const stable = zones.flatMap((zone) => selectionRows(selectionObject(zone).cameras)).slice(0, 2);
    selectedRows = [...shortcuts, ...stable];
  } else {
    selectedRows = selectionRows(value);
  }

  return dedupeSelectionRows(selectedRows, resourceType)
    .map((row) => selectionResourceId(row, resourceType))
    .filter((id): id is string => Boolean(id));
}

function selectionResourceId(
  row: Record<string, unknown>,
  resourceType: NativeSelectionResourceType,
) {
  const explicitKeys: Record<NativeSelectionResourceType, string[]> = {
    camera: ['cameraId'],
    recording: ['recordingId'],
    alert: ['alertId'],
    lnpr: ['hitId', 'visitId'],
  };
  for (const key of explicitKeys[resourceType]) {
    const value = row[key];
    if (typeof value === 'string' && validSelectionId(value)) return value.trim();
  }
  const id = typeof row.id === 'string' && validSelectionId(row.id) ? row.id.trim() : '';
  if (!id) return undefined;
  if (resourceType === 'camera' && typeof row.cameraName === 'string') return id;
  if (resourceType === 'recording' && row.startedAt !== undefined) return id;
  if (resourceType === 'alert' && (row.severity !== undefined || row.title !== undefined)) return id;
  if (resourceType === 'lnpr' && (row.authorityStatus !== undefined || row.plateMasked !== undefined)) return id;
  return undefined;
}

function selectionRows(...values: unknown[]): Record<string, unknown>[] {
  for (const value of values) {
    if (Array.isArray(value)) return value.map(selectionObject).filter((row) => Object.keys(row).length > 0);
    const row = selectionObject(value);
    for (const key of ['items', 'rows', 'results', 'data']) {
      if (Array.isArray(row[key])) {
        return (row[key] as unknown[]).map(selectionObject).filter((item) => Object.keys(item).length > 0);
      }
    }
  }
  return [];
}

function selectionObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function dedupeSelectionRows(
  rows: Record<string, unknown>[],
  resourceType: NativeSelectionResourceType,
) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const id = selectionResourceId(row, resourceType);
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function validSelectionId(value: string) {
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value.trim());
}

function createMobileMutationKey(action: string, resourceId: string) {
  return `mobile-${action}-${resourceId}-${Date.now()}`;
}
function activeExportScreenState(
  screenId: ScreenId,
  exportStatus: SafeRecordingExportState,
  meta: Record<string, unknown>,
): ScreenStatePayload {
  const safe = stripSensitiveExportState(exportStatus);
  return {
    screenId,
    status: 'ready',
    resource: 'recording-export',
    data: { export: safe },
    meta: {
      generatedAt: safe.generatedAt ?? new Date().toISOString(),
      requestId: typeof meta.requestId === 'string' ? meta.requestId : undefined,
      retryable: false,
    },
  };
}

function errorScreenForMobileAction(
  error: MobileApiError,
  context: 'live' | 'recording' | 'action',
): ScreenId {
  if (
    error.code === 'MOBILE_UNAUTHENTICATED' ||
    error.code === 'MOBILE_SESSION_EXPIRED'
  ) {
    return 'i06-session-expired';
  }

  if (
    error.code === 'MOBILE_PERMISSION_DENIED' ||
    error.code === 'MOBILE_TENANT_MISMATCH'
  ) {
    return 'i05-permission-denied';
  }

  if (
    context === 'recording' ||
    error.code === 'MOBILE_ACTION_BACKEND_PENDING' ||
    error.code === 'MOBILE_NOT_FOUND'
  ) {
    return 'g13-recording-empty-error-expired-states';
  }

  return 'i04-api-error-retry';
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  webView: {
    flex: 1,
  },
  transparentWebView: {
    backgroundColor: 'transparent',
  },
  liveVideo: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000000',
  },
  webPreviewFrame: {
    flex: 1,
    width: '100%',
    height: '100%',
    borderWidth: 0,
    backgroundColor: '#000000',
  },
});
