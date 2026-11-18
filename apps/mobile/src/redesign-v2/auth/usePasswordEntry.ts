import { useEffect, useRef, useState } from 'react';

export function usePasswordEntry(
  username: string,
  accountEmail: string,
  getSavedPassword?: (username: string) => Promise<string | null>,
) {
  const [entry, setEntry] = useState({ password: '', fromPasswordManager: false });
  const [loading, setLoading] = useState(Boolean(getSavedPassword));
  const edited = useRef(false);
  const request = useRef<Promise<string | null> | null>(null);
  const completed = useRef(false);
  const matchesAccount = username.trim().toLowerCase() === accountEmail.toLowerCase();

  useEffect(() => {
    if (!getSavedPassword || !matchesAccount) return;
    let current = true;
    let frame: number | undefined;
    let paintDeadline: ReturnType<typeof setTimeout> | undefined;
    setLoading(true);
    // Paint the branded progress before Android opens its credential picker.
    const painted = new Promise<void>((resolve) => {
      paintDeadline = setTimeout(resolve, 120);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => resolve());
      });
    });
    void painted.then(async () => {
      clearTimeout(paintDeadline);
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (!current || edited.current || completed.current) return;
      const lookup = request.current ??= getSavedPassword(username).catch(() => null);
      const saved = await lookup;
      if (request.current === lookup) request.current = null;
      if (!current) return;
      completed.current = true;
      setLoading(false);
      if (!edited.current && saved) setEntry({ password: saved, fromPasswordManager: true });
    });
    return () => {
      current = false;
      clearTimeout(paintDeadline);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [getSavedPassword, matchesAccount, username]);

  function setPassword(password: string) {
    edited.current = true;
    setEntry({ password, fromPasswordManager: false });
  }

  const lookingUpPassword = Boolean(getSavedPassword && matchesAccount && loading && !edited.current && !completed.current);
  if (entry.fromPasswordManager && !matchesAccount) return { password: '', fromPasswordManager: false, setPassword, lookingUpPassword };
  return { ...entry, setPassword, lookingUpPassword };
}
