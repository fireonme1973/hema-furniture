# HemaV100 — Real-Time Order Tracking

**Version:** 1.0.0
**Date:** 2026-05-21
**Previous:** v0.99.1
**Status:** ✅ Merged

## Summary

Added a complete real-time order tracking system:
- `/track` — public customer page (guest + registered user)
- `/admin/orders/tracking` — live admin dashboard via SSE
- Admin bell: third "Live" tab with browser notifications
- `notificationEmitter` singleton for cross-module event broadcasting
- `useOrderEvents` hook with exponential backoff reconnect
- `orders/events` SSE API endpoint (admin-only)
- `orders/track` API extended to support registered-user orders

## Layout.tsx Note

The new project omitted the `SKIP_FONT_LOADING` guard added in V097.
This guard has been **retained** in the merge — CI/Docker environments
without Google Fonts network access continue to build correctly.

## Files Added
```
src/lib/notificationEmitter.ts
src/app/api/v1/orders/events/route.ts
src/hooks/useOrderEvents.ts
src/app/(store)/track/page.tsx
src/app/admin/orders/tracking/page.tsx
docs/HemaV100_Report.md
```

## Files Modified
```
src/components/admin/NotificationBell.tsx    +130 lines (Live tab + SSE)
src/components/layout/Navbar.tsx             +1 line  (Track Order link)
src/app/admin/layout.tsx                     +1 line  (Live Tracking nav item)
src/app/api/v1/orders/track/route.ts         refactored (registered user support)
package.json                                 0.99.1 → 1.0.0
VERSION                                      0.99.1 → 1.0.0
docs/CHANGELOG.md                            v1.0.0 entry added
docs/ALL_UPDATES.md                          header updated
README.md                                    version badge updated
```
