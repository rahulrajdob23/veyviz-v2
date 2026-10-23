import { insightsT, type InsightsTranslator } from './insightsTranslation';
import { getAppLocale } from '../i18n/translate';
// apps/mobile/src/redesign-v2/insights/lnprProjection.ts
//
// Turns a raw getLnprVisits/getLnprVisitDetail row (payload ground truth spec,
// section "LPR visit") into what F5 (LNPR list) and F6 (Vehicle visit detail) can
// safely show. The real field names are hedged exactly as the spec documents:
//
//   Identity     id, visitId
//   Plate        plateText, plate, licensePlate
//   Occurred     occurredAt, firstSeenAt
//   Disposition  policyStatus, watchlistStatus, status, decision, severity
//   Direction    direction
//   Vehicle      vehicleLabel, vehicleType, and nested make/model/color
//   Location     cameraId, siteId, floorId, zoneId
//
// `where` pre-joins camera name and the site/zone location chain into one line,
// matching F6's own `where = [visit.cameraName, visit.location].join(' · ')`
// composition - every level that cannot be named is omitted, never a raw id.
import type { CanonicalLprMediaState, CanonicalLprVisit } from '../../services/canonicalModels';
import { lnprEvidenceMessage, mapNativeLnprMedia } from '../../services/mobileLnprPresentation';
import { formatAlertAge } from '../alerts/alertProjection';
import type { StatusTone } from '../design-system/components';
import { readRecord, readString, resolveCameraName, resolveLocation } from '../state/records';
import type { NameMaps } from '../state/records';

// F5's own filter vocabulary (design-copy spec "F5 LNPR list": All / Watchlist /
// Unknown / Known). `null` is a real, distinct state - a disposition string that
// does not resolve to one of these three is never coerced into one of them.
export type LnprDisposition = 'watchlist' | 'unknown' | 'known';

export type ProjectedVehicleVisit = {
  id: string;
  plateText: string | null;
  direction: string | null;
  disposition: LnprDisposition | null;
  where: string;
  occurredAt: string | null;
};

function normalizeDisposition(raw: string | null): LnprDisposition | null {
  if (!raw) return null;
  const value = raw.trim().toLowerCase();
  if (value.includes('watchlist')) return 'watchlist';
  if (value.includes('unknown')) return 'unknown';
  if (value.includes('known') || value.includes('trusted') || value.includes('authorized')) {
    return 'known';
  }
  return null;
}

export function projectLnprVisit(row: unknown, names: NameMaps): ProjectedVehicleVisit | null {
  const id = readString(row, 'id', 'visitId');
  // Without an identifier the row could not be opened for its detail screen, so
  // it is dropped rather than shown unopenable (matches alerts/alertProjection.ts).
  if (!id) return null;

  const cameraName =
    readString(row, 'cameraName') ?? resolveCameraName(names, readString(row, 'cameraId'));
  const location = resolveLocation(names, row);

  return {
    id,
    plateText: readString(row, 'plateText', 'plate', 'licensePlate'),
    direction: readString(row, 'direction'),
    disposition: normalizeDisposition(
      readString(row, 'policyStatus', 'watchlistStatus', 'status', 'decision', 'severity'),
    ),
    where: [cameraName, location].filter((part): part is string => Boolean(part)).join(' · '),
    occurredAt: readString(row, 'occurredAt', 'firstSeenAt'),
  };
}

export function projectLnprVisits(
  rows: readonly unknown[],
  names: NameMaps,
): ProjectedVehicleVisit[] {
  return rows
    .map((row) => projectLnprVisit(row, names))
    .filter((visit): visit is ProjectedVehicleVisit => visit !== null);
}

// A raw timestamp is never shown unparsed, and a missing/unparseable one is never
// rendered as blank or as an invented time (matches alerts/alertProjection.ts).
//
// This full date-and-time string is for F6's detail header and its screen-reader
// label only, where there is room to read it and the owner has already opened one
// specific visit. It is NOT for the list row or the entry/exit history rows below
// it - every row there would print the same twenty-character date differing in a
// few digits, which is why F5's list and F6's history use `formatLnprVisitAge`
// instead (see alertProjection.ts:147-155 for why the Alerts tab made the same
// split rather than reusing Home's prose "4 min ago").
export function formatLnprOccurredAt(value: string | null, locale = getAppLocale(), tx: InsightsTranslator = insightsT): string {
  if (!value) return tx('plates.timeUnknown');
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? tx('plates.timeUnknown') : parsed.toLocaleString(locale, { calendar: 'gregory' });
}

// The compact "34m" / "1h" / "2d" token the Alerts tab already uses for the same
// problem: a scanning eye needs "how recent", not a full date repeated on every
// row. Reused rather than reimplemented so the two tabs never drift apart again.
export const formatLnprVisitAge = formatAlertAge;

export const LNPR_DISPOSITION_PRESENTATION: Record<
  LnprDisposition,
  { tone: StatusTone; label: string }
> = {
  watchlist: { tone: 'intel', label: 'plates.filter.watchlist' },
  unknown: { tone: 'warning', label: 'plates.filter.unknown' },
  known: { tone: 'healthy', label: 'plates.filter.known' },
};

// F6-only facts. `getLnprVisits` (the F5 list) never attaches `entrySnapshot`,
// `exitSnapshot` or `relationRefs` - both list callers pass `detail = false`
// (mobile-experience.service.ts:359,461) - so neither a vehicle description nor an
// evidence state exists until `getLnprVisitDetail` answers for this one visit.
export type VehicleVisitDetailFacts = {
  vehicleLabel: string | null;
  // null only when the detail fetch has not answered yet or could not; the
  // screen must say nothing about evidence in that case, never "no evidence".
  evidence: { available: boolean; message: string; state?: CanonicalLprMediaState } | null;
  // Whether this visit is linked to an alert. The screen only ever sees this
  // boolean - the opaque alertRef itself is never handed to a component that
  // could render it.
  hasRelatedAlert: boolean;
  alertRef: string | null;
};

function composeVehicleLabel(row: unknown): string | null {
  const direct = readString(row, 'vehicleLabel', 'vehicleType');
  if (direct) return direct;
  const vehicle = readRecord(row, 'vehicle');
  const parts = [
    readString(vehicle, 'color'),
    readString(vehicle, 'make'),
    readString(vehicle, 'model'),
  ].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(' ') : null;
}

export function projectVehicleVisitDetail(visit: CanonicalLprVisit): VehicleVisitDetailFacts {
  const { evidence } = mapNativeLnprMedia(visit);
  return {
    vehicleLabel: composeVehicleLabel(visit),
    evidence: {
      available: evidence.state === 'available',
      state: evidence.state,
      message: lnprEvidenceMessage(evidence.state),
    },
    hasRelatedAlert: Boolean(evidence.alertRef),
    alertRef: evidence.alertRef ?? null,
  };
}
