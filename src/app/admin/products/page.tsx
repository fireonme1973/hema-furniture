'use client';
// src/... — HemaV094: added server-side pagination
// V013 FIX: previously called useProducts({}, 'newest', 1, 50) with a hardcoded
// limit of 50 and no pagination UI. Any product beyond the 50th was invisible
// to admins. Orders and Users pages already had pagination (added in V010/V011);
// Products was the only admin page still missing it.
// Fix: added page state + Prev/Next controls mirroring admin/orders/page.tsx.
import { useState, useRef, useCallback } from 'react';
import { apiFetch } from '@/lib/fetchWithCsrf';
import { useProducts } from '@/hooks/useProducts';
import { useLocale } from 'next-intl';
import toast from 'react-hot-toast';
import type { IProduct } from '@/types';

const CATEGORIES = ['living','bedroom','dining','office','outdoor'] as const;
const BADGES     = ['New','Sale','Best Seller','Limited'] as const;
// V013: products per page — matches the default used by useProducts hook
const PAGE_SIZE  = 12;

// Helper: extract plain string from category (handles both "living" and { main: "living" })
function getCategoryMain(cat: unknown): string {
  if (!cat) return 'living';
  if (typeof cat === 'string') return cat;
  if (typeof cat === 'object' && cat !== null && 'main' in cat) return (cat as { main: string }).main;
  return 'living';
}

const EMPTY_FORM = {
  nameEn: '', nameAr: '', descEn: '', descAr: '',
  price: '', oldPrice: '', category: 'living', badge: '',
  stock: '100', material: '', materialAr: '', warrantyYears: '1',
  isActive: true, isFeatured: false,
};

