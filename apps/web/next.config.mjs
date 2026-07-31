import createNextIntlPlugin from 'next-intl/plugin';

const isStandalone = process.env.NEXT_BUILD_STANDALONE === 'true';
const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(isStandalone ? { output: 'standalone' } : {}),
  typedRoutes: true,
  // `next/dist/server/next.js` statically references its dev pipeline, so the
  // standalone file trace drags the whole build toolchain into the runtime image
  // (~55 MB: swc, esbuild, typescript, webpack, terser). Production `server.js`
  // runs with dev:false and never loads any of it.
  // Next applies these globs to the server trace via the `next-server` key match
  // in `next/dist/build/collect-build-traces.js`.
  outputFileTracingExcludes: {
    '*': [
      '**/node_modules/@swc/**',
      '**/node_modules/esbuild/**',
      '**/node_modules/@esbuild/**',
      '**/node_modules/typescript/**',
      '**/node_modules/webpack/**',
      '**/node_modules/terser/**',
      '**/node_modules/uglify-js/**',
      '**/node_modules/babel-plugin-react-compiler/**',
    ],
  },
  experimental: {
    // Next.js 15 devtools segment explorer is crashing this workspace during
    // app-router navigation in `next dev`, which blocks responsive regression tests.
    devtoolSegmentExplorer: false,
    // No `optimizePackageImports` here, and both halves of that were measured
    // against next 15.5.14 rather than assumed. lucide-react, date-fns and
    // recharts are already in Next's own default list, so naming them is a no-op.
    // '@veyviz/shared' was tried and reverted: it silently bails on the package's
    // CommonJS `__exportStar` barrel, producing identical chunk hashes. The 500 kB
    // of Node crypto/Buffer shims on 14 of the 26 screens comes from that barrel
    // re-exporting domain/delivery-outbox, and has to be fixed in libs/shared.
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
  async redirects() {
    return [
      {
        source: '/:locale/setup/redis-publishers',
        destination: '/:locale/settings/redis-publishers',
        permanent: false,
      },
      {
        source: '/:locale/setup/service-clients',
        destination: '/:locale/settings/service-clients',
        permanent: false,
      },
      {
        source: '/:locale/setup/service-clients/:clientId',
        destination: '/:locale/settings/service-clients/:clientId',
        permanent: false,
      },
    ];
  },
};

export default withNextIntl(nextConfig);
