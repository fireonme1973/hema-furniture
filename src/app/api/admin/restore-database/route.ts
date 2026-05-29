// src/app/api/admin/restore-database/route.ts — Hemaxxx7
// BUG-005 FIX (Hemaxxx2): Added Zod schema validation on parsed db-export.json before
//   calling importDatabase(). Previously, JSON.parse was cast as DbExport with no shape
//   check — a malformed or malicious backup ZIP could corrupt the database on restore.
// Hemaxxx7 FIX-2: adm-zip synchronous unzip replaced with async worker_threads offload.
//   adm-zip.getEntries() / .getData() are fully synchronous CPU+IO operations that block
//   the Node.js event loop for the entire duration of decompression. On large backups this
//   stalls ALL concurrent requests.
//   Fix: run the CPU-heavy decompression in a worker_threads.Worker so the main thread
//   event loop stays free. The ArrayBuffer is transferred (zero-copy) to the worker.
import { NextRequest, NextResponse } from 'next/server';
import { z }                          from 'zod';
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
import { withErrorHandler } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { importDatabase, DbExport } from '@/lib/db-export';

// ── Worker thread: runs adm-zip synchronously OFF the main thread ────────────
// Node.js loads this same file for the Worker. The else-branch runs only inside
// the worker (isMainThread === false), so there is no risk of running it in the
// Next.js request context.
if (!isMainThread) {
  (async () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const AdmZip = require('adm-zip') as new (data: Buffer) => {
        getEntries(): Array<{ entryName: string; getData(): Buffer }>;
      };
      const buf     = Buffer.from(workerData.buffer as ArrayBuffer);
      const zip     = new AdmZip(buf);
      const entries = zip.getEntries();

      if (entries.length > 100) {
        parentPort!.postMessage({ error: 'TOO_MANY_ENTRIES' });
        return;
      }

      const entry = entries.find((e) => e.entryName.endsWith('db-export.json'));
      if (!entry) {
        parentPort!.postMessage({ error: 'NO_DB_EXPORT' });
        return;
      }

      parentPort!.postMessage({ json: entry.getData().toString('utf-8') });
    } catch (e) {
      parentPort!.postMessage({ error: 'UNZIP_FAILED', message: String(e) });
    }
  })();
}

// ── Helper: offload adm-zip to a worker thread (non-blocking) ───────────────
type WorkerResult =
  | { json: string; error?: undefined }
  | { json?: undefined; error: 'TOO_MANY_ENTRIES' | 'NO_DB_EXPORT' | 'UNZIP_FAILED'; message?: string };

function unzipInWorker(buffer: ArrayBuffer): Promise<WorkerResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      // Re-use this compiled file as the worker script — Next.js compiles it once.
      // __filename resolves to the compiled JS in .next/server/... at runtime.
      __filename,
      {
        workerData: { buffer },
        // transferList moves ownership of the ArrayBuffer to the worker (zero-copy).
        transferList: [buffer as unknown as ArrayBuffer],
      },
    );
    worker.once('message', (msg: WorkerResult) => resolve(msg));
    worker.once('error', reject);
    worker.once('exit', (code) => {
      if (code !== 0) reject(new Error(`Unzip worker exited with code ${code}`));
    });
  });
}

export const POST = withErrorHandler(async (req: NextRequest) => {
  const authz = await requirePermission(req, 'write:database'); // V098 FIX CRIT-02: was 'read:analytics'
  if (!authz.ok) return authz.response;

  const formData = await req.formData();
  const file = formData.get('file') as File | null;

  if (!file) {
    return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
  }

  if (!file.name.endsWith('.zip')) {
    return NextResponse.json({ error: 'File must be a .zip archive' }, { status: 400 });
  }

  // V098 FIX HIGH-05: size check before reading into memory (zip bomb protection)
  const MAX_RESTORE_SIZE_MB = 100;
  const MAX_RESTORE_SIZE    = MAX_RESTORE_SIZE_MB * 1024 * 1024;
  if (file.size > MAX_RESTORE_SIZE) {
    return NextResponse.json(
      { error: `File too large. Maximum allowed size is ${MAX_RESTORE_SIZE_MB}MB.` },
      { status: 413 },
    );
  }

  // Read the upload into an ArrayBuffer once — transfer to worker (zero-copy).
  const arrayBuffer = await file.arrayBuffer();

  let dbExport: DbExport;
  try {
    // Hemaxxx7 FIX-2: decompression runs in a worker thread — no event-loop block.
    const result = await unzipInWorker(arrayBuffer);

    if (result.error === 'TOO_MANY_ENTRIES') {
      return NextResponse.json(
        { error: 'ZIP archive contains too many entries. Expected a standard database backup.' },
        { status: 422 },
      );
    }
    if (result.error === 'NO_DB_EXPORT') {
      return NextResponse.json(
        { error: 'No db-export.json found in this ZIP. Please use a backup created after the restore feature was added.' },
        { status: 422 },
      );
    }
    if (result.error) {
      return NextResponse.json(
        { error: `Failed to read ZIP: ${result.message ?? result.error}` },
        { status: 422 },
      );
    }

    // BUG-005 FIX (Hemaxxx2): validate shape before passing to importDatabase()
    const DbExportSchema = z.object({
      exportedAt:  z.string(),
      collections: z.record(z.array(z.record(z.unknown()))),
    });
    const parsed = DbExportSchema.safeParse(JSON.parse(result.json));
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid backup format', details: parsed.error.flatten() },
        { status: 422 },
      );
    }
    dbExport = parsed.data as unknown as DbExport;
  } catch (e) {
    return NextResponse.json(
      { error: `Failed to read ZIP: ${e instanceof Error ? e.message : String(e)}` },
      { status: 422 },
    );
  }

  const result = await importDatabase(dbExport);

  return NextResponse.json({
    success: true,
    exportedAt: dbExport.exportedAt,
    result,
  });
});

export const config = { api: { bodyParser: false } };
