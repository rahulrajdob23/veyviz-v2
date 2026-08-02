export type OutboundUrlPolicy = {
  label: string;
  allowedBaseUrls: string[];
};

export type ForensicsSourceUrlPolicy = {
  label: string;
  allowedHosts: string[];
};

function normalize(url: string): URL {
  const parsed = new URL(url);
  if (parsed.username || parsed.password) {
    throw new Error(`credentials are not allowed in ${url}`);
  }
  parsed.hash = '';
  parsed.search = '';
  parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '';
  return parsed;
}

function basePrefix(url: URL): string {
  const pathname = url.pathname.replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${pathname}`;
}

export function resolveAllowlistedBaseUrl(
  label: string,
  envValues: Array<string | undefined>,
  defaultBase: string,
  allowedBaseUrls: string[],
): string {
  const candidate =
    envValues.find(
      (value): value is string =>
        typeof value === 'string' && value.trim().length > 0,
    ) ?? defaultBase;
  const parsedCandidate = normalize(candidate.trim());
  const normalizedAllowed = allowedBaseUrls.map((value) =>
    basePrefix(normalize(value)),
  );

  if (!normalizedAllowed.includes(basePrefix(parsedCandidate))) {
    throw new Error(
      `${label} base "${parsedCandidate.toString()}" is not in the outbound allowlist`,
    );
  }

  return parsedCandidate.toString().replace(/\/$/, '');
}

export function assertAllowedOutboundUrl(
  targetUrl: string,
  policy?: OutboundUrlPolicy,
): void {
  if (!policy) {
    return;
  }

  const parsedTarget = new URL(targetUrl);
  if (parsedTarget.username || parsedTarget.password) {
    throw new Error(`credentials are not allowed in ${policy.label} target`);
  }

  const allowedPrefixes = policy.allowedBaseUrls.map((value) =>
    basePrefix(normalize(value)),
  );

  const match = allowedPrefixes.some((prefix) => {
    const targetPrefix = `${parsedTarget.protocol}//${parsedTarget.host}`;
    return targetPrefix === prefix || targetUrl.startsWith(`${prefix}/`);
  });

  if (!match) {
    throw new Error(
      `${policy.label} target "${targetUrl}" is not in the outbound allowlist`,
    );
  }
}

export function assertAllowedForensicsSourceUrl(
  targetUrl: string,
  policy?: ForensicsSourceUrlPolicy,
): void {
  if (!policy) {
    return;
  }

  const parsedTarget = new URL(targetUrl);
  if (parsedTarget.protocol !== 'https:') {
    throw new Error(`only HTTPS URLs are allowed for ${policy.label}`);
  }

  const hostname = parsedTarget.hostname.trim().toLowerCase();
  if (!hostname) {
    throw new Error(`hostname is required for ${policy.label}`);
  }
  if (parsedTarget.username || parsedTarget.password) {
    throw new Error(`credentials are not allowed in ${policy.label}`);
  }
  if (isDisallowedHostname(hostname)) {
    throw new Error(
      `private or loopback hosts are not allowed for ${policy.label}`,
    );
  }

  const allowedHosts = policy.allowedHosts
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  if (!allowedHosts.length) {
    throw new Error(`${policy.label} allowlist is empty`);
  }

  const allowed = allowedHosts.some((allowedHost) => {
    return hostname === allowedHost || hostname.endsWith(`.${allowedHost}`);
  });

  if (!allowed) {
    throw new Error(
      `${policy.label} host "${hostname}" is not in the allowlist`,
    );
  }

  const tokenLikeKeys = ['token', 'signature', 'sig', 'auth', 'key'];
  const hasSensitiveQuery = Array.from(parsedTarget.searchParams.keys()).some(
    (key) =>
      tokenLikeKeys.some((fragment) => key.toLowerCase().includes(fragment)),
  );
  if (hasSensitiveQuery) {
    throw new Error(`tokenized URLs are not allowed for ${policy.label}`);
  }
}

function isDisallowedHostname(hostname: string): boolean {
  if (!hostname) return true;
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    return true;
  }

  const ipMatch = hostname.match(/^\[(.*)\]$/);
  const normalizedHostname = ipMatch?.[1] ?? hostname;
  const ipv4 = normalizedHostname.match(/^(\d{1,3}\.){3}\d{1,3}$/);
  if (ipv4) {
    return true;
  }

  if (normalizedHostname.includes(':')) {
    return true;
  }

  return false;
}
