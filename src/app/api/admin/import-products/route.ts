// src/app/api/admin/import-products/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { connectDB, Product, nextSeq } from '@/lib/mongodb';
import { invalidateProductCache } from '@/services/product.service';
import { sanitize } from '@/lib/sanitize';
import slugify from 'slugify';
import crypto from 'crypto';
import ExcelJS from 'exceljs';

const VALID_CATEGORIES = ['living', 'bedroom', 'dining', 'office', 'outdoor'] as const;
const VALID_BADGES = ['New', 'Sale', 'Best Seller', 'Limited'] as const;
type Category = typeof VALID_CATEGORIES[number];
type Badge = typeof VALID_BADGES[number];

interface ParsedRow {
  nameEn: string;
  nameAr: string;
  descEn?: string;
  descAr?: string;
  price: number;
  oldPrice?: number;
  category: Category;
  stock: number;
  badge?: Badge;
  material?: string;
  materialAr?: string;
  colors?: string[];
  tags?: string[];
  warrantyYears?: number;
  isActive: boolean;
  isFeatured: boolean;
}

interface RowError {
  row: number;
  nameEn: string;
  error: string;
}

function parseRow(raw: Record<string, unknown>, rowIndex: number): { data: ParsedRow } | { error: RowError } {
  const nameEn = sanitize(String(raw['nameEn'] || raw['Name EN'] || raw['name_en'] || '').trim());
  const nameAr = sanitize(String(raw['nameAr'] || raw['Name AR'] || raw['name_ar'] || '').trim());

  if (!nameEn) return { error: { row: rowIndex, nameEn: nameEn || '(empty)', error: 'nameEn (الاسم الإنجليزي) مطلوب' } };
  if (!nameAr) return { error: { row: rowIndex, nameEn, error: 'nameAr (الاسم العربي) مطلوب' } };

  const priceRaw = Number(raw['price'] || raw['Price'] || 0);
  if (!priceRaw || priceRaw <= 0) return { error: { row: rowIndex, nameEn, error: 'price يجب أن يكون رقماً موجباً' } };

  const catRaw = String(raw['category'] || raw['Category'] || '').toLowerCase().trim() as Category;
  if (!VALID_CATEGORIES.includes(catRaw)) {
    return { error: { row: rowIndex, nameEn, error: `category غير صحيح. القيم المسموحة: ${VALID_CATEGORIES.join(', ')}` } };
  }

  const badgeRaw = String(raw['badge'] || raw['Badge'] || '').trim() as Badge;
  const badge = VALID_BADGES.includes(badgeRaw) ? badgeRaw : undefined;

  const colorsRaw = String(raw['colors'] || raw['Colors'] || '').trim();
  const colors = colorsRaw ? colorsRaw.split(',').map(c => c.trim()).filter(Boolean) : [];

  const tagsRaw = String(raw['tags'] || raw['Tags'] || '').trim();
  const tags = tagsRaw ? tagsRaw.split(',').map(t => t.trim()).filter(Boolean) : [];

  return {
    data: {
      nameEn,
      nameAr,
      descEn: sanitize(String(raw['descEn'] || raw['Desc EN'] || raw['desc_en'] || '').trim()),
      descAr: sanitize(String(raw['descAr'] || raw['Desc AR'] || raw['desc_ar'] || '').trim()),
      price: priceRaw,
      oldPrice: raw['oldPrice'] || raw['Old Price'] || raw['old_price']
        ? Number(raw['oldPrice'] || raw['Old Price'] || raw['old_price'])
        : undefined,
      category: catRaw,
      stock: Math.max(0, Math.floor(Number(raw['stock'] || raw['Stock'] || 0))),
      badge,
      material: sanitize(String(raw['material'] || raw['Material'] || '').trim()) || undefined,
      materialAr: sanitize(String(raw['materialAr'] || raw['Material AR'] || raw['material_ar'] || '').trim()) || undefined,
      colors,
      tags,
      warrantyYears: raw['warrantyYears'] || raw['Warranty Years'] || raw['warranty_years']
        ? Math.max(0, Math.min(20, Number(raw['warrantyYears'] || raw['Warranty Years'] || raw['warranty_years'])))
        : undefined,
      isActive: String(raw['isActive'] || raw['Is Active'] || raw['is_active'] || 'true').toLowerCase() !== 'false',
      isFeatured: String(raw['isFeatured'] || raw['Is Featured'] || raw['is_featured'] || 'false').toLowerCase() === 'true',
    },
  };
}

