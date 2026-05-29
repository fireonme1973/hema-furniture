'use client';
// src/app/admin/products/import/page.tsx
import { useState, useRef, useCallback, DragEvent } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/fetchWithCsrf';
import toast from 'react-hot-toast';

interface ImportResult {
  total: number;
  created: number;
  parseErrors: number;
  createErrors: number;
  errors: Array<{ row: number; nameEn: string; error: string }>;
}

type Status = 'idle' | 'parsing' | 'importing' | 'done' | 'error';

export default function ImportProductsPage() {
  const [file, setFile]           = useState<File | null>(null);
  const [dragging, setDragging]   = useState(false);
  const [status, setStatus]       = useState<Status>('idle');
  const [result, setResult]       = useState<ImportResult | null>(null);
  const [errorMsg, setErrorMsg]   = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const handleFile = useCallback((f: File) => {
    const ext = f.name.split('.').pop()?.toLowerCase();
    if (!['xlsx', 'xls', 'csv'].includes(ext ?? '')) {
      toast.error('الملفات المدعومة: .xlsx, .xls, .csv فقط');
      return;
    }
    if (f.size > 5 * 1024 * 1024) {
      toast.error('الحجم الأقصى 5 ميجابايت');
      return;
    }
    setFile(f);
    setResult(null);
    setErrorMsg('');
    setStatus('idle');
  }, []);

  const onDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files[0];
    if (f) handleFile(f);
  }, [handleFile]);

  const onDragOver = (e: DragEvent<HTMLDivElement>) => { e.preventDefault(); setDragging(true); };
  const onDragLeave = () => setDragging(false);

  const handleImport = async () => {
    if (!file) return;
    setStatus('importing');
    setErrorMsg('');
    setResult(null);

    try {
      const formData = new FormData();
      formData.append('file', file);

      const res = await apiFetch('/api/admin/import-products', {
        method: 'POST',
        body: formData,
      });

      const json = await res.json();

      if (!res.ok || !json.success) {
        setStatus('error');
        setErrorMsg(json.error || 'فشل الاستيراد');
        if (json.details?.parseErrors) {
          setResult({ total: 0, created: 0, parseErrors: json.details.parseErrors.length, createErrors: 0, errors: json.details.parseErrors });
        }
        return;
      }

      setResult(json.data);
      setStatus('done');

      if (json.data.created > 0) {
        toast.success(`تم استيراد ${json.data.created} منتج بنجاح!`);
      } else {
        toast.error('لم يتم استيراد أي منتج');
      }
    } catch {
      setStatus('error');
      setErrorMsg('حدث خطأ أثناء الاتصال بالخادم');
    }
  };

  const downloadTemplate = async () => {
    try {
      const res = await apiFetch('/api/admin/import-products', { method: 'GET' });
      if (!res.ok) { toast.error('فشل تحميل القالب'); return; }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'hema-products-template.xlsx';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('فشل تحميل القالب');
    }
  };

  const reset = () => {
    setFile(null);
    setResult(null);
    setErrorMsg('');
    setStatus('idle');
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6" dir="rtl">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-serif font-bold text-[#1A0F08] dark:text-[#FAF8F5]">
            استيراد المنتجات
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            رفع ملف Excel أو CSV يحتوي على بيانات المنتجات لإضافتها دفعة واحدة
          </p>
        </div>
        <Link href="/admin/products"
          className="text-sm text-[#B8935A] hover:underline flex items-center gap-1">
          ← العودة للمنتجات
        </Link>
      </div>

      {/* Template Download */}
      <div className="bg-[#FBF8F4] dark:bg-[#1A0F08] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-xl p-5">
        <div className="flex items-start gap-3">
          <span className="text-2xl">📋</span>
          <div className="flex-1">
            <h2 className="font-semibold text-[#1A0F08] dark:text-[#FAF8F5] mb-1">
              قالب Excel
            </h2>
            <p className="text-sm text-gray-500 mb-3">
              حمّل القالب، أضف بيانات منتجاتك، ثم ارفعه هنا. الأعمدة الإلزامية: <strong>nameEn</strong> و<strong>nameAr</strong> و<strong>price</strong> و<strong>category</strong>.
            </p>
            <div className="text-xs text-gray-400 bg-white/60 dark:bg-black/20 rounded-lg p-3 mb-3 space-y-1 font-mono" dir="ltr">
              <div><span className="text-red-500">*</span> nameEn, nameAr, price, category — مطلوبة</div>
              <div><span className="text-gray-400">○</span> descEn, descAr, oldPrice, stock, badge, material, materialAr, colors, tags, warrantyYears, isActive, isFeatured — اختيارية</div>
              <div className="text-amber-600 mt-1">category: living | bedroom | dining | office | outdoor</div>
              <div className="text-amber-600">badge: New | Sale | Best Seller | Limited</div>
            </div>
            <button onClick={downloadTemplate}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#B8935A] hover:bg-[#A0824C] text-white text-sm rounded-lg transition-colors">
              ⬇️ تحميل قالب Excel
            </button>
          </div>
        </div>
      </div>

      {/* Upload Area */}
      <div
        onDrop={onDrop}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onClick={() => fileRef.current?.click()}
        className={`border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-all ${
          dragging
            ? 'border-[#B8935A] bg-[#B8935A]/5'
            : file
              ? 'border-green-400 bg-green-50 dark:bg-green-900/10'
              : 'border-[#D8CDBE] dark:border-[#3A2F20] hover:border-[#B8935A] hover:bg-[#FBF8F4] dark:hover:bg-[#1A0F08]'
        }`}
      >
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          className="hidden"
          onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f); }}
        />

        {file ? (
          <div>
            <div className="text-4xl mb-2">✅</div>
            <p className="font-semibold text-green-700 dark:text-green-400">{file.name}</p>
            <p className="text-sm text-gray-500 mt-1">
              {(file.size / 1024).toFixed(1)} KB
            </p>
            <button
              onClick={e => { e.stopPropagation(); reset(); }}
              className="mt-3 text-xs text-red-500 hover:underline"
            >
              إزالة الملف
            </button>
          </div>
        ) : (
          <div>
            <div className="text-5xl mb-3">📂</div>
            <p className="text-gray-600 dark:text-gray-400 font-medium">
              اسحب وأفلت الملف هنا، أو اضغط للاختيار
            </p>
            <p className="text-sm text-gray-400 mt-1">يدعم: .xlsx, .xls, .csv — الحد الأقصى 5 ميجابايت</p>
          </div>
        )}
      </div>

      {/* Import Button */}
      {file && status !== 'done' && (
        <button
          onClick={handleImport}
          disabled={status === 'importing'}
          className="w-full py-3 bg-[#1A0F08] dark:bg-[#B8935A] hover:opacity-90 text-white font-semibold rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {status === 'importing' ? (
            <>
              <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              جاري الاستيراد...
            </>
          ) : (
            <>
              🚀 بدء الاستيراد
            </>
          )}
        </button>
      )}

      {/* Error Message */}
      {errorMsg && (
        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl p-4">
          <p className="text-red-700 dark:text-red-400 font-medium">⚠️ {errorMsg}</p>
        </div>
      )}

      {/* Results */}
      {result && (
        <div className="bg-white dark:bg-[#1A0F08] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-xl p-6 space-y-4">
          <h2 className="font-semibold text-[#1A0F08] dark:text-[#FAF8F5] text-lg">نتائج الاستيراد</h2>

          {/* Stats */}
          <div className="grid grid-cols-4 gap-3">
            <div className="text-center bg-[#FBF8F4] dark:bg-[#0E0904] rounded-lg p-3">
              <div className="text-2xl font-bold text-[#1A0F08] dark:text-[#FAF8F5]">{result.total}</div>
              <div className="text-xs text-gray-500 mt-1">إجمالي الصفوف</div>
            </div>
            <div className="text-center bg-green-50 dark:bg-green-900/20 rounded-lg p-3">
              <div className="text-2xl font-bold text-green-600">{result.created}</div>
              <div className="text-xs text-gray-500 mt-1">تم إضافتها</div>
            </div>
            <div className="text-center bg-red-50 dark:bg-red-900/20 rounded-lg p-3">
              <div className="text-2xl font-bold text-red-500">{result.parseErrors}</div>
              <div className="text-xs text-gray-500 mt-1">أخطاء التحليل</div>
            </div>
            <div className="text-center bg-orange-50 dark:bg-orange-900/20 rounded-lg p-3">
              <div className="text-2xl font-bold text-orange-500">{result.createErrors}</div>
              <div className="text-xs text-gray-500 mt-1">أخطاء الإنشاء</div>
            </div>
          </div>

          {/* Error Details */}
          {result.errors.length > 0 && (
            <div>
              <h3 className="font-medium text-red-600 dark:text-red-400 mb-2 text-sm">
                تفاصيل الأخطاء ({result.errors.length})
              </h3>
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {result.errors.map((e, i) => (
                  <div key={i} className="flex gap-3 text-sm bg-red-50 dark:bg-red-900/10 rounded-lg px-3 py-2">
                    <span className="text-red-400 font-mono shrink-0">صف {e.row}</span>
                    <span className="text-gray-600 dark:text-gray-400 shrink-0">{e.nameEn}</span>
                    <span className="text-red-600 dark:text-red-400">{e.error}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-3 pt-2">
            {result.created > 0 && (
              <Link href="/admin/products"
                className="px-4 py-2 bg-[#B8935A] text-white text-sm rounded-lg hover:bg-[#A0824C] transition-colors">
                عرض المنتجات المضافة ←
              </Link>
            )}
            <button onClick={reset}
              className="px-4 py-2 border border-[#E8DDD0] dark:border-[#3A2F20] text-sm rounded-lg hover:bg-[#FBF8F4] dark:hover:bg-[#1A0F08] transition-colors">
              استيراد ملف آخر
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
