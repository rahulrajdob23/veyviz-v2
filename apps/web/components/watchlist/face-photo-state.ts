import type { WatchlistAttachment } from '@veyviz/shared';

/**
 * 'none'        - nobody ever uploaded a photo for this person.
 * 'unavailable' - a photo is on file and we could not put it on screen.
 * 'photo'       - render it.
 *
 * This lives in its own module, apart from the component that renders it, for
 * two reasons: it is the one rule worth testing, and nothing here may import a
 * `.tsx` file or the test cannot run at all (this app's jest transform leaves
 * JSX unparsed).
 *
 * The rule: 'none' and 'unavailable' must never collapse into each other. They
 * used to - both drew the same grey initials square - so an operator comparing
 * a face against a live frame read a photo-store outage as a person with
 * nothing to compare, and moved on.
 */
export type FacePhotoState = 'photo' | 'unavailable' | 'none';

export function resolveFacePhotoState(
  attachment: Pick<WatchlistAttachment, 'url' | 'availability'> | undefined,
  loadFailed = false,
): FacePhotoState {
  if (!attachment) {
    return 'none';
  }
  if (attachment.availability === 'unavailable' || !attachment.url || loadFailed) {
    return 'unavailable';
  }
  return 'photo';
}
