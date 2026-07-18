import { timingSafeEqual } from 'node:crypto';

type MetricsRequest = {
  headers?: Record<string, string | string[] | undefined>;
};

type MetricsResponse = {
  status(code: number): MetricsResponse;
  json(payload: unknown): MetricsResponse;
  setHeader(name: string, value: string): MetricsResponse;
  end(payload: string): MetricsResponse;
};

type ProtectedMetricsHandlerOptions = {
  token: string;
  contentType: string;
  renderMetrics(): Promise<string>;
};

export function createProtectedMetricsHandler(
  options: ProtectedMetricsHandlerOptions,
) {
  return async (req: MetricsRequest, res: MetricsResponse) => {
    const headerToken = extractHeader(req.headers?.['x-internal-token']);
    if (!tokensMatch(headerToken, options.token)) {
      res.status(401).json({ error: 'metrics access denied' });
      return;
    }
    res.setHeader('content-type', options.contentType);
    res.end(await options.renderMetrics());
  };
}

function tokensMatch(provided: string | undefined, expected: string) {
  if (!provided || !expected) return false;
  const providedBytes = Buffer.from(provided);
  const expectedBytes = Buffer.from(expected);
  return (
    providedBytes.length === expectedBytes.length &&
    timingSafeEqual(providedBytes, expectedBytes)
  );
}

function extractHeader(
  value: string | string[] | undefined,
): string | undefined {
  if (Array.isArray(value)) {
    return value[0]?.trim() || undefined;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}
