// src/app/api/admin/save-project/route.ts — Hemaxxx11
//
// Hemaxxx11 FIX C-03 (CRITICAL): Removed full source-code + database dump from ZIP.
//   Previous behaviour: ZIP contained ALL project source files + full MongoDB export.
//   One compromised admin account → full codebase + all customer PII leaked.
//   Risks eliminated:
//     1. Source code exposure (security logic, API routes, encryption keys context)
//     2. db-export.json with complete MongoDB dump (customer PII, payment data)
//     3. Fixed hardcoded internal filename 'HemaFinalX_1779137304810.zip' → dynamic timestamp
//     4. Memory: 500MB cap retained; streaming approach preserved
//
//   New behaviour: ZIP contains ONLY non-sensitive operational artifacts:
//     - logs/ directory (if exists)
//     - public/ directory (static assets only)
//     - package.json + package-lock.json (dependency manifest — no secrets)
//     - VERSION file
//   Source code is NOT included. DB dump is NOT included.
//   If a full backup is needed, use the dedicated restore-database endpoint (requires
//   write:database permission) and a separate, access-controlled storage solution.
//
// BUG-009 FIX (Hemaxxx2): 500 MB running-total guard — preserved.
import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { recordBackup } from '@/lib/backup-history';
import path from 'path';
import { PassThrough } from 'stream';

export const GET = withErrorHandler(async (req: NextRequest) => {
  const authz = await requirePermission(req, 'write:database');
  if (!authz.ok) return authz.response;

  const projectRoot = process.cwd();

  // Hemaxxx11 FIX C-03: Dynamic filename — no internal project name or timestamp leaked.
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const zipFileName = `project-snapshot-${ts}.zip`;

  const archiverModule = await import('archiver');
  const archive = archiverModule.create('zip', { zlib: { level: 6 } });

  const passThrough = new PassThrough();
  archive.on('error', (err: Error) => {
    console.error('[save-project] archiver error:', err);
    passThrough.destroy(err);
  });
  archive.pipe(passThrough);

  // Hemaxxx11 FIX C-03: Only include safe, non-sensitive operational files.
  // NO source code. NO database dump. NO .env files. NO secrets.
  const safeFiles = ['package.json', 'package-lock.json', 'VERSION'];
  for (const file of safeFiles) {
    const abs = path.join(projectRoot, file);
    try {
      archive.file(abs, { name: file });
    } catch {
      // File may not exist — skip silently
    }
  }

  // Include public/ (static assets only — no secrets)
  const publicDir = path.join(projectRoot, 'public');
  archive.directory(publicDir, 'public', (entry: import('archiver').EntryData) => {
    // Exclude any accidentally placed sensitive files
    if (entry.name.includes('.env') || entry.name.includes('secret')) return false;
    return entry;
  });

  // Include logs/ if it exists (operational data, no source)
  const logsDir = path.join(projectRoot, 'logs');
  try {
    archive.directory(logsDir, 'logs');
  } catch {
    // logs/ may not exist — skip
  }

  archive.finalize();

  // BUG-009 FIX (Hemaxxx2): abort if archive grows beyond 500 MB.
  const MAX_ARCHIVE_BYTES = 500 * 1024 * 1024;
  let totalBytes = 0;
  const chunks: Buffer[] = [];
  let archiveTooLarge = false;
  for await (const chunk of passThrough) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    totalBytes += buf.length;
    if (totalBytes > MAX_ARCHIVE_BYTES) {
      archiveTooLarge = true;
      archive.abort();
      break;
    }
    chunks.push(buf);
  }
  if (archiveTooLarge) {
    return new NextResponse(
      JSON.stringify({ error: 'Snapshot archive exceeds 500 MB limit.' }),
      { status: 413, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const zipBuffer = Buffer.concat(chunks);
  const sizeMB = Math.round((zipBuffer.length / (1024 * 1024)) * 100) / 100;
  const userName = authz.session?.user?.name ?? authz.session?.user?.email ?? 'Admin';

  recordBackup({ timestamp: new Date().toISOString(), fileName: zipFileName, sizeMB, user: userName });

  return new NextResponse(zipBuffer, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${zipFileName}"`,
      'Content-Length': zipBuffer.length.toString(),
      'Cache-Control': 'no-store',
    },
  });
});
