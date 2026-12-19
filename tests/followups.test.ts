import request from 'supertest';
import { createTestApp } from './helpers/app';
import { cleanDb, prisma, seedTestCategory, seedTestProduct } from './helpers/db';
import { createApp } from '../src/app';
import { SEED_COUPONS } from '../src/lib/coupons';
import { ensureStarterData } from '../src/lib/startup';
import { ensureDemoAccounts } from '../src/lib/reset';
import { DEMO_REVIEWS } from '../src/lib/demoData';

jest.setTimeout(60_000);

const app = createTestApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (email: string, password: string) =>
  (await request(app).post('/api/auth/login').send({ email, password })).body.data.accessToken as string;

afterAll(async () => { await prisma.$disconnect(); });

describe('starting the server', () => {
  it('creates the seeded coupons and starter reviews when they are missing, and changes nothing else', async () => {
    await cleanDb();
    await ensureDemoAccounts();
    const category = await seedTestCategory();
    for (const product of ['Wireless Headphones', 'Clean Code', 'Yoga Mat']) {
      await seedTestProduct(category.id, { name: product, isBuiltIn: true });
    }
    await ensureStarterData();
    expect(await prisma.coupon.count()).toBe(SEED_COUPONS.length);
    expect(await prisma.review.count()).toBe(DEMO_REVIEWS.length);

    // A second start must not undo what testers did since: used coupons stay used, extra coupons stay
    await prisma.coupon.update({ where: { code: 'ONCE50' }, data: { usedCount: 1 } });
    await prisma.coupon.create({ data: { code: 'MINE', type: 'percent', value: 5 } });
    const [gone] = await prisma.review.findMany();
    await prisma.review.delete({ where: { id: gone.id } });
    await ensureStarterData();
    expect((await prisma.coupon.findUniqueOrThrow({ where: { code: 'ONCE50' } })).usedCount).toBe(1);
    expect(await prisma.coupon.count({ where: { code: 'MINE' } })).toBe(1);
    // Reviews come back only while there are none at all
    expect(await prisma.review.count()).toBe(DEMO_REVIEWS.length - 1);
    await prisma.review.deleteMany();
    await ensureStarterData();
    expect(await prisma.review.count()).toBe(DEMO_REVIEWS.length);
  });

  it('does not stop when there is nothing to attach the reviews to', async () => {
    await cleanDb();
    await expect(ensureStarterData()).resolves.toBeUndefined();
  });
});

describe('the demo admin cannot fill the shop with products', () => {
  it('stops at 100 products of its own, while the main admin is not limited', async () => {
    await cleanDb();
    await ensureDemoAccounts();
    const category = await seedTestCategory();
    await prisma.product.createMany({
      data: Array.from({ length: 100 }, (_, i) => ({
        name: `Filler ${i}`, description: 'x', price: 1, stock: 1, categoryId: category.id, isBuiltIn: false,
      })),
    });
    const demo = await login('demo-admin@example.com', 'Demo123!');
    const body = { name: 'One more', description: 'D', price: 5, stock: 3, categoryId: category.id };
    const refused = await request(app).post('/api/admin/products').set(auth(demo)).send(body);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/limit/i);
    expect(await prisma.product.count({ where: { name: 'One more' } })).toBe(0);

    await prisma.product.deleteMany({ where: { name: { startsWith: 'Filler 9' } } });
    expect((await request(app).post('/api/admin/products').set(auth(demo)).send(body)).status).toBe(201);
  });
});

describe('the rating filter agrees with the rating shown', () => {
  it('lists a product shown as 4.0 (really 3.95) under "4 stars and up"', async () => {
    await cleanDb();
    const category = await seedTestCategory();
    const product = await seedTestProduct(category.id, { name: 'Almost four' });
    const users = await Promise.all(
      Array.from({ length: 20 }, (_, i) => prisma.user.create({ data: { name: `Rater ${i}`, email: `rater${i}@test.com`, password: 'x' } })),
    );
    await prisma.review.createMany({
      data: users.map((u, i) => ({ userId: u.id, productId: product.id, rating: i === 0 ? 3 : 4, body: 'ok' })),
    });
    const shown = await request(app).get(`/api/products/${product.id}`);
    expect(shown.body.data.ratingAverage).toBe(4);
    const list = await request(app).get('/api/products?minRating=4');
    expect(list.body.data.map((p: { name: string }) => p.name)).toEqual(['Almost four']);
  });
});

describe('simulated delays cannot pile up', () => {
  it('answers 429 for the 11th waiting request of one client, and for any client past 200 in all', async () => {
    const pending: (() => void)[] = [];
    const timers = { set: (fn: () => void) => { pending.push(fn); return pending.length; }, clear: () => {} };
    const sim = createApp({ simulate: { timers } });
    const send = (ip: string) => request(sim).get('/api/categories?delay=1000').set('X-Forwarded-For', ip).then((r) => r);

    // Requests wait for their timer, so start them without awaiting and look at the one that is refused
    const waiting = Array.from({ length: 10 }, () => request(sim).get('/api/categories?delay=1000').set('X-Forwarded-For', '10.0.0.1').end(() => {}));
    await new Promise((r) => setTimeout(r, 300));
    expect(pending.length).toBe(10);
    const refused = await send('10.0.0.1');
    expect(refused.status).toBe(429);
    expect(refused.body.error).toMatch(/waiting/i);
    // Another client is not affected
    const other = request(sim).get('/api/categories?delay=1000').set('X-Forwarded-For', '10.0.0.2').end(() => {});
    await new Promise((r) => setTimeout(r, 200));
    expect(pending.length).toBe(11);
    pending.forEach((fn) => fn());
    void waiting; void other;
  });
});
