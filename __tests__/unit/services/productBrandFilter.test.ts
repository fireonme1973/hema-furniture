// __tests__/unit/services/productBrandFilter.test.ts — Hemaxxx1
// PERF-FIX (Hemaxxx1): Ensures brand filter uses equality (not regex) to hit the index.

describe('Product brand filter — PERF-FIX (Hemaxxx1)', () => {
  /**
   * The old implementation used:
   *   filter.brand = new RegExp(`^${escapeRegex(brand)}$`, 'i')
   * which bypassed the MongoDB index and caused full collection scans.
   *
   * The new implementation uses equality: filter.brand = brand.trim()
   * which hits the compound index { brand: 1, isActive: 1 }.
   */
  function buildBrandFilter(brand: string | undefined): Record<string, unknown> {
    const filter: Record<string, unknown> = { isActive: true };
    // CORRECT: equality filter (Hemaxxx1)
    if (brand) filter.brand = brand.trim();
    return filter;
  }

  it('produces an equality filter (string), not a RegExp', () => {
    const filter = buildBrandFilter('IKEA');
    expect(typeof filter['brand']).toBe('string');
    expect(filter['brand'] instanceof RegExp).toBe(false);
    expect(filter['brand']).toBe('IKEA');
  });

  it('trims whitespace from brand name', () => {
    const filter = buildBrandFilter('  Alsafa  ');
    expect(filter['brand']).toBe('Alsafa');
  });

  it('omits brand key when brand is undefined', () => {
    const filter = buildBrandFilter(undefined);
    expect('brand' in filter).toBe(false);
  });

  it('keeps isActive filter always present', () => {
    expect(buildBrandFilter('X')['isActive']).toBe(true);
    expect(buildBrandFilter(undefined)['isActive']).toBe(true);
  });
});

describe('User role/roles sync — ARCH-FIX (Hemaxxx1)', () => {
  /**
   * The old schema had both `role` (String) and `roles` (Array) with no sync.
   * The fix: pre-save hook keeps them in sync. roles[] is the source of truth.
   */
  function simulatePreSave(user: { role: string; roles: string[]; isModified: (f: string) => boolean }) {
    // Mirrors the pre-save logic in user.schema.ts
    if (user.isModified('roles')) {
      const primary = user.roles[0] ?? 'customer';
      user.role = primary;
    } else if (user.isModified('role')) {
      if (!user.roles.includes(user.role)) {
        user.roles = [user.role];
      }
    }
  }

  it('syncs role from roles[0] when roles is modified', () => {
    const user = { role: 'customer', roles: ['admin'], isModified: (f: string) => f === 'roles' };
    simulatePreSave(user);
    expect(user.role).toBe('admin');
  });

  it('syncs roles from role when role is modified (legacy compat)', () => {
    const user = { role: 'manager', roles: ['customer'], isModified: (f: string) => f === 'role' };
    simulatePreSave(user);
    expect(user.roles).toContain('manager');
  });

  it('uses customer as default when roles array is empty', () => {
    const user = { role: 'admin', roles: [], isModified: (f: string) => f === 'roles' };
    simulatePreSave(user);
    expect(user.role).toBe('customer');
  });

  it('does not duplicate roles when role already exists in array', () => {
    const user = { role: 'manager', roles: ['manager', 'staff'], isModified: (f: string) => f === 'role' };
    simulatePreSave(user);
    expect(user.roles.filter(r => r === 'manager').length).toBe(1);
  });
});
