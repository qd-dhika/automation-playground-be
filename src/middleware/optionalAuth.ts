import { Response, NextFunction } from 'express';
import { verifyAccessToken } from '../lib/jwt';
import { AuthRequest } from './auth';

// Reads the caller's id when a valid token is sent; a missing or broken token is simply a guest
export function optionalAuth(req: AuthRequest, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    try {
      const { userId } = verifyAccessToken(header.slice(7));
      req.user = { userId, role: 'user', isDemo: false };
    } catch {
      // treated as a guest
    }
  }
  next();
}
