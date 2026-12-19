import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma/client';
import { parsePaginationQuery, buildPaginationMeta } from '../lib/pagination';
import { ratingStats } from './review.service';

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

// minRating is a whole number from 1 to 5; anything else is ignored
function ratingBound(value: string | string[] | undefined) {
  if (typeof value !== 'string' || !/^[1-5]$/.test(value.trim())) return undefined;
  return Number(value);
}

async function withRatings<T extends { id: string }>(products: T[]) {
  const stats = await ratingStats(products.map((p) => p.id));
  return products.map((p) => ({ ...p, ...stats.get(p.id)! }));
}

export async function getProducts(query: Record<string, string | string[] | undefined>) {
  const { page, limit, skip } = parsePaginationQuery(query);
  const search = String(query.search || '');
  const categoryIds = String(query.categoryId || '').split(',').map((id) => id.trim()).filter(Boolean);
  const sort = String(query.sort || 'newest');
  const minRating = ratingBound(query.minRating);

  const where: Prisma.ProductWhereInput = {
    deletedAt: null,
    isActive: true,
    ...(search ? { name: { contains: search, mode: 'insensitive' as const } } : {}),
    ...(categoryIds.length ? { categoryId: { in: categoryIds } } : {}),
    ...(query.inStock === 'true' ? { stock: { gt: 0 } } : {}),
    price: { gte: priceBound(query.minPrice), lte: priceBound(query.maxPrice) },
  };

  if (minRating) {
    const rated = await prisma.review.groupBy({
      by: ['productId'],
      // The shown average is rounded to one decimal, so 3.95 shows as 4.0 and must count as 4
      having: { rating: { _avg: { gte: minRating - 0.05 } } },
    });
    where.id = { in: rated.map((row) => row.productId) };
  }

  if (sort === 'rating') {
    // Best average first, then more reviews, unrated last. Averages cannot be sorted in the query.
    const all = await prisma.product.findMany({ where, include: { category: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    const ranked = (await withRatings(all)).sort(
      (a, b) =>
        (b.ratingAverage ?? 0) - (a.ratingAverage ?? 0) || b.reviewCount - a.reviewCount,
    );
    return { products: ranked.slice(skip, skip + limit), meta: buildPaginationMeta(all.length, page, limit) };
  }

  const orderBy = Object.prototype.hasOwnProperty.call(PRODUCT_SORTS, sort) ? PRODUCT_SORTS[sort] : PRODUCT_SORTS.newest;

  const [products, total] = await Promise.all([
    prisma.product.findMany({ where, orderBy, skip, take: limit, include: { category: true } }),
    prisma.product.count({ where }),
  ]);

  return { products: await withRatings(products), meta: buildPaginationMeta(total, page, limit) };
}

export async function getProductById(id: string) {
  const product = await prisma.product.findFirst({
    where: { id, deletedAt: null, isActive: true },
    include: { category: true },
  });
  if (!product) throw Object.assign(new Error('Product not found'), { status: 404 });
  return (await withRatings([product]))[0];
}
