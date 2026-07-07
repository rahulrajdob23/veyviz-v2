import type { MetadataRoute } from 'next';

import { BRAND_ASSETS, getPwaIcons, getPwaShortcuts } from '@/lib/brand-assets';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND_ASSETS.applicationName,
    short_name: BRAND_ASSETS.name,
    description: BRAND_ASSETS.description,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: BRAND_ASSETS.colors.background,
    theme_color: BRAND_ASSETS.colors.theme,
    categories: ['business', 'productivity', 'utilities'],
    icons: getPwaIcons(),
    shortcuts: getPwaShortcuts(),
  };
}
