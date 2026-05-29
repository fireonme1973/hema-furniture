'use client';
// src/components/admin/RestoreDatabaseWidget.tsx
import { useRef, useState } from 'react';

type Status = 'idle' | 'uploading' | 'success' | 'error';

interface RestoreResult {
  restored: Record<string, number>;
  skipped:  string[];
  errors:   string[];
}

interface ApiResponse {
  success: boolean;
  exportedAt?: string;
  result?: RestoreResult;
  error?: string;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

export default function RestoreDatabaseWidget({ ar = false }: { ar?: boolean }) {
  const [status, setStatus]         = useState<Status>('idle');
  const [response, setResponse]     = useState<ApiResponse | null>(null);
  const [fileName, setFileName]     = useState<string>('');
  const [dragOver, setDragOver]     = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const t = {
    title:       ar ? '🔄 استعادة قاعدة البيانات' : '🔄 Restore Database',
    subtitle:    ar ? 'ارفع ملف ZIP سابق لاستعادة البيانات' : 'Upload a previously saved ZIP to restore data',
    drop:        ar ? 'اسحب ملف ZIP هنا أو' : 'Drag a ZIP file here or',
    browse:      ar ? 'اختر ملف' : 'Browse',
    warning:     ar ? '⚠️ سيحذف هذا البيانات الحالية ويستبدلها' : '⚠️ This will replace all current data',
    uploading:   ar ? 'جاري الاستعادة...' : 'Restoring...',
    success:     ar ? '✅ تمت الاستعادة بنجاح' : '✅ Restore Complete',
    error:       ar ? '❌ فشل الاستعادة' : '❌ Restore Failed',
    retry:       ar ? 'حاول مجدداً' : 'Try Again',
    collections: ar ? 'المجموعات المستعادة' : 'Restored Collections',
    skipped:     ar ? 'تم تخطيها (فارغة)' : 'Skipped (empty)',
    errors:      ar ? 'أخطاء' : 'Errors',
    backupDate:  ar ? 'تاريخ النسخة' : 'Backup Date',
  };

  async function handleFile(file: File) {
    if (!file.name.endsWith('.zip')) {
      setStatus('error');
      setResponse({ success: false, error: 'Please upload a .zip file' });
      return;
    }
    setFileName(file.name);
    setStatus('uploading');
    setResponse(null);

    const form = new FormData();
    form.append('file', file);

    try {
      const res = await fetch('/api/admin/restore-database', { method: 'POST', body: form });
      const data = await res.json() as ApiResponse;
      setResponse(data);
      setStatus(data.success ? 'success' : 'error');
    } catch (e) {
      setResponse({ success: false, error: String(e) });
      setStatus('error');
    }
  }

  function onInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    e.target.value = '';
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  }

  function reset() {
    setStatus('idle');
    setResponse(null);
    setFileName('');
  }

  return (
    <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl overflow-hidden">
      {/* Header */}
      <div className="px-6 py-4 border-b border-sand dark:border-sand/20">
        <h3 className="font-serif text-xl text-espresso dark:text-cream">{t.title}</h3>
        <p className="text-xs text-gray-400 mt-1">{t.subtitle}</p>
      </div>

      <div className="p-6">
        {/* Idle / upload zone */}
        {status === 'idle' && (
          <>
            <div
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              onClick={() => inputRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-all ${
                dragOver
                  ? 'border-[#B8935A] bg-[#B8935A]/5'
                  : 'border-sand dark:border-sand/30 hover:border-[#B8935A]/60 hover:bg-sand-light/20'
              }`}
            >
              <div className="text-4xl mb-3">📦</div>
              <p className="text-sm text-gray-500">
                {t.drop}{' '}
                <span className="text-[#B8935A] font-medium underline">{t.browse}</span>
              </p>
              <p className="text-xs text-gray-400 mt-1">.zip only</p>
            </div>
            <input ref={inputRef} type="file" accept=".zip" className="hidden" onChange={onInputChange} />

            <div className="mt-3 flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 rounded-lg px-3 py-2">
              <span>⚠️</span>
              <span>{t.warning}</span>
            </div>
          </>
        )}

        {/* Uploading */}
        {status === 'uploading' && (
          <div className="flex flex-col items-center justify-center py-10 gap-4">
            <div className="w-12 h-12 border-4 border-[#B8935A]/30 border-t-[#B8935A] rounded-full animate-spin" />
            <div className="text-sm text-gray-500">{t.uploading}</div>
            <div className="text-xs text-gray-400 truncate max-w-xs">{fileName}</div>
          </div>
        )}

        {/* Success */}
        {status === 'success' && response && (
          <div className="space-y-4">
            <div className="flex items-center gap-3 p-4 bg-green-50 dark:bg-green-900/20 rounded-xl border border-green-200 dark:border-green-800">
              <span className="text-2xl">✅</span>
              <div>
                <div className="font-semibold text-green-800 dark:text-green-300 text-sm">{t.success}</div>
                {response.exportedAt && (
                  <div className="text-xs text-green-600 dark:text-green-400 mt-0.5">
                    {t.backupDate}: {formatDate(response.exportedAt)}
                  </div>
                )}
              </div>
            </div>

            {response.result && (
              <div className="space-y-2">
                {Object.keys(response.result.restored).length > 0 && (
                  <div>
                    <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">{t.collections}</div>
                    <div className="grid grid-cols-2 gap-2">
                      {Object.entries(response.result.restored).map(([col, count]) => (
                        <div key={col} className="flex items-center justify-between bg-sand-light/50 dark:bg-white/5 rounded-lg px-3 py-2">
                          <span className="text-sm capitalize text-espresso dark:text-cream">{col}</span>
                          <span className="text-sm font-bold text-[#B8935A]">{count}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {response.result.skipped.length > 0 && (
                  <div className="text-xs text-gray-400">
                    {t.skipped}: {response.result.skipped.join(', ')}
                  </div>
                )}

                {response.result.errors.length > 0 && (
                  <div className="text-xs text-red-500 space-y-1">
                    <div className="font-semibold">{t.errors}:</div>
                    {response.result.errors.map((e, i) => <div key={i}>{e}</div>)}
                  </div>
                )}
              </div>
            )}

            <button
              onClick={reset}
              className="w-full text-sm text-center text-[#B8935A] hover:underline py-1"
            >
              {t.retry}
            </button>
          </div>
        )}

        {/* Error */}
        {status === 'error' && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 p-4 bg-red-50 dark:bg-red-900/20 rounded-xl border border-red-200 dark:border-red-800">
              <span className="text-2xl">❌</span>
              <div>
                <div className="font-semibold text-red-800 dark:text-red-300 text-sm">{t.error}</div>
                {response?.error && (
                  <div className="text-xs text-red-600 dark:text-red-400 mt-1">{response.error}</div>
                )}
              </div>
            </div>
            <button
              onClick={reset}
              className="w-full py-2 rounded-lg bg-[#B8935A] hover:bg-[#A07840] text-white text-sm font-medium transition-colors"
            >
              {t.retry}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
