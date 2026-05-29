// __tests__/integration/api/adminCategories.test.ts — Hemaxxx12
// Integration tests for /api/v1/admin/categories route.
//
// Covers:
//   GET    — list categories (auth, sort order, shape)
//   POST   — create category (validation, slug uniqueness, cache bust)
//   PATCH  — update category (partial update, 404, cache bust)
//   DELETE — delete category (happy path, 404, cache bust)
//   Auth   — unauthenticated → 401, wrong role → 403
//   FIX D-01 — verifies corrected permissions: read:product / write:product
//               (not the old copy-paste 'read:coupon' / 'write:coupon')

import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// ── Module mocks (must come before any dynamic import) ─────────────────────

// Auth: default = no session (unauthenticated)
const mockGetAuthSession = jest.fn().mockResolvedValue(null);
jest.mock('@/lib/auth', () => ({
  getAuthSession: (...args: unknown[]) => mockGetAuthSession(...args),
}));

// Redis: no rate limiting, no cache in tests
jest.mock('@/lib/redis', () => ({
  rateLimit:         jest.fn().mockResolvedValue({ blocked: false, remaining: 99, retryAfterSec: 0 }),
  getRedis:          jest.fn().mockResolvedValue(null),
  cacheGet:          jest.fn().mockResolvedValue(null),
  cacheSet:          jest.fn().mockResolvedValue(undefined),
  cacheDel:          jest.fn().mockResolvedValue(undefined),
  invalidatePattern: jest.fn().mockResolvedValue(undefined),
}));

// Sanitize: identity function — we test route logic, not sanitizer
jest.mock('@/lib/sanitize', () => ({
  sanitize: (v: unknown) => String(v ?? ''),
}));

// invalidateCategoriesCache: spy to verify cache-bust calls
const mockInvalidateCache = jest.fn().mockResolvedValue(undefined);
jest.mock('@/services/product.service', () => ({
  invalidateCategoriesCache: (...args: unknown[]) => mockInvalidateCache(...args),
}));

// AuditLog: fire-and-forget in authz denial path — avoid real DB writes
jest.mock('@/lib/db/schemas/audit.schema', () => ({
  createAuditLogEntry: jest.fn().mockResolvedValue(undefined),
}));

// ── DB setup ────────────────────────────────────────────────────────────────
let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

afterEach(async () => {
  const { collections } = mongoose.connection;
  for (const key of Object.keys(collections)) {
    // @ts-expect-error — noUncheckedIndexedAccess: value is present in test context
    await collections[key].deleteMany({});
  }
  mockGetAuthSession.mockResolvedValue(null);
  mockInvalidateCache.mockClear();
});

// ── Helpers ─────────────────────────────────────────────────────────────────
function makeSession(role: string) {
  return {
    user: { id: `user-${role}-001`, name: role, email: `${role}@example.com`, role },
  };
}

