import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../lib/jwt';
import { prisma } from '../prisma/client';

export interface AuthRequest extends Request {
  user?: { userId: string; role: string; isDemo: boolean };
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  let userId: string;
  try {
    ({ userId } = verifyAccessToken(authHeader.slice(7)));
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
    return;
  }
  try {
    // Read on every request: a reset, deletion or role change counts immediately
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive || user.deletedAt) {
      res.status(401).json({ error: 'Account is not active' });
      return;
    }
    req.user = { userId, role: user.role, isDemo: user.isDemo };
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAdmin(req: AuthRequest, res: Response, next: NextFunction) {
  return requireAuth(req, res, (err?: unknown) => {
    if (err) return next(err);
    if (req.user?.role !== 'admin') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    next();
  });
}
