// src/lib/backup-history.ts — shared backup history utility
import fs from 'fs';
import path from 'path';

export interface BackupEntry {
  id: string;
  timestamp: string;      // ISO 8601
  fileName: string;
  sizeMB: number;
  user: string;
}

const HISTORY_FILE = path.join(process.cwd(), 'backup-history.json');
const MAX_ENTRIES = 50;

function readHistory(): BackupEntry[] {
  try {
    if (!fs.existsSync(HISTORY_FILE)) return [];
    return JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf-8')) as BackupEntry[];
  } catch {
    return [];
  }
}

function writeHistory(entries: BackupEntry[]): void {
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(entries, null, 2), 'utf-8');
}

export function getHistory(): BackupEntry[] {
  return readHistory();
}

export function recordBackup(entry: Omit<BackupEntry, 'id'>): BackupEntry {
  const all = readHistory();
  const newEntry: BackupEntry = { id: Date.now().toString(36), ...entry };
  const updated = [newEntry, ...all].slice(0, MAX_ENTRIES);
  writeHistory(updated);
  return newEntry;
}