function makeRequest(method: string, body?: unknown): Request {
  return new Request('http://localhost/api/v1/admin/categories', {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const VALID_PAYLOAD = {
  slug:      'living-room',
  nameEn:    'Living Room',
  nameAr:    'غرفة المعيشة',
  isActive:  true,
  sortOrder: 0,
};

// ════════════════════════════════════════════════════════════════════════════
// GET /api/v1/admin/categories
// ════════════════════════════════════════════════════════════════════════════
describe('GET /api/v1/admin/categories', () => {
  it('returns 401 when unauthenticated', async () => {
    mockGetAuthSession.mockResolvedValue(null);
    const { GET } = await import('@/app/api/v1/admin/categories/route');
    const res = await GET(makeRequest('GET') as any);
    expect(res.status).toBe(401);
  });

  it('returns 403 for customer role (lacks read:product)', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('customer'));
    const { GET } = await import('@/app/api/v1/admin/categories/route');
    const res = await GET(makeRequest('GET') as any);
    expect(res.status).toBe(403);
  });

  // FIX D-01: support has read:product — must be allowed to list categories
  it('returns 200 for support role (read:product — FIX D-01)', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('support'));
    const { GET } = await import('@/app/api/v1/admin/categories/route');
    const res  = await GET(makeRequest('GET') as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data.categories)).toBe(true);
  });

  it('returns 200 for manager role', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('manager'));
    const { GET } = await import('@/app/api/v1/admin/categories/route');
    const res = await GET(makeRequest('GET') as any);
    expect(res.status).toBe(200);
  });

  it('returns 200 for admin role', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { GET } = await import('@/app/api/v1/admin/categories/route');
    const res = await GET(makeRequest('GET') as any);
    expect(res.status).toBe(200);
  });

  it('returns empty array when no categories exist', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { GET } = await import('@/app/api/v1/admin/categories/route');
    const res  = await GET(makeRequest('GET') as any);
    const body = await res.json();
    expect(body.data.categories).toHaveLength(0);
  });

  it('returns categories sorted by sortOrder ascending', async () => {
    const { Category } = await import('@/lib/mongodb');
    await Category.create({ slug: 'bedroom', nameEn: 'Bedroom', nameAr: 'غرفة النوم', sortOrder: 2 });
    await Category.create({ slug: 'kitchen', nameEn: 'Kitchen', nameAr: 'مطبخ',        sortOrder: 1 });

    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { GET } = await import('@/app/api/v1/admin/categories/route');
    const res  = await GET(makeRequest('GET') as any);
    const body = await res.json();

    expect(body.data.categories).toHaveLength(2);
    expect(body.data.categories[0].slug).toBe('kitchen'); // sortOrder:1 first
    expect(body.data.categories[1].slug).toBe('bedroom'); // sortOrder:2 second
  });

  it('each returned category has the expected shape', async () => {
    const { Category } = await import('@/lib/mongodb');
    await Category.create(VALID_PAYLOAD);

    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { GET } = await import('@/app/api/v1/admin/categories/route');
    const res  = await GET(makeRequest('GET') as any);
    const body = await res.json();
    const cat  = body.data.categories[0];

    expect(cat).toMatchObject({
      slug:      VALID_PAYLOAD.slug,
      nameEn:    VALID_PAYLOAD.nameEn,
      nameAr:    VALID_PAYLOAD.nameAr,
      isActive:  VALID_PAYLOAD.isActive,
      sortOrder: VALID_PAYLOAD.sortOrder,
    });
    // MongoDB ID must be present
    expect(cat._id ?? cat.id).toBeDefined();
  });
});

// ════════════════════════════════════════════════════════════════════════════
// POST /api/v1/admin/categories
// ════════════════════════════════════════════════════════════════════════════
describe('POST /api/v1/admin/categories', () => {
  it('returns 401 when unauthenticated', async () => {
    mockGetAuthSession.mockResolvedValue(null);
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    const res = await POST(makeRequest('POST', VALID_PAYLOAD) as any);
    expect(res.status).toBe(401);
  });

  // FIX D-01: support has read:product but NOT write:product — must be blocked
  it('returns 403 for support role (lacks write:product — FIX D-01)', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('support'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    const res = await POST(makeRequest('POST', VALID_PAYLOAD) as any);
    expect(res.status).toBe(403);
  });

  it('returns 403 for customer role', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('customer'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    const res = await POST(makeRequest('POST', VALID_PAYLOAD) as any);
    expect(res.status).toBe(403);
  });

  it('creates a category and returns 201 (admin)', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    const res  = await POST(makeRequest('POST', VALID_PAYLOAD) as any);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.slug).toBe(VALID_PAYLOAD.slug);
  });

  it('creates a category and returns 201 (manager)', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('manager'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    const res = await POST(makeRequest('POST', {
      ...VALID_PAYLOAD, slug: 'dining-room', nameEn: 'Dining Room', nameAr: 'غرفة الطعام',
    }) as any);
    expect(res.status).toBe(201);
  });

  it('normalises slug to lowercase with spaces converted to dashes', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    const res  = await POST(makeRequest('POST', { ...VALID_PAYLOAD, slug: '  SOFA Room  ' }) as any);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.data.slug).toBe('sofa-room');
  });

  it('invalidates the categories cache after successful creation', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    await POST(makeRequest('POST', VALID_PAYLOAD) as any);
    expect(mockInvalidateCache).toHaveBeenCalledTimes(1);
  });

  it('returns 409 when slug already exists', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    await POST(makeRequest('POST', VALID_PAYLOAD) as any);          // first
    const res  = await POST(makeRequest('POST', VALID_PAYLOAD) as any); // duplicate
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.success).toBe(false);
  });

  it('does NOT invalidate cache on slug conflict (409)', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    await POST(makeRequest('POST', VALID_PAYLOAD) as any);
    mockInvalidateCache.mockClear();
    await POST(makeRequest('POST', VALID_PAYLOAD) as any); // 409
    expect(mockInvalidateCache).not.toHaveBeenCalled();
  });

  it('returns 400 for missing required fields (no nameEn/nameAr)', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    const res = await POST(makeRequest('POST', { slug: 'valid-slug' }) as any);
    expect(res.status).toBe(400);
  });

  it('returns 400 for slug too short (< 2 chars)', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    const res = await POST(makeRequest('POST', { ...VALID_PAYLOAD, slug: 'a' }) as any);
    expect(res.status).toBe(400);
  });

  it('returns 400 for slug too long (> 60 chars)', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    const res = await POST(makeRequest('POST', { ...VALID_PAYLOAD, slug: 'a'.repeat(61) }) as any);
    expect(res.status).toBe(400);
  });

  it('returns 400 for nameEn too short (< 2 chars)', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    const res = await POST(makeRequest('POST', { ...VALID_PAYLOAD, slug: 'ok-slug', nameEn: 'X' }) as any);
    expect(res.status).toBe(400);
  });

  it('defaults isActive to true when omitted', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    const { isActive: _removed, ...withoutActive } = VALID_PAYLOAD;
    const res  = await POST(makeRequest('POST', withoutActive) as any);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.data.isActive).toBe(true);
  });

  it('defaults sortOrder to 0 when omitted', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    const { sortOrder: _removed, ...withoutSort } = VALID_PAYLOAD;
    const res  = await POST(makeRequest('POST', withoutSort) as any);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.data.sortOrder).toBe(0);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// PATCH /api/v1/admin/categories
