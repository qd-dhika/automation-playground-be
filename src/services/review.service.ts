import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma/client';
import { parsePaginationQuery, buildPaginationMeta } from '../lib/pagination';

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });

export interface ReviewInput {
  rating: number;
  title: string | null;
  body: string;
}

export const roundAverage = (average: number) => Math.round(average * 10) / 10;

// Average (1 decimal, null without reviews) and count for each of the given products
export async function ratingStats(productIds: string[]) {
  const stats = new Map<string, { ratingAverage: number | null; reviewCount: number }>();
  for (const id of productIds) stats.set(id, { ratingAverage: null, reviewCount: 0 });
  if (!productIds.length) return stats;
  const rows = await prisma.review.groupBy({
    by: ['productId'],
    where: { productId: { in: productIds } },
    _avg: { rating: true },
    _count: { _all: true },
  });
  for (const row of rows) {
    stats.set(row.productId, {
      ratingAverage: row._avg.rating === null ? null : roundAverage(row._avg.rating),
      reviewCount: row._count._all,
    });
  }
  return stats;
}

// "Dika Pratama Putra" -> "Dika P."; never anything that looks like an email
export function authorName(name: string): string {
  const parts = name.trim().split(/\s+/).filter((part) => part && !part.includes('@'));
  if (!parts.length) return 'Customer';
  const [first, ...rest] = parts;
  const last = rest[rest.length - 1];
  return last ? `${first} ${Array.from(last)[0].toUpperCase()}.` : first;
}

type ReviewWithUser = Prisma.ReviewGetPayload<{ include: { user: { select: { name: true } } } }>;

function present(review: ReviewWithUser, viewerId?: string) {
  return {
    id: review.id,
    rating: review.rating,
    title: review.title,
    body: review.body,
    createdAt: review.createdAt,
    author: authorName(review.user.name),
    mine: !!viewerId && review.userId === viewerId,
  };
}

const withUser = { user: { select: { name: true } } } as const;

const REVIEW_SORTS: Record<string, Prisma.ReviewOrderByWithRelationInput[]> = {
  newest: [{ createdAt: 'desc' }, { id: 'asc' }],
  highest: [{ rating: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
  lowest: [{ rating: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }],
};

async function requireProduct(productId: string) {
  const product = await prisma.product.findFirst({ where: { id: productId, deletedAt: null, isActive: true } });
  if (!product) throw fail(404, 'Product not found');
}

export async function listReviews(
  productId: string,
  query: Record<string, string | string[] | undefined>,
  viewerId?: string,
) {
  await requireProduct(productId);
  const { page, skip } = parsePaginationQuery(query);
  const limit = Math.min(20, Math.max(1, parseInt(String(query.limit || '5'), 10) || 5));
  const sort = String(query.sort || 'newest');
  const orderBy = Object.prototype.hasOwnProperty.call(REVIEW_SORTS, sort) ? REVIEW_SORTS[sort] : REVIEW_SORTS.newest;

  const [rows, grouped, own] = await Promise.all([
    prisma.review.findMany({
      where: { productId },
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
      include: withUser,
    }),
    prisma.review.groupBy({ by: ['rating'], where: { productId }, _count: { _all: true } }),
    viewerId
      ? prisma.review.findUnique({ where: { userId_productId: { userId: viewerId, productId } }, include: withUser })
      : null,
  ]);

  const distribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let count = 0;
  let sum = 0;
  for (const row of grouped) {
    distribution[row.rating] = row._count._all;
    count += row._count._all;
    sum += row.rating * row._count._all;
  }

  return {
    data: rows.map((row) => present(row, viewerId)),
    // The caller's own review whatever page it is on, so a client knows whether to offer the form
    mine: own ? present(own, viewerId) : null,
    meta: {
      ...buildPaginationMeta(count, page, limit),
      average: count ? roundAverage(sum / count) : null,
      count,
      distribution,
    },
  };
}

export async function createReview(userId: string, productId: string, input: ReviewInput) {
  await requireProduct(productId);
  try {
    const review = await prisma.review.create({ data: { userId, productId, ...input }, include: withUser });
    return present(review, userId);
  } catch (err) {
    if ((err as { code?: string }).code === 'P2002') throw fail(409, 'You already reviewed this product');
    throw err;
  }
}

async function findReview(id: string) {
  const review = await prisma.review.findUnique({ where: { id } });
  if (!review) throw fail(404, 'Review not found');
  return review;
}

export async function updateReview(userId: string, id: string, input: ReviewInput) {
  const review = await findReview(id);
  if (review.userId !== userId) throw fail(403, 'You can only change your own review');
  const saved = await prisma.review.update({ where: { id }, data: input, include: withUser });
  return present(saved, userId);
}

export async function deleteReview(user: { userId: string; role: string; isDemo: boolean }, id: string) {
  const review = await findReview(id);
  if (review.userId !== user.userId) {
    if (user.role !== 'admin') throw fail(403, 'You can only delete your own review');
    if (user.isDemo) throw fail(403, 'Read-only for the demo admin');
  }
  await prisma.review.delete({ where: { id } });
}
