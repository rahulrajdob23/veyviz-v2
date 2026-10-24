type AuthenticatedSession = {
  tenant?: string | null;
  subject?: string;
  sessionHandle?: string;
  error?: string;
};

export const AUTHENTICATED_SCOPE_HEADER = 'x-veyviz-auth-scope';
export const AUTHENTICATED_SCOPE_CHANGED_EVENT = 'veyviz:authenticated-scope-changed';

/** A login lifetime, independent of names, email aliases and token refreshes. */
export function authenticatedScope(
  session: AuthenticatedSession | null | undefined,
  status: string,
): string | null {
  if (status !== 'authenticated' || session?.error) return null;
  const tenant = session?.tenant?.trim();
  const subject = session?.subject?.trim();
  const handle = session?.sessionHandle?.trim();
  return tenant && subject && handle ? JSON.stringify([tenant, subject, handle]) : null;
}
