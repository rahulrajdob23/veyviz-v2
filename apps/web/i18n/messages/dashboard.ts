export const DASHBOARD_MESSAGES = {
  en: {
    dashboard: {
      incidentPeriod: {
        pending: 'Loading incident period...',
        invalid: 'Invalid incident period. Supply one integer from and to value, with from no later than to.',
        fixed: 'Incident period (UTC): {from} to {to} · Site: {site}',
        allSites: 'All authorized sites',
        detected: 'Grouped incidents with detections in this period',
        none: 'No incidents detected in this period',
      },
      header: {
        dashboardTitle: 'Dashboard',
        siteStatsSubtitle: 'Site stats',
        visitors: 'visitors',
        capacityShort: 'cap',
        peopleEstimate: '{count} people estimated in this place',
        peopleEstimateUnavailable: 'Live people estimate unavailable',
        status: 'Status',
        offline: 'Offline',
        sendingReport: 'Sending...',
        sendReport: 'Send report',
        refreshing: 'Refreshing...',
        refreshData: 'Refresh data',
        manageInventory: 'Manage inventory',
        systemHealthy: 'System healthy',
        highOccupancy: 'People estimate is above 90% of configured capacity',
        elevatedOccupancy: 'People estimate is above 70% of configured capacity',
        criticalAlerts: '{count} high/critical detections',
        attentionAlerts: '{count} attention incidents',
        reportAccessDeniedTitle: 'Access denied',
        reportAccessDeniedDescription: 'You do not have permission to send reports.',
        reportFailedTitle: 'Report status unavailable',
        reportFailedDescription: 'Report generation could not be confirmed. Check saved report history before trying again.',
        reportSentTitle: 'Report queued',
        reportGeneratedTitle: 'Report saved',
        reportGeneratedDescription: 'The report is available in saved report history.',
        reportGeneratedDeliveryFailedDescription: 'The report was saved. Email delivery was refused or failed; no delivery is confirmed.',
        reportDeliveryUnknownDescription: 'The report was saved. Email delivery status is unavailable; no delivery is confirmed.',
        reportSentDescription: 'A delivery job was created for the configured recipients.',
        reportMissingIdDescription: 'The report service did not return a tracking identifier.',
        reportTestModeTitle: 'Test mode',
        reportTestModeDescription: 'Test mode — no message was sent.',
        reportSubmittedTitle: 'Submitted to email service',
        reportSubmittedDescription:
          'The message was submitted. Recipient delivery is not yet confirmed.',
        reportDeliveredTitle: 'Delivered',
        reportDeliveredDescription:
          'Recipient delivery was confirmed by an authenticated callback.',
        reportAcceptedTitle: 'Submitted to email service',
        reportAcceptedDescription:
          'The message was submitted. Recipient delivery is not yet confirmed.',
        reportRetryingTitle: 'Delivery delayed — retrying',
        reportRetryingDescription: 'The delivery job will retry automatically.',
        reportDeliveryFailedTitle: 'Delivery failed',
        reportDeliveryFailedDescription: 'The mail provider did not accept the report.',
      },
      occupancy: {
        loading: 'Loading people count…',
        observedAt: 'Updated {time}',
        past24Hours: 'Past 24 hours',
        insideSeries: 'Estimated inside',
        insideScale: 'Estimated inside (left scale)',
        crossingsScale: 'Per interval (right scale)',
        historyEmpty: 'No people readings in the past 24 hours.',
        sampledCrossings: 'Sampled entries and exits for today (UTC). Counts may be incomplete.',
        lastRecorded: 'Last recorded {time}',
        title: 'Estimated people in this place',
        ofCapacity: '{percentage}% of {capacity}',
        awaitingDataTitle: 'Awaiting data',
        awaitingDataDescription:
          'The estimate will appear when the opening count and door coverage are complete.',
        selectSiteTitle: 'Select a site',
        selectSiteDescription: 'Choose one site to view its people estimate and history.',
        average: 'Average estimate:',
        minimum: 'Lowest estimate:',
        maximum: 'Highest estimate:',
        samples: 'Samples: {count}',
        seriesName: 'Estimated people',
      },
      cameraStatus: {
        title: 'Cameras Online',
        viewAll: 'View all cameras',
        unavailable: 'UNAVAILABLE',
        unavailableDescription: 'Camera status is unavailable right now.',
        unknownStatus: 'Some camera statuses are unavailable.',
        empty: 'No cameras are available for this site.',
        selectSite: 'Choose a site to see its cameras.',
        healthy: 'HEALTHY',
        degraded: 'DEGRADED',
        allSystemsOperational: 'All systems operational',
        camerasOffline: '{count} cameras offline',
      },
      stream: {
        live: 'Connected',
        syncing: 'Updating area readings',
        reconnecting: 'Reconnecting — showing last readings',
        unavailable: 'No area readings are available yet.',
        stale: 'Last reading is old',
        history: 'Recent area readings',
        noHistory: 'No recent observations are available.',
        incompleteHistory: 'Showing available recorded observations.',
        incompleteHistoryBounds: 'History incomplete. Displayed observations: {from} to {to}. Gaps may remain.',
        updatesDelayed: 'Updates temporarily delayed',
        conflict: 'Conflicting observation',
      },
      systemAlerts: {
        title: 'System Incidents',
        actionRequired: 'INCIDENTS DETECTED',
        allClear: 'NO INCIDENTS',
        thresholdBreached: 'Grouped incidents with detections today',
        noActiveAlerts: 'No incidents detected today',
        unavailable: 'NOT AVAILABLE',
        countUnavailable: 'The incident count could not be loaded',
      },
      floorOverview: {
        title: 'Floor Overview',
        loading: 'Loading floors...',
        registered: '{count} registered floors',
        empty: 'No registered floors yet. Connect an agent to start monitoring floor layouts.',
      },
      floorCard: {
        zonesConfigured: 'Zones configured',
        configuredZoneCount: '{count}',
        camerasLive: 'Cameras Live',
        alerts: '{count} high/critical detections',
        alertsUnavailable: 'Alerts unavailable',
      },
      floorDetails: {
        zonesConfigured: '{count} zones configured',
        hideFloorDetails: 'Hide floor details',
        showFloorDetails: 'Show floor details',
        zones: 'Zones',
        snapshot: 'Snapshot',
        interactiveFloorPlan: 'Interactive Floor Plan',
        resetView: 'Reset view',
        noZoneMappings: 'This floor has no cameras mapped to zones yet.',
        register: 'register',
        zonesNeedRegistration:
          '{count} {count, plural, one {zone needs} other {zones need}} registration.',
        registerZones: 'Register zones',
        selectZoneCameras: 'Select a zone to view cameras.',
        zoneNotRegistered: 'Zone {name} is not registered.',
        registerZone: 'Register zone',
        noZoneCameras: 'No cameras in this zone.',
        camerasInSelectedZone: 'Cameras in selected zone',
        cameraOnline: 'Online',
        cameraOffline: 'Offline',
        cameraStatusUnknown: 'Status unavailable',
        peopleReadingsInVerifiedFacts: 'People readings appear only in Verified site facts.',
        floorPlanAlt: '{floorName} floor plan',
        noRegisteredZones: 'No zones registered for this floor.',
        registerZonesInInventory: 'Register zones in Inventory',
        noCamerasMapped: 'No cameras are mapped to this floor yet.',
      },
      alertsPanel: {
        alerts: 'Alerts',
        open: '{count} open',
        operational: 'Operational',
        operationalAlerts: 'Operational alerts',
        suspiciousAlerts: 'Suspicious alerts',
        expandPanel: 'Expand alerts panel',
        collapsePanel: 'Collapse alerts panel',
        minimize: 'Minimize {label}',
        expandSection: 'Expand {label}',
        minimizedMessage: '{label} minimized. Click the "{count} alerts" header button to expand.',
        expand: 'Expand',
        noAlerts: 'No alerts',
        noAlertsForCategory: 'No {category} alerts right now.',
        noImage: 'No image',
        noDetails: 'No details',
        watchlistMatch: 'Watchlist match',
        unknownFloor: 'Unknown floor',
        openLiveFeed: 'Open live feed',
        unavailable:
          'Current alert status is unavailable. Refresh to try again; any alerts shown are the last synchronized results.',
        allResolvedForCategory: 'All {label} resolved. Monitoring {count} registered cameras.',
      },
      alertsPage: {
        columns: {
          time: 'Time',
          cameraType: 'Camera / Type',
          severity: 'Severity',
          category: 'Category',
          snapshot: 'Snapshot',
          summary: 'Summary',
        },
        tags: 'Tags',
        allTags: 'All tags',
        sortAria: 'Sort alerts by {label} {direction}',
        sortDirection: {
          asc: 'ascending',
          desc: 'descending',
        },
      },
      alertSheet: {
        floor: 'Floor',
        detectionCount: '{count, plural, one {# detection} other {# detections}} · {from}–{to}',
        technicalDetails: 'Troubleshooting details',
        ruleName: 'Rule',
        detectionArea: 'Detection area',
        detectionHistory: 'Detection history · {count}',
        historyLoading: 'Loading source detections…',
        historyUnavailable: 'Detection history could not be loaded.',
        historyRetry: 'Retry',
        taskAcceptanceOverdue: 'Task acceptance deadline overdue',
        taskAttendanceOverdue: 'Task attendance deadline overdue',
        measurement: '{label}: {value} · Limit: {limit}',
        measurementWithoutLimit: '{label}: {value} · Limit not reported',
        measurementLabels: {
          queueDepth: 'Queue depth',
          occupancy: 'Occupancy',
          dwellSeconds: 'Dwell time (seconds)',
        },
        historyEmpty: 'No source detections are available.',
        sourceEventImageAlt: 'Detection image',
        sourceEventDetails: 'Source event data',
        openLiveFeed: 'Open Live Feed',
        openRecording: 'Find recording near this alert',
        openRule: 'Open drawing rule',
        openSnapshotPreview: 'Open alert snapshot preview',
        snapshotTitle: 'Alert snapshot',
        snapshotAlt: 'Alert snapshot full-size preview',
        recordingClipTitle: 'Alert recording clip',
        mediaUnavailable: 'Media unavailable',
        mediaLoading: 'Loading media…',
        viewRecordingClip: 'View alert recording clip',
        deliveryTitle: 'Delivery',
        deliveryLoading: 'Loading delivery proof...',
        deliveryUnavailable: 'Delivery proof could not be loaded.',
        noDeliveryConfigured: 'No delivery configured.',
        deliveryProviderId: 'id {id}',
        deliveryAcceptedAt: 'accepted {value}',
        deliveryFailedAt: 'failed {value}',
        deliveryLastAttemptAt: 'last {value}',
        close: 'Close',
      },
      accessDenied: {
        title: 'Dashboard Access Denied',
        message:
          'Your account is missing one or more required dashboard permissions. Contact your administrator.',
        action: 'Retry dashboard',
      },
      floatingPlayer: {
        agent: 'Agent {agentId}',
        unknownAgent: 'n/a',
        unknownSite: 'Unknown site',
        minimize: 'Minimize',
        expand: 'Expand',
        securePreview: 'Secure WHEP preview',
      },
      common: {
        statusSafe: 'SAFE',
        statusAttention: 'ATTENTION',
        statusCritical: 'CRITICAL',
        statusOffline: 'OFFLINE',
        categoryAll: 'All',
        categoryOperational: 'Operational',
        categorySuspicious: 'Suspicious',
        severityCritical: 'critical',
        severityAttention: 'attention',
        severityLow: 'low',
        severityMedium: 'medium',
        floor: 'Floor',
        name: 'Name',
        count: 'Count',
        sort: 'Sort:',
      },
      alertTypes: {
        ai_rule_dwell_threshold: 'Dwell threshold exceeded',
        ai_rule_queue_threshold: 'Queue threshold exceeded',
        ai_rule_restricted_presence: 'Restricted zone presence',
        intrusion: 'Intrusion',
        cameras_offline: 'Cameras offline',
        video_publishing_blocked: 'Site cannot send video',
        crowd_threshold_exceeded: 'Crowd threshold exceeded',
        escalator: 'Escalator anomaly',
        fight: 'Fight detected',
        fire: 'Fire / smoke',
        glass_break: 'Glass break',
        lnpr_detection: 'LPR detection',
        lpr_monitored_vehicle: 'Monitored vehicle detected',
        lpr_restricted_vehicle: 'Restricted vehicle detected',
        lpr_authority_flagged: 'Vehicle flagged to authorities',
        perimeter: 'Perimeter breach',
        tamper: 'Camera tamper',
        unattended_baggage: 'Unattended baggage',
        watchlist_match: 'Watchlist match',
      },
      lprSummary: {
        eyebrow: 'LPR summary',
        title: 'Operator snapshot',
        description: 'Quick plate recognition totals available when the LPR module is enabled.',
        loading: 'Loading...',
        ready: 'Ready',
        scopeAll: 'All cameras',
        totalDetections: 'Raw LPR detections',
        visitSessions: 'Visit sessions',
        watchlistHits: 'Watchlist hits',
        uniquePlates: 'Unique plates',
        cameraCount: 'Active cameras',
      },
      payload: {
        score: 'Score: {value}',
      },
    },
  },
  ar: {
    dashboard: {
      incidentPeriod: {
        pending: 'جارٍ تحميل فترة الحوادث...',
        invalid: 'فترة الحوادث غير صالحة. أدخل قيمة صحيحة واحدة لكل من from وto، على ألا تتجاوز البداية النهاية.',
        fixed: 'فترة الحوادث (UTC): {from} إلى {to} · الموقع: {site}',
        allSites: 'جميع المواقع المصرح بها',
        detected: 'حوادث مجمعة لها رصد خلال هذه الفترة',
        none: 'لم تُرصد حوادث خلال هذه الفترة',
      },
      header: {
        dashboardTitle: 'لوحة المعلومات',
        siteStatsSubtitle: 'إحصاءات الموقع',
        visitors: '\u0632\u0627\u0626\u0631',
        capacityShort: '\u0627\u0644\u0633\u0639\u0629',
        peopleEstimate:
          '\u0627\u0644\u0639\u062f\u062f \u0627\u0644\u062a\u0642\u062f\u064a\u0631\u064a \u0644\u0644\u0623\u0634\u062e\u0627\u0635 \u0641\u064a \u0647\u0630\u0627 \u0627\u0644\u0645\u0643\u0627\u0646: {count}',
        peopleEstimateUnavailable:
          '\u0627\u0644\u0639\u062f\u062f \u0627\u0644\u062a\u0642\u062f\u064a\u0631\u064a \u0644\u0644\u0623\u0634\u062e\u0627\u0635 \u0641\u064a \u0647\u0630\u0627 \u0627\u0644\u0645\u0643\u0627\u0646 \u063a\u064a\u0631 \u0645\u062a\u0627\u062d',
        status: '\u0627\u0644\u062d\u0627\u0644\u0629',
        offline: '\u063a\u064a\u0631 \u0645\u062a\u0635\u0644',
        sendingReport: '\u062c\u0627\u0631\u064d \u0627\u0644\u0625\u0631\u0633\u0627\u0644...',
        sendReport: '\u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u062a\u0642\u0631\u064a\u0631',
        refreshing: '\u062c\u0627\u0631\u064d \u0627\u0644\u062a\u062d\u062f\u064a\u062b...',
        refreshData:
          '\u062a\u062d\u062f\u064a\u062b \u0627\u0644\u0628\u064a\u0627\u0646\u0627\u062a',
        manageInventory: '\u0625\u062f\u0627\u0631\u0629 \u0627\u0644\u0628\u0646\u064a\u0629',
        systemHealthy:
          '\u0627\u0644\u0646\u0638\u0627\u0645 \u0628\u062d\u0627\u0644\u0629 \u062c\u064a\u062f\u0629',
        highOccupancy:
          '\u062a\u0642\u062f\u064a\u0631 \u0639\u062f\u062f \u0627\u0644\u0623\u0634\u062e\u0627\u0635 \u0641\u064a \u0647\u0630\u0627 \u0627\u0644\u0645\u0643\u0627\u0646 \u064a\u062a\u062c\u0627\u0648\u0632 90% \u0645\u0646 \u0627\u0644\u0633\u0639\u0629 \u0627\u0644\u0645\u0636\u0628\u0648\u0637\u0629',
        elevatedOccupancy:
          '\u062a\u0642\u062f\u064a\u0631 \u0639\u062f\u062f \u0627\u0644\u0623\u0634\u062e\u0627\u0635 \u0641\u064a \u0647\u0630\u0627 \u0627\u0644\u0645\u0643\u0627\u0646 \u064a\u062a\u062c\u0627\u0648\u0632 70% \u0645\u0646 \u0627\u0644\u0633\u0639\u0629 \u0627\u0644\u0645\u0636\u0628\u0648\u0637\u0629',
        criticalAlerts:
          '{count} \u0627\u0643\u062a\u0634\u0627\u0641\u0627\u062a \u0639\u0627\u0644\u064a\u0629/\u062d\u0631\u062c\u0629',
        attentionAlerts:
          '{count} \u062d\u0648\u0627\u062f\u062b \u062a\u062a\u0637\u0644\u0628 \u0627\u0644\u0627\u0646\u062a\u0628\u0627\u0647',
        reportAccessDeniedTitle:
          '\u062a\u0645 \u0631\u0641\u0636 \u0627\u0644\u0648\u0635\u0648\u0644',
        reportAccessDeniedDescription:
          '\u0644\u064a\u0633\u062a \u0644\u062f\u064a\u0643 \u0635\u0644\u0627\u062d\u064a\u0629 \u0644\u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u062a\u0642\u0627\u0631\u064a\u0631.',
        reportFailedTitle: 'حالة التقرير غير متاحة',
        reportFailedDescription: 'تعذر تأكيد إنشاء التقرير. تحقق من سجل التقارير المحفوظة قبل المحاولة مرة أخرى.',
        reportGeneratedTitle: 'تم حفظ التقرير',
        reportGeneratedDescription: 'التقرير متاح في سجل التقارير المحفوظة.',
        reportGeneratedDeliveryFailedDescription: 'تم حفظ التقرير. تم رفض إرسال البريد الإلكتروني أو فشل؛ لم يتم تأكيد التسليم.',
        reportDeliveryUnknownDescription: 'تم حفظ التقرير. حالة إرسال البريد الإلكتروني غير متاحة؛ لم يتم تأكيد التسليم.',
        reportSentTitle:
          '\u062a\u0645\u062a \u062c\u062f\u0648\u0644\u0629 \u0627\u0644\u062a\u0642\u0631\u064a\u0631',
        reportSentDescription:
          '\u062a\u0645 \u0625\u0646\u0634\u0627\u0621 \u0645\u0647\u0645\u0629 \u062a\u0633\u0644\u064a\u0645 \u0644\u0644\u0645\u0633\u062a\u0644\u0645\u064a\u0646 \u0627\u0644\u0645\u0643\u0648\u0651\u0646\u064a\u0646.',
        reportMissingIdDescription:
          '\u0644\u0645 \u062a\u064f\u0639\u0650\u062f \u062e\u062f\u0645\u0629 \u0627\u0644\u062a\u0642\u0627\u0631\u064a\u0631 \u0645\u0639\u0631\u0641 \u062a\u062a\u0628\u0639.',
        reportTestModeTitle: 'Test mode',
        reportTestModeDescription: 'Test mode — no message was sent.',
        reportSubmittedTitle: 'Submitted to email service',
        reportSubmittedDescription:
          'The message was submitted. Recipient delivery is not yet confirmed.',
        reportDeliveredTitle: 'Delivered',
        reportDeliveredDescription:
          'Recipient delivery was confirmed by an authenticated callback.',
        reportAcceptedTitle:
          '\u0642\u0628\u0644 \u0645\u0632\u0648\u062f \u0627\u0644\u0628\u0631\u064a\u062f \u0627\u0644\u0631\u0633\u0627\u0644\u0629',
        reportAcceptedDescription:
          '\u0642\u0628\u0644 \u0645\u0632\u0648\u062f \u0627\u0644\u0628\u0631\u064a\u062f \u0627\u0644\u0631\u0633\u0627\u0644\u0629\u060c \u0648\u0644\u0645 \u064a\u062a\u0645 \u062a\u0623\u0643\u064a\u062f \u0627\u0644\u062a\u0633\u0644\u064a\u0645 \u0644\u0644\u0645\u0633\u062a\u0644\u0645 \u0628\u0639\u062f.',
        reportRetryingTitle:
          '\u062a\u0623\u062e\u0631 \u0627\u0644\u062a\u0633\u0644\u064a\u0645 \u2014 \u062c\u0627\u0631\u064a \u0625\u0639\u0627\u062f\u0629 \u0627\u0644\u0645\u062d\u0627\u0648\u0644\u0629',
        reportRetryingDescription:
          '\u0633\u062a\u0639\u064a\u062f \u0645\u0647\u0645\u0629 \u0627\u0644\u062a\u0633\u0644\u064a\u0645 \u0627\u0644\u0645\u062d\u0627\u0648\u0644\u0629 \u062a\u0644\u0642\u0627\u0626\u064a\u064b\u0627.',
        reportDeliveryFailedTitle: '\u0641\u0634\u0644 \u0627\u0644\u062a\u0633\u0644\u064a\u0645',
        reportDeliveryFailedDescription:
          '\u0644\u0645 \u064a\u0642\u0628\u0644 \u0645\u0632\u0648\u062f \u0627\u0644\u0628\u0631\u064a\u062f \u0627\u0644\u062a\u0642\u0631\u064a\u0631.',
      },
      occupancy: {
        loading: 'جارٍ تحميل عدد الأشخاص…',
        observedAt: 'تم التحديث {time}',
        past24Hours: 'آخر 24 ساعة',
        insideSeries: 'العدد التقديري في الداخل',
        insideScale: 'العدد التقديري في الداخل (المقياس الأيسر)',
        crossingsScale: 'لكل فترة (المقياس الأيمن)',
        historyEmpty: 'لا توجد قراءات لعدد الأشخاص خلال آخر 24 ساعة.',
        sampledCrossings: 'أعداد الدخول والخروج من عينات اليوم بالتوقيت العالمي، وقد تكون غير مكتملة.',
        lastRecorded: 'آخر قراءة {time}',
        title:
          '\u062a\u0642\u062f\u064a\u0631 \u0639\u062f\u062f \u0627\u0644\u0623\u0634\u062e\u0627\u0635 \u0641\u064a \u0647\u0630\u0627 \u0627\u0644\u0645\u0643\u0627\u0646',
        ofCapacity: '{percentage}% \u0645\u0646 {capacity}',
        awaitingDataTitle:
          '\u0628\u0627\u0646\u062a\u0638\u0627\u0631 \u0627\u0644\u0628\u064a\u0627\u0646\u0627\u062a',
        awaitingDataDescription:
          '\u0633\u064a\u0638\u0647\u0631 \u0627\u0644\u062a\u0642\u062f\u064a\u0631 \u0639\u0646\u062f \u0627\u0643\u062a\u0645\u0627\u0644 \u0639\u062f\u062f \u0627\u0644\u0627\u0641\u062a\u062a\u0627\u062d \u0648\u062a\u063a\u0637\u064a\u0629 \u0627\u0644\u0623\u0628\u0648\u0627\u0628.',
        selectSiteTitle: '\u0627\u062e\u062a\u0631 \u0645\u0648\u0642\u0639\u064b\u0627',
        selectSiteDescription:
          '\u0627\u062e\u062a\u0631 \u0645\u0648\u0642\u0639\u064b\u0627 \u0648\u0627\u062d\u062f\u064b\u0627 \u0644\u0639\u0631\u0636 \u062a\u0642\u062f\u064a\u0631 \u0639\u062f\u062f \u0627\u0644\u0623\u0634\u062e\u0627\u0635 \u0648\u0633\u062c\u0644\u0647.',
        average: '\u0645\u062a\u0648\u0633\u0637 \u0627\u0644\u062a\u0642\u062f\u064a\u0631:',
        minimum: '\u0623\u0642\u0644 \u062a\u0642\u062f\u064a\u0631:',
        maximum: '\u0623\u0639\u0644\u0649 \u062a\u0642\u062f\u064a\u0631:',
        samples: '\u0627\u0644\u0639\u064a\u0646\u0627\u062a: {count}',
        seriesName:
          '\u062a\u0642\u062f\u064a\u0631 \u0639\u062f\u062f \u0627\u0644\u0623\u0634\u062e\u0627\u0635 \u0641\u064a \u0647\u0630\u0627 \u0627\u0644\u0645\u0643\u0627\u0646',
      },
      cameraStatus: {
        viewAll: 'عرض جميع الكاميرات',
        unavailable: 'غير متاح',
        unavailableDescription: 'حالة الكاميرات غير متاحة حاليًا.',
        unknownStatus: 'حالة بعض الكاميرات غير متاحة.',
        empty: 'لا تتوفر كاميرات لهذا الموقع.',
        selectSite: 'اختر موقعًا لعرض كاميراته.',
        title:
          '\u0627\u0644\u0643\u0627\u0645\u064a\u0631\u0627\u062a \u0627\u0644\u0645\u062a\u0635\u0644\u0629',
        healthy: '\u0633\u0644\u064a\u0645',
        degraded: '\u0645\u062a\u062f\u0647\u0648\u0631',
        allSystemsOperational:
          '\u062c\u0645\u064a\u0639 \u0627\u0644\u0623\u0646\u0638\u0645\u0629 \u062a\u0639\u0645\u0644',
        camerasOffline:
          '{count} \u0643\u0627\u0645\u064a\u0631\u0627\u062a \u063a\u064a\u0631 \u0645\u062a\u0635\u0644\u0629',
      },
      stream: {
        live: 'متصل',
        syncing: 'جارٍ تحديث قراءات المناطق',
        reconnecting: 'جارٍ إعادة الاتصال — تُعرض آخر القراءات',
        unavailable: 'لا تتوفر قراءات للمناطق بعد.',
        stale: 'القراءة الأخيرة قديمة',
        history: 'قراءات المنطقة الأخيرة',
        noHistory: 'لا تتوفر ملاحظات حديثة.',
        incompleteHistory: 'تظهر القراءات المسجلة المتاحة.',
        incompleteHistoryBounds: 'السجل غير مكتمل. القراءات المعروضة: من {from} إلى {to}. قد تبقى فجوات.',
        updatesDelayed: 'التحديثات متأخرة مؤقتًا',
        conflict: 'ملاحظة متعارضة',
      },
      systemAlerts: {
        title: 'حوادث النظام',
        actionRequired: 'تم رصد حوادث',
        allClear: 'لا توجد حوادث',
        thresholdBreached: 'حوادث مجمعة لها اكتشافات اليوم',
        noActiveAlerts: 'لم يتم رصد حوادث اليوم',
        unavailable: 'غير متاح',
        countUnavailable: 'تعذر تحميل عدد الحوادث',
      },
      floorOverview: {
        title:
          '\u0646\u0638\u0631\u0629 \u0639\u0627\u0645\u0629 \u0639\u0644\u0649 \u0627\u0644\u0637\u0648\u0627\u0628\u0642',
        loading:
          '\u062c\u0627\u0631\u064d \u062a\u062d\u0645\u064a\u0644 \u0627\u0644\u0637\u0648\u0627\u0628\u0642...',
        registered: '{count} \u0637\u0648\u0627\u0628\u0642 \u0645\u0633\u062c\u0644\u0629',
        empty:
          '\u0644\u0627 \u062a\u0648\u062c\u062f \u0637\u0648\u0627\u0628\u0642 \u0645\u0633\u062c\u0644\u0629 \u0628\u0639\u062f. \u0627\u0631\u0628\u0637 \u0648\u0643\u064a\u0644\u0627\u064b \u0644\u0628\u062f\u0621 \u0645\u0631\u0627\u0642\u0628\u0629 \u0645\u062e\u0637\u0637\u0627\u062a \u0627\u0644\u0637\u0648\u0627\u0628\u0642.',
      },
      floorCard: {
        zonesConfigured:
          '\u0627\u0644\u0645\u0646\u0627\u0637\u0642 \u0627\u0644\u0645\u0636\u0628\u0648\u0637\u0629',
        configuredZoneCount: '{count}',
        camerasLive:
          '\u0627\u0644\u0643\u0627\u0645\u064a\u0631\u0627\u062a \u0627\u0644\u0645\u0628\u0627\u0634\u0631\u0629',
        alerts:
          '{count} \u0627\u0643\u062a\u0634\u0627\u0641\u0627\u062a \u0639\u0627\u0644\u064a\u0629/\u062d\u0631\u062c\u0629',
        alertsUnavailable:
          '\u0627\u0644\u062a\u0646\u0628\u064a\u0647\u0627\u062a \u063a\u064a\u0631 \u0645\u062a\u0627\u062d\u0629',
      },
      floorDetails: {
        zonesConfigured:
          '\u0639\u062f\u062f \u0627\u0644\u0645\u0646\u0627\u0637\u0642 \u0627\u0644\u0645\u0636\u0628\u0648\u0637\u0629: {count}',
        hideFloorDetails:
          '\u0625\u062e\u0641\u0627\u0621 \u062a\u0641\u0627\u0635\u064a\u0644 \u0627\u0644\u0637\u0627\u0628\u0642',
        showFloorDetails:
          '\u0625\u0638\u0647\u0627\u0631 \u062a\u0641\u0627\u0635\u064a\u0644 \u0627\u0644\u0637\u0627\u0628\u0642',
        zones: '\u0627\u0644\u0645\u0646\u0627\u0637\u0642',
        snapshot: '\u0644\u0642\u0637\u0629',
        interactiveFloorPlan:
          '\u0645\u062e\u0637\u0637 \u0627\u0644\u0637\u0627\u0628\u0642 \u0627\u0644\u062a\u0641\u0627\u0639\u0644\u064a',
        resetView: '\u0625\u0639\u0627\u062f\u0629 \u0627\u0644\u0636\u0628\u0637',
        noZoneMappings:
          '\u0644\u0627 \u062a\u0648\u062c\u062f \u0643\u0627\u0645\u064a\u0631\u0627\u062a \u0645\u0631\u0628\u0648\u0637\u0629 \u0628\u0627\u0644\u0645\u0646\u0627\u0637\u0642 \u0641\u064a \u0647\u0630\u0627 \u0627\u0644\u0637\u0627\u0628\u0642 \u0628\u0639\u062f.',
        register: '\u062a\u0633\u062c\u064a\u0644',
        zonesNeedRegistration:
          '{count} {count, plural, one {\u0645\u0646\u0637\u0642\u0629 \u062a\u062d\u062a\u0627\u062c \u0625\u0644\u0649 \u062a\u0633\u062c\u064a\u0644} two {\u0645\u0646\u0637\u0642\u062a\u0627\u0646 \u062a\u062d\u062a\u0627\u062c\u0627\u0646 \u0625\u0644\u0649 \u062a\u0633\u062c\u064a\u0644} few {\u0645\u0646\u0627\u0637\u0642 \u062a\u062d\u062a\u0627\u062c \u0625\u0644\u0649 \u062a\u0633\u062c\u064a\u0644} many {\u0645\u0646\u0637\u0642\u0629 \u062a\u062d\u062a\u0627\u062c \u0625\u0644\u0649 \u062a\u0633\u062c\u064a\u0644} other {\u0645\u0646\u0637\u0642\u0629 \u062a\u062d\u062a\u0627\u062c \u0625\u0644\u0649 \u062a\u0633\u062c\u064a\u0644}}.',
        registerZones: '\u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u0645\u0646\u0627\u0637\u0642',
        selectZoneCameras:
          '\u0627\u062e\u062a\u0631 \u0645\u0646\u0637\u0642\u0629 \u0644\u0639\u0631\u0636 \u0627\u0644\u0643\u0627\u0645\u064a\u0631\u0627\u062a.',
        zoneNotRegistered:
          '\u0627\u0644\u0645\u0646\u0637\u0642\u0629 {name} \u063a\u064a\u0631 \u0645\u0633\u062c\u0644\u0629.',
        registerZone: '\u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u0645\u0646\u0637\u0642\u0629',
        noZoneCameras:
          '\u0644\u0627 \u062a\u0648\u062c\u062f \u0643\u0627\u0645\u064a\u0631\u0627\u062a \u0641\u064a \u0647\u0630\u0647 \u0627\u0644\u0645\u0646\u0637\u0642\u0629.',
        camerasInSelectedZone:
          '\u0627\u0644\u0643\u0627\u0645\u064a\u0631\u0627\u062a \u0641\u064a \u0627\u0644\u0645\u0646\u0637\u0642\u0629 \u0627\u0644\u0645\u062d\u062f\u062f\u0629',
        cameraOnline: '\u0645\u062a\u0635\u0644\u0629',
        cameraOffline: '\u063a\u064a\u0631 \u0645\u062a\u0635\u0644\u0629',
        cameraStatusUnknown:
          '\u0627\u0644\u062d\u0627\u0644\u0629 \u063a\u064a\u0631 \u0645\u062a\u0627\u062d\u0629',
        peopleReadingsInVerifiedFacts:
          '\u062a\u0638\u0647\u0631 \u0642\u0631\u0627\u0621\u0627\u062a \u0627\u0644\u0623\u0634\u062e\u0627\u0635 \u0641\u0642\u0637 \u0636\u0645\u0646 \u062d\u0642\u0627\u0626\u0642 \u0627\u0644\u0645\u0648\u0642\u0639 \u0627\u0644\u0645\u0648\u062b\u0642\u0629.',
        floorPlanAlt: '\u0645\u062e\u0637\u0637 \u0637\u0627\u0628\u0642 {floorName}',
        noRegisteredZones:
          '\u0644\u0627 \u062a\u0648\u062c\u062f \u0645\u0646\u0627\u0637\u0642 \u0645\u0633\u062c\u0644\u0629 \u0644\u0647\u0630\u0627 \u0627\u0644\u0637\u0627\u0628\u0642.',
        registerZonesInInventory:
          '\u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u0645\u0646\u0627\u0637\u0642 \u0641\u064a \u0627\u0644\u062c\u0631\u062f',
        noCamerasMapped:
          '\u0644\u0627 \u062a\u0648\u062c\u062f \u0643\u0627\u0645\u064a\u0631\u0627\u062a \u0645\u0631\u0628\u0648\u0637\u0629 \u0628\u0647\u0630\u0627 \u0627\u0644\u0637\u0627\u0628\u0642 \u062d\u062a\u0649 \u0627\u0644\u0622\u0646.',
      },
      alertsPanel: {
        alerts: '\u0627\u0644\u062a\u0646\u0628\u064a\u0647\u0627\u062a',
        open: '{count} \u0645\u0641\u062a\u0648\u062d\u0629',
        operational: '\u062a\u0634\u063a\u064a\u0644\u064a\u0629',
        operationalAlerts:
          '\u062a\u0646\u0628\u064a\u0647\u0627\u062a \u062a\u0634\u063a\u064a\u0644\u064a\u0629',
        suspiciousAlerts:
          '\u062a\u0646\u0628\u064a\u0647\u0627\u062a \u0645\u0631\u062a\u0628\u0637\u0629',
        expandPanel:
          '\u062a\u0648\u0633\u064a\u0639 \u0644\u0648\u062d\u0629 \u0627\u0644\u062a\u0646\u0628\u064a\u0647\u0627\u062a',
        collapsePanel:
          '\u0637\u064a \u0644\u0648\u062d\u0629 \u0627\u0644\u062a\u0646\u0628\u064a\u0647\u0627\u062a',
        minimize: '\u062a\u0635\u063a\u064a\u0631 {label}',
        expandSection: '\u062a\u0648\u0633\u064a\u0639 {label}',
        minimizedMessage:
          '\u062a\u0645 \u062a\u0635\u063a\u064a\u0631 {label}. \u0627\u0636\u063a\u0637 \u0632\u0631 "{count} \u062a\u0646\u0628\u064a\u0647\u0627\u062a" \u0641\u064a \u0627\u0644\u0631\u0623\u0633 \u0644\u0644\u062a\u0648\u0633\u064a\u0639.',
        expand: '\u062a\u0648\u0633\u064a\u0639',
        noAlerts:
          '\u0644\u0627 \u062a\u0648\u062c\u062f \u062a\u0646\u0628\u064a\u0647\u0627\u062a',
        noAlertsForCategory:
          '\u0644\u0627 \u062a\u0648\u062c\u062f \u062a\u0646\u0628\u064a\u0647\u0627\u062a {category} \u0627\u0644\u0622\u0646.',
        noImage: '\u0644\u0627 \u062a\u0648\u062c\u062f \u0635\u0648\u0631\u0629',
        noDetails: '\u0644\u0627 \u062a\u0648\u062c\u062f \u062a\u0641\u0627\u0635\u064a\u0644',
        watchlistMatch:
          '\u0645\u0637\u0627\u0628\u0642\u0629 \u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u0645\u0631\u0627\u0642\u0628\u0629',
        unknownFloor: '\u0637\u0627\u0628\u0642 \u063a\u064a\u0631 \u0645\u0639\u0631\u0648\u0641',
        openLiveFeed:
          '\u0641\u062a\u062d \u0627\u0644\u0628\u062b \u0627\u0644\u0645\u0628\u0627\u0634\u0631',
        unavailable:
          '\u062d\u0627\u0644\u0629 \u0627\u0644\u062a\u0646\u0628\u064a\u0647\u0627\u062a \u0627\u0644\u062d\u0627\u0644\u064a\u0629 \u063a\u064a\u0631 \u0645\u062a\u0627\u062d\u0629. \u062d\u0627\u0648\u0644 \u0627\u0644\u062a\u062d\u062f\u064a\u062b\u061b \u0648\u0623\u064a \u062a\u0646\u0628\u064a\u0647\u0627\u062a \u0645\u0639\u0631\u0648\u0636\u0629 \u0647\u064a \u0622\u062e\u0631 \u0646\u062a\u0627\u0626\u062c \u062a\u0645\u062a \u0645\u0632\u0627\u0645\u0646\u062a\u0647\u0627.',
        allResolvedForCategory:
          '\u062a\u0645\u062a \u0645\u0639\u0627\u0644\u062c\u0629 \u062c\u0645\u064a\u0639 {label}. \u062a\u062a\u0645 \u0645\u0631\u0627\u0642\u0628\u0629 {count} \u0643\u0627\u0645\u064a\u0631\u0627\u062a \u0645\u0633\u062c\u0644\u0629.',
      },
      alertsPage: {
        columns: {
          time: '\u0627\u0644\u0648\u0642\u062a',
          cameraType:
            '\u0627\u0644\u0643\u0627\u0645\u064a\u0631\u0627 / \u0627\u0644\u0646\u0648\u0639',
          severity: '\u0627\u0644\u062e\u0637\u0648\u0631\u0629',
          category: '\u0627\u0644\u0641\u0626\u0629',
          snapshot: '\u0644\u0642\u0637\u0629',
          summary: '\u0627\u0644\u0645\u0644\u062e\u0635',
        },
        tags: '\u0627\u0644\u0648\u0633\u0648\u0645',
        allTags: '\u0643\u0644 \u0627\u0644\u0648\u0633\u0648\u0645',
        sortAria:
          '\u0641\u0631\u0632 \u0627\u0644\u062a\u0646\u0628\u064a\u0647\u0627\u062a \u062d\u0633\u0628 {label} {direction}',
        sortDirection: {
          asc: '\u062a\u0635\u0627\u0639\u062f\u064a\u064b\u0627',
          desc: '\u062a\u0646\u0627\u0632\u0644\u064a\u064b\u0627',
        },
      },
      alertSheet: {
        floor: '\u0627\u0644\u0637\u0627\u0628\u0642',
        detectionCount:
          '{count, plural, zero {لا توجد عمليات رصد} one {عملية رصد واحدة} two {عمليتا رصد} few {# عمليات رصد} many {# عملية رصد} other {# عملية رصد}} · {from}–{to}',
        technicalDetails: 'تفاصيل استكشاف الأخطاء وإصلاحها',
        ruleName: 'القاعدة',
        detectionArea: 'منطقة الرصد',
        detectionHistory:
          '\u0633\u062c\u0644 \u0627\u0644\u0627\u0643\u062a\u0634\u0627\u0641\u0627\u062a \u00b7 {count}',
        historyLoading:
          '\u062c\u0627\u0631\u064d \u062a\u062d\u0645\u064a\u0644 \u0627\u0644\u0627\u0643\u062a\u0634\u0627\u0641\u0627\u062a \u0627\u0644\u0623\u0635\u0644\u064a\u0629...',
        historyUnavailable:
          '\u062a\u0639\u0630\u0631 \u062a\u062d\u0645\u064a\u0644 \u0633\u062c\u0644 \u0627\u0644\u0627\u0643\u062a\u0634\u0627\u0641\u0627\u062a.',
        historyRetry: 'إعادة المحاولة',
        taskAcceptanceOverdue: 'تم تجاوز الموعد النهائي لقبول المهمة',
        taskAttendanceOverdue: 'تم تجاوز الموعد النهائي للحضور إلى المهمة',
        measurement: '{label}: {value} · الحد: {limit}',
        measurementWithoutLimit: '{label}: {value} · لم يُذكر الحد',
        measurementLabels: {
          queueDepth: 'طول الطابور',
          occupancy: 'الإشغال',
          dwellSeconds: 'مدة البقاء (بالثواني)',
        },
        historyEmpty:
          '\u0644\u0627 \u062a\u0648\u062c\u062f \u0627\u0643\u062a\u0634\u0627\u0641\u0627\u062a \u0623\u0635\u0644\u064a\u0629 \u0645\u062a\u0627\u062d\u0629.',
        sourceEventImageAlt:
          '\u0635\u0648\u0631\u0629 \u0627\u0644\u0627\u0643\u062a\u0634\u0627\u0641',
        sourceEventDetails:
          '\u0628\u064a\u0627\u0646\u0627\u062a \u0627\u0644\u062d\u062f\u062b \u0627\u0644\u0645\u0635\u062f\u0631',
        openLiveFeed:
          '\u0641\u062a\u062d \u0627\u0644\u0628\u062b \u0627\u0644\u0645\u0628\u0627\u0634\u0631',
        openRecording:
          '\u0627\u0628\u062d\u062b \u0639\u0646 \u062a\u0633\u062c\u064a\u0644 \u0642\u0631\u064a\u0628 \u0645\u0646 \u0647\u0630\u0627 \u0627\u0644\u062a\u0646\u0628\u064a\u0647',
        openRule:
          '\u0641\u062a\u062d \u0642\u0627\u0639\u062f\u0629 \u0627\u0644\u0631\u0633\u0645',
        openSnapshotPreview:
          '\u0641\u062a\u062d \u0645\u0639\u0627\u064a\u0646\u0629 \u0644\u0642\u0637\u0629 \u0627\u0644\u062a\u0646\u0628\u064a\u0647',
        snapshotTitle: '\u0644\u0642\u0637\u0629 \u0627\u0644\u062a\u0646\u0628\u064a\u0647',
        snapshotAlt:
          '\u0645\u0639\u0627\u064a\u0646\u0629 \u0643\u0627\u0645\u0644\u0629 \u0627\u0644\u062d\u062c\u0645 \u0644\u0644\u0642\u0637\u0629 \u0627\u0644\u062a\u0646\u0628\u064a\u0647',
        recordingClipTitle:
          '\u0645\u0642\u0637\u0639 \u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062a\u0646\u0628\u064a\u0647',
        mediaUnavailable:
          '\u0627\u0644\u0648\u0633\u064a\u0637 \u063a\u064a\u0631 \u0645\u062a\u0627\u062d',
        mediaLoading: 'جارٍ تحميل الوسيط…',
        viewRecordingClip:
          '\u0639\u0631\u0636 \u0645\u0642\u0637\u0639 \u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062a\u0646\u0628\u064a\u0647',
        deliveryTitle: '\u0627\u0644\u062a\u0633\u0644\u064a\u0645',
        deliveryLoading:
          '\u062c\u0627\u0631\u064d \u062a\u062d\u0645\u064a\u0644 \u0625\u062b\u0628\u0627\u062a \u0627\u0644\u062a\u0633\u0644\u064a\u0645...',
        deliveryUnavailable: 'تعذّر تحميل إثبات التسليم.',
        noDeliveryConfigured:
          '\u0644\u0627 \u064a\u0648\u062c\u062f \u062a\u0633\u0644\u064a\u0645 \u0645\u0643\u0648\u0651\u0646.',
        deliveryProviderId: '\u0645\u0639\u0631\u0641 {id}',
        deliveryAcceptedAt: '\u062a\u0645 \u0627\u0644\u0642\u0628\u0648\u0644 {value}',
        deliveryFailedAt: '\u0641\u0634\u0644 {value}',
        deliveryLastAttemptAt: '\u0622\u062e\u0631 \u0645\u062d\u0627\u0648\u0644\u0629 {value}',
        close: '\u0625\u063a\u0644\u0627\u0642',
      },
      accessDenied: {
        title:
          '\u062a\u0645 \u0631\u0641\u0636 \u0627\u0644\u0648\u0635\u0648\u0644 \u0625\u0644\u0649 \u0644\u0648\u062d\u0629 \u0627\u0644\u062a\u062d\u0643\u0645',
        message:
          '\u064a\u0641\u062a\u0642\u0631 \u062d\u0633\u0627\u0628\u0643 \u0625\u0644\u0649 \u0648\u0627\u062d\u062f \u0623\u0648 \u0623\u0643\u062b\u0631 \u0645\u0646 \u0623\u0630\u0648\u0646\u0627\u062a \u0644\u0648\u062d\u0629 \u0627\u0644\u062a\u062d\u0643\u0645 \u0627\u0644\u0645\u0637\u0644\u0648\u0628\u0629. \u062a\u0648\u0627\u0635\u0644 \u0645\u0639 \u0627\u0644\u0645\u0633\u0624\u0648\u0644.',
        action:
          '\u0625\u0639\u0627\u062f\u0629 \u0645\u062d\u0627\u0648\u0644\u0629 \u0644\u0648\u062d\u0629 \u0627\u0644\u062a\u062d\u0643\u0645',
      },
      floatingPlayer: {
        agent: '\u0627\u0644\u0648\u0643\u064a\u0644 {agentId}',
        unknownAgent: '\u063a\u064a\u0631 \u0645\u062a\u0627\u062d',
        unknownSite: '\u0645\u0648\u0642\u0639 \u063a\u064a\u0631 \u0645\u0639\u0631\u0648\u0641',
        minimize: '\u062a\u0635\u063a\u064a\u0631',
        expand: '\u062a\u0648\u0633\u064a\u0639',
        securePreview: '\u0645\u0639\u0627\u064a\u0646\u0629 WHEP \u0622\u0645\u0646\u0629',
      },
      common: {
        statusSafe: '\u0622\u0645\u0646',
        statusAttention:
          '\u064a\u062a\u0637\u0644\u0628 \u0627\u0646\u062a\u0628\u0627\u0647\u064b\u0627',
        statusCritical: '\u062d\u0631\u062c',
        statusOffline: '\u063a\u064a\u0631 \u0645\u062a\u0635\u0644',
        categoryAll: '\u0627\u0644\u0643\u0644',
        categoryOperational: '\u062a\u0634\u063a\u064a\u0644\u064a\u0629',
        categorySuspicious: '\u0645\u0631\u062a\u0628\u0637\u0629',
        severityCritical: '\u062d\u0631\u062c',
        severityAttention:
          '\u064a\u062a\u0637\u0644\u0628 \u0627\u0646\u062a\u0628\u0627\u0647\u064b\u0627',
        severityLow: '\u0645\u0646\u062e\u0641\u0636',
        severityMedium: '\u0645\u062a\u0648\u0633\u0637',
        floor: '\u0627\u0644\u0637\u0627\u0628\u0642',
        name: '\u0627\u0644\u0627\u0633\u0645',
        count: '\u0627\u0644\u0639\u062f\u062f',
        sort: '\u0627\u0644\u0641\u0631\u0632:',
      },
      alertTypes: {
        ai_rule_dwell_threshold:
          '\u062a\u062c\u0627\u0648\u0632 \u062d\u062f \u0627\u0644\u0628\u0642\u0627\u0621',
        ai_rule_queue_threshold:
          '\u062a\u062c\u0627\u0648\u0632 \u062d\u062f \u0627\u0644\u0637\u0627\u0628\u0648\u0631',
        ai_rule_restricted_presence:
          '\u0648\u062c\u0648\u062f \u0641\u064a \u0645\u0646\u0637\u0642\u0629 \u0645\u062d\u0638\u0648\u0631\u0629',
        intrusion: '\u062a\u0633\u0644\u0644',
        cameras_offline:
          '\u0643\u0627\u0645\u064a\u0631\u0627\u062a \u063a\u064a\u0631 \u0645\u062a\u0635\u0644\u0629',
        video_publishing_blocked:
          '\u0627\u0644\u0645\u0648\u0642\u0639 \u0644\u0627 \u064a\u0645\u0643\u0646\u0647 \u0625\u0631\u0633\u0627\u0644 \u0627\u0644\u0641\u064a\u062f\u064a\u0648',
        crowd_threshold_exceeded:
          '\u062a\u062c\u0627\u0648\u0632 \u062d\u062f \u0627\u0644\u062d\u0634\u0648\u062f',
        escalator:
          '\u062e\u0644\u0644 \u0641\u064a \u0627\u0644\u0633\u0644\u0645 \u0627\u0644\u0645\u062a\u062d\u0631\u0643',
        fight: '\u0631\u0635\u062f \u0645\u0634\u0627\u062c\u0631\u0629',
        fire: '\u062d\u0631\u064a\u0642 / \u062f\u062e\u0627\u0646',
        glass_break: '\u0643\u0633\u0631 \u0632\u062c\u0627\u062c',
        lnpr_detection: '\u0627\u0643\u062a\u0634\u0627\u0641 LPR',
        lpr_monitored_vehicle:
          '\u0631\u0635\u062f \u0645\u0631\u0643\u0628\u0629 \u0642\u064a\u062f \u0627\u0644\u0645\u0631\u0627\u0642\u0628\u0629',
        lpr_restricted_vehicle:
          '\u0631\u0635\u062f \u0645\u0631\u0643\u0628\u0629 \u0645\u0642\u064a\u0651\u062f\u0629',
        lpr_authority_flagged:
          '\u0625\u062d\u0627\u0644\u0629 \u0645\u0631\u0643\u0628\u0629 \u0625\u0644\u0649 \u0627\u0644\u062c\u0647\u0627\u062a',
        perimeter: '\u0627\u062e\u062a\u0631\u0627\u0642 \u0627\u0644\u0645\u062d\u064a\u0637',
        tamper:
          '\u0627\u0644\u0639\u0628\u062b \u0628\u0627\u0644\u0643\u0627\u0645\u064a\u0631\u0627',
        unattended_baggage: '\u0623\u0645\u062a\u0639\u0629 \u0645\u062a\u0631\u0648\u0643\u0629',
        watchlist_match:
          '\u0645\u0637\u0627\u0628\u0642\u0629 \u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u0645\u0631\u0627\u0642\u0628\u0629',
      },
      lprSummary: {
        eyebrow: '\u0645\u0644\u062e\u0635 LPR',
        title: '\u0644\u062d\u0638\u0629 \u0627\u0644\u0645\u0634\u063a\u0644',
        description:
          '\u0625\u062c\u0645\u0627\u0644\u064a\u0627\u062a \u0633\u0631\u064a\u0639\u0629 \u0644\u062a\u0639\u0631\u0641 \u0627\u0644\u0644\u0648\u062d\u0627\u062a \u0639\u0646\u062f \u062a\u0641\u0639\u064a\u0644 \u0648\u062d\u062f\u0629 LPR.',
        loading: '\u062c\u0627\u0631\u064d \u0627\u0644\u062a\u062d\u0645\u064a\u0644...',
        ready: '\u062c\u0627\u0647\u0632',
        scopeAll: '\u062c\u0645\u064a\u0639 \u0627\u0644\u0643\u0627\u0645\u064a\u0631\u0627\u062a',
        totalDetections: 'اكتشافات LPR الخام',
        visitSessions: 'جلسات الزيارة',
        watchlistHits:
          '\u0627\u0644\u0627\u0635\u0637\u062f\u0627\u0645\u0627\u062a \u0628\u0627\u0644\u0642\u0627\u0626\u0645\u0629',
        uniquePlates:
          '\u0627\u0644\u0644\u0648\u062d\u0627\u062a \u0627\u0644\u0641\u0631\u064a\u062f\u0629',
        cameraCount: '\u0627\u0644\u0643\u0627\u0645\u064a\u0631\u0627\u062a النشطة',
      },
      payload: {
        score: '\u0627\u0644\u0646\u062a\u064a\u062c\u0629: {value}',
      },
    },
  },
} as const;
