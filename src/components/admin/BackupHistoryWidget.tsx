'use client';
// src/components/admin/BackupHistoryWidget.tsx
import { useEffect, useState } from 'react';
import SaveProjectButton from './SaveProjectButton';

interface BackupEntry {
  id: string;
  timestamp: string;
  fileName: string;
  sizeMB: number;
  user: string;
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  const hrs  = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (mins < 1)   return 'just now';
  if (mins < 60)  return `${mins}m ago`;
  if (hrs  < 24)  return `${hrs}h ago`;
  return `${days}d ago`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

export default function BackupHistoryWidget({ ar = false }: { ar?: boolean }) {
  const [history, setHistory] = useState<BackupEntry[]>([]);
  const [loading, setLoading] = useState(true);

  async function fetchHistory() {
    try {
      const res = await fetch('/api/admin/backup-history');
      if (res.ok) {
        const json = await res.json();
        setHistory(json.data ?? []);
      }
    } catch {
      /* silent */
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { fetchHistory(); }, []);

  const labels = {
    title:    ar ? 'سجل النسخ الاحتياطية' : 'Backup History',
    empty:    ar ? 'لا توجد نسخ احتياطية بعد' : 'No backups yet',
    save:     ar ? 'إنشاء نسخة الآن' : 'Create Backup Now',
    size:     ar ? 'الحجم' : 'Size',
    by:       ar ? 'بواسطة' : 'by',
  };

  return (
    <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b border-sand dark:border-sand/20 flex items-center justify-between">
        <h3 className="font-serif text-xl text-espresso dark:text-cream">
          {labels.title}
        </h3>
        <SaveProjectButton ar={ar} onSuccess={fetchHistory} />
      </div>

      <div className="divide-y divide-sand/30 dark:divide-sand/10 max-h-72 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-10">
            <div className="w-6 h-6 border-2 border-gold border-t-transparent rounded-full animate-spin" />
          </div>
        ) : history.length === 0 ? (
          <div className="py-10 text-center text-sm text-gray-400">
            <div className="text-3xl mb-3">📦</div>
            {labels.empty}
          </div>
        ) : (
          history.map((entry) => (
            <div key={entry.id} className="flex items-center gap-4 px-6 py-3.5 hover:bg-sand-light/30 dark:hover:bg-white/3 transition-colors">
              <div className="w-9 h-9 rounded-lg bg-[#B8935A]/10 flex items-center justify-center flex-shrink-0 text-lg">
                🗜️
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-espresso dark:text-cream truncate">
                  {entry.fileName}
                </div>
                <div className="text-xs text-gray-400 mt-0.5">
                  {labels.by} <span className="text-gold">{entry.user}</span>
                  {' · '}{labels.size}: <span className="font-medium">{entry.sizeMB} MB</span>
                </div>
              </div>
              <div className="text-right flex-shrink-0">
                <div className="text-xs font-medium text-espresso dark:text-[#D4B07A]">
                  {timeAgo(entry.timestamp)}
                </div>
                <div className="text-[10px] text-gray-400 mt-0.5">
                  {formatDate(entry.timestamp)}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
