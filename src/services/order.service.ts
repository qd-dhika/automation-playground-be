import type { OrderStatus, PaymentMethod, Prisma, ShippingMethod } from '@prisma/client';
import { prisma } from '../prisma/client';
import { parsePaginationQuery, buildPaginationMeta } from '../lib/pagination';
import { validateCoupon, useCoupon } from '../lib/coupons';

const SHIPPING_FEES: Record<ShippingMethod, number> = { regular: 0, express: 5, same_day: 12 };

const ORDER_SORTS: Record<string, Prisma.OrderOrderByWithRelationInput[]> = {
  date_desc: [{ createdAt: 'desc' }],
  date_asc: [{ createdAt: 'asc' }],
  total_desc: [{ total: 'desc' }, { createdAt: 'desc' }],
  total_asc: [{ total: 'asc' }, { createdAt: 'desc' }],
};

export interface CheckoutInput {
  shippingAddress: string;
  shippingMethod: ShippingMethod;
  deliveryDate?: string;
  paymentMethod: PaymentMethod;
  couponCode?: string;
}

// The delivery date is a calendar day, so the API sends it without a time
export function toOrder<T extends { deliveryDate: Date | null }>(order: T) {
  return { ...order, deliveryDate: order.deliveryDate?.toISOString().slice(0, 10) ?? null };
}

export async function createOrder(userId: string, input: CheckoutInput) {
  const cartItems = await prisma.cartItem.findMany({
    where: { userId },
    include: { product: true },
    orderBy: { id: 'asc' },
  });
  if (cartItems.length === 0) throw Object.assign(new Error('Cart is empty'), { status: 400 });

  const shippingFee = SHIPPING_FEES[input.shippingMethod];
  const subtotalCents = cartItems.reduce(
    (sum, item) => sum + Math.round(Number(item.product.price) * 100) * item.quantity, 0
  );

  const order = await prisma.$transaction(async (tx) => {
    // Claim the cart rows first: a second submit of the same cart finds them gone
    for (const item of cartItems) {
      const { count } = await tx.cartItem.deleteMany({ where: { id: item.id, quantity: item.quantity } });
      if (count === 0) throw Object.assign(new Error('Your cart has changed'), { status: 400 });
    }
    // Conditional decrement: fails if the product is gone or two checkouts race for the last items
    for (const item of cartItems) {
      const { count } = await tx.product.updateMany({
        where: { id: item.productId, deletedAt: null, isActive: true, stock: { gte: item.quantity } },
        data: { stock: { decrement: item.quantity } },
      });
      if (count === 0) {
        throw Object.assign(new Error(`${item.product.name} is no longer available in that quantity`), { status: 400 });
      }
    }
    // The coupon is checked again here, in the same transaction as the order, and its use is
    // counted by one atomic UPDATE: a failed checkout gives the use back with the rollback
    let couponCode: string | null = null;
    let discount = 0;
    if (input.couponCode) {
      const result = await validateCoupon(tx, input.couponCode, subtotalCents / 100);
      await useCoupon(tx, result.coupon.id);
      couponCode = result.coupon.code;
      discount = result.discount;
    }
    const total = Math.max(0, subtotalCents + Math.round(shippingFee * 100) - Math.round(discount * 100)) / 100;
    const newOrder = await tx.order.create({
      data: {
        userId,
        total,
        shippingFee,
        couponCode,
        discount,
        shippingAddress: input.shippingAddress,
        shippingMethod: input.shippingMethod,
        paymentMethod: input.paymentMethod,
        deliveryDate: input.deliveryDate ? new Date(input.deliveryDate) : null,
        items: {
          create: cartItems.map((item) => ({
            productId: item.productId,
            quantity: item.quantity,
            price: item.product.price,
          })),
        },
      },
      include: { items: true },
    });
    return newOrder;
  });

  return toOrder(order);
}

export async function getUserOrders(userId: string, query: Record<string, string | string[] | undefined>) {
  const { page, limit, skip } = parsePaginationQuery(query);
  const status = query.status ? (String(query.status) as OrderStatus) : undefined;
  const where = { userId, status };
  const sort = String(query.sort);
  const orderBy = Object.prototype.hasOwnProperty.call(ORDER_SORTS, sort) ? ORDER_SORTS[sort] : ORDER_SORTS.date_desc;
  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      include: { items: { include: { product: true } } },
    }),
    prisma.order.count({ where }),
  ]);
  return { orders: orders.map(toOrder), meta: buildPaginationMeta(total, page, limit) };
}

export async function getUserOrderById(userId: string, orderId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    include: { items: { include: { product: true } } },
  });
  if (!order) throw Object.assign(new Error('Order not found'), { status: 404 });
  return toOrder(order);
}
