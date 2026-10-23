// A network/server failure can follow a committed PUT; reconcile before allowing another write.
export async function saveNotificationRouting<T>(options: {
  pending: { current: boolean };
  writable: boolean;
  write: () => Promise<Response>;
  read: () => Promise<T>;
  parse: (payload: unknown) => T;
  confirm: (value: T) => void;
  unresolved: (value: boolean) => void;
  loading: (value: boolean) => void;
}): Promise<boolean> {
  if (options.pending.current || !options.writable) return false;
  options.pending.current = true;
  options.loading(true);
  let ambiguous = true;
  try {
    const response = await options.write();
    if (!response.ok) {
      ambiguous = response.status >= 500 || response.status === 408;
      throw new Error(`Request failed with status ${response.status}`);
    }
    options.confirm(options.parse(await response.json()));
    return true;
  } catch {
    if (ambiguous) {
      options.unresolved(true);
      try {
        options.confirm(await options.read());
        options.unresolved(false);
      } catch {
        // Keep the last confirmed list read-only until the owner can be read again.
      }
    }
    return false;
  } finally {
    options.pending.current = false;
    options.loading(false);
  }
}
