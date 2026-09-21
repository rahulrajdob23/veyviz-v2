import {
  SiteOperatorFactConfigurationAdminResponseSchema,
  SiteOperatorFactConfigurationInputSchema,
  type SiteOperatorFactConfigurationInput,
} from '@veyviz/contracts/dist/operator-facts';

export type DirectAreaDraft = {
  cameraId: string;
  areaId: string;
  label: string;
};

export type BoundaryAssignmentDraft = {
  cameraId: string;
  boundaryId: string;
};

export type BoundarySetDraft = {
  id: string;
  label: string;
  assignments: BoundaryAssignmentDraft[];
  completeExteriorCoverage: boolean;
  nonOverlapping: boolean;
  openingBaselineValue: string;
  openingBaselineAsOf: string;
};

export type SiteOperatorFactDraft = {
  configurationRevision: number;
  directAreas: DirectAreaDraft[];
  boundarySets: BoundarySetDraft[];
};

export type SiteOperatorFactDraftError =
  | 'time_policy_missing'
  | 'too_many_rows'
  | 'direct_area_incomplete'
  | 'direct_area_duplicate'
  | 'boundary_set_missing'
  | 'boundary_set_incomplete'
  | 'boundary_assignment_incomplete'
  | 'boundary_duplicate'
  | 'camera_outside_site'
  | 'coverage_unconfirmed'
  | 'opening_baseline_invalid'
  | 'invalid_request';

const blankDirectArea = (): DirectAreaDraft => ({ cameraId: '', areaId: '', label: '' });
const blankAssignment = (): BoundaryAssignmentDraft => ({ cameraId: '', boundaryId: '' });

export function blankBoundarySet(): BoundarySetDraft {
  return {
    id: '',
    label: '',
    assignments: [blankAssignment()],
    completeExteriorCoverage: false,
    nonOverlapping: false,
    openingBaselineValue: '',
    openingBaselineAsOf: '',
  };
}

export function blankSiteOperatorFactDraft(configurationRevision = 0): SiteOperatorFactDraft {
  return {
    configurationRevision,
    directAreas: [blankDirectArea()],
    boundarySets: [blankBoundarySet()],
  };
}

type LocalDateTimeParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

function nominal(parts: LocalDateTimeParts): number {
  const date = new Date(0);
  date.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  date.setUTCHours(parts.hour, parts.minute, 0, 0);
  return date.getTime();
}