// ════════════════════════════════════════════════════════════════════════════
describe('PATCH /api/v1/admin/categories', () => {
  async function seedCategory() {
    const { Category } = await import('@/lib/mongodb');
    return Category.create(VALID_PAYLOAD);
  }

  it('returns 401 when unauthenticated', async () => {
    const cat = await seedCategory();
    mockGetAuthSession.mockResolvedValue(null);
    const { PATCH } = await import('@/app/api/v1/admin/categories/route');
    const res = await PATCH(makeRequest('PATCH', { id: cat._id.toString(), nameEn: 'Updated' }) as any);
    expect(res.status).toBe(401);
  });

  // FIX D-01: support lacks write:product
  it('returns 403 for support role (lacks write:product — FIX D-01)', async () => {
    const cat = await seedCategory();
    mockGetAuthSession.mockResolvedValue(makeSession('support'));
    const { PATCH } = await import('@/app/api/v1/admin/categories/route');
    const res = await PATCH(makeRequest('PATCH', { id: cat._id.toString(), nameEn: 'Updated' }) as any);
    expect(res.status).toBe(403);
  });

  it('returns 403 for customer role', async () => {
    const cat = await seedCategory();
    mockGetAuthSession.mockResolvedValue(makeSession('customer'));
    const { PATCH } = await import('@/app/api/v1/admin/categories/route');
    const res = await PATCH(makeRequest('PATCH', { id: cat._id.toString(), nameEn: 'Updated' }) as any);
    expect(res.status).toBe(403);
  });

  it('updates nameEn and returns 200 (admin)', async () => {
    const cat = await seedCategory();
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { PATCH } = await import('@/app/api/v1/admin/categories/route');
    const res  = await PATCH(makeRequest('PATCH', { id: cat._id.toString(), nameEn: 'Living Space' }) as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.nameEn).toBe('Living Space');
    expect(body.data.nameAr).toBe(VALID_PAYLOAD.nameAr); // unchanged
  });

  it('updates isActive flag (manager)', async () => {
    const cat = await seedCategory();
    mockGetAuthSession.mockResolvedValue(makeSession('manager'));
    const { PATCH } = await import('@/app/api/v1/admin/categories/route');
    const res  = await PATCH(makeRequest('PATCH', { id: cat._id.toString(), isActive: false }) as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.isActive).toBe(false);
  });

  it('updates sortOrder', async () => {
    const cat = await seedCategory();
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { PATCH } = await import('@/app/api/v1/admin/categories/route');
    const res  = await PATCH(makeRequest('PATCH', { id: cat._id.toString(), sortOrder: 99 }) as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.sortOrder).toBe(99);
  });

  it('invalidates the categories cache after successful update', async () => {
    const cat = await seedCategory();
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { PATCH } = await import('@/app/api/v1/admin/categories/route');
    await PATCH(makeRequest('PATCH', { id: cat._id.toString(), nameEn: 'New Name' }) as any);
    expect(mockInvalidateCache).toHaveBeenCalledTimes(1);
  });

  it('returns 404 for non-existent id', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { PATCH } = await import('@/app/api/v1/admin/categories/route');
    const fakeId = new mongoose.Types.ObjectId().toString();
    const res    = await PATCH(makeRequest('PATCH', { id: fakeId, nameEn: 'Ghost' }) as any);
    expect(res.status).toBe(404);
  });

  it('does NOT invalidate cache on 404', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { PATCH } = await import('@/app/api/v1/admin/categories/route');
    const fakeId = new mongoose.Types.ObjectId().toString();
    await PATCH(makeRequest('PATCH', { id: fakeId, nameEn: 'Ghost' }) as any);
    expect(mockInvalidateCache).not.toHaveBeenCalled();
  });

  it('returns 400 when id is missing from body', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { PATCH } = await import('@/app/api/v1/admin/categories/route');
    const res = await PATCH(makeRequest('PATCH', { nameEn: 'No ID' }) as any);
    expect(res.status).toBe(400);
  });

  it('returns 400 for nameEn too short in update', async () => {
    const cat = await seedCategory();
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { PATCH } = await import('@/app/api/v1/admin/categories/route');
    const res = await PATCH(makeRequest('PATCH', { id: cat._id.toString(), nameEn: 'X' }) as any);
    expect(res.status).toBe(400);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// DELETE /api/v1/admin/categories
// ════════════════════════════════════════════════════════════════════════════
describe('DELETE /api/v1/admin/categories', () => {
  async function seedCategory() {
    const { Category } = await import('@/lib/mongodb');
    return Category.create(VALID_PAYLOAD);
  }

  it('returns 401 when unauthenticated', async () => {
    const cat = await seedCategory();
    mockGetAuthSession.mockResolvedValue(null);
    const { DELETE } = await import('@/app/api/v1/admin/categories/route');
    const res = await DELETE(makeRequest('DELETE', { id: cat._id.toString() }) as any);
    expect(res.status).toBe(401);
  });

  it('returns 403 for support role (lacks delete:product)', async () => {
    const cat = await seedCategory();
    mockGetAuthSession.mockResolvedValue(makeSession('support'));
    const { DELETE } = await import('@/app/api/v1/admin/categories/route');
    const res = await DELETE(makeRequest('DELETE', { id: cat._id.toString() }) as any);
    expect(res.status).toBe(403);
  });

  // manager has write:product but delete uses delete:product — blocked
  it('returns 403 for manager role (lacks delete:product)', async () => {
    const cat = await seedCategory();
    mockGetAuthSession.mockResolvedValue(makeSession('manager'));
    const { DELETE } = await import('@/app/api/v1/admin/categories/route');
    const res = await DELETE(makeRequest('DELETE', { id: cat._id.toString() }) as any);
    expect(res.status).toBe(403);
  });

  it('deletes category and returns 200 (admin)', async () => {
    const cat = await seedCategory();
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { DELETE } = await import('@/app/api/v1/admin/categories/route');
    const res  = await DELETE(makeRequest('DELETE', { id: cat._id.toString() }) as any);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.deleted).toBe(true);
  });

  it('category is actually removed from the DB after delete', async () => {
    const cat = await seedCategory();
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { DELETE } = await import('@/app/api/v1/admin/categories/route');
    await DELETE(makeRequest('DELETE', { id: cat._id.toString() }) as any);
    const { Category } = await import('@/lib/mongodb');
    const found = await Category.findById(cat._id);
    expect(found).toBeNull();
  });

  it('invalidates the categories cache after successful delete', async () => {
    const cat = await seedCategory();
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { DELETE } = await import('@/app/api/v1/admin/categories/route');
    await DELETE(makeRequest('DELETE', { id: cat._id.toString() }) as any);
    expect(mockInvalidateCache).toHaveBeenCalledTimes(1);
  });

  it('returns 404 for non-existent id', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { DELETE } = await import('@/app/api/v1/admin/categories/route');
    const fakeId = new mongoose.Types.ObjectId().toString();
    const res    = await DELETE(makeRequest('DELETE', { id: fakeId }) as any);
    expect(res.status).toBe(404);
  });

  it('does NOT invalidate cache on 404', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { DELETE } = await import('@/app/api/v1/admin/categories/route');
    const fakeId = new mongoose.Types.ObjectId().toString();
    await DELETE(makeRequest('DELETE', { id: fakeId }) as any);
    expect(mockInvalidateCache).not.toHaveBeenCalled();
  });

  it('returns 400 when id is missing from body', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { DELETE } = await import('@/app/api/v1/admin/categories/route');
    const res = await DELETE(makeRequest('DELETE', {}) as any);
    expect(res.status).toBe(400);
  });

  it('returns 400 for empty body', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { DELETE } = await import('@/app/api/v1/admin/categories/route');
    const res = await DELETE(new Request('http://localhost/api/v1/admin/categories', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }) as any);
    expect(res.status).toBe(400);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// FIX D-01 — Permission regression suite
