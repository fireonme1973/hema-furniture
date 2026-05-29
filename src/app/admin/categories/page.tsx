'use client';
// src/app/admin/categories/page.tsx — CVHema
// Admin UI for managing product categories (display names EN/AR + slug).
import { useState } from 'react';
import useSWR from 'swr';
import toast from 'react-hot-toast';
import { apiFetch } from '@/lib/fetchWithCsrf';

interface Category {
  _id: string;
  slug: string;
  nameEn: string;
  nameAr: string;
  isActive: boolean;
  sortOrder: number;
}

const fetcher = (u: string) => fetch(u).then(r => r.json());

const EMPTY = { slug: '', nameEn: '', nameAr: '', isActive: true, sortOrder: 0 };

// Default built-in categories that ship with the product schema
const BUILTIN = [
  { slug: 'living',  nameEn: 'Living Room', nameAr: 'غرفة الجلوس' },
  { slug: 'bedroom', nameEn: 'Bedroom',     nameAr: 'غرفة النوم'  },
  { slug: 'dining',  nameEn: 'Dining',      nameAr: 'غرفة الطعام' },
  { slug: 'office',  nameEn: 'Office',      nameAr: 'المكتب'       },
  { slug: 'outdoor', nameEn: 'Outdoor',     nameAr: 'خارجي'        },
];

