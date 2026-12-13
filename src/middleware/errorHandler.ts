import { Request, Response, NextFunction } from 'express';

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if ((err as Error & { type?: string }).type === 'entity.too.large') {
    res.status(413).json({ error: 'File is too large' });
    return;
  }
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
}
