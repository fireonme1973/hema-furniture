// src/hooks/useCartSync.ts — Hemaxxx1
// ARCH-FIX (Hemaxxx1): Cart was localStorage-only.
// Logged-in users lost their cart on different devices.
// Fix: On session start, merge localStorage cart with server-side cart (User.cart[]).
// Strategy: localStorage is the fast path. Server is the source of truth for
// logged-in users. On login we pull server cart and merge (union) with local.
// On add/remove we optimistically update local AND fire a background API call.

import { useEffect, useRef } from 'react';
import { useSession }        from 'next-auth/react';
import { useCartStore }      from '@/store/cartStore';
import { logger }            from '@/lib/logger';
import type { IProduct }     from '@/types';

const SYNC_ENDPOINT = '/api/v1/cart/sync';

/** Merge server cart items into local cart without duplicating existing items. */
function mergeServerCart(
  localItems: ReturnType<typeof useCartStore.getState>['items'],
  serverItems: Array<{ productId: string; quantity: number; selectedColor?: string; product?: unknown }>,
): ReturnType<typeof useCartStore.getState>['items'] {
  const result = [...localItems];
  for (const serverItem of serverItems) {
    const exists = result.some(
      l => l.productId === serverItem.productId && l.selectedColor === serverItem.selectedColor,
    );
    if (!exists && serverItem.product) {
      result.push({
        productId:     serverItem.productId,
        quantity:      serverItem.quantity,
        selectedColor: serverItem.selectedColor,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        product:       serverItem.product as IProduct,
      });
    }
  }
  return result;
}

export function useCartSync() {
  const { data: session, status } = useSession();
  const synced = useRef(false);

  useEffect(() => {
    if (status !== 'authenticated' || synced.current) return;

    const sync = async () => {
      try {
        const res = await fetch(SYNC_ENDPOINT, { method: 'GET', credentials: 'include' });
        if (!res.ok) return;

        const { cart: serverCart } = await res.json() as { cart: Array<{ productId: string; quantity: number; selectedColor?: string; product?: unknown }> };
        if (!Array.isArray(serverCart) || serverCart.length === 0) return;

        const store = useCartStore.getState();
        const merged = mergeServerCart(store.items, serverCart);

        if (merged.length !== store.items.length) {
          // Only update if there are new items to add from server
          useCartStore.setState({ items: merged });
        }

        synced.current = true;
      } catch (err) {
        // Non-fatal — user keeps their local cart
        if (process.env.NODE_ENV === 'development') {
          logger.warn('[CartSync] Server cart sync failed', { error: String(err) });
        }
      }
    };

    void sync();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, session?.user?.email]);

  // On logout, clear synced flag so next login re-syncs
  useEffect(() => {
    if (status === 'unauthenticated') {
      synced.current = false;
    }
  }, [status]);
}
