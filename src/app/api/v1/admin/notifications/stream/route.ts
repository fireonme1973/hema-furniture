// src/app/api/v1/admin/notifications/stream/route.ts
// Server-Sent Events endpoint for real-time admin notifications.
// Uses Node.js EventEmitter singleton — no WebSocket needed.
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest } from 'next/server';
import { requireAnyPermission } from '@/lib/authz';
import emitter, { type AdminNotification } from '@/lib/notificationEmitter';

const HEARTBEAT_MS = 25_000; // 25 s — keeps proxies from closing idle connections

export async function GET(req: NextRequest) {
  // Only admins / managers / support may subscribe
  const auth = await requireAnyPermission(req, [
    'read:analytics', 'read:order:any', 'write:order',
  ]);
  if (!auth.ok) {
    return new Response('Unauthorized', { status: 401 });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      const enqueue = (data: string) => {
        try { controller.enqueue(encoder.encode(data)); } catch { /* closed */ }
      };

      // Initial handshake
      enqueue(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);

      // Forward every notification to this client
      const onNotification = (n: AdminNotification) => {
        enqueue(`data: ${JSON.stringify(n)}\n\n`);
      };
      emitter.on('notification', onNotification);

      // Heartbeat — prevents proxy / load-balancer 60-s idle-close
      const hb = setInterval(() => enqueue(': heartbeat\n\n'), HEARTBEAT_MS);

      // Cleanup when the client closes the tab / navigates away
      req.signal.addEventListener('abort', () => {
        clearInterval(hb);
        emitter.off('notification', onNotification);
        try { controller.close(); } catch { /* already closed */ }
      });
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type':  'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection':    'keep-alive',
      'X-Accel-Buffering': 'no', // disable nginx buffering
    },
  });
}
