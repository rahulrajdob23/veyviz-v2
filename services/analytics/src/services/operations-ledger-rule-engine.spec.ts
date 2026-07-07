import { evaluateOperationsRules } from './operations-ledger-rule-engine';

const base = {
  tenantId: 'tenant-1',
  siteId: 'fuel-1',
  areaId: 'cash-office',
  cameraId: 'C03',
  registryId: 'reg-c03',
  calibrationVersion: 7,
  occurredAt: '2026-05-08T17:13:00.000Z',
  lineId: 'cash_office_entry_line',
  polygonId: undefined,
  countIn: 1,
  countOut: 0,
  occupancy: undefined,
};

describe('evaluateOperationsRules', () => {
  it('creates a generic controlled-area exception with customer area wording', () => {
    const results = evaluateOperationsRules({
      event: {
        ...base,
        areaId: 'warehouse-store-room',
        lineId: 'store_room_entry_line',
        occurredAt: '2026-05-08T18:30:00.000Z',
      },
      rules: [
        {
          id: 'rule-store-room-entry',
          rulePackId: 'controlled_area_entry_outside_window',
          areaId: 'warehouse-store-room',
          enabled: true,
          deployabilityStatus: 'ready',
          financialBasisStatus: 'not_configured',
          parameters: {
            areaLabel: 'Warehouse Store Room',
            lineId: 'store_room_entry_line',
            allowedStartLocal: '09:00',
            allowedEndLocal: '18:00',
            timezone: 'Asia/Calcutta',
          },
        },
      ],
      contexts: [],
    });

    expect(results).toEqual([
      expect.objectContaining({
        rulePackId: 'controlled_area_entry_outside_window',
        title: 'Warehouse Store Room entry outside allowed window',
        plainLanguageIssue: 'Entry happened outside the configured allowed window.',
        limitation: 'AI proves entry happened; it does not identify intent.',
        status: 'open',
      }),
    ]);
  });

  it('creates a log-only authorized event during an allowed controlled-area window', () => {
    const results = evaluateOperationsRules({
      event: {
        ...base,
        areaId: 'front-desk-counter',
        lineId: 'front_desk_line',
        occurredAt: '2026-05-08T06:30:00.000Z',
      },
      rules: [
        {
          id: 'rule-front-desk-window',
          rulePackId: 'controlled_area_entry_during_allowed_window',
          areaId: 'front-desk-counter',
          enabled: true,
          deployabilityStatus: 'ready',
          financialBasisStatus: 'not_configured',
          parameters: {
            areaLabel: 'Textile Showroom Front Desk',
            lineId: 'front_desk_line',
            allowedStartLocal: '09:00',
            allowedEndLocal: '18:00',
            timezone: 'Asia/Calcutta',
          },
        },
      ],
      contexts: [],
    });

    expect(results).toEqual([
      expect.objectContaining({
        title: 'Textile Showroom Front Desk entry during allowed window',
        plainLanguageIssue: 'Entry matched the configured allowed window and was logged.',
        status: 'authorized',
      }),
    ]);
  });

  it('creates a generic occupancy exception above a configured limit', () => {
    const results = evaluateOperationsRules({
      event: {
        ...base,
        areaId: 'event-atrium',
        lineId: undefined,
        polygonId: 'event_atrium_zone',
        occupancy: 251,
      },
      rules: [
        {
          id: 'rule-event-atrium-occupancy',
          rulePackId: 'occupancy_above_limit',
          areaId: 'event-atrium',
          enabled: true,
          deployabilityStatus: 'ready',
          financialBasisStatus: 'not_configured',
          parameters: {
            areaLabel: 'Event Atrium',
            polygonId: 'event_atrium_zone',
            maxOccupancy: 250,
          },
        },
      ],
      contexts: [],
    });

    expect(results).toEqual([
      expect.objectContaining({
        title: 'Event Atrium occupancy above configured limit',
        plainLanguageIssue: 'Observed occupancy was 251 against a configured limit of 250.',
        status: 'open',
      }),
    ]);
  });

  it('creates an exception when an area remains occupied after a booking ends', () => {
    const results = evaluateOperationsRules({
      event: {
        ...base,
        areaId: 'hotel-banquet-hall',
        lineId: undefined,
        polygonId: 'banquet_hall_zone',
        occupancy: 8,
        occurredAt: '2026-05-08T16:15:00.000Z',
      },
      rules: [
        {
          id: 'rule-banquet-after-booking',
          rulePackId: 'occupancy_after_context_end',
          areaId: 'hotel-banquet-hall',
          enabled: true,
          deployabilityStatus: 'ready',
          financialBasisStatus: 'booking_configured',
          parameters: {
            areaLabel: 'Hotel Banquet Hall',
            polygonId: 'banquet_hall_zone',
            contextType: 'room_booking',
          },
        },
      ],
      contexts: [
        {
          id: 'booking-1',
          type: 'room_booking',
          areaIds: ['hotel-banquet-hall'],
          startsAt: '2026-05-08T12:00:00.000Z',
          endsAt: '2026-05-08T16:00:00.000Z',
          label: 'Corporate event booking',
        },
      ],
    });

    expect(results).toEqual([
      expect.objectContaining({
        title: 'Hotel Banquet Hall occupied after booking end',
        plainLanguageIssue: 'The area remained occupied after Corporate event booking ended.',
        status: 'open',
      }),
    ]);
  });

  it('creates a selected-camera identity exception only when identity is unmatched', () => {
    const results = evaluateOperationsRules({
      event: {
        ...base,
        areaId: 'hospital-pharmacy',
        cameraId: 'pharmacy-door-cam',
        lineId: 'pharmacy_door_line',
        identityStatus: 'unknown',
      },
      rules: [
        {
          id: 'rule-pharmacy-identity',
          rulePackId: 'selected_camera_identity_required',
          areaId: 'hospital-pharmacy',
          enabled: true,
          deployabilityStatus: 'ready',
          financialBasisStatus: 'not_configured',
          parameters: {
            areaLabel: 'Hospital Pharmacy',
            cameraId: 'pharmacy-door-cam',
            lineId: 'pharmacy_door_line',
            identityEnabled: true,
            identityApproved: true,
            cameraFaceEligible: true,
          },
        },
      ],
      contexts: [],
    });

    expect(results).toEqual([
      expect.objectContaining({
        title: 'Hospital Pharmacy identity required at selected camera',
        plainLanguageIssue:
          'A person crossed the selected checkpoint without a valid recognized identity.',
        limitation:
          'AI proves a checkpoint crossing and missing valid identity match; it does not identify intent.',
        status: 'open',
      }),
    ]);
  });

  it('creates cash-office exception outside the handover window', () => {
    const results = evaluateOperationsRules({
      event: { ...base, occurredAt: '2026-05-08T17:13:00.000Z' },
      rules: [
        {
          id: 'rule-cash-entry',
          rulePackId: 'petrol_pump_cash_office',
          areaId: 'cash-office',
          enabled: true,
          deployabilityStatus: 'ready',
          financialBasisStatus: 'not_configured',
          parameters: {
            lineId: 'cash_office_entry_line',
            allowedStartLocal: '19:00',
            allowedEndLocal: '19:20',
            timezone: 'Asia/Calcutta',
          },
        },
      ],
      contexts: [],
    });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      title: 'Cash office entry outside handover window',
      plainLanguageIssue: 'Entry happened outside the expected cash handover process.',
      limitation: 'AI proves entry happened; it does not prove intent or financial outcome.',
    });
  });

  it('does not create exception inside the cash handover window', () => {
    const results = evaluateOperationsRules({
      event: { ...base, occurredAt: '2026-05-08T13:38:00.000Z' },
      rules: [
        {
          id: 'rule-cash-entry',
          rulePackId: 'petrol_pump_cash_office',
          areaId: 'cash-office',
          enabled: true,
          deployabilityStatus: 'ready',
          financialBasisStatus: 'not_configured',
          parameters: {
            lineId: 'cash_office_entry_line',
            allowedStartLocal: '19:00',
            allowedEndLocal: '19:20',
            timezone: 'Asia/Calcutta',
          },
        },
      ],
      contexts: [],
    });

    expect(results).toEqual([]);
  });

  it('suppresses escalation during maintenance override but returns an authorized ledger event', () => {
    const results = evaluateOperationsRules({
      event: {
        ...base,
        areaId: 'tank-area',
        lineId: undefined,
        polygonId: 'tank_area_zone',
        occupancy: 1,
      },
      rules: [
        {
          id: 'rule-tank-after-hours',
          rulePackId: 'restricted_area_dwell',
          areaId: 'tank-area',
          enabled: true,
          deployabilityStatus: 'ready',
          financialBasisStatus: 'not_configured',
          parameters: {
            polygonId: 'tank_area_zone',
            afterLocal: '22:00',
            timezone: 'Asia/Calcutta',
          },
        },
      ],
      contexts: [
        {
          id: 'ctx-maint',
          type: 'maintenance_override',
          areaIds: ['tank-area'],
          startsAt: '2026-05-08T17:00:00.000Z',
          endsAt: '2026-05-08T19:00:00.000Z',
          label: 'Tank maintenance',
        },
      ],
    });

    expect(results[0]).toMatchObject({
      status: 'authorized',
      plainLanguageIssue:
        'Restricted area activity happened during an approved maintenance override.',
    });
  });

  it('creates a restricted-zone exception after the 8 PM active window begins', () => {
    const results = evaluateOperationsRules({
      event: {
        ...base,
        areaId: 'loading-bay',
        lineId: undefined,
        polygonId: 'loading_bay_restricted_zone',
        occupancy: 1,
        occurredAt: '2026-05-08T18:00:00.000Z',
      },
      rules: [
        {
          id: 'rule-loading-bay-after-hours',
          rulePackId: 'restricted_area_presence',
          areaId: 'loading-bay',
          enabled: true,
          deployabilityStatus: 'ready',
          financialBasisStatus: 'not_configured',
          parameters: {
            areaLabel: 'Loading Bay',
            polygonId: 'loading_bay_restricted_zone',
            activeStartLocal: '20:00',
            activeEndLocal: '06:00',
            timezone: 'Asia/Calcutta',
          },
        },
      ],
      contexts: [],
    });

    expect(results).toEqual([
      expect.objectContaining({
        title: 'Loading Bay occupied while restricted',
        plainLanguageIssue: 'The area was occupied while configured as restricted.',
        status: 'open',
      }),
    ]);
  });

  it('marks restricted-zone presence during maintenance override as authorized', () => {
    const results = evaluateOperationsRules({
      event: {
        ...base,
        areaId: 'loading-bay',
        lineId: undefined,
        polygonId: 'loading_bay_restricted_zone',
        occupancy: 1,
        occurredAt: '2026-05-08T18:00:00.000Z',
      },
      rules: [
        {
          id: 'rule-loading-bay-after-hours',
          rulePackId: 'restricted_area_presence',
          areaId: 'loading-bay',
          enabled: true,
          deployabilityStatus: 'ready',
          financialBasisStatus: 'not_configured',
          parameters: {
            areaLabel: 'Loading Bay',
            polygonId: 'loading_bay_restricted_zone',
            activeStartLocal: '20:00',
            activeEndLocal: '06:00',
            timezone: 'Asia/Calcutta',
          },
        },
      ],
      contexts: [
        {
          id: 'maintenance-loading-bay',
          type: 'maintenance_override',
          areaIds: ['loading-bay'],
          startsAt: '2026-05-08T17:00:00.000Z',
          endsAt: '2026-05-08T19:00:00.000Z',
          label: 'approved maintenance override',
        },
      ],
    });

    expect(results).toEqual([
      expect.objectContaining({
        title: 'Loading Bay activity authorized by maintenance override',
        plainLanguageIssue:
          'Restricted area activity happened during approved maintenance override.',
        status: 'authorized',
      }),
    ]);
  });
});