async function createProductFromRow(row: ParsedRow): Promise<{ ok: boolean; error?: string }> {
  const baseSlug = slugify(row.nameEn, { lower: true, strict: true }) || `product-${Date.now()}`;
  const catCode = row.category.toUpperCase().slice(0, 3);

  for (let attempt = 0; attempt < 3; attempt++) {
    const suffix = attempt > 0 ? `-${crypto.randomBytes(4).toString('hex')}` : '';
    const slug = `${baseSlug}${suffix}`;
    const seq = await nextSeq('product_sku');
    const sku = `HEM-${catCode}-${String(seq).padStart(4, '0')}`;

    try {
      await Product.create({
        ...row,
        slug,
        sku,
        category: { main: row.category },
        images: ['/images/product-placeholder.svg'],
        rating: 0,
        reviewCount: 0,
      });
      return { ok: true };
    } catch (e: unknown) {
      const err = e as { code?: number };
      if (err?.code === 11000 && attempt < 2) continue;
      return { ok: false, error: `فشل إنشاء المنتج: ${(e as Error).message}` };
    }
  }
  return { ok: false, error: 'تعذّر إنشاء slug فريد بعد 3 محاولات' };
}

// Helper: parse an xlsx buffer into an array of row objects using exceljs
async function parseXlsxBuffer(buffer: Buffer): Promise<Record<string, unknown>[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.worksheets[0];

  const headers: string[] = [];
  const rows: Record<string, unknown>[] = [];

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) {
      row.eachCell((cell) => headers.push(String(cell.value ?? '')));
    } else {
      const obj: Record<string, unknown> = {};
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        obj[headers[colNumber - 1]] = cell.value;
      });
      rows.push(obj);
    }
  });

  return rows;
}

