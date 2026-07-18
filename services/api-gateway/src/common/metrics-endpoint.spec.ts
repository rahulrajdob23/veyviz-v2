import { createProtectedMetricsHandler } from './metrics-endpoint';

function createResponse() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
    setHeader: jest.fn().mockReturnThis(),
    end: jest.fn().mockReturnThis(),
  };
}

describe('protected metrics endpoint', () => {
  it('rejects anonymous metrics requests', async () => {
    const handler = createProtectedMetricsHandler({
      token: 'strong-metrics-token',
      contentType: 'text/plain',
      renderMetrics: async () => 'metric 1\n',
    });
    const res = createResponse();

    await handler({ headers: {} }, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'metrics access denied' });
    expect(res.end).not.toHaveBeenCalled();
  });

  it('requires the configured internal token before rendering metrics', async () => {
    const renderMetrics = jest.fn().mockResolvedValue('metric 1\n');
    const handler = createProtectedMetricsHandler({
      token: 'strong-metrics-token',
      contentType: 'text/plain',
      renderMetrics,
    });
    const res = createResponse();

    await handler(
      { headers: { 'x-internal-token': 'strong-metrics-token' } },
      res,
    );

    expect(renderMetrics).toHaveBeenCalledTimes(1);
    expect(res.setHeader).toHaveBeenCalledWith('content-type', 'text/plain');
    expect(res.end).toHaveBeenCalledWith('metric 1\n');
  });

  it('rejects empty configured tokens and same-prefix tokens', async () => {
    const renderMetrics = jest.fn().mockResolvedValue('metric 1\n');
    const emptyTokenHandler = createProtectedMetricsHandler({
      token: '',
      contentType: 'text/plain',
      renderMetrics,
    });
    const prefixTokenHandler = createProtectedMetricsHandler({
      token: 'strong-metrics-token',
      contentType: 'text/plain',
      renderMetrics,
    });
    const emptyRes = createResponse();
    const prefixRes = createResponse();

    await emptyTokenHandler({ headers: { 'x-internal-token': '' } }, emptyRes);
    await prefixTokenHandler(
      { headers: { 'x-internal-token': 'strong-metrics-toke' } },
      prefixRes,
    );

    expect(emptyRes.status).toHaveBeenCalledWith(401);
    expect(prefixRes.status).toHaveBeenCalledWith(401);
    expect(renderMetrics).not.toHaveBeenCalled();
  });
});
