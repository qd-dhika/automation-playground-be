import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth';
import { prisma } from '../prisma/client';
import { validateCoupon } from '../lib/coupons';

const validateSchema = z.object({
  code: z.string('Coupon code is required').trim().min(1, 'Coupon code is required'),
  subtotal: z.number('Subtotal must be a number').min(0, 'Subtotal cannot be negative'),
});

export async function validateCouponCode(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const parsed = validateSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0].message }); return; }
    const { coupon, discount } = await validateCoupon(prisma, parsed.data.code, parsed.data.subtotal);
    res.json({ data: { code: coupon.code, type: coupon.type, value: Number(coupon.value), discount } });
  } catch (err) {
    const e = err as Error & { status?: number };
    if (e.status) { res.status(e.status).json({ error: e.message }); return; }
    next(err);
  }
}
