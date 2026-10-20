import { unavailableLabel } from '@veyviz/shared/dist/domain/operator-presentation';

// Callers must supply a configured name, never an ID fallback. Names are not slugs.
export const humanizeLocationLabel = (
  value?: string | null,
  fallback = unavailableLabel('location'),
) => value?.trim() ? value : fallback;

export const humanizeCameraLabel = (
  value?: string | null,
  _context?: { siteName?: string | null; floorName?: string | null; zoneName?: string | null },
  fallback = unavailableLabel('camera'),
) => value?.trim() ? value : fallback;
