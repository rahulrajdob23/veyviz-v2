// Called only by the operator's explicit Publish action. A transport failure preserves the
// pending identity; resolving it never generates a replacement request or saves a draft.
export async function retryUncertainDrawingPublication<T, P>(
  pending: P | null,
  publish: (input: P) => Promise<T>,
  clear: () => void,
): Promise<T | null> {
  if (!pending) return null;
  const result = await publish(pending);
  clear();
  return result;
}
