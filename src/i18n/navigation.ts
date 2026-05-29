// src/i18n/navigation.ts — Hemaxxx1
// Typed navigation helpers that are locale-aware.
// Import Link, useRouter, usePathname, redirect from here (not from next/navigation).

import { createNavigation } from 'next-intl/navigation';
import { routing }          from './routing';

export const { Link, useRouter, usePathname, redirect } = createNavigation(routing);
