// src/components/providers/DirectionProvider.tsx — Hemaxxx1
// I18N-FIX: Central RTL/LTR provider.
// Wraps the app and sets document dir, lang, and Tailwind RTL classes automatically.
// Import useDirection() anywhere to get { locale, dir, isRTL }.
'use client';

import React, { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useLocale } from 'next-intl';
import type { Locale } from '@/i18n/routing';

interface DirectionContextValue {
  locale: Locale;
  dir:    'rtl' | 'ltr';
  isRTL:  boolean;
}

const DirectionContext = createContext<DirectionContextValue>({
  locale: 'ar',
  dir:    'rtl',
  isRTL:  true,
});

const RTL_LOCALES: Locale[] = ['ar'];

export function DirectionProvider({ children }: { children: ReactNode }) {
  const locale = useLocale() as Locale;
  const isRTL  = RTL_LOCALES.includes(locale);
  const dir    = isRTL ? 'rtl' : 'ltr';

  // Sync document attributes for accessibility and CSS
  useEffect(() => {
    document.documentElement.dir  = dir;
    document.documentElement.lang = locale;
    document.documentElement.setAttribute('data-locale', locale);
  }, [dir, locale]);

  return (
    <DirectionContext.Provider value={{ locale, dir, isRTL }}>
      {children}
    </DirectionContext.Provider>
  );
}

/** Returns the current locale, text direction, and isRTL flag. */
export function useDirection(): DirectionContextValue {
  return useContext(DirectionContext);
}

/**
 * Merges Tailwind class names based on direction.
 * Usage: dirClass(isRTL, 'text-right', 'text-left')
 */
export function dirClass(isRTL: boolean, rtlClass: string, ltrClass: string): string {
  return isRTL ? rtlClass : ltrClass;
}
