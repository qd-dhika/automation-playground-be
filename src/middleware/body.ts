import { Request, Response, NextFunction } from 'express';

// NUL and unpaired surrogates cannot be stored by the database
const UNSTORABLE = /\u0000|\p{Surrogate}/u;

export function rejectUnstorableText(req: Request, res: Response, next: NextFunction): void {
  // A loop, not recursion: a deeply nested body must not exhaust the stack
  const pending: unknown[] = [req.body];
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === 'string' && UNSTORABLE.test(value)) {
      res.status(400).json({ error: 'The request contains characters that are not allowed' });
      return;
    }
    if (value && typeof value === 'object') {
      for (const child of Object.values(value)) pending.push(child);
    }
  }
  next();
}
