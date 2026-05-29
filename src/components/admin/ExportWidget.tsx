'use client';
// src/components/admin/ExportWidget.tsx
import { useState } from 'react';

type ExportType = 'orders' | 'products';

interface ExportJob {
  type:      ExportType;
  loading:   boolean;
  error:     string | null;
  done:      boolean;
}

const INITIAL: Record<ExportType, ExportJob> = {
  orders:   { type: 'orders',   loading: false, error: null, done: false },
  products: { type: 'products', loading: false, error: null, done: false },
};

export default function ExportWidget({ ar = false }: { ar?: boolean }) {
  const [jobs, setJobs] = useState<Record<ExportType, ExportJob>>(INITIAL);

  const labels = {
    title:         ar ? 'تصدير البيانات (CSV)' : 'Export Data (CSV)',
    orders:        ar ? 'الطلبات'               : 'Orders',
    products:      ar ? 'المنتجات'              : 'Products',
    ordersDesc:    ar ? 'جميع الطلبات مع بيانات العميل والشحن'
                      : 'All orders with customer & shipping details',
    productsDesc:  ar ? 'كتالوج المنتجات مع المخزون والأسعار'
                      : 'Product catalogue with stock & pricing',
    download:      ar ? 'تنزيل CSV'   : 'Download CSV',
    downloading:   ar ? 'جاري التصدير...' : 'Exporting...',
    done:          ar ? 'تم التنزيل ✓' : 'Downloaded ✓',
    error:         ar ? 'فشل التصدير' : 'Export failed',
  };

  async function handleExport(type: ExportType) {
    setJobs((prev) => ({ ...prev, [type]: { ...prev[type], loading: true, error: null, done: false } }));
    try {
      const res = await fetch(`/api/admin/export?type=${type}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const blob = await res.blob();
      const cd   = res.headers.get('Content-Disposition') ?? '';
      const match = cd.match(/filename="([^"]+)"/);
      const filename = match?.[1] ?? `hema-${type}-export.csv`;

      const url = URL.createObjectURL(blob);
      const a   = document.createElement('a');
      a.href     = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setJobs((prev) => ({ ...prev, [type]: { ...prev[type], loading: false, done: true } }));
      setTimeout(() => {
        setJobs((prev) => ({ ...prev, [type]: { ...prev[type], done: false } }));
      }, 3000);
    } catch (err) {
      setJobs((prev) => ({
        ...prev,
        [type]: { ...prev[type], loading: false, error: err instanceof Error ? err.message : 'Unknown error' },
      }));
    }
  }

  const exports: { type: ExportType; icon: string; label: string; desc: string }[] = [
    { type: 'orders',   icon: '🧾', label: labels.orders,   desc: labels.ordersDesc   },
    { type: 'products', icon: '🛋️', label: labels.products, desc: labels.productsDesc },
  ];

  return (
    <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl overflow-hidden">
      {/* Header */}
      <div className="px-6 py-4 border-b border-sand dark:border-sand/20">
        <h3 className="font-serif text-xl text-espresso dark:text-cream">
          {labels.title}
        </h3>
      </div>

      {/* Export cards */}
      <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
        {exports.map(({ type, icon, label, desc }) => {
          const job = jobs[type];
          return (
            <div
              key={type}
              className="flex items-center gap-4 p-4 rounded-xl border border-sand/40 dark:border-sand/10 bg-sand-light/20 dark:bg-white/3 hover:border-gold/40 transition-colors"
            >
              {/* Icon */}
              <div className="w-12 h-12 rounded-xl bg-[#B8935A]/10 flex items-center justify-center text-2xl flex-shrink-0">
                {icon}
              </div>

              {/* Info */}
              <div className="flex-1 min-w-0">
                <div className="font-medium text-espresso dark:text-cream text-sm">{label}</div>
                <div className="text-xs text-gray-400 mt-0.5 leading-snug">{desc}</div>
                {job.error && (
                  <div className="text-xs text-red-500 mt-1">{labels.error}: {job.error}</div>
                )}
              </div>

              {/* Button */}
              <button
                onClick={() => void handleExport(type)}
                disabled={job.loading}
                className={[
                  'flex-shrink-0 text-xs font-semibold px-4 py-2 rounded-lg transition-all',
                  job.done
                    ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                    : job.loading
                    ? 'bg-gold/20 text-gold cursor-wait'
                    : 'bg-gold text-white hover:bg-[#9A7A48] active:scale-95',
                ].join(' ')}
              >
                {job.loading
                  ? <span className="flex items-center gap-1.5">
                      <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin inline-block" />
                      {labels.downloading}
                    </span>
                  : job.done
                  ? labels.done
                  : <span className="flex items-center gap-1.5">
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                      </svg>
                      {labels.download}
                    </span>
                }
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
