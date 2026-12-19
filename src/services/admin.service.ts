import type { Role } from '@prisma/client';
import { prisma } from '../prisma/client';
import { parsePaginationQuery, buildPaginationMeta } from '../lib/pagination';
import { toOrder } from './order.service';
import { maskEmail } from '../lib/mask';

// The demo admin's password is public, so the number of products it can add is capped
const DEMO_PRODUCT_LIMIT = 100;

export async function getStats() {
  const [totalUsers, totalProducts, totalOrders, revenueAgg] = await Promise.all([
    prisma.user.count({ where: { deletedAt: null } }),
    prisma.product.count({ where: { deletedAt: null } }),
    prisma.order.count(),
    prisma.order.aggregate({ where: { status: { not: 'cancelled' } }, _sum: { total: true } }),
  ]);
  return { totalUsers, totalProducts, totalOrders, totalRevenue: revenueAgg._sum.total || 0 };
}

// Products
export async function adminListProducts(query: Record<string, string | string[] | undefined>) {
  const { page, limit, skip } = parsePaginationQuery(query);
  const search = String(query.search || '');
  const categoryId = String(query.categoryId || '');
  const where = {
    ...(search ? { name: { contains: search, mode: 'insensitive' as const } } : {}),
    ...(categoryId ? { categoryId } : {}),
  };
  const [products, total] = await Promise.all([
    prisma.product.findMany({ where, skip, take: limit, include: { category: true }, orderBy: { createdAt: 'desc' } }),
    prisma.product.count({ where }),
  ]);
  return { products, meta: buildPaginationMeta(total, page, limit) };
}

export async function adminCreateProduct(data: {
  name: string;
  description: string;
  price: number;
  stock: number;
  categoryId: string;
  imageUrl?: string;
}, isDemo = false) {
  if (isDemo && (await prisma.product.count({ where: { isBuiltIn: false, deletedAt: null } })) >= DEMO_PRODUCT_LIMIT) {
    throw Object.assign(new Error('Product limit reached: the demo admin can add up to 100 products until the nightly reset'), { status: 403 });
  }
  return prisma.product.create({ data, include: { category: true } });
}

export async function adminUpdateProduct(
  id: string,
  data: Partial<{
    name: string;
    description: string;
    price: number;
    stock: number;
    categoryId: string;
    imageUrl: string;
    isActive: boolean;
  }>
) {
  const exists = await prisma.product.findUnique({ where: { id } });
  if (!exists) throw Object.assign(new Error('Product not found'), { status: 404 });
  return prisma.product.update({ where: { id }, data, include: { category: true } });
}

export async function adminDeleteProduct(id: string) {
  const exists = await prisma.product.findUnique({ where: { id } });
  if (!exists) throw Object.assign(new Error('Product not found'), { status: 404 });
  await prisma.product.update({ where: { id }, data: { deletedAt: new Date() } });
}

// Users
export async function adminListUsers(query: Record<string, string | string[] | undefined>, masked: boolean) {
  const { page, limit, skip } = parsePaginationQuery(query);
  const search = String(query.search || '');
  const where = search
    ? {
        OR: [
          { name: { contains: search, mode: 'insensitive' as const } },
          // Searching a masked address would reveal it letter by letter
          ...(masked ? [] : [{ email: { contains: search, mode: 'insensitive' as const } }]),
        ],
      }
    : {};
  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take: limit,
      select: { id: true, name: true, email: true, role: true, isActive: true, deletedAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.user.count({ where }),
  ]);
  return {
    users: masked ? users.map((user) => ({ ...user, email: maskEmail(user.email) })) : users,
    meta: buildPaginationMeta(total, page, limit),
  };
}

export async function adminUpdateUser(id: string, data: Partial<{ isActive: boolean; role: Role }>) {
  const exists = await prisma.user.findUnique({ where: { id } });
  if (!exists) throw Object.assign(new Error('User not found'), { status: 404 });
  return prisma.user.update({
    where: { id },
    data,
    select: { id: true, name: true, email: true, role: true, isActive: true },
  });
}

export async function adminDeleteUser(id: string) {
  const exists = await prisma.user.findUnique({ where: { id } });
  if (!exists) throw Object.assign(new Error('User not found'), { status: 404 });
  await prisma.user.update({ where: { id }, data: { deletedAt: new Date() } });
}

// Orders
export async function adminListOrders(query: Record<string, string | string[] | undefined>, masked: boolean) {
  const { page, limit, skip } = parsePaginationQuery(query);
  const status = String(query.status || '');
  const where = status ? { status: status as import('@prisma/client').OrderStatus } : {};
  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      skip,
      take: limit,
      include: {
        user: { select: { id: true, name: true, email: true } },
        items: { include: { product: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.order.count({ where }),
  ]);
  const visible = masked
    ? orders.map((order) => ({ ...order, user: { ...order.user, email: maskEmail(order.user.email) } }))
    : orders;
  return { orders: visible.map(toOrder), meta: buildPaginationMeta(total, page, limit) };
}

export async function adminUpdateOrder(id: string, status: string) {
  const next = status as import('@prisma/client').OrderStatus;

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id },
      include: { items: { include: { product: true } } },
    });
    if (!order) throw Object.assign(new Error('Order not found'), { status: 404 });

    // Only move from the status we just read, so two requests can't both adjust the stock
    const { count } = await tx.order.updateMany({
      where: { id, status: order.status },
      data: { status: next },
    });

    const cancelling = next === 'cancelled' && order.status !== 'cancelled';
    const reopening = next !== 'cancelled' && order.status === 'cancelled';

    if (count === 1 && cancelling) {
      for (const item of order.items) {
        await tx.product.update({ where: { id: item.productId }, data: { stock: { increment: item.quantity } } });
      }
    }
    if (count === 1 && reopening) {
      for (const item of order.items) {
        const taken = await tx.product.updateMany({
          where: { id: item.productId, stock: { gte: item.quantity } },
          data: { stock: { decrement: item.quantity } },
        });
        if (taken.count === 0) {
          throw Object.assign(new Error(`Not enough stock to reopen: ${item.product.name}`), { status: 400 });
        }
      }
    }

    return toOrder(await tx.order.findUniqueOrThrow({ where: { id }, include: { items: true } }));
  });
}
