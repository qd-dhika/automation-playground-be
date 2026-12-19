import { prisma } from '../prisma/client';
import { SEED_COUPONS } from './coupons';
import { restoreReviews } from './demoData';

// Run on server start, so a deploy that brings new seeded data does not wait for the nightly reset.
// Only fills gaps: a coupon that exists keeps its uses, extra coupons stay, and the starter reviews
// come back only while there are no reviews at all.
export async function ensureStarterData(): Promise<void> {
  const existing = new Set((await prisma.coupon.findMany({ select: { code: true } })).map((c) => c.code));
  for (const coupon of SEED_COUPONS.filter((c) => !existing.has(c.code))) {
    await prisma.coupon.create({
      data: {
        code: coupon.code,
        type: coupon.type,
        value: coupon.value,
        minSubtotal: 'minSubtotal' in coupon ? coupon.minSubtotal : null,
        expiresAt: 'expiresAt' in coupon ? coupon.expiresAt : null,
        maxUses: 'maxUses' in coupon ? coupon.maxUses : null,
        isActive: 'isActive' in coupon ? coupon.isActive : true,
      },
    });
  }
  if ((await prisma.review.count()) === 0) await restoreReviews(prisma);
}
