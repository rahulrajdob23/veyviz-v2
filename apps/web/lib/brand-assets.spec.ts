import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

import {
  BRAND_ASSETS,
  BRAND_ASSET_VERSION,
  brandAssetUrl,
  getBrandSurfaceAssets,
} from './brand-assets';

const repoRoot = path.resolve(__dirname, '../../..');

function readRepoFile(relativePath: string) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function readRepoAsset(relativePath: string) {
  const assetPath = path.join(repoRoot, relativePath);
  expect(fs.existsSync(assetPath)).toBe(true);
  return fs.readFileSync(assetPath);
}

function sha256(content: Buffer) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

describe('Veyviz brand asset mapping', () => {
  it('keeps one central brand contract for all web-rendered surfaces', () => {
    expect(BRAND_ASSET_VERSION).toBe(BRAND_ASSETS.version);
    expect(BRAND_ASSETS.name).toBe('Veyviz');
    expect(BRAND_ASSETS.applicationName).toBe('Veyviz Hub');
    expect(getBrandSurfaceAssets('light').horizontalLogo.src).toBe(
      BRAND_ASSETS.logos.horizontal.onLight.src,
    );
    expect(getBrandSurfaceAssets('dark').horizontalLogo.src).toBe(
      BRAND_ASSETS.logos.horizontal.onDark.src,
    );
    expect(brandAssetUrl('/favicon.ico')).toBe(`/favicon.ico?v=${BRAND_ASSET_VERSION}`);

    [
      'apps/web/app/[locale]/layout.tsx',
      'apps/web/app/manifest.ts',
      'apps/web/app/sw.js/route.ts',
      'apps/web/components/layout/sidebar.tsx',
      'apps/web/components/legal/legal-public-documents.tsx',
      'apps/web/components/reports/ReportTemplate.tsx',
    ].forEach((relativePath) => {
      expect(readRepoFile(relativePath)).toContain('@/lib/brand-assets');
    });

    expect(fs.existsSync(path.join(repoRoot, 'apps/web/public/sw.js'))).toBe(false);
  });

  it('uses visible-on-surface logo variants through the central contract', () => {
    expect(BRAND_ASSETS.logos.horizontal.onLight.src).toBe('/veyviz-logo-horizontal-dark.png');
    expect(BRAND_ASSETS.logos.horizontal.onDark.src).toBe('/veyviz-logo-horizontal-light.png');
    expect(BRAND_ASSETS.logos.icon.onLight.src).toBe('/veyviz-icon-light.png');
    expect(BRAND_ASSETS.logos.icon.onDark.src).toBe('/veyviz-icon-dark.png');

    const sidebar = readRepoFile('apps/web/components/layout/sidebar.tsx');
    const legalDocs = readRepoFile('apps/web/components/legal/legal-public-documents.tsx');

    expect(sidebar).toContain("getBrandSurfaceAssets(isDarkMode ? 'dark' : 'light')");
    expect(sidebar).not.toContain('/emblem.png');
    expect(sidebar).not.toContain('/emblem white.png');
    expect(legalDocs).toContain("getBrandSurfaceAssets('light')");
    expect(legalDocs).toContain("getBrandSurfaceAssets('dark')");
  });

  it('publishes the same icon family for browser tab, Apple touch, and installable app metadata', () => {
    const navyIcon32 = sha256(readRepoAsset('apps/web/public/veyviz-icon-light-32.png'));
    const whiteIcon32 = sha256(readRepoAsset('apps/web/public/veyviz-icon-dark-32.png'));

    expect(sha256(readRepoAsset('apps/web/public/favicon-32x32.png'))).toBe(navyIcon32);
    expect(sha256(readRepoAsset('apps/web/public/favicon-32x32.png'))).not.toBe(whiteIcon32);
    expect(fs.existsSync(path.join(repoRoot, 'apps/web/app/favicon.ico'))).toBe(false);

    expect(BRAND_ASSETS.pwa.icons.map((icon) => icon.src)).toEqual([
      '/veyviz-icon-light-192.png',
      '/veyviz-icon-light-512.png',
      '/veyviz-icon-light-512.png',
    ]);
    expect(BRAND_ASSETS.pwa.shortcuts.every((shortcut) => shortcut.icon.src)).toBe(true);
    expect(sha256(readRepoAsset('apps/web/public/pwa-192x192.png'))).toBe(
      sha256(readRepoAsset('apps/web/public/veyviz-icon-light-192.png')),
    );
    expect(sha256(readRepoAsset('apps/web/public/pwa-512x512.png'))).toBe(
      sha256(readRepoAsset('apps/web/public/veyviz-icon-light-512.png')),
    );
    expect(sha256(readRepoAsset('apps/web/public/pwa-maskable-512x512.png'))).toBe(
      sha256(readRepoAsset('apps/web/public/veyviz-icon-light-512.png')),
    );
  });

  it('keeps Keycloak login branding pointed at the shared app brand assets', () => {
    const keycloakTheme = readRepoFile('keycloak/themes/veyviz/login/theme.properties');
    const loginTemplate = readRepoFile('keycloak/themes/veyviz/login/login.ftl');
    const registerTemplate = readRepoFile('keycloak/themes/veyviz/login/register.ftl');

    expect(keycloakTheme).toContain(
      `vvBrandLogo=${BRAND_ASSETS.keycloak.loginLogo.src}`,
    );
    expect(keycloakTheme).toContain(`vvBrandLogoVersion=${BRAND_ASSET_VERSION}`);
    expect(keycloakTheme).toContain(`vvFavicon=${BRAND_ASSETS.favicons.ico.src}`);
    expect(keycloakTheme).toContain(`vvFaviconVersion=${BRAND_ASSET_VERSION}`);
    expect(loginTemplate).toContain('brandLogo?starts_with("/")');
    expect(registerTemplate).toContain('brandLogo?starts_with("/")');
  });
});
