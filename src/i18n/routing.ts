// src/i18n/routing.ts — Hemaxxx1
// I18N-FIX: Full next-intl bilingual routing configuration.
// Supports /ar/* and /en/* paths with Arabic as default locale.

import { defineRouting } from 'next-intl/routing';

export type Locale = 'ar' | 'en';

export const routing = defineRouting({
  locales:       ['ar', 'en'] as const,
  defaultLocale: 'ar',  // Arabic-first (Egyptian market)
  localePrefix:  'always',
  pathnames: {
    '/':             '/',
    '/products':     '/products',
    '/cart':         '/cart',
    '/checkout':     '/checkout',
    '/account':      '/account',
    '/about':        '/about',
    '/contact':      '/contact',
    '/orders/[id]':  '/orders/[id]',
  },
});

export const locales    = routing.locales;
export const defaultLocale = routing.defaultLocale;
