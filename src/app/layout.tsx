// src/... — Hemaxxx10: INTL fixes applied
// Hemaxxx10 FIX-1 (CRITICAL): Added NextIntlClientProvider — required for useLocale() to work
//   in Client Components. Without it, useLocale() throws "Missing NextIntlClientProvider" at runtime.
//   Root cause: INTL migration replaced useUIStore().lang with useLocale() in 10 files,
//   but never added the Provider that makes the hook available.
// Hemaxxx10 FIX-2 (HIGH): Replaced hema-lang cookie (deleted by INTL migration) with
//   NEXT_LOCALE cookie (managed by next-intl) and URL-path locale detection.
//   hema-lang is no longer written by the app — reading it always returned the default 'en',
//   breaking Arabic layout on server render.
// V097 FIX D-01: restored real next/font/google imports (was broken stubs — site rendered in system fonts in production).
// SKIP_FONT_LOADING=true bypasses real imports for CI/Docker environments without network access.
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { Toaster } from 'react-hot-toast';
import { Analytics }     from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import Providers from './providers';
import { TrustedTypesProvider } from '@/components/TrustedTypesProvider';
import './globals.css';

// V097 FIX D-01: Real Google Fonts — conditionally loaded based on SKIP_FONT_LOADING env var.
// Set SKIP_FONT_LOADING=true in CI/Docker environments that lack network access to fonts.googleapis.com.
// Font CSS variable names (--font-serif, --font-sans, --font-arabic) are identical in both paths.
import { Cormorant_Garamond, DM_Sans, Tajawal } from 'next/font/google';

const cormorant = process.env.SKIP_FONT_LOADING === 'true'
  ? { variable: '--font-serif', className: 'font-serif' }
  : Cormorant_Garamond({
      subsets: ['latin'],
      weight: ['400', '500', '600'],
      style: ['normal', 'italic'],
      variable: '--font-serif',
      display: 'swap',
    });

const dmSans = process.env.SKIP_FONT_LOADING === 'true'
  ? { variable: '--font-sans', className: 'font-sans' }
  : DM_Sans({
      subsets: ['latin'],
      variable: '--font-sans',
      display: 'swap',
    });

const tajawal = process.env.SKIP_FONT_LOADING === 'true'
  ? { variable: '--font-arabic', className: 'font-arabic' }
  : Tajawal({
      subsets: ['arabic'],
      weight: ['400', '500', '700'],
      variable: '--font-arabic',
      display: 'swap',
    });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? 'https://7hemafurniture.com'),
  title: { default: '7Hema Modern Furniture — 7هيما للأثاث العصري', template: '%s | 7Hema' },
  description: 'Premium modern furniture for Egyptian homes. Shop living room, bedroom, dining, and office collections. Free shipping over EGP 5,000.',
  keywords: ['furniture egypt', 'modern furniture cairo', 'أثاث مصر', 'أثاث عصري', 'هيما للأثاث'],
  openGraph: {
    type: 'website', locale: 'ar_EG', alternateLocale: ['en_US'],
    siteName: '7Hema Modern Furniture',
    images: [{ url: '/og-image.jpg', width: 1200, height: 630 }],
  },
  twitter:  { card: 'summary_large_image', creator: '@7hemafurniture' },
  robots:   { index: true, follow: true },
  // V097 FIX D-02: changed icon to favicon.svg (exists). favicon.ico and apple-touch-icon.png 
  // do not exist in public/ — add them later to unlock iOS home screen shortcuts.
  // og-image.jpg also referenced in openGraph.images — create a 1200x630 brand image for social sharing.
  icons:    { icon: '/favicon.svg' },
  verification: { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION },
};

// ── Viewport — must be exported separately in Next.js 14+ ─────────
export const viewport: Viewport = {
  width:        'device-width',
  initialScale: 1,
  themeColor:   [
    { media: '(prefers-color-scheme: light)', color: '#FAF8F5' },
    { media: '(prefers-color-scheme: dark)',  color: '#0E0904' },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const headerStore = await headers();
  const nonce   = headerStore.get('x-nonce') ?? '';

  // Hemaxxx10 FIX-2 (HIGH): Read locale from next-intl (URL-based) instead of
  // deleted hema-lang cookie. getLocale() reads the NEXT_LOCALE cookie or URL prefix.
  // hema-lang cookie was removed by the INTL migration — reading it always returned 'en'.
  const locale = await getLocale() as 'ar' | 'en';
  const lang   = locale;
  const dir    = lang === 'ar' ? 'rtl' : 'ltr';

  // Hemaxxx10 FIX-1 (CRITICAL): Load translations for NextIntlClientProvider.
  // getMessages() reads the locale-specific messages JSON (messages/ar.json or messages/en.json).
  const messages = await getMessages();

  return (
    <html lang={lang} dir={dir} suppressHydrationWarning>
      <head>
        {nonce && <meta name="csp-nonce" content={nonce} />}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* Hemaxxx6 PERF: preconnect + dns-prefetch for Cloudinary CDN — reduces
            first-image TTFB. preconnect opens the TCP+TLS handshake eagerly so the
            browser doesn't wait when the first <Image> fires its request. */}
        <link rel="preconnect" href="https://res.cloudinary.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://res.cloudinary.com" />
      </head>
      <body className={[cormorant.variable, dmSans.variable, tajawal.variable, 'font-sans antialiased', 'bg-[#FAF8F5] text-[#1A1208]', 'dark:bg-[#0E0904] dark:text-[#F0EBE2]', 'transition-colors duration-300', lang === 'ar' ? 'font-arabic' : ''].filter(Boolean).join(' ')}>
        <TrustedTypesProvider />
        {/* Hemaxxx10 FIX-1 (CRITICAL): NextIntlClientProvider makes useLocale() available
            in all Client Components. locale + messages must be passed from the server. */}
        <NextIntlClientProvider locale={locale} messages={messages}>
          <Providers nonce={nonce} initialLang={lang}>
            {children}
            <Toaster
              position={lang === 'ar' ? 'bottom-left' : 'bottom-right'}
              toastOptions={{
                style: { fontFamily: lang === 'ar' ? 'var(--font-arabic)' : 'var(--font-sans)', fontSize: '14px', borderRadius: '10px' },
                success: { iconTheme: { primary: '#B8935A', secondary: '#fff' } },
                error:   { iconTheme: { primary: '#EF4444', secondary: '#fff' } },
                duration: 2800,
              }}
            />
          </Providers>
        </NextIntlClientProvider>
        {/* V098 FIX HIGH-06: pass CSP nonce to all script-injecting components.
             Vercel Analytics/SpeedInsights do not yet accept a nonce prop directly;
             the nonce is set in the <meta name="csp-nonce"> tag above so inline script
             polyfills can read it. If adding any Next.js <Script> tag in the future,
             add nonce={nonce} to prevent CSP violations in strict-dynamic mode. */}
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
