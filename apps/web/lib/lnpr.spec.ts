import {
  buildLnprQueryString,
  deriveLprWatchlistStatusFromPolicyMode,
  formatLnprStatusLabel,
  formatLnprSessionLabel,
  formatLnprWatchlistLabel,
  formatLprVisitDecisionLabel,
  formatLprPolicyLabel,
  getLprPolicyTogglePreset,
  hasLnprDetectionBBox,
  normalizeLnprInspectorResponse,
  normalizeLnprCameraId,
  normalizeLnprEvent,
  normalizeLnprEventsResponse,
  normalizeLnprPurposeCatalogResponse,
  normalizeLnprRealtimeUpdate,
  normalizeLnprPolicyResponse,
  normalizeLnprVisitLedgerResponse,
  normalizeLnprVisitorLogResponse,
  normalizeLnprWatchlistStatus,
  resolveLprSpecialPolicy,
} from '@/lib/lnpr';
import { LNPR_MESSAGES } from '@/i18n/messages/lnpr';

describe('lnpr helpers', () => {
  it('routes stored LPR evidence through the authenticated Product media proxy', () => {
    const ledger = normalizeLnprVisitLedgerResponse({
      data: [
        {
          id: 'visit 1',
          cameraId: 'cam-01',
          agentId: 'agent-01',
          plateText: 'MH12AB1234',
          entrySnapshot: {
            tag: 'entry',
            ts: '2026-04-13T10:30:00.000Z',
            media: { state: 'available', reason: 'stored_object' },
          },
        },
      ],
    });

    expect(ledger.data[0].entrySnapshot).toMatchObject({
      imageUrl: '/web-api/media/lpr/visits/visit%201/snapshot?kind=entry',
      mediaState: 'available',
    });
  });
  it('builds analytics query strings with camera and range filters', () => {
    const query = buildLnprQueryString({
      cameraId: 'cam-01',
      agentId: 'floor-01',
      page: 2,
      limit: 25,
      from: new Date('2026-04-13T00:00:00.000Z'),
      to: 1776009600000,
      plateText: 'DL10CV8821',
      visitId: 'visit-1',
      purpose: 'visitor',
      taxonomyKey: 'gate',
    });

    expect(query).toContain('cameraId=cam-01');
    expect(query).toContain('agentId=floor-01');
    expect(query).toContain('page=2');
    expect(query).toContain('limit=25');
    expect(query).toContain('from=1776038400000');
    expect(query).toContain('to=1776009600000');
    expect(query).toContain('plateText=DL10CV8821');
    expect(query).toContain('visitId=visit-1');
    expect(query).toContain('purpose=visitor');
    expect(query).toContain('taxonomyKey=gate');
  });

  it('normalizes detection payloads and preserves overlay coordinates', () => {
    const event = normalizeLnprEvent({
      id: 'lnpr-1',
      cameraId: 'cam-01',
      agentId: 'agent-01',
      ts: '2026-04-13T10:30:00.000Z',
      plateText: 'DL10CV8821',
      confidence: 0.984,
      direction: 'inbound',
      bbox: [0.25, 0.4, 0.18, 0.12],
      watchlistStatus: 'blacklisted',
      watchlistLabel: 'Denied vehicle',
      vehicleClass: 'sedan',
    });

    expect(event).toMatchObject({
      id: 'lnpr-1',
      cameraId: 'cam-01',
      agentId: 'agent-01',
      plateText: 'DL10CV8821',
      confidence: 0.984,
      direction: 'inbound',
      bbox: [0.25, 0.4, 0.18, 0.12],
      watchlistStatus: 'blacklisted',
      watchlistLabel: 'Denied vehicle',
      vehicleClass: 'sedan',
    });
  });

  it('keeps detections when overlay coordinates are missing', () => {
    const event = normalizeLnprEvent({
      id: 'lnpr-2',
      cameraId: 'cam-01',
      agentId: 'agent-01',
      ts: '2026-04-13T10:30:00.000Z',
      plateText: 'MH12AB1234',
      confidence: 0.721,
      direction: 'outbound',
      watchlistStatus: 'whitelisted',
      vehicleClass: 'suv',
    });

    expect(event).toMatchObject({
      id: 'lnpr-2',
      cameraId: 'cam-01',
      agentId: 'agent-01',
      plateText: 'MH12AB1234',
      confidence: 0.721,
      direction: 'outbound',
      watchlistStatus: 'whitelisted',
      vehicleClass: 'suv',
    });
    expect(event && hasLnprDetectionBBox(event)).toBe(false);
    expect(event?.bbox).toBeUndefined();
  });

  it('normalizes realtime updates into grouped detections', () => {
    const update = normalizeLnprRealtimeUpdate({
      kind: 'lnpr_update',
      cameraId: 'cam-01',
      agentId: 'agent-01',
      cameraName: 'Gate Camera',
      zoneName: 'Gate',
      ts: 1776076200000,
      detections: [
        {
          plateText: 'DL10CV8821',
          confidence: 0.984,
          direction: 'inbound',
          bbox: [0.25, 0.4, 0.18, 0.12],
          watchlistStatus: 'blacklisted',
        },
        {
          plateText: 'MH12AB1234',
          confidence: 0.72,
          direction: 'unknown',
          bbox: [0.55, 0.2, 0.16, 0.1],
          watchlistStatus: 'whitelisted',
        },
      ],
    });

    expect(update?.cameraId).toBe('cam-01');
    expect(update?.detections).toHaveLength(2);
    expect(update?.detections[0]).toMatchObject({
      plateText: 'DL10CV8821',
      watchlistStatus: 'blacklisted',
    });
    expect(update?.ts).toBe('2026-04-13T10:30:00.000Z');
  });

  it('hydrates realtime detections from the parent websocket envelope', () => {
    const update = normalizeLnprRealtimeUpdate({
      kind: 'lnpr_update',
      cameraId: 'full_screen_cinemas_ground-Gate-cam-01',
      cameraName: 'Gate Cam 01',
      agentId: 'full_screen_cinemas_ground',
      zoneId: 'lnpr-uat',
      ts: 1776109192967,
      detections: [
        {
          plateText: 'ZZWS09192967',
          confidence: 0.91,
          direction: 'inbound',
          bbox: [0.25, 0.4, 0.18, 0.12],
          watchlistStatus: 'unknown',
          vehicleClass: 'sedan',
        },
      ],
    });

    expect(update).toMatchObject({
      cameraId: 'full_screen_cinemas_ground-Gate-cam-01',
      agentId: 'full_screen_cinemas_ground',
      detections: [
        expect.objectContaining({
          cameraId: 'full_screen_cinemas_ground-Gate-cam-01',
          agentId: 'full_screen_cinemas_ground',
          plateText: 'ZZWS09192967',
          watchlistStatus: 'unknown',
          vehicleClass: 'sedan',
        }),
      ],
    });
  });

  it('maps watchlist statuses to operator labels', () => {
    expect(normalizeLnprWatchlistStatus('blacklisted')).toBe('blacklisted');
    expect(formatLnprWatchlistLabel('blacklisted')).toBe('Blacklisted');
    expect(formatLnprWatchlistLabel('whitelisted')).toBe('Whitelisted');
    expect(formatLnprWatchlistLabel('unknown')).toBe('Unknown');
    expect(formatLnprStatusLabel('whitelisted')).toBe('Whitelisted');
    expect(formatLnprSessionLabel('open')).toBe('Open session');
    expect(formatLnprSessionLabel('inside')).toBe('Inside session');
    expect(formatLnprSessionLabel('exited')).toBe('Exited session');
    expect(formatLprPolicyLabel('auto_allow')).toBe('Allowed vehicle');
  });

  it('normalizes and labels every first-class LPR visit decision', () => {
    const response = normalizeLnprVisitLedgerResponse({
      data: [
        {
          id: 'visit-1',
          cameraId: 'cam-01',
          agentId: 'agent-01',
          entryAt: '2026-04-13T10:30:00.000Z',
          plateText: 'MH12AB7777',
          confidence: 0.91,
          direction: 'inbound',
          watchlistStatus: 'blacklisted',
          snapshots: [],
          visitorLog: [],
          operatorActions: [
            'denied_entry',
            'authorized_once',
            'authorized_by_manager',
            'false_read',
            'escalated',
            'resolved',
          ].map((decision, index) => ({
            id: `decision-${index}`,
            action: 'visit_decision',
            decision,
            notes: `Decision ${decision}`,
            createdAt: Date.parse(`2026-04-13T10:3${index}:00.000Z`),
          })),
        },
      ],
    });

    expect(response.data[0].visitDecisions.map((entry) => entry.decision)).toEqual([
      'resolved',
      'escalated',
      'false_read',
      'authorized_by_manager',
      'authorized_once',
      'denied_entry',
    ]);
    expect(formatLprVisitDecisionLabel('denied_entry')).toBe('Denied entry');
    expect(formatLprVisitDecisionLabel('authorized_once')).toBe('Authorized once');
    expect(formatLprVisitDecisionLabel('authorized_by_manager')).toBe('Authorized by manager');
    expect(formatLprVisitDecisionLabel('false_read')).toBe('False read');
    expect(formatLprVisitDecisionLabel('escalated')).toBe('Escalated');
    expect(formatLprVisitDecisionLabel('resolved')).toBe('Resolved');
  });

  it('formats Inspector decisions through stable English and Arabic translation keys', () => {
    const lookup = (locale: 'en' | 'ar', key: string) => {
      let value: unknown = LNPR_MESSAGES[locale].lnpr;
      for (const segment of key.split('.')) {
        value = (value as Record<string, unknown>)[segment];
      }
      return value as string;
    };
    const english = (key: string) => lookup('en', key);
    const arabic = (key: string) => lookup('ar', key);

    expect(formatLprVisitDecisionLabel('denied_entry', english)).toBe('Denied entry');
    expect(formatLprVisitDecisionLabel('denied_entry', arabic)).toBe('رفض الدخول');
    expect(formatLprVisitDecisionLabel('authorized_once', arabic)).toBe('السماح لمرة واحدة');
    expect(formatLprVisitDecisionLabel('resolved', arabic)).toBe('تم الحل');
    expect(lookup('en', 'inspector.decisionDialog.storageRetryUnavailable')).toContain(
      'No new request was sent',
    );
    expect(lookup('ar', 'inspector.decisionDialog.storageRetryUnavailable')).not.toBe(
      lookup('en', 'inspector.decisionDialog.storageRetryUnavailable'),
    );
  });

  it('maps policy modes to product-facing vehicle classifications', () => {
    expect(resolveLprSpecialPolicy('monitor')).toBe('watchlist');
    expect(resolveLprSpecialPolicy('auto_allow')).toBe('whitelist');
    expect(resolveLprSpecialPolicy('restrict')).toBe('blacklist');
    expect(resolveLprSpecialPolicy('log_only')).toBeUndefined();
    expect(resolveLprSpecialPolicy('unconfigured')).toBeUndefined();

    expect(deriveLprWatchlistStatusFromPolicyMode('monitor')).toBe('unknown');
    expect(deriveLprWatchlistStatusFromPolicyMode('auto_allow')).toBe('whitelisted');
    expect(deriveLprWatchlistStatusFromPolicyMode('restrict')).toBe('blacklisted');
    expect(deriveLprWatchlistStatusFromPolicyMode('log_only')).toBe('unknown');
    expect(deriveLprWatchlistStatusFromPolicyMode('unconfigured')).toBe('unknown');

    expect(getLprPolicyTogglePreset('monitor')).toMatchObject({
      alertOnDetection: true,
      automateGateAccess: false,
      restrictEntry: false,
      severity: 'medium',
    });
    expect(getLprPolicyTogglePreset('auto_allow')).toMatchObject({
      alertOnDetection: false,
      automateGateAccess: true,
      restrictEntry: false,
    });
    expect(getLprPolicyTogglePreset('restrict')).toMatchObject({
      alertOnDetection: true,
      automateGateAccess: false,
      restrictEntry: true,
      severity: 'high',
    });
    expect(getLprPolicyTogglePreset('log_only')).toMatchObject({
      alertOnDetection: false,
      automateGateAccess: false,
      restrictEntry: false,
    });
  });

  it('prefers the canonical camera document id for LNPR queries', () => {
    expect(
      normalizeLnprCameraId({
        id: 'full_screen_cinemas_ground-Gate-cam-01',
        cameraId: 'Gate-cam-01',
        name: 'Gate Camera 01',
        agentId: 'full_screen_cinemas_ground',
        site: 'ground-floor',
        streamStatus: 'up',
        rtspUrl: 'rtsp://example.test/gate-cam-01',
      }),
    ).toBe('full_screen_cinemas_ground-Gate-cam-01');
  });

  it('normalizes event responses that contain data or items arrays', () => {
    const response = normalizeLnprEventsResponse({
      items: [
        {
          cameraId: 'cam-01',
          agentId: 'agent-01',
          ts: '2026-04-13T10:30:00.000Z',
          plateText: 'DL10CV8821',
          confidence: 0.984,
          direction: 'inbound',
          bbox: [0.25, 0.4, 0.18, 0.12],
          watchlistStatus: 'blacklisted',
        },
      ],
      meta: {
        page: 3,
        limit: 15,
        total: 31,
      },
    });

    expect(response.meta).toEqual({ page: 3, limit: 15, total: 31 });
    expect(response.data).toHaveLength(1);
    expect(response.data[0].plateText).toBe('DL10CV8821');
  });

  it('normalizes visit ledger, inspector, policy, and visitor log payloads', () => {
    const ledger = normalizeLnprVisitLedgerResponse({
      items: [
        {
          id: 'visit-ledger-1',
          cameraId: 'cam-01',
          agentId: 'agent-01',
          ts: '2026-04-13T10:30:00.000Z',
          plateText: 'DL10CV8821',
          confidence: 0.91,
          direction: 'inbound',
          bbox: [0.2, 0.4, 0.1, 0.1],
          watchlistStatus: 'whitelisted',
          visitId: 'visit-1',
          purpose: 'visitor',
          taxonomyKey: 'gate',
          purposeLabel: 'Visitor',
          taxonomyLabel: 'Gate',
          visitorName: 'Guest One',
          inspectorState: 'approved',
          note: 'Clear to enter',
          snapshots: [
            {
              tag: 'entry',
              ts: '2026-04-13T10:30:00.000Z',
              imageUrl: 'https://example.test/entry.jpg',
            },
            {
              tag: 'exit',
              ts: '2026-04-13T10:50:00.000Z',
              imageUrl: 'https://example.test/exit.jpg',
            },
          ],
          recordingUrl: 'https://example.test/recording.mp4',
          recordingMimeType: 'video/mp4',
          recordingDurationSeconds: 24,
        },
      ],
      meta: { page: 1, limit: 20, total: 1 },
    });

    const inspector = normalizeLnprInspectorResponse({
      id: 'visit-1',
      cameraId: 'cam-01',
      agentId: 'agent-01',
      entryAt: '2026-04-13T10:30:00.000Z',
      plateText: 'DL10CV8821',
      confidence: 0.91,
      direction: 'inbound',
      watchlistStatus: 'whitelisted',
      snapshots: [],
      visitorLog: [],
    });

    const policy = normalizeLnprPolicyResponse({
      defaults: {
        purpose: 'visitor',
        taxonomyKey: 'gate',
        retentionDays: 14,
      },
      purposes: [
        { key: 'visitor', label: 'Visitor', description: 'Visitor traffic' },
        { key: 'vendor', label: 'Vendor' },
      ],
      taxonomy: [
        { key: 'gate', label: 'Gate', purpose: 'visitor' },
        { key: 'loading', label: 'Loading bay', purpose: 'vendor' },
      ],
    });

    const visitorLog = normalizeLnprVisitorLogResponse({
      data: [
        {
          id: 'log-1',
          plateText: 'DL10CV8821',
          cameraId: 'cam-01',
          visitId: 'visit-1',
          purpose: 'visitor',
          taxonomyKey: 'gate',
          status: 'approved',
          note: 'Logged',
          actor: 'operator',
          createdAt: '2026-04-13T10:45:00.000Z',
        },
      ],
    });

    expect(ledger.data[0]).toMatchObject({
      visitId: 'visit-1',
      purpose: 'visitor',
      taxonomyKey: 'gate',
      visitorName: 'Guest One',
      entrySnapshot: {
        tag: 'entry',
        ts: '2026-04-13T10:30:00.000Z',
        imageUrl: '',
      },
      exitSnapshot: {
        tag: 'exit',
        ts: '2026-04-13T10:50:00.000Z',
        imageUrl: '',
      },
    });
    expect(ledger.data[0].recording).toMatchObject({
      url: '',
      playable: false,
      downloadable: false,
      mimeType: 'video/mp4',
      durationSeconds: 24,
    });
    expect(inspector).toMatchObject({
      id: 'visit-1',
      plateText: 'DL10CV8821',
    });
    expect(policy.defaults).toEqual({
      purpose: 'visitor',
      taxonomyKey: 'gate',
      retentionDays: 14,
    });
    expect(policy.taxonomy[0]).toMatchObject({ key: 'gate', purpose: 'visitor' });
    expect(visitorLog.data[0]).toMatchObject({
      id: 'log-1',
      plateText: 'DL10CV8821',
      purpose: 'visitor',
      taxonomyKey: 'gate',
      actor: 'operator',
    });
  });

  it('derives a compatibility mode from canonical toggle-only policy payloads', () => {
    const policy = normalizeLnprPolicyResponse({
      data: [
        {
          id: 'policy-1',
          plateText: 'DL10CV8821',
          normalizedPlateText: 'DL10CV8821',
          enabled: true,
          alertOnDetection: false,
          automateGateAccess: false,
          restrictEntry: true,
          severity: 'high',
        },
      ],
    });

    expect(policy.policies[0]).toMatchObject({
      id: 'policy-1',
      plateText: 'DL10CV8821',
      mode: 'restrict',
      alertOnDetection: false,
      automateGateAccess: false,
      restrictEntry: true,
      severity: 'high',
    });
  });

  it('preserves AI rule context on visit ledger entries', () => {
    const response = normalizeLnprVisitLedgerResponse({
      data: [
        {
          id: 'session-1',
          plateText: 'DL10CV8821',
          normalizedPlateText: 'DL10CV8821',
          cameraId: 'agent-1-cam-01',
          agentId: 'agent-1',
          entryAt: '2026-05-26T10:00:00.000Z',
          status: 'inside',
          policyStatus: 'unconfigured',
          confidence: 0.97,
          direction: 'inbound',
          watchlistStatus: 'unknown',
          aiRuleId: 'rule_lpr_gate_1',
          aiRuleGeometryId: 'cal_line_lpr_gate_1',
          aiRuleLineId: 'cal_line_lpr_gate_1',
          criteriaHash: 'sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
          criteriaRevisionId: 'crit-lpr-1',
          sourceEventId: 'evt-lpr-1',
          calibrationVersion: 12,
          topologyCursor: 'TS-12',
        },
      ],
    });

    expect(response.data[0]).toMatchObject({
      aiRuleId: 'rule_lpr_gate_1',
      aiRuleGeometryId: 'cal_line_lpr_gate_1',
      aiRuleLineId: 'cal_line_lpr_gate_1',
      criteriaHash: 'sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      criteriaRevisionId: 'crit-lpr-1',
      sourceEventId: 'evt-lpr-1',
      calibrationVersion: 12,
      topologyCursor: 'TS-12',
    });
  });

  it('normalizes standalone LPR purpose catalog payloads for settings', () => {
    const purposes = normalizeLnprPurposeCatalogResponse({
      items: [
        { key: 'visitor', label: 'Visitor', enabled: true },
        { id: 'vendor', label: 'Vendor', enabled: false, sortOrder: 2 },
      ],
    });

    expect(purposes).toEqual([
      expect.objectContaining({ id: 'visitor', label: 'Visitor', enabled: true }),
      expect.objectContaining({ id: 'vendor', label: 'Vendor', enabled: false, sortOrder: 2 }),
    ]);
  });

  it('normalizes visit decisions separately from vehicle policy posture', () => {
    const response = normalizeLnprVisitLedgerResponse({
      data: [
        {
          id: 'session-visit-decision',
          plateText: 'MH12AB7777',
          normalizedPlateText: 'MH12AB7777',
          cameraId: 'gate-cam-01',
          agentId: 'gate-agent',
          entryAt: '2026-07-02T10:00:00.000Z',
          status: 'inside',
          policyStatus: 'restrict',
          confidence: 0.94,
          direction: 'inbound',
          watchlistStatus: 'blacklisted',
          operatorActions: [
            {
              id: 'decision-1',
              action: 'visit_decision',
              decision: 'authorized_once',
              approvalNote: 'Manager approved this one delivery',
              idempotencyKey: 'saved-attempt',
              notificationStatus: 'pending',
              createdAt: '2026-07-02T10:05:00.000Z',
            },
          ],
        },
      ],
    });

    expect(response.data[0]).toMatchObject({
      policyStatus: 'restrict',
      latestVisitDecision: expect.objectContaining({
        decision: 'authorized_once',
        approvalNote: 'Manager approved this one delivery',
        idempotencyKey: 'saved-attempt',
        notificationStatus: 'pending',
      }),
    });
    expect(formatLprPolicyLabel(response.data[0].policyStatus)).toBe('Restricted vehicle');
    expect(formatLprVisitDecisionLabel(response.data[0].latestVisitDecision?.decision)).toBe(
      'Authorized once',
    );
  });
  it('resolves owner media references through authenticated proxy paths and preserves states', () => {
    const response = normalizeLnprVisitLedgerResponse({
      data: [
        {
          id: 'session-media',
          plateText: 'KL07MEDIA1',
          normalizedPlateText: 'KL07MEDIA1',
          cameraId: 'cam-01',
          agentId: 'agent-01',
          entryAt: '2026-07-17T10:00:00.000Z',
          status: 'inside',
          policyStatus: 'unconfigured',
          confidence: 0.98,
          direction: 'inbound',
          watchlistStatus: 'unknown',
          snapshots: [
            {
              tag: 'entry',
              occurredAt: '2026-07-17T10:00:00.000Z',
              relationRefs: { alertRef: 'alert-1' },
              media: { state: 'available', owner: 'alerts', ref: 'alert-1' },
            },
            {
              tag: 'pass',
              occurredAt: '2026-07-17T10:01:00.000Z',
              relationRefs: { evidenceRef: 'opaque-evidence-1' },
              media: { state: 'processing', owner: 'alerts', reason: 'owner_resolution_required' },
            },
          ],
          relationRefs: { recordingRef: 'recording-1' },
          recording: { state: 'available', owner: 'recordings', ref: 'recording-1' },
        },
      ],
    });

    expect(response.data[0].snapshots).toEqual([
      expect.objectContaining({
        imageUrl: '/web-api/media/alerts/alert-1/preview',
        mediaState: 'available',
      }),
      expect.objectContaining({ imageUrl: '', mediaState: 'processing' }),
    ]);
    expect(response.data[0].recording).toMatchObject({
      url: '/web-api/media/recordings/recording-1/clip',
      state: 'available',
      playable: true,
    });
  });
  it.each([
    ['restricted', 'restricted'],
    ['processing', 'processing'],
    ['missing', 'missing'],
    ['expired', 'expired'],
    ['unavailable', 'unavailable'],
    ['owner_state_unknown', 'unavailable'],
  ])('honors owner %s media state even when an old proxy URL remains', (state, expectedState) => {
    const result = normalizeLnprVisitLedgerResponse({
      data: [
        {
          id: 'visit-media-state',
          plateText: 'TEST1',
          cameraId: 'cam-1',
          agentId: 'agent-1',
          entryAt: '2026-09-29T10:00:00Z',
          snapshots: [
            {
              tag: 'entry',
              occurredAt: '2026-09-29T10:00:00Z',
              imageUrl: '/web-api/media/alerts/alert-1/preview',
              media: { owner: 'alerts', state },
            },
          ],
          recording: {
            owner: 'recordings',
            state,
            url: '/web-api/media/recordings/recording-1/clip',
          },
        },
      ],
    });
    expect(result.data[0].snapshots[0]).toMatchObject({
      imageUrl: '',
      mediaState: expectedState,
    });
    expect(result.data[0].recording).toMatchObject({
      url: '',
      state: expectedState,
      playable: false,
      downloadable: false,
    });
  });
});
