'use client';
// src/hooks/useOrderEvents.ts
// SSE hook for real-time order status change notifications.
import { useEffect, useRef, useCallback, useState } from 'react';
import type { AdminNotification } from '@/lib/notificationEmitter';

export type ConnectionState = 'connecting' | 'connected' | 'disconnected' | 'error';

export interface UseOrderEventsOptions {
  onNotification?: (n: AdminNotification) => void;
  maxHistory?: number;
}

export function useOrderEvents({ onNotification, maxHistory = 50 }: UseOrderEventsOptions = {}) {
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [notifications,   setNotifications]   = useState<AdminNotification[]>([]);
  const esRef      = useRef<EventSource | null>(null);
  const retryRef   = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCount = useRef(0);
  const mounted    = useRef(true);

  const connect = useCallback(() => {
    if (!mounted.current) return;
    setConnectionState('connecting');

    const es = new EventSource('/api/v1/orders/events');
    esRef.current = es;

    es.addEventListener('connected', () => {
      if (!mounted.current) return;
      setConnectionState('connected');
      retryCount.current = 0;
    });

    es.addEventListener('notification', (e: MessageEvent) => {
      if (!mounted.current) return;
      try {
        const n: AdminNotification = JSON.parse(e.data);
        setNotifications(prev => [n, ...prev].slice(0, maxHistory));
        onNotification?.(n);
      } catch { /* ignore parse errors */ }
    });

    es.onerror = () => {
      es.close();
      if (!mounted.current) return;
      setConnectionState('error');

      // Exponential backoff: 2s, 4s, 8s … cap at 30s
      const delay = Math.min(2000 * 2 ** retryCount.current, 30_000);
      retryCount.current += 1;
      retryRef.current = setTimeout(connect, delay);
    };
  }, [onNotification, maxHistory]);

  useEffect(() => {
    mounted.current = true;
    connect();
    return () => {
      mounted.current = false;
      esRef.current?.close();
      if (retryRef.current) clearTimeout(retryRef.current);
    };
  }, [connect]);

  const clearNotifications = useCallback(() => setNotifications([]), []);

  return { connectionState, notifications, clearNotifications };
}
