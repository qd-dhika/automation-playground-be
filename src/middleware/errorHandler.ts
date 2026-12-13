import { Request, Response, NextFunction } from 'express';

// Database errors caused by what the client sent, or by data that changed under their feet
const DATABASE_ERRORS: Record<string, [number, string]> = {
  P2002: [409, 'Already in use'],
  P2003: [400, 'It refers to something that does not exist (any more)'],
  P2020: [400, 'A value is out of range'],
  P2025: [404, 'Not found'],
  P2034: [409, 'The data was being changed, please try again'],
};

export function errorHandler(
  err: Error & { type?: string; status?: number; code?: string },
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err.type === 'entity.too.large') {
    res.status(413).json({ error: 'File is too large' });
    return;
  }
  // The body parser: broken JSON, unknown charset or encoding
  if (err.type && err.status && err.status < 500) {
    res.status(400).json({ error: 'Invalid request body' });
    return;
  }
  if (err.code && Object.prototype.hasOwnProperty.call(DATABASE_ERRORS, err.code)) {
    const [status, error] = DATABASE_ERRORS[err.code];
    res.status(status).json({ error });
    return;
  }
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
}