function localParts(instant: number, ianaTimezone: string): LocalDateTimeParts {
  const formatter = new Intl.DateTimeFormat('en', {
    timeZone: ianaTimezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(instant).map((part) => [part.type, part.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

function localDateTimeValue(instant: string, ianaTimezone: string): string {
  const parsed = Date.parse(instant);
  if (!Number.isFinite(parsed)) return '';
  try {
    const parts = localParts(parsed, ianaTimezone);
    return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}T${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
  } catch {
    return '';
  }
}

export function localDateTimeInstant(
  value: string,
  ianaTimezone: string,
  disambiguation: 'reject' | 'earlier' | 'later',
): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const target: LocalDateTimeParts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
  };
  const targetNominal = nominal(target);
  if (!Number.isFinite(targetNominal)) return null;
  const normalized = new Date(targetNominal);
  if (
    normalized.getUTCFullYear() !== target.year ||
    normalized.getUTCMonth() + 1 !== target.month ||
    normalized.getUTCDate() !== target.day ||
    normalized.getUTCHours() !== target.hour ||
    normalized.getUTCMinutes() !== target.minute
  ) {
    return null;
  }
  try {
    const offsets = new Set<number>();
    for (let hours = -36; hours <= 36; hours += 6) {
      const sample = targetNominal + hours * 3_600_000;
      offsets.add(nominal(localParts(sample, ianaTimezone)) - sample);
    }
    const candidates = [...offsets]
      .map((offset) => targetNominal - offset)
      .filter((instant) => nominal(localParts(instant, ianaTimezone)) === targetNominal)
      .sort((left, right) => left - right);
    if (candidates.length === 0 || (candidates.length > 1 && disambiguation === 'reject')) {
      return null;
    }
    const selected = disambiguation === 'later' ? candidates[candidates.length - 1] : candidates[0];
    return new Date(selected).toISOString();
  } catch {
    return null;
  }
}

export function parseSiteOperatorFactDraft(
  value: unknown,
  ianaTimezone: string,
): SiteOperatorFactDraft {
  const parsed = SiteOperatorFactConfigurationAdminResponseSchema.parse(value).data;
  if (parsed.status === 'unavailable') {
    return blankSiteOperatorFactDraft(parsed.configurationRevision);
  }
  return {
    configurationRevision: parsed.configurationRevision,
    directAreas: parsed.directAreas.map((area) => ({ ...area })),
    boundarySets: parsed.boundarySets.map((set) => ({
      id: set.id,
      label: set.label,
      assignments: set.assignments.map((assignment) => ({ ...assignment })),
      completeExteriorCoverage: set.completeExteriorCoverage,
      nonOverlapping: set.nonOverlapping,
      openingBaselineValue: String(set.openingBaseline.value),
      openingBaselineAsOf: localDateTimeValue(set.openingBaseline.asOf, ianaTimezone),
    })),
  };
}

export function cloneSiteOperatorFactDraft(draft: SiteOperatorFactDraft): SiteOperatorFactDraft {
  return {
    configurationRevision: draft.configurationRevision,
    directAreas: draft.directAreas.map((area) => ({ ...area })),
    boundarySets: draft.boundarySets.map((set) => ({
      ...set,
      assignments: set.assignments.map((assignment) => ({ ...assignment })),
    })),
  };
}

export function addDirectArea(draft: SiteOperatorFactDraft): SiteOperatorFactDraft {
  return { ...draft, directAreas: [...draft.directAreas, blankDirectArea()] };
}

export function addBoundarySet(draft: SiteOperatorFactDraft): SiteOperatorFactDraft {
  return { ...draft, boundarySets: [...draft.boundarySets, blankBoundarySet()] };
}

export function buildSiteOperatorFactInput(input: {
  draft: SiteOperatorFactDraft;
  expectedTimePolicyVersion: number;
  siteCameraIds: readonly string[];
  ianaTimezone: string;
  boundaryDisambiguation?: 'reject' | 'earlier' | 'later';
}):
  | { ok: true; value: SiteOperatorFactConfigurationInput }
  | { ok: false; error: SiteOperatorFactDraftError } {
  const { draft, expectedTimePolicyVersion } = input;
  if (!Number.isSafeInteger(expectedTimePolicyVersion) || expectedTimePolicyVersion <= 0) {
    return { ok: false, error: 'time_policy_missing' };
  }
  if (draft.directAreas.length > 256 || draft.boundarySets.length > 256) {
    return { ok: false, error: 'too_many_rows' };
  }
  const cameraIds = new Set(input.siteCameraIds);
  const directAreas = draft.directAreas.map((area) => ({
    cameraId: area.cameraId.trim(),
    areaId: area.areaId.trim(),
    label: area.label.trim(),
  }));
  if (directAreas.some((area) => !area.cameraId || !area.areaId || !area.label)) {
    return { ok: false, error: 'direct_area_incomplete' };
  }
  if (new Set(directAreas.map((area) => area.areaId)).size !== directAreas.length) {
    return { ok: false, error: 'direct_area_duplicate' };
  }
  if (directAreas.some((area) => !cameraIds.has(area.cameraId))) {
    return { ok: false, error: 'camera_outside_site' };
  }
  if (draft.boundarySets.length === 0) {
    return { ok: false, error: 'boundary_set_missing' };
  }
  const boundarySetIds = new Set<string>();
  const boundaryOwners = new Map<string, string>();
  const boundarySets: SiteOperatorFactConfigurationInput['boundarySets'] = [];
  for (const set of draft.boundarySets) {
    const id = set.id.trim();
    const label = set.label.trim();
    if (!id || !label || set.assignments.length === 0) {
      return { ok: false, error: 'boundary_set_incomplete' };
    }
    if (boundarySetIds.has(id)) return { ok: false, error: 'boundary_duplicate' };
    boundarySetIds.add(id);
    const assignments = set.assignments.map((assignment) => ({
      cameraId: assignment.cameraId.trim(),
      boundaryId: assignment.boundaryId.trim(),
    }));
    if (assignments.some((assignment) => !assignment.cameraId || !assignment.boundaryId)) {
      return { ok: false, error: 'boundary_assignment_incomplete' };
    }
    if (
      new Set(assignments.map((assignment) => assignment.boundaryId)).size !== assignments.length
    ) {
      return { ok: false, error: 'boundary_duplicate' };
    }
    if (
      assignments.some((assignment) => {
        const existingCamera = boundaryOwners.get(assignment.boundaryId);
        return existingCamera !== undefined && existingCamera !== assignment.cameraId;
      })
    ) {
      return { ok: false, error: 'boundary_duplicate' };
    }
    assignments.forEach((assignment) =>
      boundaryOwners.set(assignment.boundaryId, assignment.cameraId),
    );
    if (assignments.some((assignment) => !cameraIds.has(assignment.cameraId))) {
      return { ok: false, error: 'camera_outside_site' };
    }
    if (!set.completeExteriorCoverage || !set.nonOverlapping) {
      return { ok: false, error: 'coverage_unconfirmed' };
    }
    const openingValue = Number(set.openingBaselineValue);
    const openingInstant = localDateTimeInstant(
      set.openingBaselineAsOf,
      input.ianaTimezone,
      input.boundaryDisambiguation ?? 'reject',
    );
    if (
      set.openingBaselineValue.trim() === '' ||
      !Number.isSafeInteger(openingValue) ||
      openingValue < 0 ||
      !set.openingBaselineAsOf ||
      !openingInstant
    ) {
      return { ok: false, error: 'opening_baseline_invalid' };
    }
    boundarySets.push({
      id,
      label,
      assignments,
      completeExteriorCoverage: true,
      nonOverlapping: true,
      openingBaseline: { value: openingValue, asOf: openingInstant },
    });
  }
  const candidate = {
    expectedConfigurationRevision: draft.configurationRevision,
    expectedTimePolicyVersion,
    directAreas,
    boundarySets,
  };
  const parsed = SiteOperatorFactConfigurationInputSchema.safeParse(candidate);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: 'invalid_request' };
}

export function isSiteOperatorFactReady(input: {
  draft: SiteOperatorFactDraft;
  expectedTimePolicyVersion: number;
  siteCameraIds: readonly string[];
  ianaTimezone: string;
  boundaryDisambiguation?: 'reject' | 'earlier' | 'later';
}): boolean {
  return buildSiteOperatorFactInput(input).ok;
}
