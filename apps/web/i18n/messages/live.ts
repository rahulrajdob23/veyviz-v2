import type { AppLocale } from '@/lib/i18n';

export const LIVE_MESSAGES: Record<AppLocale, Record<string, unknown>> = {
  en: {
    live: {
      page: {
        metaTitle: 'Live Feed – Veyviz Hub',
        title: 'Live Feed',
        description:
          'See what your cameras are showing right now, check which ones are online, and open any camera full screen.',
      },
      cameraCard: {
        streamUnavailable: 'Stream unavailable',
        cameraOffline: 'Camera is offline.',
        cameraOfflineShort: 'Camera offline',
        openFullscreen: 'Open fullscreen view',
        health: {
          idle: 'Online · Idle',
          starting: 'Starting',
          streaming: 'Streaming',
          stream_fault: 'Stream fault',
          offline: 'Offline',
          status_unavailable: 'Status unavailable',
        },
      },
      grid: {
        accessDeniedTitle: 'Live Access Denied',
        accessDeniedMessage:
          'Your account is not allowed to view live camera streams. Contact your administrator.',
        dataUnavailable: 'Live data is temporarily unavailable. Please try again shortly.',
        floorAgent: 'Floor / Agent',
        allFloors: 'All floors',
        zone: 'Zone',
        allZones: 'All zones',
        cameraGrid: 'Camera grid',
        noMatches: 'No cameras match the selected filters.',
        streamUnavailable: '{label} stream unavailable',
        cameraOffline: 'Camera is offline.',
        ptzSent: 'PTZ: command sent',
        ptzFailed: 'PTZ: rate limited / error',
        quality: 'Quality: {quality}',
        minimize: 'Minimize',
        expandHd: 'Expand HD',
        expandSd: 'Expand SD',
        ptzControls: 'PTZ Controls',
        ptzUnavailableMissingAgent: 'PTZ unavailable: missing agent.',
        sdStreamPreview: 'SD Stream Preview',
      },
      media: {
        latestSdFrame: 'Latest SD frame',
        latestVideoFrame: 'Latest video frame',
        takingLongerThanExpected: 'Taking longer than expected',
      },
    },
  },
  ar: {
    live: {
      page: {
        metaTitle: 'البث المباشر – Veyviz Hub',
        title: 'البث المباشر',
        description:
          'شاهد ما تعرضه كاميراتك الآن، وتحقّق من الكاميرات المتصلة، وافتح أي كاميرا بملء الشاشة.',
      },
      cameraCard: {
        streamUnavailable: 'Stream unavailable',
        cameraOffline: 'Camera is offline.',
        cameraOfflineShort: 'Camera offline',
        openFullscreen: 'Open fullscreen view',
        health: {
          idle: 'Online · Idle',
          starting: 'Starting',
          streaming: 'Streaming',
          stream_fault: 'Stream fault',
          offline: 'Offline',
          status_unavailable: 'Status unavailable',
        },
      },
      grid: {
        accessDeniedTitle: 'Live Access Denied',
        accessDeniedMessage:
          'Your account is not allowed to view live camera streams. Contact your administrator.',
        dataUnavailable: 'Live data is temporarily unavailable. Please try again shortly.',
        floorAgent: 'Floor / Agent',
        allFloors: 'All floors',
        zone: 'Zone',
        allZones: 'All zones',
        cameraGrid: 'Camera grid',
        noMatches: 'No cameras match the selected filters.',
        streamUnavailable: '{label} stream unavailable',
        cameraOffline: 'Camera is offline.',
        ptzSent: 'PTZ: command sent',
        ptzFailed: 'PTZ: rate limited / error',
        quality: 'Quality: {quality}',
        minimize: 'Minimize',
        expandHd: 'Expand HD',
        expandSd: 'Expand SD',
        ptzControls: 'PTZ Controls',
        ptzUnavailableMissingAgent: 'PTZ unavailable: missing agent.',
        sdStreamPreview: 'SD Stream Preview',
      },
      media: {
        latestSdFrame: 'Latest SD frame',
        latestVideoFrame: 'Latest video frame',
        takingLongerThanExpected: 'يستغرق الأمر وقتًا أطول من المتوقع',
      },
    },
  },
};
