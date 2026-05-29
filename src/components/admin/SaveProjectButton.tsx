'use client';
// src/components/admin/SaveProjectButton.tsx
import { useState } from 'react';

interface Props {
  ar?: boolean;
  onSuccess?: () => void;
}

export default function SaveProjectButton({ ar = false, onSuccess }: Props) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');

  async function handleSave() {
    setStatus('loading');
    try {
      const res = await fetch('/api/admin/save-project');
      if (!res.ok) throw new Error('Server error');

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'HemaFinalX_1779137304810.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setStatus('done');
      onSuccess?.();
      setTimeout(() => setStatus('idle'), 3000);
    } catch {
      setStatus('error');
      setTimeout(() => setStatus('idle'), 3000);
    }
  }

  const labels = {
    idle:    ar ? '💾 حفظ المشروع' : '💾 Save Project',
    loading: ar ? '⏳ جارٍ الحفظ...' : '⏳ Saving...',
    done:    ar ? '✅ تم التحميل!' : '✅ Downloaded!',
    error:   ar ? '❌ فشل الحفظ' : '❌ Save Failed',
  };

  const colors = {
    idle:    'bg-[#B8935A] hover:bg-[#A07840] text-white',
    loading: 'bg-[#B8935A]/60 text-white cursor-not-allowed',
    done:    'bg-green-600 text-white',
    error:   'bg-red-600 text-white',
  };

  return (
    <button
      onClick={handleSave}
      disabled={status === 'loading'}
      className={`flex items-center gap-2 text-sm font-medium px-4 py-2 rounded-lg transition-all duration-200 ${colors[status]}`}
    >
      {status === 'loading' && (
        <span className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
      )}
      {labels[status]}
    </button>
  );
}
