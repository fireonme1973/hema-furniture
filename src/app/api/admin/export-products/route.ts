// src/app/api/admin/export-products/route.ts
// Hemaxxx5: eliminated all `any` casts — introduced ProductLean interface.
import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { connectDB, Product } from '@/lib/mongodb';
import ExcelJS from 'exceljs';

/** Lean shape of a Product document for export purposes. */
interface ProductLean {
  _id:           unknown;
  nameEn?:       string;
  nameAr?:       string;
  descEn?:       string;
  descAr?:       string;
  price?:        number;
  oldPrice?:     number;
  category?:     { main?: string } | string;
  stock?:        number;
  badge?:        string;
  material?:     string;
  materialAr?:   string;
  colors?:       unknown[];
  tags?:         unknown[];
  warrantyYears?: number | string;
  isActive?:     boolean;
  isFeatured?:   boolean;
  sku?:          string;
  slug?:         string;
  rating?:       number;
  reviewCount?:  number;
}

export const GET = withErrorHandler(async (req: NextRequest) => {
  const authz = await requirePermission(req, 'write:product');
  if (!authz.ok) return authz.response;

  await connectDB();

  const url = new URL(req.url);
  const category = url.searchParams.get('category') || '';
  const isActive = url.searchParams.get('isActive');

  const filter: Record<string, unknown> = {};
  if (category) filter['category.main'] = category;
  if (isActive !== null && isActive !== '') filter.isActive = isActive === 'true';

  const products = await Product.find(filter)
    .sort({ createdAt: -1 })
    .limit(2000)
    .lean() as ProductLean[];

  if (products.length === 0) {
    return NextResponse.json({ success: false, error: 'لا توجد منتجات للتصدير' }, { status: 404 });
  }

  const rows = products.map(p => ({
    nameEn:        p.nameEn ?? '',
    nameAr:        p.nameAr ?? '',
    descEn:        p.descEn ?? '',
    descAr:        p.descAr ?? '',
    price:         p.price ?? 0,
    oldPrice:      p.oldPrice ?? '',
    category:      typeof p.category === 'object' ? (p.category?.main ?? '') : (p.category ?? ''),
    stock:         p.stock ?? 0,
    badge:         p.badge ?? '',
    material:      p.material ?? '',
    materialAr:    p.materialAr ?? '',
    colors:        Array.isArray(p.colors) ? p.colors.join(',') : '',
    tags:          Array.isArray(p.tags) ? p.tags.join(',') : '',
    warrantyYears: p.warrantyYears ?? '',
    isActive:      p.isActive !== false ? 'true' : 'false',
    isFeatured:    p.isFeatured === true ? 'true' : 'false',
    sku:           p.sku ?? '',
    slug:          p.slug ?? '',
    rating:        p.rating ?? 0,
    reviewCount:   p.reviewCount ?? 0,
  }));

  const workbook  = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Products');

  worksheet.columns = [
    { header: 'nameEn',        key: 'nameEn',        width: 22 },
    { header: 'nameAr',        key: 'nameAr',        width: 22 },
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
    { header: 'sku',           key: 'sku',           width: 16 },
    { header: 'slug',          key: 'slug',          width: 20 },
    { header: 'rating',        key: 'rating',        width: 8  },
    { header: 'reviewCount',   key: 'reviewCount',   width: 10 },
  ];
  worksheet.addRows(rows);

  const summarySheet = workbook.addWorksheet('Summary');
  summarySheet.columns = [
    { header: 'Info',  key: 'Info',  width: 20 },
    { header: 'Value', key: 'Value', width: 20 },
  ];
  summarySheet.addRows([
    { Info: 'Total Products',    Value: products.length },
    { Info: 'Active Products',   Value: products.filter(p => p.isActive !== false).length },
    { Info: 'Featured Products', Value: products.filter(p => p.isFeatured === true).length },
    { Info: 'Export Date',       Value: new Date().toLocaleDateString('ar-EG') },
    { Info: 'Export Time',       Value: new Date().toLocaleTimeString('ar-EG') },
  ]);

  const buffer   = await workbook.xlsx.writeBuffer();
  const filename = `hema-products-${new Date().toISOString().slice(0, 10)}.xlsx`;

  return new NextResponse(buffer as Buffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
});
