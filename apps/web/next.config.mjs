import createNextIntlPlugin from 'next-intl/plugin';

const isStandalone = process.env.NEXT_BUILD_STANDALONE === 'true';
const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(isStandalone ? { output: 'standalone' } : {}),
  typedRoutes: true,
  experimental: {
    // Next.js 15 devtools segment explorer is crashing this workspace during
    // app-router navigation in `next dev`, which blocks responsive regression tests.
    devtoolSegmentExplorer: false,
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'picsum.photos',
      },
    ],
  },
  eslint: {
    // Build-time linting is flaky in this workspace because eslint-config-next
    // depends on a loader patch path that is not stable in our current runtime.
    // Keep lint available as a separate gate instead of blocking production builds.
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: false,
  },
};

export default withNextIntl(nextConfig);
