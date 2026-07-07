import { normalizeId } from '@/lib/normalize-id';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CUSTOM_LABELS: Record<string, string> = {
  'Demo-tvm': 'Demo Mall Trivandrum',
  '4d090785-7329-43b6-aa2b-257a4283605b': 'Floor 1',
  'cc22eb59-2df1-42fa-8053-f0d621192ec2': 'Floor 2',
  '3d8f207c-3e69-4025-9c43-5f52d70e29c8': 'Floor 3',
  '4d090785-7329-43b6-aa2b-257a4283605b-main-entrance': 'Main Entrance',
  '4d090785-7329-43b6-aa2b-257a4283605b-exit': 'Exit Gate',
  'cc22eb59-2df1-42fa-8053-f0d621192ec2-food-court': 'Food Court',
  '3d8f207c-3e69-4025-9c43-5f52d70e29c8-kids-zone': 'Kids Zone',
};

const toTitleCase = (value: string) => value.replace(/\b\w/g, (match) => match.toUpperCase());

const DISPLAY_WORD_CORRECTIONS: Record<string, string> = {
  corridoor: 'corridor',
};

const applyDisplayCorrections = (value: string) =>
  value.replace(/\b[A-Za-z]+\b/g, (word) => {
    const correction = DISPLAY_WORD_CORRECTIONS[word.toLowerCase()];
    if (!correction) {
      return word;
    }
    if (word === word.toUpperCase()) {
      return correction.toUpperCase();
    }
    if (word[0] === word[0]?.toUpperCase()) {
      return toTitleCase(correction);
    }
    return correction;
  });

const normalizeDisplayToken = (value: string) => normalizeId(value)?.replace(/[_\s]+/g, '-') ?? '';

const isTechnicalCameraLabel = (value: string) => {
  const normalized = normalizeDisplayToken(value);
  if (!normalized) {
    return false;
  }
  return (
    /^cam-\d+[a-z]?$/i.test(normalized) ||
    /^camera-\d+[a-z]?$/i.test(normalized) ||
    /(^|-)cam-\d+[a-z]?$/i.test(normalized) ||
    /(^|-)camera-\d+[a-z]?$/i.test(normalized)
  );
};

const cameraOrdinalFromLabel = (value: string) => {
  const normalized = normalizeDisplayToken(value);
  const match = normalized.match(/(?:^|-)cam(?:era)?-(\d+[a-z]?)(?:$|-)/i);
  return match?.[1]?.toUpperCase();
};

const cameraLabelFromOrdinal = (ordinal?: string) => (ordinal ? `Camera ${ordinal}` : 'Camera');

export const humanizeLocationLabel = (value?: string | null, fallback = 'Unassigned') => {
  if (!value) {
    return fallback;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return fallback;
  }

  const normalizedSource = normalizeId(trimmed);
  const custom = normalizedSource ? CUSTOM_LABELS[normalizedSource] : undefined;
  if (custom) {
    return applyDisplayCorrections(custom);
  }

  const correctedExact = DISPLAY_WORD_CORRECTIONS[trimmed.toLowerCase()];
  if (correctedExact) {
    return toTitleCase(correctedExact);
  }

  if (!/\d/.test(trimmed) && /[A-Z]/.test(trimmed)) {
    return applyDisplayCorrections(trimmed);
  }

  if (UUID_REGEX.test(trimmed)) {
    return fallback;
  }

  const uuidPrefixMatch = trimmed.match(/^([0-9a-f-]{32,})[._-]+([A-Za-z0-9._-]+)$/i);
  if (uuidPrefixMatch?.[2]) {
    const slug = uuidPrefixMatch[2].replace(/[-_]+/g, ' ');
    return applyDisplayCorrections(toTitleCase(slug.toLowerCase()));
  }

  if (/[-_]/.test(trimmed)) {
    const slug = trimmed.replace(/[-_]+/g, ' ');
    return applyDisplayCorrections(toTitleCase(slug.toLowerCase()));
  }

  if (!/[A-Za-z]/.test(trimmed)) {
    return fallback;
  }

  return applyDisplayCorrections(trimmed);
};

export const humanizeCameraLabel = (
  value?: string | null,
  context?: {
    siteName?: string | null;
    floorName?: string | null;
    zoneName?: string | null;
  },
  fallback = 'Camera',
) => {
  const trimmed = value?.trim() ?? '';
  const corrected = trimmed ? humanizeLocationLabel(trimmed, '') : '';
  const ordinal = trimmed ? cameraOrdinalFromLabel(trimmed) : undefined;

  if (trimmed && !isTechnicalCameraLabel(trimmed)) {
    return corrected || fallback;
  }

  const contextLabel =
    humanizeLocationLabel(context?.zoneName, '') ||
    humanizeLocationLabel(context?.floorName, '') ||
    humanizeLocationLabel(context?.siteName, '');

  if (contextLabel) {
    return `${contextLabel} - ${cameraLabelFromOrdinal(ordinal)}`;
  }

  if (ordinal) {
    return cameraLabelFromOrdinal(ordinal);
  }

  return corrected && !isTechnicalCameraLabel(corrected) ? corrected : fallback;
};
