// src/hooks/useProducts.ts — XXXHema V096
import useSWR, { SWRConfiguration } from 'swr';
import useSWRInfinite from 'swr/infinite';
import type { IProduct, IProductFilters, ProductSortKey, ApiResponse, DashboardStats } from '@/types';
import type { PublicCategory } from '@/app/api/v1/categories/route';

export function useAnalytics(options?: SWRConfiguration) {
  return useSWR<ApiResponse<DashboardStats>>('/api/v1/analytics', fetcher, {
    revalidateOnFocus: false,
    ...options,
  });
}

const fetcher = (url: string) =>
  fetch(url).then(r => { if (!r.ok) throw new Error('Fetch failed'); return r.json(); });

function buildQuery(params: Record<string, unknown>): string {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  });
  return qs.toString() ? `?${qs}` : '';
}

export function useProducts(
  filters?: IProductFilters,
  sort?: ProductSortKey,
  page = 1,
  limit = 12,
  options?: SWRConfiguration
) {
  const query = buildQuery({ ...filters, sort, page, limit });
  return useSWR<ApiResponse<{ products: IProduct[]; pagination: unknown }>>(
    `/api/v1/products${query}`,
    fetcher,
    { revalidateOnFocus: false, ...options }
  );
}

export function useProductsInfinite(filters?: IProductFilters, sort?: ProductSortKey) {
  return useSWRInfinite<ApiResponse<{ products: IProduct[]; pagination: { pages: number } }>>(
    (pageIndex, prev) => {
      if (prev && pageIndex >= (prev.data?.pagination as { pages: number })?.pages) return null;
      return `/api/v1/products${buildQuery({ ...filters, sort, page: pageIndex + 1, limit: 12 })}`;
    },
    fetcher,
    { revalidateFirstPage: false }
  );
}

export function useProduct(idOrSlug?: string, options?: SWRConfiguration) {
  return useSWR<ApiResponse<IProduct>>(
    idOrSlug ? `/api/v1/products/${idOrSlug}` : null,
    fetcher,
    { revalidateOnFocus: false, ...options }
  );
}

export function useFeaturedProducts() {
  return useSWR<ApiResponse<{ products: IProduct[] }>>(
    '/api/v1/products?featured=true&limit=8',
    fetcher,
    { revalidateOnFocus: false, dedupingInterval: 60000 }
  );
}

export function useProductSearch(query: string, enabled = true) {
  return useSWR<ApiResponse<{ products: IProduct[] }>>(
    enabled && query.length >= 2 ? `/api/v1/products?q=${encodeURIComponent(query)}&limit=8` : null,
    fetcher,
    { revalidateOnFocus: false, dedupingInterval: 1000 }
  );
}

// ── Categories ────────────────────────────────────────────────────
// Fetches the merged list of builtin + admin-managed categories from
// GET /api/v1/categories. Falls back to an empty array on error so
// the shop page can render with the static PRODUCT_CATEGORIES constant
// as a fallback (handled in ShopPage).
export interface CategoriesApiResponse {
  success:  boolean;
  data?:    { categories: PublicCategory[] };
  error?:   string;
}

export function useCategories(
  options?: { includeCount?: boolean; activeOnly?: boolean } & SWRConfiguration
) {
  const { includeCount = false, activeOnly = true, ...swrOpts } = options ?? {};
  const qs = new URLSearchParams({
    ...(includeCount ? { includeCount: 'true' } : {}),
    ...(activeOnly   ? {}                        : { activeOnly: 'false' }),
  }).toString();
  const url = `/api/v1/categories${qs ? `?${qs}` : ''}`;

  return useSWR<CategoriesApiResponse>(url, fetcher, {
    revalidateOnFocus:    false,
    dedupingInterval:     300_000, // 5 min — matches server cache TTL
    revalidateOnReconnect: true,
    ...swrOpts,
  });
}
