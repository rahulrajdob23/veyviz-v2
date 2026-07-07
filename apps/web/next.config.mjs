import path from 'node:path';
import { fileURLToPath } from 'node:url';
import createNextIntlPlugin from 'next-intl/plugin';

const isStandalone = process.env.NEXT_BUILD_STANDALONE === 'true';
const withNextIntl = createNextIntlPlugin('./i18n/request.ts');
const appDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(appDir, '../..');

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(isStandalone ? { output: 'standalone' } : {}),
  typedRoutes: true,
  transpilePackages: ['@veyviz/shared'],
  experimental: {
    // Next.js 15 devtools segment explorer is crashing this workspace during
    // app-router navigation in `next dev`, which blocks responsive regression tests.
    devtoolSegmentExplorer: false,
  },
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      '@veyviz/shared$': path.resolve(repoRoot, 'libs/shared/src/index.ts'),
    };
    return config;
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
