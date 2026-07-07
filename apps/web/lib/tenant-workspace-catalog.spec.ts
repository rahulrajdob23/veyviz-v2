import { parseTenantWorkspaceCatalog, resolveTenantWorkspaceName } from '@veyviz/shared';

describe('tenant workspace catalog', () => {
  it('parses tenant display and site names by realm', () => {
    const catalog = parseTenantWorkspaceCatalog(
      JSON.stringify({
        'veyviz-prod': {
          displayName: 'Veyviz Production',
          siteName: 'Veyviz Production Site',
        },
        'veyviz-prod-b': {
          displayName: 'Veyviz Production B',
          siteName: 'Veyviz Production B Site',
        },
      }),
    );

    expect(catalog['veyviz-prod-b']).toEqual({
      displayName: 'Veyviz Production B',
      siteName: 'Veyviz Production B Site',
    });
  });

  it('falls back to the provided legacy name for missing or invalid tenants', () => {
    expect(resolveTenantWorkspaceName('veyviz-prod-b', '{', 'Veyviz Mall')).toBe('Veyviz Mall');
    expect(
      resolveTenantWorkspaceName(
        'missing',
        JSON.stringify({
          'veyviz-prod-b': { displayName: 'Veyviz Production B' },
        }),
        'Veyviz Mall',
      ),
    ).toBe('Veyviz Mall');
  });

  it('rejects unsafe realm keys and empty display names', () => {
    expect(
      parseTenantWorkspaceCatalog(
        JSON.stringify({
          '../master': { displayName: 'Unsafe' },
          safe: { displayName: '   ' },
          'veyviz-prod-b': { displayName: 'Veyviz Production B' },
        }),
      ),
    ).toEqual({
      'veyviz-prod-b': { displayName: 'Veyviz Production B' },
    });
  });
});
