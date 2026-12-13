import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma/client';
import { parsePaginationQuery, buildPaginationMeta } from '../lib/pagination';

export async function getCategories() {
  return prisma.category.findMany({ orderBy: { name: 'asc' } });
}

// A price filter that is not a number >= 0 is ignored; huge values are capped above the column maximum
function priceBound(value: string | string[] | undefined) {
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const price = Number(value);
  return Number.isFinite(price) && price >= 0 ? Math.min(price, 1e9) : undefined;
}

const PRODUCT_SORTS: Record<string, Prisma.ProductOrderByWithRelationInput[]> = {
  newest: [{ createdAt: 'desc' }],
  price_asc: [{ price: 'asc' }],
  price_desc: [{ price: 'desc' }],
  name_asc: [{ name: 'asc' }, { id: 'asc' }],
  name_desc: [{ name: 'desc' }, { id: 'asc' }],
};

export async function getProducts(query: Record<string, string | string[] | undefined>) {
  const { page, limit, skip } = parsePaginationQuery(query);
  const search = String(query.search || '');
  const categoryIds = String(query.categoryId || '').split(',').map((id) => id.trim()).filter(Boolean);
  const sort = String(query.sort || 'newest');

  const where = {
    deletedAt: null,
    isActive: true,
    ...(search ? { name: { contains: search, mode: 'insensitive' as const } } : {}),
    ...(categoryIds.length ? { categoryId: { in: categoryIds } } : {}),
    ...(query.inStock === 'true' ? { stock: { gt: 0 } } : {}),
    price: { gte: priceBound(query.minPrice), lte: priceBound(query.maxPrice) },
  };

  const orderBy = Object.prototype.hasOwnProperty.call(PRODUCT_SORTS, sort) ? PRODUCT_SORTS[sort] : PRODUCT_SORTS.newest;

  const [products, total] = await Promise.all([
    prisma.product.findMany({ where, orderBy, skip, take: limit, include: { category: true } }),
    prisma.product.count({ where }),
  ]);

  return { products, meta: buildPaginationMeta(total, page, limit) };
}

export async function getProductById(id: string) {
  const product = await prisma.product.findFirst({
    where: { id, deletedAt: null, isActive: true },
    include: { category: true },
  });
  if (!product) throw Object.assign(new Error('Product not found'), { status: 404 });
  return product;
}
