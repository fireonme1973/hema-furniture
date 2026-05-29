// src/... — HemaV094: Server Component with RSC data + Suspense
// REPLIT FIX: Next.js 15 — searchParams is now a Promise; must be awaited.
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { listProducts } from '@/services/product.service';
import ShopPage from '@/components/shop/ShopPage';
import { ProductCardSkeleton } from '@/components/ui/Skeleton';

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'https://hemafurniture.com';

export const metadata: Metadata = {
  title:       'Shop All Furniture | 7Hema Modern Furniture',
  description: 'Browse our full collection of premium modern furniture for Egyptian homes.',
  keywords:    ['furniture shop egypt', 'buy furniture online cairo', 'أثاث للبيع مصر'],
  alternates: {
    canonical: `${BASE_URL}/shop`,
    languages: { en: `${BASE_URL}/shop`, ar: `${BASE_URL}/shop`, 'x-default': `${BASE_URL}/shop` },
  },
  openGraph: {
    title:       'Shop All Furniture | 7Hema Modern Furniture',
    description: 'Premium modern furniture for Egyptian homes.',
    images:      [{ url: '/og-shop.jpg', width: 1200, height: 630 }],
  },
};

// ISR: revalidate every 30 minutes; cache tags enable on-demand invalidation
export const revalidate = 1800;

type SearchParams = {
  category?: string; sort?: string; page?: string;
  brand?: string; badge?: string;
  minPrice?: string; maxPrice?: string;
};

interface PageProps {
  searchParams: Promise<SearchParams>;
}

function ShopSkeleton() {
  return (
    <div className="min-h-screen bg-[#FAF8F5] dark:bg-[#0E0904] px-4 py-8">
      <div className="max-w-7xl mx-auto">
        <div className="h-10 bg-gray-200 dark:bg-gray-800 rounded-lg animate-pulse w-1/4 mb-8" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {Array.from({ length: 12 }).map((_, i) => <ProductCardSkeleton key={i} />)}
        </div>
      </div>
    </div>
  );
}

// RSC: fetch initial data server-side (no client waterfall)
async function ShopWithData({ searchParams }: PageProps) {
  const params = await searchParams;
  const initialData = await listProducts({
    category: params.category,
    sort:     params.sort,
    brand:    params.brand,
    badge:    params.badge,
    minPrice: params.minPrice ? parseFloat(params.minPrice) : undefined,
    maxPrice: params.maxPrice ? parseFloat(params.maxPrice) : undefined,
    page:     params.page     ? parseInt(params.page)       : 1,
    limit:    24,
  });

  // Serialize Mongoose documents to plain JSON — ObjectId and Date are not
  // valid Client Component props in Next.js 15 RSC (they have toJSON methods).
  const serialized = JSON.parse(JSON.stringify(initialData));
  return <ShopPage initialData={serialized} searchParams={params} />;
}

export default function Page({ searchParams }: PageProps) {
  return (
    <Suspense fallback={<ShopSkeleton />}>
      <ShopWithData searchParams={searchParams} />
    </Suspense>
  );
}