// Confirms the copy-paste bug ('read:coupon' / 'write:coupon') is gone and
// the correct permissions ('read:product' / 'write:product') are enforced.
// ════════════════════════════════════════════════════════════════════════════
describe('FIX D-01 — permission regression (read:product / write:product)', () => {
  it('GET allows support (has read:product — semantic fix)', async () => {
    // Under the old bug support would have reached the route via read:coupon,
    // which was incidentally correct but semantically wrong. Now it passes because
    // support explicitly has read:product.
    mockGetAuthSession.mockResolvedValue(makeSession('support'));
    const { GET } = await import('@/app/api/v1/admin/categories/route');
    const res = await GET(makeRequest('GET') as any);
    expect(res.status).toBe(200);
  });

  it('POST blocks support (lacks write:product — correct semantic)', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('support'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    const res = await POST(makeRequest('POST', VALID_PAYLOAD) as any);
    expect(res.status).toBe(403);
  });

  it('PATCH blocks support (lacks write:product — correct semantic)', async () => {
    const { Category } = await import('@/lib/mongodb');
    const cat = await Category.create(VALID_PAYLOAD);
    mockGetAuthSession.mockResolvedValue(makeSession('support'));
    const { PATCH } = await import('@/app/api/v1/admin/categories/route');
    const res = await PATCH(makeRequest('PATCH', { id: cat._id.toString(), nameEn: 'Hack' }) as any);
    expect(res.status).toBe(403);
  });

  it('POST allows manager (has write:product — was always the intent)', async () => {
    mockGetAuthSession.mockResolvedValue(makeSession('manager'));
    const { POST } = await import('@/app/api/v1/admin/categories/route');
    const res = await POST(makeRequest('POST', VALID_PAYLOAD) as any);
    expect(res.status).toBe(201);
  });

  it('DELETE blocks manager (lacks delete:product — admin only)', async () => {
    const { Category } = await import('@/lib/mongodb');
    const cat = await Category.create(VALID_PAYLOAD);
    mockGetAuthSession.mockResolvedValue(makeSession('manager'));
    const { DELETE } = await import('@/app/api/v1/admin/categories/route');
    const res = await DELETE(makeRequest('DELETE', { id: cat._id.toString() }) as any);
    expect(res.status).toBe(403);
  });

  it('DELETE allows admin (has delete:product)', async () => {
    const { Category } = await import('@/lib/mongodb');
    const cat = await Category.create(VALID_PAYLOAD);
    mockGetAuthSession.mockResolvedValue(makeSession('admin'));
    const { DELETE } = await import('@/app/api/v1/admin/categories/route');
    const res = await DELETE(makeRequest('DELETE', { id: cat._id.toString() }) as any);
    expect(res.status).toBe(200);
  });
});
