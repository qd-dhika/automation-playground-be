import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth';
import { prisma } from '../prisma/client';

const refuse = (res: Response) => {
  res.status(403).json({ error: 'Read-only for the demo admin' });
};

// Both run after requireAdmin
export function blockDemo(req: AuthRequest, res: Response, next: NextFunction): void {
  if (req.user!.isDemo) refuse(res);
  else next();
}

export async function blockDemoOnBuiltIn(req: AuthRequest, res: Response, next: NextFunction) {
  if (req.user!.isDemo) {
    const product = await prisma.product.findUnique({ where: { id: String(req.params.id) } });
    if (product?.isBuiltIn) return refuse(res);
  }
  next();
}
