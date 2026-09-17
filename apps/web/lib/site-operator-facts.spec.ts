import {
  blankSiteOperatorFactDraft,
  buildSiteOperatorFactInput,
  parseSiteOperatorFactDraft,
  type SiteOperatorFactDraft,
} from './site-operator-facts';

const configuredDraft = (): SiteOperatorFactDraft => ({
  configurationRevision: 0,
  directAreas: [{ cameraId: 'cam-food', areaId: 'food-court', label: 'Food Court' }],
  boundarySets: [
    {
      id: 'main-door',
      label: 'Main Door',
      assignments: [{ cameraId: 'cam-door', boundaryId: 'main-door-line' }],
      completeExteriorCoverage: true,
      nonOverlapping: true,
      openingBaselineValue: '228',
      openingBaselineAsOf: '2026-09-08T07:00',
    },
  ],
});

describe('site people-counting setup', () => {
  it('turns an unavailable owner response into an editable blank setup', () => {
    expect(
      parseSiteOperatorFactDraft(
        {
          data: {
            status: 'unavailable',
            tenantId: 'tenant-a',
            siteId: 'site-a',
            siteLabel: 'R1A Test Mall',
            configurationRevision: 3,
            timePolicyVersion: 1,
            directAreas: [],
            boundarySets: [],
            reason: 'operator_fact_configuration_missing',
          },
        },
        'Asia/Kolkata',
      ),
    ).toEqual(blankSiteOperatorFactDraft(3));
  });

  it('builds the exact Food Court and Main Door meaning without treating crossings as occupancy', () => {
    const result = buildSiteOperatorFactInput({
      draft: configuredDraft(),
      expectedTimePolicyVersion: 1,
      siteCameraIds: ['cam-food', 'cam-door'],
      ianaTimezone: 'Asia/Kolkata',
    });

    expect(result).toEqual({
      ok: true,
      value: {
        expectedConfigurationRevision: 0,
        expectedTimePolicyVersion: 1,
        directAreas: [{ cameraId: 'cam-food', areaId: 'food-court', label: 'Food Court' }],
        boundarySets: [
          {
            id: 'main-door',
            label: 'Main Door',
            assignments: [{ cameraId: 'cam-door', boundaryId: 'main-door-line' }],
            completeExteriorCoverage: true,
            nonOverlapping: true,
            openingBaseline: {
              value: 228,
              asOf: '2026-09-08T01:30:00.000Z',
            },
          },
        ],
      },
    });
  });

  it('preserves a real zero opening count when a saved setup is read and saved again', () => {
    const instant = '2026-09-08T01:30:00.000Z';
    const draft = parseSiteOperatorFactDraft(
      {
        data: {
          status: 'configured',
          tenantId: 'tenant-a',
          siteId: 'site-a',
          siteLabel: 'R1A Test Mall',
          configurationRevision: 4,
          timePolicyVersion: 2,
          directAreas: [],
          boundarySets: [
            {
              id: 'main-door',
              label: 'Main Door',
              assignments: [{ cameraId: 'cam-door', boundaryId: 'main-door-line' }],
              completeExteriorCoverage: true,
              nonOverlapping: true,
              openingBaseline: { value: 0, asOf: instant },
            },
          ],
          approval: {
            source: 'operator_confirmed',
            confirmedBy: 'admin-a',
            confirmedAt: '2026-09-08T01:31:00.000Z',
          },
        },
      },
      'Asia/Kolkata',
    );

    const result = buildSiteOperatorFactInput({
      draft,
      expectedTimePolicyVersion: 2,
      siteCameraIds: ['cam-door'],
      ianaTimezone: 'Asia/Kolkata',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.expectedConfigurationRevision).toBe(4);
      expect(result.value.boundarySets[0].openingBaseline).toEqual({ value: 0, asOf: instant });
    }
  });

  it('refuses a local clock time that does not exist in the saved site timezone', () => {
    const draft = configuredDraft();
    draft.boundarySets[0].openingBaselineAsOf = '2026-03-29T02:30';

    expect(
      buildSiteOperatorFactInput({
        draft,
        expectedTimePolicyVersion: 1,
        siteCameraIds: ['cam-food', 'cam-door'],
        ianaTimezone: 'Europe/Berlin',
      }),
    ).toEqual({ ok: false, error: 'opening_baseline_invalid' });
  });

  it('uses the site time policy to resolve a repeated local clock time', () => {
    const earlierDraft = configuredDraft();
    earlierDraft.boundarySets[0].openingBaselineAsOf = '2026-10-25T02:30';
    const laterDraft = configuredDraft();
    laterDraft.boundarySets[0].openingBaselineAsOf = '2026-10-25T02:30';

    const earlier = buildSiteOperatorFactInput({
      draft: earlierDraft,
      expectedTimePolicyVersion: 1,
      siteCameraIds: ['cam-food', 'cam-door'],
      ianaTimezone: 'Europe/Berlin',
      boundaryDisambiguation: 'earlier',
    });
    const later = buildSiteOperatorFactInput({
      draft: laterDraft,
      expectedTimePolicyVersion: 1,
      siteCameraIds: ['cam-food', 'cam-door'],
      ianaTimezone: 'Europe/Berlin',
      boundaryDisambiguation: 'later',
    });

    expect(earlier.ok && earlier.value.boundarySets[0].openingBaseline.asOf).toBe(
      '2026-10-25T00:30:00.000Z',
    );
    expect(later.ok && later.value.boundarySets[0].openingBaseline.asOf).toBe(
      '2026-10-25T01:30:00.000Z',
    );
  });

  it.each([
    [
      'blank baseline',
      (draft: SiteOperatorFactDraft) => (draft.boundarySets[0].openingBaselineValue = ''),
      'opening_baseline_invalid',
    ],
    [
      'missing coverage confirmation',
      (draft: SiteOperatorFactDraft) => (draft.boundarySets[0].completeExteriorCoverage = false),
      'coverage_unconfirmed',
    ],
    [
      'camera outside the site',
      (draft: SiteOperatorFactDraft) => (draft.directAreas[0].cameraId = 'cam-other'),
      'camera_outside_site',
    ],
    [
      'duplicate boundary in one estimate',
      (draft: SiteOperatorFactDraft) =>
        draft.boundarySets[0].assignments.push({
          ...draft.boundarySets[0].assignments[0],
        }),
      'boundary_duplicate',
    ],
  ])('refuses %s', (_label, mutate, expectedError) => {
    const draft = configuredDraft();
    mutate(draft);
    expect(
      buildSiteOperatorFactInput({
        draft,
        expectedTimePolicyVersion: 1,
        siteCameraIds: ['cam-food', 'cam-door'],
        ianaTimezone: 'Asia/Kolkata',
      }),
    ).toEqual({ ok: false, error: expectedError });
  });
});
