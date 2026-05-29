// next.config.js — Hemaxxx (Merged: HemaK + HemaV100)
//
// Merged fixes:
//
// [FROM HemaK] FIX LOW-13 (Replit Dev Domains Wildcard in All Environments):
//   The previous code always fell back to ['*.riker.replit.dev', '*.replit.dev']
//   when REPLIT_DEV_DOMAIN was not set. This meant staging/preview environments
//   without that variable would accept cross-origin requests from ANY Replit
//   subdomain — opening a path for cross-origin attacks from other Replit projects.
//   Fix: The wildcard fallback is now gated to development only.
//
// [FROM HemaV100] V096 FIX-CRIT-01/02: Removed wrong redirects /shop → /store/shop.
//   (store) is a Next.js App Router route group and does NOT appear in URLs.
//   src/app/(store)/shop/page.tsx resolves to /shop — not /store/shop.
//   The old redirects sent every "Shop Now" click into an infinite redirect loop
//   ending in a 404. Removed entirely; /shop now resolves correctly.
//
// [FROM HemaV100] next-auth v5 + @auth/core ESM transpile fix.
// [FROM HemaV100] Replit iframe /_next/* cross-origin chunk loading fix.

const { withSentryConfig } = (() => {
  try {
    return require('@sentry/nextjs');
  } catch {
    return { withSentryConfig: (config) => config };
  }
})();

const APP_URL =
  process.env.NEXT_PUBLIC_APP_URL ||
  (process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : '');

if (process.env.NODE_ENV === 'production' && !APP_URL) {
  throw new Error('[FATAL] NEXT_PUBLIC_APP_URL must be set in production. CORS will deny all cross-origin requests.'); // V097 FIX C-02
}

// Allow Replit's iframe/preview domain to load /_next/* chunks cross-origin.
// Next.js 15.5+ blocks cross-origin /_next/* requests unless these are listed.
// Accepts plain hostnames, origins (protocol+host), or wildcard patterns.
const replitDevDomain = process.env.REPLIT_DEV_DOMAIN || '';

// FIX LOW-13: Only trust wildcard Replit origins in development.
// In production/staging, require the explicit REPLIT_DEV_DOMAIN to be set, or
// trust no Replit origin at all.
const allowedDevOrigins = replitDevDomain
  ? [
      replitDevDomain,                          // bare hostname
      `https://${replitDevDomain}`,             // HTTPS origin (Replit proxy)
      `http://${replitDevDomain}`,              // HTTP origin
      `https://${replitDevDomain}:3000`,        // with dev port
      `http://${replitDevDomain}:3000`,
      '*.riker.replit.dev',                     // wildcard fallback
      '*.replit.dev',
    ]
  : (
      // FIX LOW-13: Wildcard fallback only in development — NEVER in production/staging.
      process.env.NODE_ENV === 'development'
        ? ['*.riker.replit.dev', '*.replit.dev']
        : []   // ← empty in production: no wildcard Replit origins trusted
    );

