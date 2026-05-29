// src/hooks/useOrderNotifications.ts — V098
// SWR hook — polls /api/v1/admin/notifications every 30 s.
// Hemaxxx6 PERF: added dedupingInterval (= pollInterval) so rapid tab-switches
// don't fire duplicate requests. Also suppressed revalidateOnFocus — the polling
// already keeps data fresh; focus-revalidation doubles the request rate with no
// user benefit.
import useSWR from 'swr';

export interface OrderNotif {
  _id:         string;
  orderNumber: string;
  customer:    string;
  total:       number;
  status:      string;
  createdAt:   string;
}

export interface StockAlertProduct {
  id:     string;
  nameEn: string;
  nameAr: string;
  stock:  number;
  slug:   string;
  image:  string | null;
}

export interface NotifData {
  pendingCount:  number;
  newTodayCount: number;
  latestOrders:  OrderNotif[];
  stockAlerts: {
    threshold: number;
    count:     number;
    products:  StockAlertProduct[];
  };
  checkedAt: string;
}

const fetcher = (u: string) => fetch(u).then(r => r.json());

export function useOrderNotifications(pollInterval = 30_000) {
  const { data, isLoading, mutate } = useSWR<{ success: boolean; data: NotifData }>(
    '/api/v1/admin/notifications',
    fetcher,
    {
      refreshInterval:  pollInterval,
      // Hemaxxx6 PERF: suppress focus-revalidation — the 30-second poll is enough.
      // Without this, every time the admin switches browser tabs it fires an extra
      // request on top of the polling cycle, doubling backend load during active use.
      revalidateOnFocus: false,
      // Hemaxxx6 PERF: dedupingInterval prevents multiple hook instances (e.g.
      // NotificationBell + DBStatusWidget) from each sending their own request
      // within the same polling window — they share the cached SWR response instead.
      dedupingInterval: pollInterval,
    },
  );

  return {
    data:      data?.data ?? null,
    isLoading,
    refresh:   mutate,
  };
}