export default function AdminProducts() {
  // INTL-MIGRATED: locale from next-intl replaces UIStore.lang
  const locale = useLocale();
  const lang   = locale;
  const ar = lang === 'ar';

  // V013 FIX: page state — was hardcoded to page=1, limit=50 with no controls
  const [page, setPage] = useState(1);
  const { data, mutate } = useProducts({}, 'newest', page, PAGE_SIZE);
  const products   = data?.data?.products ?? [];
  const pagination = data?.data?.pagination as { pages?: number; total?: number } | undefined;
  const totalPages = pagination?.pages ?? 1;
  const total      = pagination?.total ?? 0;

  const [showForm, setShowForm]         = useState(false);
  const [editing, setEditing]           = useState<IProduct | null>(null);
  const [uploading, setUploading]       = useState(false);
  const [preview, setPreview]           = useState<string[]>([]);
  const [uploadedUrls, setUploadedUrls] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  // ─── Bulk stock edit ───────────────────────────────────────────────────────
  const [bulkMode,    setBulkMode]    = useState(false);
  const [bulkSaving,  setBulkSaving]  = useState(false);
  const [exporting,   setExporting]   = useState(false);
  // Map of productId → edited stock value (only contains changed rows)
  const [stockEdits,  setStockEdits]  = useState<Record<string, number>>({});

  const dirtyCount = Object.keys(stockEdits).length;

  const handleExport = async () => {
    setExporting(true);
    try {
      const res = await apiFetch('/api/admin/export-products', { method: 'GET' });
      if (!res.ok) {
        const json = await res.json() as { error?: string };
        toast.error(json.error ?? (ar ? 'فشل التصدير' : 'Export failed'));
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hema-products-${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(ar ? 'تم تصدير المنتجات بنجاح ✓' : 'Products exported successfully ✓');
    } catch {
      toast.error(ar ? 'حدث خطأ أثناء التصدير' : 'Export error');
    } finally {
      setExporting(false);
    }
  };

  const enterBulkMode = useCallback(() => {
    setStockEdits({});
    setShowForm(false);
    setBulkMode(true);
  }, []);

  const exitBulkMode = useCallback(() => {
    setBulkMode(false);
    setStockEdits({});
  }, []);

  const handleStockEdit = useCallback((id: string, currentStock: number, raw: string) => {
    const val = parseInt(raw, 10);
    if (isNaN(val) || val < 0) return;
    // Only track rows that actually changed
    if (val === currentStock) {
      setStockEdits((prev) => { const next = { ...prev }; delete next[id]; return next; });
    } else {
      setStockEdits((prev) => ({ ...prev, [id]: val }));
    }
  }, []);

  const handleBulkSave = useCallback(async () => {
    if (dirtyCount === 0) return;
    setBulkSaving(true);
    try {
      const updates = Object.entries(stockEdits).map(([id, stock]) => ({ id, stock }));
      const res  = await apiFetch('/api/admin/bulk-stock', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ updates }),
      });
      const json = await res.json() as { success: boolean; data?: { modified: number }; error?: string };
      if (!json.success) throw new Error(json.error ?? 'Failed');
      toast.success(
        ar
          ? `تم تحديث ${json.data?.modified ?? dirtyCount} منتج بنجاح ✓`
          : `Updated ${json.data?.modified ?? dirtyCount} product${dirtyCount > 1 ? 's' : ''} ✓`,
      );
      setStockEdits({});
      mutate();
    } catch (e: unknown) {
      toast.error((e as Error).message ?? 'Bulk save failed');
    } finally {
      setBulkSaving(false);
    }
  }, [stockEdits, dirtyCount, ar, mutate]);

  const [form, setForm] = useState({ ...EMPTY_FORM });

  const resetForm = () => {
    setForm({ ...EMPTY_FORM });
    setPreview([]); setUploadedUrls([]); setEditing(null);
  };

  const openEdit = (p: IProduct) => {
    setEditing(p);
    setForm({
      nameEn:        p.nameEn,
      nameAr:        p.nameAr,
      descEn:        p.descEn ?? '',
      descAr:        p.descAr ?? '',
      price:         String(p.price),
      oldPrice:      p.oldPrice ? String(p.oldPrice) : '',
      // FIX: p.category is { main: "living" } — extract the string
      category:      getCategoryMain(p.category),
      badge:         p.badge ?? '',
      stock:         String(p.stock),
      material:      p.material ?? '',
      materialAr:    p.materialAr ?? '',
      warrantyYears: String(p.warrantyYears ?? 1),
      isActive:      p.isActive,
      isFeatured:    p.isFeatured,
    });
    setPreview(p.images ?? []);
    setUploadedUrls(p.images ?? []);
    setShowForm(true);
  };

  // Upload images to Cloudinary via /api/v1/upload then store URLs
  const handleFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    // Show local previews immediately so the user sees feedback
    const localPreviews = Array.from(files).map(f => URL.createObjectURL(f));
    setPreview(prev => [...prev, ...localPreviews]);
    try {
      const fd = new FormData();
      Array.from(files).forEach(f => fd.append('files', f));
      const res  = await apiFetch('/api/v1/upload', { method: 'POST', body: fd });
      const json = await res.json();
      // Surface the exact server-side error (e.g. "Cloudinary not configured")
      if (!res.ok || !json.success) {
        throw new Error(json.error ?? `Upload failed (HTTP ${res.status})`);
      }
      const urls: string[] = json.data.urls;
      // Replace local blob previews with real Cloudinary URLs
      setPreview(prev => [...prev.filter(u => !u.startsWith('blob:')), ...urls]);
      setUploadedUrls(prev => [...prev, ...urls]);
      toast.success(`${urls.length} image${urls.length > 1 ? 's' : ''} uploaded ✓`);
    } catch (e: unknown) {
      // Remove the blob previews we added on failure
      setPreview(prev => prev.filter(u => !u.startsWith('blob:')));
      const msg = (e as Error).message ?? 'Upload failed';
      toast.error(msg, { duration: 6000 });
      if (process.env.NODE_ENV !== 'production') console.error('[Upload error]', msg);
    } finally {
      setUploading(false);
      // Reset file input so the same file can be re-selected after an error
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleSubmit = async () => {
    if (!form.nameEn.trim()) { toast.error('Product name (EN) is required'); return; }
    if (!form.nameAr.trim()) { toast.error('Product name (AR) is required'); return; }
    if (!form.price)         { toast.error('Price is required'); return; }

    const images = uploadedUrls.length
      ? uploadedUrls
      : ['https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=800&q=80'];

    const body = {
      nameEn:        form.nameEn.trim(),
      nameAr:        form.nameAr.trim(),
      descEn:        form.descEn.trim(),
      descAr:        form.descAr.trim(),
      price:         parseFloat(form.price),
      oldPrice:      form.oldPrice ? parseFloat(form.oldPrice) : undefined,
      // FIX: send flat string — API transforms to { main } before saving to MongoDB
      category:      form.category,
      badge:         form.badge || undefined,
      stock:         parseInt(form.stock) || 0,
      warrantyYears: parseInt(form.warrantyYears) || 1,
      material:      form.material || undefined,
      materialAr:    form.materialAr || undefined,
      isActive:      form.isActive,
      isFeatured:    form.isFeatured,
      images,
    };

    try {
      const url    = editing ? `/api/v1/products/${editing._id}` : '/api/v1/products';
      const method = editing ? 'PUT' : 'POST';
      const res    = await apiFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await res.json();
      if (!d.success) throw new Error(d.error);
      toast.success(editing ? 'Product updated ✓' : 'Product created ✓');
      setShowForm(false); resetForm(); mutate();
    } catch (e: unknown) {
      toast.error((e as Error).message ?? 'Failed');
    }
  };

  const handleDelete = async (p: IProduct) => {
    if (!confirm(`Delete "${p.nameEn}"?`)) return;
    const res = await apiFetch(`/api/v1/products/${p._id}`, { method: 'DELETE' });
    if ((await res.json()).success) { toast.success('Product deactivated'); mutate(); }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <h1 className="text-4xl font-serif text-espresso dark:text-cream">
          {ar ? 'المنتجات' : 'Products'}
        </h1>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Bulk stock edit toggle */}
          {!bulkMode ? (
            <button
              onClick={enterBulkMode}
              className="px-4 py-2 border border-sand-dark bg-white dark:bg-transparent text-espresso dark:text-cream rounded-lg text-sm font-medium hover:bg-sand-light dark:hover:bg-white/5 transition-colors flex items-center gap-2"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
              </svg>
              {ar ? 'تعديل المخزون جماعياً' : 'Bulk Edit Stock'}
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                onClick={exitBulkMode}
                className="px-4 py-2 border border-sand-dark rounded-lg text-sm font-medium hover:bg-sand-light dark:hover:bg-white/5 transition-colors"
              >
                {ar ? '✕ إلغاء' : '✕ Cancel'}
              </button>
              <button
                onClick={() => void handleBulkSave()}
                disabled={dirtyCount === 0 || bulkSaving}
                className={[
                  'px-5 py-2 rounded-lg text-sm font-semibold transition-all flex items-center gap-2',
                  dirtyCount === 0
                    ? 'bg-gold/30 text-gold cursor-not-allowed'
                    : 'bg-gold text-white hover:bg-[#9A7A48] active:scale-95',
                ].join(' ')}
              >
                {bulkSaving
                  ? <><span className="w-3.5 h-3.5 border-2 border-white/50 border-t-white rounded-full animate-spin inline-block" />{ar ? 'جاري الحفظ...' : 'Saving...'}</>
                  : dirtyCount > 0
                  ? (ar ? `💾 حفظ ${dirtyCount} تغيير` : `💾 Save ${dirtyCount} change${dirtyCount > 1 ? 's' : ''}`)
                  : (ar ? '💾 حفظ الكل' : '💾 Save All')
                }
              </button>
            </div>
          )}

          {/* Export products button — hidden in bulk mode */}
          {!bulkMode && (
            <button
              onClick={() => void handleExport()}
              disabled={exporting}
              className="px-4 py-2 border border-[#5A8A5A] text-[#5A8A5A] hover:bg-[#5A8A5A] hover:text-white rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {exporting
                ? <><span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />{ar ? 'جاري التصدير...' : 'Exporting...'}</>
                : <>📤 {ar ? 'تصدير Excel' : 'Export Excel'}</>
              }
            </button>
          )}

          {/* Import products button — hidden in bulk mode */}
          {!bulkMode && (
            <a
              href="/admin/products/import"
              className="px-4 py-2 border border-[#B8935A] text-[#B8935A] hover:bg-[#B8935A] hover:text-white rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5"
            >
              📥 {ar ? 'استيراد CSV/Excel' : 'Import CSV/Excel'}
            </a>
          )}

          {/* Add product button — hidden in bulk mode */}
          {!bulkMode && (
            <button
              onClick={() => { resetForm(); setShowForm(!showForm); }}
              className="px-4 py-2 bg-gold text-white rounded-lg text-sm font-medium hover:bg-gold-light transition-colors"
            >
              {showForm ? (ar ? '✕ إغلاق' : '✕ Close') : (ar ? '+ إضافة منتج' : '+ Add Product')}
            </button>
          )}
        </div>
      </div>

      {/* Bulk mode banner */}
      {bulkMode && (
        <div className="mb-4 px-4 py-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700/40 rounded-xl flex items-center gap-3 text-sm text-amber-800 dark:text-amber-300">
          <span className="text-xl">✏️</span>
          <div>
            <span className="font-semibold">{ar ? 'وضع التعديل الجماعي للمخزون' : 'Bulk Stock Edit Mode'}</span>
            <span className="ml-2 text-amber-600 dark:text-amber-400">
              {ar
                ? '— عدّل أرقام المخزون مباشرة في الجدول، ثم اضغط "حفظ" لتطبيق جميع التغييرات دفعة واحدة.'
                : '— Edit stock numbers directly in the table, then press Save to apply all changes at once.'}
            </span>
          </div>
          {dirtyCount > 0 && (
            <span className="mr-auto flex-shrink-0 font-bold text-amber-700 dark:text-amber-300">
              {ar ? `${dirtyCount} تغيير معلق` : `${dirtyCount} pending change${dirtyCount > 1 ? 's' : ''}`}
            </span>
          )}
        </div>
      )}

      {/* Add / Edit Form */}
      {showForm && (
        <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl p-6 mb-6">
          <h3 className="font-serif text-2xl text-espresso dark:text-cream mb-5">
            {editing ? (ar ? 'تعديل المنتج' : 'Edit Product') : (ar ? 'إضافة منتج جديد' : 'New Product')}
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
            {[
              { id: 'nameEn', label: 'Name (EN)', ph: 'Oslo Sofa' },
              { id: 'nameAr', label: 'الاسم (AR)', ph: 'أريكة أوسلو' },
            ].map(f => (
              <div key={f.id}>
                <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">{f.label}</label>
                <input
                  type="text"
                  value={form[f.id as keyof typeof form] as string}
                  onChange={e => setForm(p => ({ ...p, [f.id]: e.target.value }))}
                  placeholder={f.ph}
                  className="w-full rounded-lg border border-sand-dark px-3 py-2.5 text-sm"
                />
              </div>
            ))}

            <div>
              <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">Price (EGP) *</label>
              <input type="number" value={form.price} onChange={e => setForm(p => ({ ...p, price: e.target.value }))} placeholder="0" className="w-full rounded-lg border border-sand-dark px-3 py-2.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">Old Price (EGP)</label>
              <input type="number" value={form.oldPrice} onChange={e => setForm(p => ({ ...p, oldPrice: e.target.value }))} placeholder="0 (optional)" className="w-full rounded-lg border border-sand-dark px-3 py-2.5 text-sm" />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">Category</label>
              <select value={form.category} onChange={e => setForm(p => ({ ...p, category: e.target.value }))} className="w-full rounded-lg border border-sand-dark px-3 py-2.5 text-sm">
                {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">Badge</label>
              <select value={form.badge} onChange={e => setForm(p => ({ ...p, badge: e.target.value }))} className="w-full rounded-lg border border-sand-dark px-3 py-2.5 text-sm">
                <option value="">None</option>
                {BADGES.map(b => <option key={b} value={b}>{b}</option>)}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">Stock</label>
              <input type="number" value={form.stock} onChange={e => setForm(p => ({ ...p, stock: e.target.value }))} className="w-full rounded-lg border border-sand-dark px-3 py-2.5 text-sm" />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
            <div>
              <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">Description (EN)</label>
              <textarea value={form.descEn} onChange={e => setForm(p => ({ ...p, descEn: e.target.value }))} rows={3} className="w-full rounded-lg border border-sand-dark px-3 py-2.5 text-sm resize-none" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">الوصف (AR)</label>
              <textarea value={form.descAr} onChange={e => setForm(p => ({ ...p, descAr: e.target.value }))} rows={3} dir="rtl" className="w-full rounded-lg border border-sand-dark px-3 py-2.5 text-sm resize-none" />
            </div>
          </div>

          {/* Image Upload */}
          <div className="mb-4">
            <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">
              Product Images
              {uploadedUrls.length > 0 && (
                <span className="ml-2 text-green-600 normal-case font-normal">
                  ✓ {uploadedUrls.length} image{uploadedUrls.length > 1 ? 's' : ''} ready
                </span>
              )}
            </label>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif"
              multiple
              className="hidden"
              onChange={e => handleFiles(e.target.files)}
            />
            <button
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className="flex items-center gap-2 px-4 py-2.5 border-2 border-dashed border-sand-dark rounded-lg text-sm text-gray-500 hover:border-gold hover:text-gold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {uploading
                ? <><span className="animate-spin">⟳</span> Uploading...</>
                : '📸 Click to upload images (max 10MB each)'}
            </button>

            {preview.length > 0 && (
              <div className="flex gap-2 mt-3 flex-wrap">
                {preview.map((url, i) => (
                  <div key={i} className="relative w-20 h-20 rounded-lg overflow-hidden border border-sand group">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt="" className="w-full h-full object-cover" />
                    {url.startsWith('blob:') && (
                      <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                        <span className="text-white text-xs">⟳</span>
                      </div>
                    )}
                    {!url.startsWith('blob:') && (
                      <button
                        onClick={() => {
                          setPreview(p => p.filter((_, j) => j !== i));
                          setUploadedUrls(p => p.filter((_, j) => j !== i));
                        }}
                        className="absolute inset-0 bg-black/50 text-white text-xl hidden group-hover:flex items-center justify-center"
                      >✕</button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-4 mb-5">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={form.isActive} onChange={e => setForm(p => ({ ...p, isActive: e.target.checked }))} className="w-4 h-4 accent-gold" />
              <span className="text-sm">Active</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={form.isFeatured} onChange={e => setForm(p => ({ ...p, isFeatured: e.target.checked }))} className="w-4 h-4 accent-gold" />
              <span className="text-sm">Featured</span>
            </label>
          </div>

          <div className="flex gap-3">
            <button onClick={handleSubmit} className="px-6 py-2.5 bg-gold text-white rounded-lg text-sm font-medium hover:bg-gold-light transition-colors">
              {editing ? (ar ? 'حفظ التغييرات' : 'Save Changes') : (ar ? 'إضافة المنتج' : 'Add Product')}
            </button>
            <button onClick={() => { setShowForm(false); resetForm(); }} className="px-6 py-2.5 border border-sand-dark rounded-lg text-sm hover:bg-sand-light transition-colors">
              {ar ? 'إلغاء' : 'Cancel'}
            </button>
          </div>
        </div>
      )}

      {/* Products Table */}
      <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-sand-light/50 dark:bg-white/5">
                {['Image','Product','Category','Price',
                  bulkMode ? (ar ? 'المخزون (قابل للتعديل)' : 'Stock (editable)') : 'Stock',
                  'Status',
                  bulkMode ? '' : '',
                ].map((h, i) => (
                  <th key={i} className={`text-left px-4 py-3 text-xs font-semibold uppercase tracking-wide whitespace-nowrap ${bulkMode && i === 4 ? 'text-amber-600 dark:text-amber-400' : 'text-gray-500'}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {products.map(p => {
                const isDirty    = p._id in stockEdits;
                const editedVal  = isDirty ? stockEdits[p._id] : p.stock;

                return (
                <tr
                  key={p._id}
                  className={[
                    'border-t border-sand/50 transition-colors',
                    bulkMode && isDirty
                      ? 'bg-amber-50/60 dark:bg-amber-900/10'
                      : 'hover:bg-sand-light/20 dark:hover:bg-white/5',
                  ].join(' ')}
                >
                  <td className="px-4 py-3">
                    <div className="w-12 h-12 rounded-lg overflow-hidden bg-sand-light flex-shrink-0">
                      {p.images?.[0] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={p.images[0]} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-xl">📦</div>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-sm text-espresso dark:text-cream">{p.nameEn}</div>
                    <div className="text-xs text-gray-400">{p.nameAr}</div>
                  </td>
                  <td className="px-4 py-3">
                    {/* FIX: category is { main } object — display only the string */}
                    <span className="px-2 py-0.5 bg-gold/10 text-gold rounded-full text-xs font-semibold">
                      {getCategoryMain(p.category)}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-semibold text-gold text-sm">EGP {p.price.toLocaleString()}</td>

                  {/* Stock cell — editable in bulk mode */}
                  <td className="px-4 py-3">
                    {bulkMode ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          defaultValue={p.stock}
                          onChange={(e) => handleStockEdit(p._id, p.stock, e.target.value)}
                          className={[
                            'w-24 text-sm rounded-lg border px-2.5 py-1.5 focus:outline-none focus:ring-2 transition-all',
                            isDirty
                              ? 'border-amber-400 bg-amber-50 dark:bg-amber-900/20 focus:ring-amber-300 font-semibold text-amber-800 dark:text-amber-300'
                              : 'border-sand-dark dark:border-sand/30 bg-white dark:bg-[#120d07] focus:ring-gold/40',
                          ].join(' ')}
                        />
                        {isDirty && (
                          <span className="text-xs text-amber-600 dark:text-amber-400 whitespace-nowrap">
                            {ar ? `← كان ${p.stock}` : `was ${p.stock}`}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className={`text-sm font-medium ${
                        p.stock === 0
                          ? 'text-red-600 dark:text-red-400'
                          : p.stock <= 5
                          ? 'text-orange-500 dark:text-orange-400'
                          : 'text-gray-600 dark:text-gray-300'
                      }`}>
                        {p.stock === 0 ? '🔴 0' : p.stock <= 5 ? `🟠 ${p.stock}` : p.stock}
                      </span>
                    )}
                    {/* Hidden — keeps TS happy for editedVal reference */}
                    {typeof editedVal === 'number' && null}
                  </td>

                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${p.isActive ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                      {p.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {!bulkMode && (
                      <div className="flex gap-2">
                        <button onClick={() => openEdit(p)} className="px-3 py-1 bg-sand-light border border-sand-dark rounded text-xs font-medium hover:bg-sand transition-colors">
                          {ar ? 'تعديل' : 'Edit'}
                        </button>
                        <button onClick={() => handleDelete(p)} className="px-3 py-1 bg-red-50 border border-red-200 text-red-600 rounded text-xs font-medium hover:bg-red-100 transition-colors">
                          {ar ? 'حذف' : 'Delete'}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
                );
              })}
              {products.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-gray-400 text-sm">
                    {ar ? 'لا توجد منتجات بعد' : 'No products yet'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* V013 FIX: Pagination controls — mirrors admin/orders/page.tsx pattern */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-sand/50">
          <span className="text-sm text-gray-400">
            {total > 0 ? `${total} ${ar ? 'منتج' : 'products total'}` : ''}
          </span>
          {totalPages > 1 && (
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
                className="px-3 py-1 text-sm border rounded-lg disabled:opacity-40 hover:bg-sand-light transition-colors"
              >
                {ar ? 'السابق ←' : '← Prev'}
              </button>
              <span className="text-sm text-gray-500">
                {ar ? `صفحة ${page} من ${totalPages}` : `Page ${page} of ${totalPages}`}
              </span>
              <button
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="px-3 py-1 text-sm border rounded-lg disabled:opacity-40 hover:bg-sand-light transition-colors"
              >
                {ar ? '→ التالي' : 'Next →'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
