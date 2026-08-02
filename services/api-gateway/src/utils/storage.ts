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
