import createNextIntlPlugin from 'next-intl/plugin';

const isStandalone = process.env.NEXT_BUILD_STANDALONE === 'true';
const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(isStandalone ? { output: 'standalone' } : {}),
  typedRoutes: true,
  // Keep middleware's configured origin: Next otherwise rewrites loopback
  // redirects from 127.0.0.1 to localhost and drops host-only session cookies.
  skipMiddlewareUrlNormalize: true,
  // `next/dist/server/next.js` statically references its dev pipeline, so the
  // standalone file trace drags the whole build toolchain into the runtime image
  // (~55 MB: swc, esbuild, typescript, webpack, terser). Production `server.js`
  // runs with dev:false and never loads any of it.
  // Next applies these globs to the server trace via the `next-server` key match
  // in `next/dist/build/collect-build-traces.js`.
  outputFileTracingExcludes: {
    '*': [
      // Only the SWC compiler and its native binaries. `@swc/helpers` must stay:
      // Next's own runtime requires it from `shared/lib/constants.js`, so a blanket
      // `@swc/**` exclude produces an image that dies on the first line of
      // `server.js` with `Cannot find module '@swc/helpers/_/_interop_require_default'`.
      '**/node_modules/@swc/core/**',
      '**/node_modules/@swc/core-*/**',
      '**/node_modules/esbuild/**',
      '**/node_modules/@esbuild/**',
      '**/node_modules/typescript/**',
      '**/node_modules/webpack/**',
      '**/node_modules/terser/**',
      '**/node_modules/uglify-js/**',
      '**/node_modules/babel-plugin-react-compiler/**',
      // `sharp` (image optimisation for next/image) ships one prebuilt libvips per
      // libc. The runtime image is Alpine, so it loads the musl build and the glibc
      // one is 16 MB of never-executed native code. Both were being traced because
      // sharp picks its binding at runtime. Keep the musl pair; drop the glibc pair.
      '**/node_modules/@img/sharp-libvips-linux-x64/**',
      '**/node_modules/@img/sharp-linux-x64/**',
    ],
  },
  experimental: {
    // Middleware rejects >20 MiB for every Web API upload. Keep one bounded MiB
    // of overflow so Next does not truncate a valid body before that check.
    middlewareClientMaxBodySize: '21mb',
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
  async headers() {
    return [{
      source: '/_next/static/chunks/report-model-inference.:hash.js',
      headers: [
        { key: 'Content-Security-Policy', value: "default-src 'none'; script-src 'self' blob: 'wasm-unsafe-eval'; connect-src 'none'; worker-src 'none'; child-src 'none'; object-src 'none'" },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
      ],
    }];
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
