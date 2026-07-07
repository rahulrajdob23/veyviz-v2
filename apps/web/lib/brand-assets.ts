type BrandAsset = {
  src: string;
  sizes?: string;
  type?: string;
  purpose?: 'any' | 'maskable' | 'monochrome';
  width?: number;
  height?: number;
};

type PwaShortcut = {
  name: string;
  short_name: string;
  url: string;
  icon: BrandAsset;
};

type BrandAssets = {
  version: string;
  name: string;
  applicationName: string;
  description: string;
  colors: {
    theme: string;
    background: string;
  };
  favicons: {
    ico: BrandAsset;
    png: BrandAsset[];
    appleTouchIcon: BrandAsset;
  };
  logos: {
    horizontal: {
      onLight: BrandAsset;
      onDark: BrandAsset;
    };
    icon: {
      onLight: BrandAsset;
      onDark: BrandAsset;
    };
    report: BrandAsset;
  };
  pwa: {
    icons: BrandAsset[];
    shortcuts: PwaShortcut[];
  };
  keycloak: {
    loginLogo: BrandAsset;
  };
};

export type BrandSurface = 'light' | 'dark';

export const BRAND_ASSETS: BrandAssets = {
  version: '20260507b',
  name: 'Veyviz',
  applicationName: 'Veyviz Hub',
  description: 'Enterprise monitoring and control workspace for Veyviz Hub.',
  colors: {
    theme: '#0f62fe',
    background: '#f6f8fb',
  },
  favicons: {
    ico: {
      src: '/favicon.ico',
      sizes: 'any',
    },
    png: [
      {
        src: '/favicon-32x32.png',
        sizes: '32x32',
        type: 'image/png',
      },
      {
        src: '/favicon-48x48.png',
        sizes: '48x48',
        type: 'image/png',
      },
      {
        src: '/favicon-64x64.png',
        sizes: '64x64',
        type: 'image/png',
      },
      {
        src: '/favicon-192x192.png',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        src: '/favicon-512x512.png',
        sizes: '512x512',
        type: 'image/png',
      },
    ],
    appleTouchIcon: {
      src: '/apple-touch-icon.png',
      sizes: '180x180',
      type: 'image/png',
    },
  },
  logos: {
    horizontal: {
      onLight: {
        src: '/veyviz-logo-horizontal-dark.png',
        width: 192,
        height: 56,
      },
      onDark: {
        src: '/veyviz-logo-horizontal-light.png',
        width: 192,
        height: 56,
      },
    },
    icon: {
      onLight: {
        src: '/veyviz-icon-light.png',
        width: 512,
        height: 512,
      },
      onDark: {
        src: '/veyviz-icon-dark.png',
        width: 512,
        height: 512,
      },
    },
    report: {
      src: '/veyviz_logo.png',
      width: 512,
      height: 512,
    },
  },
  pwa: {
    icons: [
      {
        src: '/veyviz-icon-light-192.png',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        src: '/veyviz-icon-light-512.png',
        sizes: '512x512',
        type: 'image/png',
      },
      {
        src: '/veyviz-icon-light-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    shortcuts: [
      {
        name: 'Dashboard',
        short_name: 'Dashboard',
        url: '/',
        icon: {
          src: '/veyviz-icon-light-192.png',
          sizes: '192x192',
          type: 'image/png',
        },
      },
      {
        name: 'Alerts',
        short_name: 'Alerts',
        url: '/alerts',
        icon: {
          src: '/veyviz-icon-light-192.png',
          sizes: '192x192',
          type: 'image/png',
        },
      },
      {
        name: 'Live Feed',
        short_name: 'Live',
        url: '/live',
        icon: {
          src: '/veyviz-icon-light-192.png',
          sizes: '192x192',
          type: 'image/png',
        },
      },
    ],
  },
  keycloak: {
    loginLogo: {
      src: '/veyviz-logo-horizontal-light.png',
    },
  },
};
export const BRAND_ASSET_VERSION = BRAND_ASSETS.version;

export function brandAssetUrl(asset: string | Pick<BrandAsset, 'src'>) {
  const src = typeof asset === 'string' ? asset : asset.src;
  const separator = src.includes('?') ? '&' : '?';
  return `${src}${separator}v=${BRAND_ASSET_VERSION}`;
}

export function getBrandSurfaceAssets(surface: BrandSurface) {
  const key = surface === 'dark' ? 'onDark' : 'onLight';
  return {
    horizontalLogo: BRAND_ASSETS.logos.horizontal[key],
    icon: BRAND_ASSETS.logos.icon[key],
  };
}

export function withVersionedSrc<T extends BrandAsset>(asset: T): T {
  return {
    ...asset,
    src: brandAssetUrl(asset),
  };
}

export function getMetadataIcons() {
  const toMetadataIcon = (asset: BrandAsset) => ({
    url: brandAssetUrl(asset),
    sizes: asset.sizes,
    type: asset.type,
  });

  return {
    icon: [BRAND_ASSETS.favicons.ico, ...BRAND_ASSETS.favicons.png].map(toMetadataIcon),
    apple: [toMetadataIcon(BRAND_ASSETS.favicons.appleTouchIcon)],
    shortcut: [brandAssetUrl(BRAND_ASSETS.favicons.ico)],
  };
}

export function getPwaIcons() {
  return BRAND_ASSETS.pwa.icons.map(withVersionedSrc);
}

export function getPwaShortcuts() {
  return BRAND_ASSETS.pwa.shortcuts.map((shortcut) => ({
    name: shortcut.name,
    short_name: shortcut.short_name,
    url: shortcut.url,
    icons: [withVersionedSrc(shortcut.icon)],
  }));
}

export function getServiceWorkerBrandPrecacheUrls() {
  const rawAssets = [
    '/manifest.webmanifest',
    BRAND_ASSETS.favicons.ico.src,
    ...BRAND_ASSETS.favicons.png.map((icon) => icon.src),
    BRAND_ASSETS.favicons.appleTouchIcon.src,
    ...BRAND_ASSETS.pwa.icons.map((icon) => icon.src),
    ...BRAND_ASSETS.pwa.shortcuts.map((shortcut) => shortcut.icon.src),
    BRAND_ASSETS.logos.horizontal.onLight.src,
    BRAND_ASSETS.logos.horizontal.onDark.src,
    BRAND_ASSETS.logos.icon.onLight.src,
    BRAND_ASSETS.logos.icon.onDark.src,
    BRAND_ASSETS.logos.report.src,
  ];

  return Array.from(new Set(rawAssets)).map((src) =>
    src === '/manifest.webmanifest' ? src : brandAssetUrl(src),
  );
}
