import type { Prisma } from '@prisma/client';

type Db = Prisma.TransactionClient;

export const SEED_COUPONS = [
  { code: 'WELCOME10', type: 'percent', value: 10 },
  { code: 'SAVE5', type: 'fixed', value: 5, minSubtotal: 30 },
  { code: 'BIG20', type: 'percent', value: 20, minSubtotal: 100 },
  { code: 'ONCE50', type: 'percent', value: 50, maxUses: 1 },
  { code: 'EXPIRED15', type: 'percent', value: 15, expiresAt: new Date('2020-01-01T00:00:00.000Z') },
  { code: 'OFFLINE25', type: 'percent', value: 25, isActive: false },
] as const;

// Puts the seeded coupons back to their starting values (uses counted from zero) and
// removes every other coupon. Used by prisma/seed.ts (which keeps the others) and by the reset.
export async function restoreCoupons(db: Db, { removeOthers = true } = {}) {
  for (const coupon of SEED_COUPONS) {
    const data = {
      type: coupon.type,
      value: coupon.value,
      minSubtotal: 'minSubtotal' in coupon ? coupon.minSubtotal : null,
      expiresAt: 'expiresAt' in coupon ? coupon.expiresAt : null,
      maxUses: 'maxUses' in coupon ? coupon.maxUses : null,
      isActive: 'isActive' in coupon ? coupon.isActive : true,
      usedCount: 0,
    };
    await db.coupon.upsert({ where: { code: coupon.code }, update: data, create: { code: coupon.code, ...data } });
  }
  if (removeOthers) await db.coupon.deleteMany({ where: { code: { notIn: SEED_COUPONS.map((c) => c.code) } } });
}

const cents = (amount: number | string | { toString(): string }) => Math.round(Number(amount) * 100);

const fail = (message: string) => Object.assign(new Error(message), { status: 400 });

const minimumText = (min: number) => `$${Number.isInteger(min) ? min : min.toFixed(2)}`;

// Discount in dollars for the items subtotal: percent is rounded to cents, a fixed amount never
// goes above the subtotal
export function discountFor(coupon: { type: string; value: unknown }, subtotal: number): number {
  const subtotalCents = cents(subtotal);
  const discountCents = coupon.type === 'percent'
    ? Math.round((subtotalCents * cents(Number(coupon.value))) / 10_000)
    : Math.min(cents(Number(coupon.value)), subtotalCents);
  return discountCents / 100;
}

// Throws a 400 with the reason when the code cannot be used for this subtotal
export async function validateCoupon(db: Db, rawCode: string, subtotal: number) {
  const code = rawCode.trim().toUpperCase();
  const coupon = code ? await db.coupon.findUnique({ where: { code } }) : null;
  if (!coupon) throw fail('Coupon not found');
  if (!coupon.isActive) throw fail('Coupon is not active');
  if (coupon.expiresAt && coupon.expiresAt.getTime() <= Date.now()) throw fail('Coupon has expired');
  if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) throw fail('Coupon has been used up');
  if (coupon.minSubtotal !== null && cents(subtotal) < cents(coupon.minSubtotal)) {
    throw fail(`Minimum order is ${minimumText(Number(coupon.minSubtotal))}`);
  }
  return { coupon, discount: discountFor(coupon, subtotal) };
}

// Inside the order's transaction: one atomic UPDATE, so two checkouts can never both take the last use
export async function useCoupon(tx: Db, couponId: string) {
  const count = await tx.$executeRaw`
    UPDATE coupons SET used_count = used_count + 1
    WHERE id = ${couponId} AND is_active AND (max_uses IS NULL OR used_count < max_uses)`;
  if (count === 0) throw fail('Coupon has been used up');
}
