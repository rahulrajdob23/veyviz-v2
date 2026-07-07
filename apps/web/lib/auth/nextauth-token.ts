import { decode, getToken } from 'next-auth/jwt';
import type { JWT, GetTokenParams } from 'next-auth/jwt';
import type { NextRequest } from 'next/server';

const COOKIE_CANDIDATES = [
  '__Secure-next-auth.session-token',
  '__Host-next-auth.session-token',
  'next-auth.session-token',
] as const;

function readChunkedCookie(req: NextRequest, cookieName: string): string | null {
  const rawCookieHeader = req.headers.get('cookie') ?? '';
  const parsedHeaderEntries = rawCookieHeader
    .split(';')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const separatorIndex = entry.indexOf('=');
      if (separatorIndex === -1) {
        return null;
      }
      return {
        name: entry.slice(0, separatorIndex),
        value: entry.slice(separatorIndex + 1),
      };
    })
    .filter((entry): entry is { name: string; value: string } => entry !== null);

  const headerChunks = parsedHeaderEntries.filter(
    ({ name }) => name === cookieName || name.startsWith(`${cookieName}.`),
  );

  const chunks = (headerChunks.length ? headerChunks : req.cookies.getAll())
    .filter(({ name }) => name === cookieName || name.startsWith(`${cookieName}.`))
    .sort((a, b) => {
      const aSuffix = Number.parseInt(a.name.split('.').pop() ?? '0', 10);
      const bSuffix = Number.parseInt(b.name.split('.').pop() ?? '0', 10);
      return aSuffix - bSuffix;
    });

  if (!chunks.length) {
    return null;
  }

  return chunks.map(({ value }) => value).join('');
}

export async function readNextAuthToken(req: NextRequest): Promise<JWT | null> {
  const secret = process.env.NEXTAUTH_SECRET;

  for (const cookieName of COOKIE_CANDIDATES) {
    const rawChunkedToken = readChunkedCookie(req, cookieName);
    if (rawChunkedToken && secret) {
      try {
        const decoded = await decode({
          token: rawChunkedToken,
          secret,
        });
        if (decoded) {
          return decoded as JWT;
        }
      } catch {
        // Ignore malformed/stale cookie fragments and continue checking other candidates.
      }
    }

    const token = (await getToken({
      req,
      secret,
      cookieName,
      secureCookie: cookieName.startsWith('__Secure-') || cookieName.startsWith('__Host-'),
    } satisfies GetTokenParams)) as JWT | null;
    if (token) {
      return token;
    }
  }

  return (await getToken({
    req,
    secret,
  } satisfies GetTokenParams)) as JWT | null;
}
