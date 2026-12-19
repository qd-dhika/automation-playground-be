import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth';
import { createReview, deleteReview, listReviews, updateReview } from '../services/review.service';

const reviewSchema = z.object({
  rating: z.number({ error: 'Choose a rating from 1 to 5' }).int('Choose a rating from 1 to 5')
    .min(1, 'Choose a rating from 1 to 5').max(5, 'Choose a rating from 1 to 5'),
  title: z.string({ error: 'Title must be text' }).trim().max(80, 'Title must be at most 80 characters').nullish()
    .transform((title) => title || null),
  body: z.string({ error: 'Write a review' }).trim().min(1, 'Write a review').max(1000, 'Review must be at most 1000 characters'),
});

function parse(req: AuthRequest, res: Response) {
  const parsed = reviewSchema.safeParse(req.body ?? {});
  if (parsed.success) return parsed.data;
  const fields: Record<string, string> = {};
  for (const issue of parsed.error.issues) fields[String(issue.path[0])] ??= issue.message;
  res.status(400).json({ error: parsed.error.issues[0].message, fields });
  return null;
}

function handleServiceError(err: unknown, res: Response, next: NextFunction) {
  const e = err as Error & { status?: number };
  if (e.status) { res.status(e.status).json({ error: e.message }); return; }
  next(err);
}

export async function listProductReviews(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await listReviews(String(req.params.id), req.query as Record<string, string>, req.user?.userId));
  } catch (err) { handleServiceError(err, res, next); }
}

export async function addReview(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const input = parse(req, res);
    if (!input) return;
    res.status(201).json({ data: await createReview(req.user!.userId, String(req.params.id), input) });
  } catch (err) { handleServiceError(err, res, next); }
}

export async function editReview(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const input = parse(req, res);
    if (!input) return;
    res.json({ data: await updateReview(req.user!.userId, String(req.params.id), input) });
  } catch (err) { handleServiceError(err, res, next); }
}

export async function removeReview(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    await deleteReview(req.user!, String(req.params.id));
    res.json({ data: { message: 'Review deleted' } });
  } catch (err) { handleServiceError(err, res, next); }
}
