// src/app/api/v1/orders/events/route.ts
// Server-Sent Events endpoint for real-time order status change notifications.
// Admin-only — requires `read:order:any` permission (admin/manager/support roles).
import { NextRequest } from 'next/server';
import { getAuthSession } from '@/lib/auth';
import notificationEmitter, { AdminNotification } from '@/lib/notificationEmitter';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Roles that can receive live order event streams
const ALLOWED_ROLES = new Set(['admin', 'manager', 'staff', 'support']);

export async function GET(req: NextRequest) {
  // MED-03 FIX (Hemaxxx16): Verify the client is requesting an EventStream (not a CSRF form).
  // Real EventSource consumers always send Accept: text/event-stream.
  // Form-based CSRF attacks cannot set this header — they send Accept: text/html or similar.
  const acceptHeader = req.headers.get('accept') ?? '';
  if (!acceptHeader.includes('text/event-stream')) {
    return new Response('Not Acceptable — this endpoint only serves Server-Sent Events', {
      status: 406,
      headers: { 'Content-Type': 'text/plain' },
    });
  }

  const session = await getAuthSession();
  if (!session?.user) {
    return new Response('Unauthorized', { status: 401 });
  }
  if (!ALLOWED_ROLES.has(session.user.role as string)) {
    return new Response('Forbidden', { status: 403 });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      // Send initial connection confirmation
      controller.enqueue(
        encoder.encode(`event: connected\ndata: ${JSON.stringify({ ts: new Date().toISOString() })}\n\n`)
      );

      // Heartbeat every 25 seconds to keep connection alive through proxies
      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: heartbeat\n\n`));
        } catch {
          clearInterval(heartbeat);
        }
      }, 25_000);

      // Forward notifications from the global emitter to this SSE stream
      const onNotification = (n: AdminNotification) => {
        try {
          controller.enqueue(
            encoder.encode(`event: notification\ndata: ${JSON.stringify(n)}\n\n`)
          );
        } catch {
          notificationEmitter.off('notification', onNotification);
          clearInterval(heartbeat);
        }
      };

      notificationEmitter.on('notification', onNotification);

      // Cleanup when client disconnects
      req.signal.addEventListener('abort', () => {
        notificationEmitter.off('notification', onNotification);
        clearInterval(heartbeat);
        try { controller.close(); } catch { /* already closed */ }
      });
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type':      'text/event-stream',
      'Cache-Control':     'no-cache, no-transform',
      'Connection':        'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
