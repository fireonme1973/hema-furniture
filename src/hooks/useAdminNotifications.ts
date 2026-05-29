// src/hooks/useAdminNotifications.ts
// Connects to the SSE stream and manages an in-memory notification list.
'use client';
import { useEffect, useRef, useState, useCallback } from 'react';
import type { AdminNotification } from '@/lib/notificationEmitter';

export const MAX_NOTIFICATIONS = 50;

export interface NotificationState {
  notifications: AdminNotification[];
  unreadCount:   number;
  connected:     boolean;
  markAllRead:   () => void;
  dismiss:       (id: string) => void;
  clearAll:      () => void;
}

export function useAdminNotifications(): NotificationState {
  const [notifications, setNotifications] = useState<AdminNotification[]>([]);
  const [unreadCount,   setUnreadCount]   = useState(0);
  const [connected,     setConnected]     = useState(false);
  const esRef = useRef<EventSource | null>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const connect = useCallback(() => {
    if (esRef.current) { esRef.current.close(); esRef.current = null; }

    const es = new EventSource('/api/v1/admin/notifications/stream');
    esRef.current = es;

    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data) as { type: string } & Partial<AdminNotification>;
        if (data.type === 'connected') { setConnected(true); return; }

        const n = data as AdminNotification;
        setNotifications(prev => {
          const next = [n, ...prev].slice(0, MAX_NOTIFICATIONS);
          return next;
        });
        setUnreadCount(c => c + 1);
      } catch { /* parse error — ignore */ }
    };

    es.onerror = () => {
      setConnected(false);
      es.close();
      esRef.current = null;
      // Exponential back-off: 3 s first retry, up to 30 s
      if (retryRef.current) clearTimeout(retryRef.current);
      retryRef.current = setTimeout(connect, 5_000);
    };
  }, []);

  useEffect(() => {
    connect();
    return () => {
      esRef.current?.close();
      if (retryRef.current) clearTimeout(retryRef.current);
    };
  }, [connect]);

  const markAllRead = useCallback(() => setUnreadCount(0), []);
  const dismiss     = useCallback((id: string) => {
    setNotifications(prev => prev.filter(n => n.id !== id));
    setUnreadCount(c => Math.max(0, c - 1));
  }, []);
  const clearAll    = useCallback(() => { setNotifications([]); setUnreadCount(0); }, []);

  return { notifications, unreadCount, connected, markAllRead, dismiss, clearAll };
}
