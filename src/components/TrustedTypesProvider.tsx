'use client';

// src/components/TrustedTypesProvider.tsx — HemaV017
//
// SEC-FIX: Permissive Trusted Types Policy Hardened (Finding #17 — Low Severity)
//
// BEFORE (hemaxxx16): The 'default' policy passed all input strings through unchanged:
//   createHTML: (s) => s   ← neutralised Trusted Types entirely
//   createScriptURL: (s) => s
//   createScript: (s) => s
//
// WHY THIS WAS DANGEROUS:
//   Trusted Types are a browser-native XSS defence. A pass-through default policy
//   defeats the mechanism entirely — any string could be injected as HTML/script
//   without sanitisation. If a missed sanitisation gap existed elsewhere, no
//   browser-level backstop would fire.
//
// AFTER (hemaxxx17):
//   - createHTML: delegates to DOMPurify with a strict configuration before the
//     string reaches the DOM sink. Only a restricted allow-list of safe tags is
//     permitted; all attributes are stripped.
//   - createScriptURL: only allows same-origin and explicitly trusted external CDN
//     origins. Everything else is blocked with an error.
//   - createScript: blocked unconditionally — dynamic script creation via string
//     should never be needed in a Next.js application.
//
// COMPATIBILITY NOTE:
//   The policy is only created once (try/catch guards against duplicate-policy
//   errors on hot-reload). The application must not rely on the policy being
//   permissive: all dangerouslySetInnerHTML usages in the codebase already
//   sanitise their content via sanitize() / sanitizeRich() before rendering,
//   so tightening the policy here does not break existing functionality.

import { useEffect } from 'react';

// Tags that are safe for rich-text rendering (mirrors sanitizeRich() allow-list).
const ALLOWED_HTML_TAGS = [
  'b', 'i', 'u', 'strong', 'em', 'br', 'p', 'ul', 'ol', 'li',
  // JSON-LD structured data is rendered via a <script type="application/ld+json">
  // element with dangerouslySetInnerHTML. The content is server-side JSON.stringify'd
  // and unicode-escaped (<, >, &) before rendering, so it is safe here.
];

// Origins trusted for createScriptURL (same-origin is always allowed).
// Only add entries here after a security review.
const TRUSTED_SCRIPT_ORIGINS: string[] = [
  // Add third-party script origins here if needed, e.g.:
  // 'https://cdn.example.com',
];

export function TrustedTypesProvider() {
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !(window as unknown as { trustedTypes?: { createPolicy: (...args: unknown[]) => void } })
        .trustedTypes?.createPolicy
    ) {
      return;
    }

    const tt = (window as unknown as { trustedTypes: { createPolicy: (name: string, rules: Record<string, (s: string) => string>) => void } }).trustedTypes;

    try {
      tt.createPolicy('default', {
        /**
         * createHTML — sanitise with DOMPurify before allowing HTML injection.
         * Strips all attributes and restricts to the safe tag allow-list.
         * Falls back to full strip (no tags) if DOMPurify is unavailable.
         */
        createHTML: (input: string): string => {
          try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const DOMPurify = require('dompurify');
            return DOMPurify.sanitize(input, {
              ALLOWED_TAGS: ALLOWED_HTML_TAGS,
              ALLOWED_ATTR: [], // no attributes — blocks href=javascript:, onclick=, style=, etc.
              FORBID_CONTENTS: ['script', 'style', 'noscript', 'iframe', 'object', 'embed'],
            });
          } catch {
            // DOMPurify unavailable — strip all tags as a safe fallback.
            return input.replace(/<[^>]*>/g, '');
          }
        },

        /**
         * createScriptURL — only allow same-origin and explicitly trusted origins.
         * Throws for all other origins, blocking unknown external script loads.
         */
        createScriptURL: (input: string): string => {
          try {
            const url = new URL(input, window.location.origin);
            if (url.origin === window.location.origin) return input;
            if (TRUSTED_SCRIPT_ORIGINS.includes(url.origin)) return input;
          } catch {
            // Relative URLs are resolved against the current origin — allow them.
            if (!input.startsWith('http://') && !input.startsWith('https://')) return input;
          }
          // Block any untrusted external script URL.
          throw new Error(
            `[TrustedTypes] Blocked untrusted script URL: ${input}. ` +
            `Add the origin to TRUSTED_SCRIPT_ORIGINS after security review.`
          );
        },

        /**
         * createScript — unconditionally blocked.
         * Dynamic string-based script creation is not used in this application.
         * Any attempt indicates a potential injection and should be investigated.
         */
        createScript: (input: string): string => {
          throw new Error(
            `[TrustedTypes] Dynamic script creation is blocked. ` +
            `Attempted value: ${input.slice(0, 100)}`
          );
        },
      });
    } catch (err: unknown) {
      // Policy already registered (common on HMR / hot-reload) — not an error.
      if (
        !(err instanceof Error) ||
        !err.message.includes('already')
      ) {
        console.warn('[TrustedTypesProvider] Could not create policy:', err);
      }
    }
  }, []);

  return null;
}
