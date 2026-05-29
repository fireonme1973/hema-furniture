'use client';
// src/components/admin/StockAlertsWidget.tsx
import { useEffect, useState, useCallback } from 'react';

interface LowStockProduct {
  id:       string;
  nameEn:   string;
  nameAr:   string;
  slug:     string;
  stock:    number;
  image:    string | null;
  category: string | undefined;
}

interface AlertData {
  threshold:  number;
  updatedAt:  string;
  products:   LowStockProduct[];
  total:      number;
}

const POLL_INTERVAL = 60_000; // refresh every 60 s

export default function StockAlertsWidget({ ar = false }: { ar?: boolean }) {
  const [data,          setData]          = useState<AlertData | null>(null);
  const [loading,       setLoading]       = useState(true);
  const [saving,        setSaving]        = useState(false);
  const [editThreshold, setEditThreshold] = useState<string>('');
  const [editMode,      setEditMode]      = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);

  const labels = {
    title:      ar ? 'تنبيهات المخزون المنخفض' : 'Low Stock Alerts',
    threshold:  ar ? 'حد التنبيه (قطعة)' : 'Alert Threshold (units)',
    noAlerts:   ar ? 'جميع المنتجات لديها مخزون كافٍ ✓' : 'All products have sufficient stock ✓',
    outOfStock: ar ? 'نفد المخزون' : 'Out of stock',
    units:      ar ? 'قطعة' : 'units',
    save:       ar ? 'حفظ' : 'Save',
    cancel:     ar ? 'إلغاء' : 'Cancel',
    edit:       ar ? 'تعديل الحد' : 'Edit Threshold',
    refresh:    ar ? 'تحديث' : 'Refresh',
    updated:    ar ? 'آخر تحديث' : 'Last updated',
  };

  const fetchAlerts = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/stock-alerts');
      if (res.ok) {
        const json = await res.json() as { success: boolean; data: AlertData };
        if (json.success) {
          setData(json.data);
          setEditThreshold(String(json.data.threshold));
          setLastRefreshed(new Date());
        }
      }
    } catch { /* silent */ }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void fetchAlerts();
    const interval = setInterval(() => { void fetchAlerts(); }, POLL_INTERVAL);
    return () => clearInterval(interval);
  }, [fetchAlerts]);

  async function handleSaveThreshold() {
    const val = parseInt(editThreshold, 10);
    if (isNaN(val) || val < 0) return;
    setSaving(true);
    try {
      const res = await fetch('/api/admin/stock-alerts', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ threshold: val }),
      });
      if (res.ok) {
        setEditMode(false);
        await fetchAlerts();
      }
    } catch { /* silent */ }
    finally { setSaving(false); }
  }

  function stockColor(stock: number) {
    if (stock === 0) return 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400';
    if (stock <= 2)  return 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400';
    return 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400';
  }

  function stockIcon(stock: number) {
    if (stock === 0) return '🔴';
    if (stock <= 2)  return '🟠';
    return '🟡';
  }

  const alertCount = data?.total ?? 0;

  return (
    <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl overflow-hidden">
      {/* Header */}
      <div className="px-6 py-4 border-b border-sand dark:border-sand/20 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h3 className="font-serif text-xl text-espresso dark:text-cream">
            {labels.title}
          </h3>
          {alertCount > 0 && (
            <span className="inline-flex items-center justify-center min-w-[24px] h-6 px-2 rounded-full text-xs font-bold bg-red-500 text-white">
              {alertCount}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => { setLoading(true); void fetchAlerts(); }}
            className="text-xs text-gray-400 hover:text-gold transition-colors px-2 py-1 rounded hover:bg-sand/20"
            title={labels.refresh}
          >
            ↻ {labels.refresh}
          </button>
        </div>
      </div>

      {/* Threshold control */}
      <div className="px-6 py-3 border-b border-sand/30 dark:border-sand/10 flex items-center gap-3 bg-sand-light/30 dark:bg-white/3">
        <span className="text-xs text-gray-500 dark:text-gray-400 flex-shrink-0">
          {labels.threshold}:
        </span>
        {editMode ? (
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={0}
              max={10000}
              value={editThreshold}
              onChange={(e) => setEditThreshold(e.target.value)}
              className="w-20 text-sm border border-sand dark:border-sand/30 rounded px-2 py-1 bg-white dark:bg-[#120d07] text-espresso dark:text-cream focus:outline-none focus:ring-2 focus:ring-gold/40"
              autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveThreshold(); if (e.key === 'Escape') setEditMode(false); }}
            />
            <button
              onClick={() => void handleSaveThreshold()}
              disabled={saving}
              className="text-xs bg-gold text-white px-3 py-1 rounded hover:bg-gold/80 transition-colors disabled:opacity-50"
            >
              {saving ? '...' : labels.save}
            </button>
            <button
              onClick={() => { setEditMode(false); setEditThreshold(String(data?.threshold ?? 5)); }}
              className="text-xs text-gray-400 hover:text-gray-600 px-2 py-1 rounded"
            >
              {labels.cancel}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-espresso dark:text-cream">
              {data?.threshold ?? '—'} {labels.units}
            </span>
            <button
              onClick={() => setEditMode(true)}
              className="text-xs text-gold hover:underline"
            >
              {labels.edit}
            </button>
          </div>
        )}
      </div>

      {/* Product list */}
      <div className="divide-y divide-sand/30 dark:divide-sand/10 max-h-80 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-10">
            <div className="w-6 h-6 border-2 border-gold border-t-transparent rounded-full animate-spin" />
          </div>
        ) : alertCount === 0 ? (
          <div className="py-10 text-center">
            <div className="text-3xl mb-3">✅</div>
            <p className="text-sm text-gray-400">{labels.noAlerts}</p>
          </div>
        ) : (
          data!.products.map((product) => (
            <div
              key={product.id}
              className="flex items-center gap-4 px-6 py-3.5 hover:bg-sand-light/30 dark:hover:bg-white/3 transition-colors"
            >
              <div className="text-xl flex-shrink-0">{stockIcon(product.stock)}</div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-espresso dark:text-cream truncate">
                  {ar ? product.nameAr : product.nameEn}
                </div>
                {product.category && (
                  <div className="text-xs text-gray-400 mt-0.5 capitalize">{product.category}</div>
                )}
              </div>
              <div className="flex-shrink-0">
                <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full ${stockColor(product.stock)}`}>
                  {product.stock === 0
                    ? labels.outOfStock
                    : `${product.stock} ${labels.units}`}
                </span>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Footer */}
      {lastRefreshed && (
        <div className="px-6 py-2.5 border-t border-sand/20 dark:border-sand/10 text-[11px] text-gray-400">
          {labels.updated}: {lastRefreshed.toLocaleTimeString()}
        </div>
      )}
    </div>
  );
}
