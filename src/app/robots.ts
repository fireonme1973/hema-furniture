// V097: public/robots.txt was deleted — this file is the sole source of truth.
// Rationale: static public/robots.txt overrides this in some Next.js builds,
// accidentally allowing search engines to index admin/checkout pages.
// src/... — V045
import { MetadataRoute } from 'next';

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'https://hemafurniture.com';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin/', '/checkout', '/account', '/orders'],
      },
    ],
    sitemap: `${BASE_URL}/sitemap.xml`,
    host:    BASE_URL,
  };
}
