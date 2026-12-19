import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth';
import { createOrder, getUserOrders, getUserOrderById } from '../services/order.service';
import { renderInvoice } from '../lib/invoice';

const DAY_MS = 24 * 60 * 60 * 1000;

// Today + offset as YYYY-MM-DD in Asia/Jakarta (UTC+7, no daylight saving)
const jakartaDate = (offsetDays: number) =>
  new Date(Date.now() + 7 * 60 * 60 * 1000 + offsetDays * DAY_MS).toISOString().slice(0, 10);

const checkoutSchema = z.object({
  shippingAddress: z.string().min(5),
  shippingMethod: z.enum(['regular', 'express', 'same_day']).default('regular'),
  deliveryDate: z.iso.date()
    .refine((date) => date >= jakartaDate(0) && date <= jakartaDate(30), 'Delivery date must be within the next 30 days')
    .nullish()
    .transform((date) => date ?? undefined),
  paymentMethod: z.enum(['card', 'bank_transfer', 'cod']).default('cod'),
  couponCode: z.string().trim().nullish().transform((code) => code || undefined),
}).refine(
  ({ shippingMethod, deliveryDate }) => shippingMethod !== 'same_day' || !deliveryDate || deliveryDate === jakartaDate(0),
  'Same-day delivery is only possible today (Jakarta time)',
);

const orderStatus = z.enum(['pending', 'processing', 'shipped', 'delivered', 'cancelled']);

function handleServiceError(err: unknown, res: Response, next: NextFunction) {
  const e = err as Error & { status?: number };
  if (e.status) { res.status(e.status).json({ error: e.message }); return; }
  next(err);
}

export async function checkout(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const parsed = checkoutSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0].message }); return; }
    const order = await createOrder(req.user!.userId, parsed.data);
    res.status(201).json({ data: order });
  } catch (err) { handleServiceError(err, res, next); }
}

export async function listOrders(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    if (req.query.status && !orderStatus.safeParse(req.query.status).success) {
      res.status(400).json({ error: 'Unknown order status' });
      return;
    }
    const { orders, meta } = await getUserOrders(req.user!.userId, req.query as Record<string, string>);
    res.json({ data: orders, meta });
  } catch (err) { next(err); }
}

export async function getOrder(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const order = await getUserOrderById(req.user!.userId, req.params.id as string);
    res.json({ data: order });
  } catch (err) { handleServiceError(err, res, next); }
}

export async function getInvoice(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const order = await getUserOrderById(req.user!.userId, req.params.id as string);
    const pdf = await renderInvoice(order);
    res.attachment(`invoice-${order.id.slice(0, 8)}.pdf`).type('application/pdf').send(pdf);
  } catch (err) { handleServiceError(err, res, next); }
}
