import express, { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import cors from 'cors';
import { env } from './config/env';
import authRoutes from './routes/auth.routes';
import productRoutes from './routes/product.routes';
import reviewRoutes from './routes/review.routes';
import cartRoutes from './routes/cart.routes';
import orderRoutes from './routes/order.routes';
import couponRoutes from './routes/coupon.routes';
import profileRoutes from './routes/profile.routes';
import adminRoutes from './routes/admin.routes';
import { errorHandler } from './middleware/errorHandler';
import { rejectUnstorableText } from './middleware/body';
import { applyRateLimits } from './lib/rateLimit';
import { createSimulate, type SimulateOptions } from './middleware/simulate';
import { UPLOAD_DIR } from './lib/uploads';
import { openapi } from './docs/openapi';
import { postmanCollection } from './docs/postman';
import { resetForTests, testApiEnabled } from './lib/testApi';
import { appVersion } from './lib/version';

// Exported so the docs test can check that every mounted route is documented
export const apiRouters: [string, Router][] = [
  ['/api/auth', authRoutes],
  ['/api', productRoutes],
  ['/api', reviewRoutes],
  ['/api/cart', cartRoutes],
  ['/api/orders', orderRoutes],
  ['/api/coupons', couponRoutes],
  ['/api/profile', profileRoutes],
  ['/api/admin', adminRoutes],
];

export function createApp(options: { simulate?: SimulateOptions } = {}) {
  const app = express();

  app.use(cors({
    origin: process.env.NODE_ENV === 'production'
      ? [env.FRONTEND_URL]
      : [env.FRONTEND_URL, 'http://localhost:5173'],
    credentials: true,
  }));
  // Before the body is read, so a refused request costs nothing
  applyRateLimits(app);
  // After the rate limits (simulated requests still count), before the body is read
  app.use('/api', createSimulate(options.simulate));
  app.use(express.json());
  app.use(rejectUnstorableText);

  app.get('/api/health', (_req, res) => {
    res.json({ data: { status: 'ok' } });
  });

  app.get('/api/version', (_req, res) => {
    res.json({ data: { version: appVersion(), commit: process.env.GIT_COMMIT || 'unknown' } });
  });

  // Lets a CI pipeline put the data back to the start between tests. Absent on the public site.
  app.post('/api/test/reset', async (_req, res, next) => {
    if (!testApiEnabled()) return next();
    try {
      await resetForTests();
      res.json({ data: { message: 'Test data has been reset' } });
    } catch (err) {
      next(err);
    }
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
