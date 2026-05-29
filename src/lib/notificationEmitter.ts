// src/lib/notificationEmitter.ts
// Global singleton EventEmitter that survives Turbopack hot-reload.
// Using globalThis so the same instance is reused across module re-imports.
import { EventEmitter } from 'events';

export interface AdminNotification {
  id:           string;
  type:         'new_order' | 'status_change';
  orderId:      string;
  orderNumber:  string;
  customerName: string;
  total?:       number;
  status?:      string;
  prevStatus?:  string;
  timestamp:    string;
}

declare global {
  // eslint-disable-next-line no-var
  var __hemaNotificationEmitter: EventEmitter | undefined;
}

const emitter: EventEmitter =
  globalThis.__hemaNotificationEmitter ??
  (globalThis.__hemaNotificationEmitter = new EventEmitter());

// Support many concurrent admin browser tabs without Node warning
emitter.setMaxListeners(200);

export function emitNotification(n: Omit<AdminNotification, 'id' | 'timestamp'>): void {
  const notification: AdminNotification = {
    ...n,
    id:        `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
  };
  // fire-and-forget — never throws
  try { emitter.emit('notification', notification); } catch { /* ignore */ }
}

export default emitter;
