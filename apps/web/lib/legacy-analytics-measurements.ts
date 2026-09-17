import type { OperatorFact, OperatorSiteFacts } from '@/lib/operator-facts';

export type CrossingMeasurementTrust = 'verified_reporting_day' | 'sampled_non_auditable';

export type CrossingMeasurementDisplay = {
  entries: number | null;
  exits: number | null;
  trust: CrossingMeasurementTrust;
};

function nonNegativeFinite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function hasSingleExactSource(fact: OperatorFact, boundaryId: string): boolean {
  return (
    fact.source?.exactness === 'exact_post_cutover' &&
    fact.source.perimeterOrBoundaryIds.length === 1 &&
    fact.source.perimeterOrBoundaryIds[0] === boundaryId
  );
}

/**
 * A legacy row identifies one camera boundary. It can only be replaced by an operator fact when
 * that fact proves the same one-boundary scope. A multi-boundary site total must never be copied
 * into every line row.
 */
export function resolveCrossingMeasurement(
  boundaryId: string,
  legacyEntries: unknown,
  legacyExits: unknown,
  facts: OperatorSiteFacts | null | undefined,
): CrossingMeasurementDisplay {
  const exactBoundary = facts?.boundaries.find(
    (boundary) =>
      hasSingleExactSource(boundary.businessDayTotals.entries, boundaryId) &&
      hasSingleExactSource(boundary.businessDayTotals.exits, boundaryId),
  );

  if (exactBoundary) {
    return {
      entries:
        exactBoundary.businessDayTotals.entries.status === 'available'
          ? nonNegativeFinite(exactBoundary.businessDayTotals.entries.value)
          : null,
      exits:
        exactBoundary.businessDayTotals.exits.status === 'available'
          ? nonNegativeFinite(exactBoundary.businessDayTotals.exits.value)
          : null,
      trust: 'verified_reporting_day',
    };
  }

  return {
    entries: nonNegativeFinite(legacyEntries),
    exits: nonNegativeFinite(legacyExits),
    trust: 'sampled_non_auditable',
  };
}

export function isSampledAnalyticsValue(value: unknown): value is number {
  return nonNegativeFinite(value) !== null;
}
