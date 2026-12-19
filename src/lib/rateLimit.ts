import type { Express, Request, RequestHandler } from 'express';

const WINDOW_MS = 60_000;

// The public path is Netlify -> tunnel -> nginx, so the socket address is the same for everyone
export function clientIp(req: Request): string {
  return String(
    req.headers['x-nf-client-connection-ip']
      || String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim()
      || req.socket?.remoteAddress,
  );
}

// Fixed window per client, kept in memory: there is only one server process
function rateLimit(limit: number): RequestHandler {
  const clients = new Map<string, { count: number; resetAt: number }>();
  let sweepAt = 0;

  return (req, res, next) => {
    if (process.env.RATE_LIMIT === 'off') return next();
    const now = Date.now();
    if (now >= sweepAt) {
      for (const [ip, entry] of clients) if (entry.resetAt <= now) clients.delete(ip);
      sweepAt = now + WINDOW_MS;
    }
    const ip = clientIp(req);
    let entry = clients.get(ip);
    if (!entry || entry.resetAt <= now) clients.set(ip, (entry = { count: 0, resetAt: now + WINDOW_MS }));
    if (++entry.count > limit) {
      res.setHeader('Retry-After', Math.ceil((entry.resetAt - now) / 1000));
      res.status(429).json({ error: 'Too many requests, please wait a minute and try again' });
      return;
    }
    next();
  };
}

export function applyRateLimits(app: Express): void {
  // app.use, not app.post, so these do not show up as routes of their own
  const postOnly = (path: string | string[], handler: RequestHandler) =>
    app.use(path, (req, res, next) => (req.method === 'POST' && req.path === '/' ? handler(req, res, next) : next()));

  app.use('/api', rateLimit(600));
  postOnly('/api/auth/login', rateLimit(60));
  postOnly('/api/auth/register', rateLimit(20));
  postOnly(['/api/admin/uploads', '/api/profile/avatar'], rateLimit(20));
}
