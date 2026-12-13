import express, { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import cors from 'cors';
import { env } from './config/env';
import authRoutes from './routes/auth.routes';
import productRoutes from './routes/product.routes';
import cartRoutes from './routes/cart.routes';
import orderRoutes from './routes/order.routes';
import profileRoutes from './routes/profile.routes';
import adminRoutes from './routes/admin.routes';
import { errorHandler } from './middleware/errorHandler';
import { rejectUnstorableText } from './middleware/body';
import { applyRateLimits } from './lib/rateLimit';
import { UPLOAD_DIR } from './lib/uploads';
import { openapi } from './docs/openapi';
import { postmanCollection } from './docs/postman';

// Exported so the docs test can check that every mounted route is documented
export const apiRouters: [string, Router][] = [
  ['/api/auth', authRoutes],
  ['/api', productRoutes],
  ['/api/cart', cartRoutes],
  ['/api/orders', orderRoutes],
  ['/api/profile', profileRoutes],
  ['/api/admin', adminRoutes],
];

export function createApp() {
  const app = express();

  app.use(cors({
    origin: process.env.NODE_ENV === 'production'
      ? [env.FRONTEND_URL]
      : [env.FRONTEND_URL, 'http://localhost:5173'],
    credentials: true,
  }));
  // Before the body is read, so a refused request costs nothing
  applyRateLimits(app);
  app.use(express.json());
  app.use(rejectUnstorableText);

  app.get('/api/health', (_req, res) => {
    res.json({ data: { status: 'ok' } });
  });

  app.use('/api/uploads', express.static(UPLOAD_DIR, {
    maxAge: '7d',
    setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
  }));

  app.get('/api/openapi.json', (_req, res) => {
    res.json(openapi);
  });
  app.get('/api/postman.json', (_req, res) => {
    res.attachment('shopplayground.postman_collection.json').json(postmanCollection(env.FRONTEND_URL));
  });
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openapi));

  for (const [prefix, router] of apiRouters) app.use(prefix, router);

  app.use(errorHandler);
  return app;
}
