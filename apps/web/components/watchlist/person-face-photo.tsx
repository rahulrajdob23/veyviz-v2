'use client';

/* eslint-disable @next/next/no-img-element */

import * as React from 'react';
import { useTranslations } from 'next-intl';
import { ImageOff } from 'lucide-react';
import type { WatchlistPerson } from '@veyviz/shared';
import { getInitials } from '@/components/watchlist/watchlist-utils';
import { resolveFacePhotoState } from '@/components/watchlist/face-photo-state';

/**
 * The face photo of a watchlist person, wherever one is shown.
 *
 * The initials square means exactly one thing: nobody ever uploaded a photo for
 * this person. It must never stand in for "there is a photo and we could not
 * fetch it" - the operator's whole job here is comparing a face, and an initials
 * square tells them there is nothing to compare, so they move on. A photo store
 * that is down would silently read as an empty record for every person at once.
 *
 * So an attachment the watchlist service marked `availability: 'unavailable'`,
 * one that arrived with a blank url, or one whose image fails to load in the
 * browser (an expired signed URL) gets its own visibly different state.
 *
 * Both the Watchlist and the Forensics workspace render this. They each carried
 * their own copy before, and the copies had already drifted.
 */
export function PersonFacePhoto({
  person,
  className,
}: {
  person: WatchlistPerson;
  className?: string;
}) {
  const t = useTranslations('watchlist.workspace.people');
  const [loadFailed, setLoadFailed] = React.useState(false);
  const firstFace = person.attachments?.[0];
  const box = className ?? 'h-9 w-9 rounded-lg text-xs';

  const url = firstFace?.url;
  React.useEffect(() => setLoadFailed(false), [url]);

  const state = resolveFacePhotoState(firstFace, loadFailed);

  if (state === 'unavailable') {
    const label = t('photoUnavailable');
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className={`border-destructive/50 bg-destructive/10 text-destructive flex items-center justify-center border ${box}`}
      >
        <ImageOff aria-hidden className="h-1/2 w-1/2" />
      </span>
    );
  }

  if (state === 'photo') {
    return (
      <img
        src={url}
        alt={t('photoAlt', { name: person.name })}
        onError={() => setLoadFailed(true)}
        className={`border object-cover ${box}`}
      />
    );
  }

  return (
    <span
      aria-label={t('photoMissing', { name: person.name })}
      title={t('photoMissing', { name: person.name })}
      className={`bg-muted text-muted-foreground flex items-center justify-center border font-semibold ${box}`}
    >
      {getInitials(person.name)}
    </span>
  );
}