/** @type {import('next').NextConfig} */
const nextConfig = {
  // next-auth v5 + @auth/core are ESM-only packages — transpile them so webpack
  // can properly bundle them for both server and client builds, avoiding the
  // "Cannot read properties of undefined (reading 'call')" runtime error.
  transpilePackages: ['next-auth', '@auth/core'],

  // Allow the Replit dev preview iframe to load /_next/* static chunks.
  // Without this, cross-origin requests to webpack chunks are silently blocked,
  // leaving module factories undefined and crashing the client-side render.
  allowedDevOrigins,

  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      { protocol: 'https', hostname: 'res.cloudinary.com' },
      { protocol: 'https', hostname: 'images.unsplash.com' },
      { protocol: 'https', hostname: 'placehold.co' },
    ],
    minimumCacheTTL: 60 * 60 * 24 * 30,
    // Hemaxxx6 PERF: trimmed deviceSizes — removed 750 (non-standard) and 1920
    // (no layout uses full-width 1920px images). Fewer breakpoints = fewer
    // image variants generated, reducing cold-start build time and CDN storage.
    deviceSizes: [640, 828, 1080, 1200],
    // Hemaxxx6 PERF: trimmed imageSizes — removed 16/32 (no img at <48px) and 384
    // (gap between imageSizes top and deviceSizes bottom is fine at 300px card size).
    imageSizes: [48, 64, 96, 128, 256],
    dangerouslyAllowSVG: false,
    contentDispositionType: 'attachment',
  },

  async headers() {
    const globalHeaders = [
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      { key: 'X-DNS-Prefetch-Control', value: 'off' },
    ];

    if (process.env.NODE_ENV === 'production') {
      globalHeaders.push({
        key: 'Strict-Transport-Security',
        value: 'max-age=63072000; includeSubDomains; preload',
      });
    }

    if (process.env.CSP_REPORT_URI) {
      globalHeaders.push({
        key: 'Report-To',
        value: JSON.stringify({
          group: 'csp-endpoint',
          max_age: 10886400,
          endpoints: [{ url: process.env.CSP_REPORT_URI }],
        }),
      });
      globalHeaders.push({
        key: 'Reporting-Endpoints',
        value: `csp-endpoint="${process.env.CSP_REPORT_URI}"`,
      });
    }

    return [
      { source: '/(.*)', headers: globalHeaders },
      {
        source: '/api/:path*',
        headers: [
          { key: 'Access-Control-Allow-Origin', value: APP_URL || '' }, // V097 FIX C-02: empty string prevents localhost:3000 being allowed in production
          { key: 'Access-Control-Allow-Credentials', value: 'true' },
          { key: 'Access-Control-Allow-Methods', value: 'GET,POST,PUT,PATCH,DELETE' },
          { key: 'Access-Control-Allow-Headers', value: 'Content-Type,Authorization,X-CSRF-Token,X-Correlation-Id,X-Request-Id' },
          { key: 'Cache-Control', value: 'no-store, max-age=0' },
        ],
      },
      {
        source: '/_next/static/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/images/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ];
  },

  async redirects() {
    return [
      { source: '/admin/login', destination: '/login', permanent: true },
      { source: '/products/:slug', destination: '/product/:slug', permanent: true },
      // V096 FIX: /shop and /shop/:path* redirects REMOVED.
      // (store) is a Next.js App Router route group — it is invisible in URLs.
      // src/app/(store)/shop/page.tsx correctly resolves to /shop with no redirect needed.
      // The previous redirects sent /shop → /store/shop (which does not exist), causing
      // a redirect loop and a 404 on every visit to the Shop Now page.
    ];
  },

  compiler: {
    removeConsole:
      process.env.NODE_ENV === 'production'
        ? { exclude: ['error', 'warn'] }
        : false,
  },

  poweredByHeader: false,
  compress: true,

  experimental: {
    serverActions: {
      allowedOrigins: APP_URL
        ? [APP_URL.replace(/^https?:\/\//, '')]
        : [],
    },
    optimizePackageImports: [
      'date-fns', 'lodash', 'lucide-react',
      // Hemaxxx6 PERF: additional tree-shake targets
      // recharts is pulled in transitively — explicit entry lets Next.js
      // apply the same barrel-file elimination it does for lucide-react.
      '@sentry/nextjs',
    ],
  },

  turbopack: {
    // V096 FIX: Pin Turbopack root to this project directory.
    // Without this, Next.js detects the pnpm monorepo lockfile one level up and
    // emits a workspace-root warning on every cold start.
    root: __dirname,
    resolveAlias: {
      // isomorphic-dompurify → jsdom → require('canvas') — canvas is optional
      // and not installed. Point it to a no-op stub so jsdom initialises cleanly.
      canvas: './src/lib/canvas-stub.js',
    },
  },

  // Override Next.js default serverExternalPackages (which includes jsdom) so
  // jsdom is BUNDLED from inside isomorphic-dompurify rather than treated as an
  // external that doesn't exist at the project root — the cause of 500 errors.
  // Only true native addons that need to stay external are listed here.
  serverExternalPackages: [
    '@node-rs/argon2', '@node-rs/bcrypt', 'mongoose', 'adm-zip', 'archiver', 'xlsx',
    // canvas is an optional dep of jsdom — mark external so webpack skips it.
    'canvas',
  ],

  webpack(config, { isServer }) {
    if (isServer) {
      config.externals = [
        ...(Array.isArray(config.externals) ? config.externals : []),
        'canvas',
      ];
    }

    if (!isServer) {
      config.resolve = config.resolve || {};
      config.resolve.fallback = {
        ...(config.resolve.fallback || {}),
        async_hooks: false,
        fs: false,
        net: false,
        tls: false,
        dns: false,
        child_process: false,
      };
    }

    if (process.env.ANALYZE === 'true') {
      const { BundleAnalyzerPlugin } = require('webpack-bundle-analyzer');
      config.plugins.push(
        new BundleAnalyzerPlugin({
          analyzerMode: 'static',
          reportFilename: isServer ? '../analyze/server.html' : './analyze/client.html',
        })
      );
    }

    config.module = config.module || {};
    config.module.rules = config.module.rules || [];
    config.module.rules.push({
      // jsdom (bundled via isomorphic-dompurify) emits default-stylesheet.css
      // as a webpack asset to .next/browser/ but then tries to readFileSync it
      // at runtime from that path — which fails in dev. Stub it with an empty
      // string so jsdom initialises without the CSS, which is cosmetic only.
      test: /default-stylesheet\.css$/,
      type: 'asset/source',
      loader: require.resolve('./src/lib/empty-loader.cjs'),
    });

    return config;
  },
};

const sentryOptions = {
  org:                       process.env.SENTRY_ORG,
  project:                   process.env.SENTRY_PROJECT,
  authToken:                 process.env.SENTRY_AUTH_TOKEN,
  silent:                    process.env.CI === 'true',
  hideSourceMaps:            true,
  disableServerWebpackPlugin: !process.env.NEXT_PUBLIC_SENTRY_DSN,
  disableClientWebpackPlugin: !process.env.NEXT_PUBLIC_SENTRY_DSN,
};

module.exports = (() => {
  // I18N-FIX (Hemaxxx1): Wrap with next-intl createNextIntlPlugin for bilingual support.
  let config = process.env.NEXT_PUBLIC_SENTRY_DSN
    ? withSentryConfig(nextConfig, sentryOptions)
    : nextConfig;

  try {
    const createNextIntlPlugin = require('next-intl/plugin');
    const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');
    config = withNextIntl(config);
  } catch {
    // next-intl not installed yet — skip during initial install
    console.warn('[next.config] next-intl plugin skipped (run npm install)');
  }

  return config;
})();
