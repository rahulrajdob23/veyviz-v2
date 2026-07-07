import {
  fetchLegalAcceptanceStatus,
  getLegalDocumentShortLabel,
  getLegalDocumentUrl,
  isLegalStatusUnauthorized,
  isLegalAcceptanceRequiredPayload,
} from './legal';

describe('legal web client helpers', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      value: originalFetch,
    });
  });

  it('detects legal acceptance required payloads from protected API responses', () => {
    expect(
      isLegalAcceptanceRequiredPayload({
        code: 'LEGAL_ACCEPTANCE_REQUIRED',
        redirectTo: '/legal/accept',
      }),
    ).toBe(true);
    expect(isLegalAcceptanceRequiredPayload({ code: 'FORBIDDEN' })).toBe(false);
    expect(isLegalAcceptanceRequiredPayload(null)).toBe(false);
  });

  it('maps required legal documents to public read links', () => {
    expect(getLegalDocumentShortLabel('terms_and_conditions')).toBe('Terms and Conditions');
    expect(getLegalDocumentShortLabel('privacy_policy')).toBe('Privacy Policy');
    expect(getLegalDocumentShortLabel('ai_acceptable_use_policy')).toBe(
      'AI & Surveillance Acceptable Use Policy',
    );
    expect(getLegalDocumentUrl('terms_and_conditions')).toBe(
      '/legal/docs?document=terms_and_conditions',
    );
  });

  it('marks legal status 401 responses as unauthorized session recovery errors', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: 'Unauthorized' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    );
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      value: fetchMock,
    });

    await expect(fetchLegalAcceptanceStatus()).rejects.toMatchObject({
      message: 'Request failed with status 401',
      status: 401,
    });

    try {
      await fetchLegalAcceptanceStatus();
      throw new Error('Expected legal status fetch to fail.');
    } catch (error) {
      expect(isLegalStatusUnauthorized(error)).toBe(true);
      expect(isLegalAcceptanceRequiredPayload(error)).toBe(false);
    }
  });
});
