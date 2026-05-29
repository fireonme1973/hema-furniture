// src/hooks/useAdminStatus.ts — XXXHema V096
// SWR hook for the admin status endpoint (DB connection + collection counts).
import useSWR from 'swr';

export interface DBStatus {
  connection: {
    state:  number;
    label:  string;
    color:  'green' | 'yellow' | 'red';
    dbName: string;
    dbHost: string;
    pingMs: number | null;
  };
  collections: {
    products:   number;
    orders:     number;
    users:      number;
    reviews:    number;
    coupons:    number;
    auditLogs:  number;
    categories: number;
  };
  checkedAt: string;
  totalMs:   number;
}

const fetcher = (u: string) => fetch(u).then(r => r.json());

export function useAdminStatus(refreshInterval = 30_000) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; data: DBStatus }>(
    '/api/v1/admin/status',
    fetcher,
    {
      refreshInterval,
      revalidateOnFocus: false,
      // Hemaxxx6 PERF: prevents multiple admin widgets from each hitting the
      // status endpoint independently within the same polling window.
      dedupingInterval: refreshInterval,
    },
  );

  return {
    status:    data?.data ?? null,
    isLoading,
    isError:   !!error,
    refresh:   mutate,
  };
}