export const POST = withErrorHandler(async (req: NextRequest) => {
  const authz = await requirePermission(req, 'write:product');
  if (!authz.ok) return authz.response;

  const formData = await req.formData();
  const file = formData.get('file') as File | null;

  if (!file) {
    return NextResponse.json({ success: false, error: 'لم يتم إرفاق ملف' }, { status: 400 });
  }

  if (file.size > 5 * 1024 * 1024) {
    return NextResponse.json({ success: false, error: 'حجم الملف يجب أن يكون أقل من 5 ميجابايت' }, { status: 400 });
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  let rows: Record<string, unknown>[];
  try {
    rows = await parseXlsxBuffer(buffer);
  } catch {
    return NextResponse.json({ success: false, error: 'تعذّر قراءة الملف. تأكد أنه ملف Excel (.xlsx) صحيح.' }, { status: 400 });
  }

  if (rows.length === 0) {
    return NextResponse.json({ success: false, error: 'الملف فارغ — لا توجد صفوف للاستيراد' }, { status: 400 });
  }

  // V098 FIX MED-03: raised to 1,000 and added explicit MAX constant (was hard-coded 500)
  const MAX_IMPORT_ROWS = 1_000;
  if (rows.length > MAX_IMPORT_ROWS) {
    return NextResponse.json({ success: false, error: `الحد الأقصى ${MAX_IMPORT_ROWS} منتج في كل عملية استيراد — قسّم الملف واستورد على دفعات` }, { status: 413 });
  }

  const parsed: ParsedRow[] = [];
  const parseErrors: RowError[] = [];

  for (let i = 0; i < rows.length; i++) {
    const result = parseRow(rows[i], i + 2);
    if ('error' in result) {
      parseErrors.push(result.error);
    } else {
      parsed.push(result.data);
    }
  }

  if (parseErrors.length === rows.length) {
    return NextResponse.json({
      success: false,
      error: 'جميع الصفوف تحتوي على أخطاء',
      details: { parseErrors },
    }, { status: 422 });
  }

  await connectDB();

  const created: string[] = [];
  const createErrors: Array<{ row: number; nameEn: string; error: string }> = [];

  for (let i = 0; i < parsed.length; i++) {
    const result = await createProductFromRow(parsed[i]);
    if (result.ok) {
      created.push(parsed[i].nameEn);
    } else {
      createErrors.push({ row: i + 2, nameEn: parsed[i].nameEn, error: result.error || 'خطأ غير معروف' });
    }
  }

  await invalidateProductCache();

  return NextResponse.json({
    success: true,
    data: {
      total: rows.length,
      created: created.length,
      parseErrors: parseErrors.length,
      createErrors: createErrors.length,
      errors: [...parseErrors, ...createErrors],
    },
  });
});

// GET: download import template
export const GET = withErrorHandler(async (req: NextRequest) => {
  const authz = await requirePermission(req, 'write:product');
  if (!authz.ok) return authz.response;

  const workbook = new ExcelJS.Workbook();

  const worksheet = workbook.addWorksheet('Products');
  worksheet.columns = [
    { header: 'nameEn',        key: 'nameEn',        width: 20 },
    { header: 'nameAr',        key: 'nameAr',        width: 20 },
    { header: 'descEn',        key: 'descEn',        width: 30 },
    { header: 'descAr',        key: 'descAr',        width: 30 },
    { header: 'price',         key: 'price',         width: 10 },
    { header: 'oldPrice',      key: 'oldPrice',      width: 10 },
    { header: 'category',      key: 'category',      width: 12 },
    { header: 'stock',         key: 'stock',         width: 8  },
    { header: 'badge',         key: 'badge',         width: 12 },
    { header: 'material',      key: 'material',      width: 18 },
    { header: 'materialAr',    key: 'materialAr',    width: 18 },
    { header: 'colors',        key: 'colors',        width: 20 },
    { header: 'tags',          key: 'tags',          width: 25 },
    { header: 'warrantyYears', key: 'warrantyYears', width: 12 },
    { header: 'isActive',      key: 'isActive',      width: 10 },
    { header: 'isFeatured',    key: 'isFeatured',    width: 12 },
  ];
  worksheet.addRow({
    nameEn: 'Modern Sofa', nameAr: 'أريكة عصرية',
    descEn: 'A comfortable modern sofa', descAr: 'أريكة عصرية مريحة',
    price: 1500, oldPrice: 2000, category: 'living', stock: 10,
    badge: 'New', material: 'Wood & Fabric', materialAr: 'خشب وقماش',
    colors: 'Beige,Brown', tags: 'sofa,modern,living room',
    warrantyYears: 2, isActive: true, isFeatured: false,
  });

  const instrSheet = workbook.addWorksheet('Instructions');
  instrSheet.columns = [
    { header: 'Field',       key: 'Field',       width: 15 },
    { header: 'Required',    key: 'Required',    width: 10 },
    { header: 'Description', key: 'Description', width: 45 },
    { header: 'Example',     key: 'Example',     width: 25 },
  ];
  instrSheet.addRows([
    { Field: 'nameEn',        Required: 'Yes', Description: 'Product name in English',                                    Example: 'Modern Sofa'    },
    { Field: 'nameAr',        Required: 'Yes', Description: 'Product name in Arabic (اسم المنتج بالعربية)',               Example: 'أريكة عصرية'    },
    { Field: 'price',         Required: 'Yes', Description: 'Price (number)',                                             Example: '1500'           },
    { Field: 'category',      Required: 'Yes', Description: 'One of: living, bedroom, dining, office, outdoor',           Example: 'living'         },
    { Field: 'descEn',        Required: 'No',  Description: 'Description in English',                                    Example: 'A comfortable sofa' },
    { Field: 'descAr',        Required: 'No',  Description: 'Description in Arabic',                                     Example: 'أريكة مريحة'    },
    { Field: 'oldPrice',      Required: 'No',  Description: 'Original price before discount',                            Example: '2000'           },
    { Field: 'stock',         Required: 'No',  Description: 'Stock quantity (default: 0)',                               Example: '10'             },
    { Field: 'badge',         Required: 'No',  Description: 'One of: New, Sale, Best Seller, Limited',                   Example: 'New'            },
    { Field: 'material',      Required: 'No',  Description: 'Material in English',                                       Example: 'Wood & Fabric'  },
    { Field: 'materialAr',    Required: 'No',  Description: 'Material in Arabic',                                        Example: 'خشب وقماش'      },
    { Field: 'colors',        Required: 'No',  Description: 'Comma-separated colors',                                    Example: 'Beige,Brown'    },
    { Field: 'tags',          Required: 'No',  Description: 'Comma-separated tags',                                      Example: 'sofa,modern'    },
    { Field: 'warrantyYears', Required: 'No',  Description: 'Warranty in years (0-20)',                                  Example: '2'              },
    { Field: 'isActive',      Required: 'No',  Description: 'true or false (default: true)',                             Example: 'true'           },
    { Field: 'isFeatured',    Required: 'No',  Description: 'true or false (default: false)',                            Example: 'false'          },
  ]);

  const buffer = await workbook.xlsx.writeBuffer();

  return new NextResponse(buffer as Buffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="hema-products-template.xlsx"',
    },
  });
});