export default function AdminCategories() {
  const { data, mutate } = useSWR<{ success: boolean; data: { categories: Category[] } }>(
    '/api/v1/admin/categories', fetcher
  );
  const categories: Category[] = data?.data?.categories ?? [];

  const [form, setForm]   = useState({ ...EMPTY });
  const [editing, setEd]  = useState<Category | null>(null);
  const [saving, setSav]  = useState(false);

  const resetForm = () => { setForm({ ...EMPTY }); setEd(null); };

  const startEdit = (cat: Category) => {
    setEd(cat);
    setForm({ slug: cat.slug, nameEn: cat.nameEn, nameAr: cat.nameAr,
              isActive: cat.isActive, sortOrder: cat.sortOrder });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.slug || !form.nameEn || !form.nameAr) {
      toast.error('All fields are required');
      return;
    }
    setSav(true);
    try {
      const method = editing ? 'PATCH' : 'POST';
      const body   = editing ? { ...form, id: editing._id } : form;
      const res    = await apiFetch('/api/v1/admin/categories', {
        method, body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!json.success) { toast.error(json.error ?? 'Error'); return; }
      toast.success(editing ? 'Category updated' : 'Category created');
      mutate();
      resetForm();
    } catch {
      toast.error('Network error');
    } finally {
      setSav(false);
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (!confirm(`Delete "${name}"?`)) return;
    const res  = await apiFetch('/api/v1/admin/categories', { method: 'DELETE', body: JSON.stringify({ id }) });
    const json = await res.json();
    if (json.success) { toast.success('Deleted'); mutate(); }
    else toast.error(json.error ?? 'Error');
  };

  return (
    <div className="max-w-4xl">
      <h1 className="font-serif text-3xl text-[#1A1208] dark:text-[#F0EBE2] mb-1">Categories</h1>
      <p className="text-sm text-gray-400 mb-8">Manage product categories shown in shop filters and product forms.</p>

      {/* Form */}
      <div className="bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-2xl p-6 mb-8">
        <h2 className="font-serif text-xl text-[#1A1208] dark:text-[#F0EBE2] mb-4">
          {editing ? `Edit: ${editing.nameEn}` : 'Add New Category'}
        </h2>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Slug (URL key)</label>
            <input value={form.slug} onChange={e => setForm(p => ({ ...p, slug: e.target.value }))}
              placeholder="e.g. bedrooms"
              className="w-full rounded-lg border border-[#D0C4B4] dark:border-[#3A2D20] px-3 py-2 text-sm bg-white dark:bg-[#0E0904] focus:outline-none focus:border-[#B8935A]"
              disabled={!!editing}
            />
            {editing && <p className="text-xs text-gray-400 mt-1">Slug cannot be changed after creation.</p>}
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Sort Order</label>
            <input type="number" value={form.sortOrder}
              onChange={e => setForm(p => ({ ...p, sortOrder: parseInt(e.target.value) || 0 }))}
              className="w-full rounded-lg border border-[#D0C4B4] dark:border-[#3A2D20] px-3 py-2 text-sm bg-white dark:bg-[#0E0904] focus:outline-none focus:border-[#B8935A]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Name (English)</label>
            <input value={form.nameEn} onChange={e => setForm(p => ({ ...p, nameEn: e.target.value }))}
              placeholder="e.g. Bedrooms"
              className="w-full rounded-lg border border-[#D0C4B4] dark:border-[#3A2D20] px-3 py-2 text-sm bg-white dark:bg-[#0E0904] focus:outline-none focus:border-[#B8935A]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Name (Arabic)</label>
            <input value={form.nameAr} onChange={e => setForm(p => ({ ...p, nameAr: e.target.value }))}
              placeholder="غرف نوم" dir="rtl"
              className="w-full rounded-lg border border-[#D0C4B4] dark:border-[#3A2D20] px-3 py-2 text-sm bg-white dark:bg-[#0E0904] focus:outline-none focus:border-[#B8935A]"
            />
          </div>
          <div className="flex items-center gap-2 col-span-full">
            <input type="checkbox" id="isActive" checked={form.isActive}
              onChange={e => setForm(p => ({ ...p, isActive: e.target.checked }))}
              className="accent-[#B8935A]"
            />
            <label htmlFor="isActive" className="text-sm text-gray-600 dark:text-gray-300">Active (shown in shop filters)</label>
          </div>
          <div className="col-span-full flex gap-3">
            <button type="submit" disabled={saving}
              className="bg-[#B8935A] hover:bg-[#D4B07A] text-white px-6 py-2 rounded-xl text-sm font-semibold transition-colors disabled:opacity-50">
              {saving ? 'Saving...' : editing ? 'Update Category' : 'Add Category'}
            </button>
            {editing && (
              <button type="button" onClick={resetForm}
                className="border border-[#D0C4B4] dark:border-[#3A2D20] text-gray-600 dark:text-gray-300 px-6 py-2 rounded-xl text-sm transition-colors hover:bg-gray-50 dark:hover:bg-white/5">
                Cancel
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Built-in categories note */}
      <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-4 mb-6">
        <p className="text-sm text-amber-800 dark:text-amber-300 font-semibold mb-2">Built-in Categories (schema defaults)</p>
        <p className="text-xs text-amber-700 dark:text-amber-400 mb-3">
          These 5 categories are hardcoded in the product validation schema. They are always available in product forms.
          Adding a custom category below allows new display names/slugs for the shop UI.
        </p>
        <div className="flex flex-wrap gap-2">
          {BUILTIN.map(b => (
            <span key={b.slug} className="px-3 py-1 bg-amber-100 dark:bg-amber-800/30 border border-amber-300 dark:border-amber-700 rounded-lg text-xs font-mono">
              {b.slug} — {b.nameEn} / {b.nameAr}
            </span>
          ))}
        </div>
      </div>

      {/* Categories table */}
      <div className="bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E8DDD0] dark:border-[#2A1F14] flex items-center justify-between">
          <h2 className="font-serif text-xl text-[#1A1208] dark:text-[#F0EBE2]">Custom Categories</h2>
          <span className="text-sm text-gray-400">{categories.length} added</span>
        </div>
        {categories.length === 0 ? (
          <div className="px-6 py-12 text-center text-gray-400">
            <div className="text-4xl mb-3">🗂️</div>
            <p className="text-sm">No custom categories yet. Add one above.</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-[#FAF8F5] dark:bg-[#0E0904]">
              <tr>
                <th className="text-left px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Slug</th>
                <th className="text-left px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">English</th>
                <th className="text-left px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Arabic</th>
                <th className="text-left px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Status</th>
                <th className="text-right px-6 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Actions</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((cat, i) => (
                <tr key={cat._id} className={`border-t border-[#E8DDD0] dark:border-[#2A1F14] ${i % 2 === 0 ? '' : 'bg-[#FAF8F5]/50 dark:bg-white/2'}`}>
                  <td className="px-6 py-3 font-mono text-[#B8935A]">{cat.slug}</td>
                  <td className="px-6 py-3 text-[#1A1208] dark:text-[#F0EBE2]">{cat.nameEn}</td>
                  <td className="px-6 py-3 text-[#1A1208] dark:text-[#F0EBE2]" dir="rtl">{cat.nameAr}</td>
                  <td className="px-6 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${cat.isActive ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' : 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400'}`}>
                      {cat.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-6 py-3 text-right">
                    <button onClick={() => startEdit(cat)} className="text-xs text-[#B8935A] hover:underline mr-4">Edit</button>
                    <button onClick={() => handleDelete(cat._id, cat.nameEn)} className="text-xs text-red-500 hover:underline">Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
