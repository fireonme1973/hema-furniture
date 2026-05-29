// src/app/api/admin/backup-history/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { getHistory } from '@/lib/backup-history';

export const GET = withErrorHandler(async (req: NextRequest) => {
  const authz = await requirePermission(req, 'read:analytics'); // read-only — analytics permission is appropriate
  if (!authz.ok) return authz.response;

  const history = getHistory();
  return NextResponse.json({ data: history });
});
