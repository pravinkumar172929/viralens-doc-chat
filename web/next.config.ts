import type { NextConfig } from 'next';

// The browser only ever talks to this server, which passes /api on to Express. One origin means
// login cookies are first-party and no CORS rules are needed. Read at build time for `next start`.
const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'", // even if something slipped in, it could not send documents elsewhere
  "frame-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

const config: NextConfig = {
  poweredByHeader: false,
  output: 'standalone',
  experimental: { proxyTimeout: 180_000 }, // answers are written and checked before they are sent
  rewrites: async () => [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }],
  headers: async () => [
    {
      source: '/((?!api/).*)',
      headers: [
        { key: 'Content-Security-Policy', value: csp },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
      ],
    },
  ],
};

export default config;
