// src/i18n/request.ts — Hemaxxx1
// Called by next-intl on every server-side request to resolve locale and messages.

import { getRequestConfig } from 'next-intl/server';
import { routing }           from './routing';

export default getRequestConfig(async ({ requestLocale }) => {
  let locale = await requestLocale;

  // Validate locale — fall back to default if invalid
  if (!locale || !(routing.locales as readonly string[]).includes(locale)) {
    locale = routing.defaultLocale;
  }

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
    timeZone: 'Africa/Cairo',
    // Number formatting for Egyptian currency
    formats: {
      number: {
        currency: {
          style:                 'currency',
          currency:              'EGP',
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        },
      },
      dateTime: {
        short: {
          day:   'numeric',
          month: 'short',
          year:  'numeric',
        },
      },
    },
  };
});
