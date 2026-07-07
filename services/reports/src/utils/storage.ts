export const sanitizeObjectKey = (
  bucket?: string | null,
  key?: string | null,
): string | undefined => {
  if (!key) {
    return undefined;
  }

  let cleaned = key.trim();
  if (!cleaned) {
    return undefined;
  }

  const gsMatch = cleaned.match(/^gs:\/\/[^/]+\/(.*)$/i);
  if (gsMatch?.[1]) {
    cleaned = gsMatch[1];
  } else {
    const httpsMatch = cleaned.match(
      /^https?:\/\/storage\.googleapis\.com\/[^/]+\/(.*)$/i,
    );
    if (httpsMatch?.[1]) {
      cleaned = httpsMatch[1];
    }
  }

  cleaned = cleaned.replace(/^\/+/, '').replace(/^\.[/\\]+/, '');

  if (bucket) {
    const bucketPrefix = `${bucket}/`;
    if (cleaned.startsWith(bucketPrefix)) {
      cleaned = cleaned.slice(bucketPrefix.length);
    }
  }

  return cleaned || undefined;
};

export const parseGcsUrl = (
  input?: string | null,
): { bucket: string; key: string } | null => {
  if (!input) {
    return null;
  }
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.startsWith('gs://')) {
    const remainder = trimmed.slice(5);
    const slashIndex = remainder.indexOf('/');
    if (slashIndex > 0 && slashIndex < remainder.length - 1) {
      return {
        bucket: remainder.slice(0, slashIndex),
        key: remainder.slice(slashIndex + 1),
      };
    }
    return null;
  }

  try {
    const url = new URL(trimmed);
    if (url.hostname === 'storage.googleapis.com') {
      const path = url.pathname.replace(/^\/+/, '');
      const [bucket, ...rest] = path.split('/');
      if (bucket && rest.length > 0) {
        return {
          bucket,
          key: rest.join('/'),
        };
      }
    } else if (url.hostname.endsWith('.storage.googleapis.com')) {
      const bucket = url.hostname.replace('.storage.googleapis.com', '');
      const key = url.pathname.replace(/^\/+/, '');
      if (bucket && key) {
        return { bucket, key };
      }
    }
  } catch {
    return null;
  }

  return null;
};
