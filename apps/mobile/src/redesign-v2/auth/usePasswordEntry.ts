import { useEffect, useRef, useState } from 'react';

export function usePasswordEntry(
  username: string,
  accountEmail: string,
  getSavedPassword?: (username: string) => Promise<string | null>,
) {
  const [entry, setEntry] = useState({ password: '', fromPasswordManager: false });
  const edited = useRef(false);
  const request = useRef<Promise<string | null> | null>(null);
  const completed = useRef(false);
  const matchesAccount = username.trim().toLowerCase() === accountEmail.toLowerCase();

  useEffect(() => {
    if (!getSavedPassword || !matchesAccount) return;
    let current = true;
    void Promise.resolve().then(async () => {
      if (!current || edited.current || completed.current) return;
      const lookup = request.current ??= getSavedPassword(username).catch(() => null);
      const saved = await lookup;
      if (request.current === lookup) request.current = null;
      if (!current) return;
      completed.current = true;
      if (!edited.current && saved) setEntry({ password: saved, fromPasswordManager: true });
    });
    return () => { current = false; };
  }, [getSavedPassword, matchesAccount, username]);

  function setPassword(password: string) {
    edited.current = true;
    setEntry({ password, fromPasswordManager: false });
  }

  if (entry.fromPasswordManager && !matchesAccount) return { password: '', fromPasswordManager: false, setPassword };
  return { ...entry, setPassword };
}
