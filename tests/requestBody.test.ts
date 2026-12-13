import request from 'supertest';
import { createTestApp } from './helpers/app';
import { cleanDb, prisma, seedTestAdmin, seedTestCategory, seedTestProduct } from './helpers/db';
import { loginAs } from './helpers/login';

const app = createTestApp();
let token: string;
let admin: string;
let categoryId: string;
let productId: string;

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const jakartaDate = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(Date.now() + offset * 86_400_000);

beforeAll(async () => {
  await cleanDb();
  token = (await loginAs(app, 'body@test.com')).token;
  const row = await seedTestAdmin();
  admin = (await request(app).post('/api/auth/login').send({ email: row.email, password: 'Admin123!' }))
    .body.data.accessToken;
  categoryId = (await seedTestCategory('Body Cat')).id;
  productId = (await seedTestProduct(categoryId)).id;
});

afterAll(async () => { await prisma.$disconnect(); });

describe('invalid request bodies are answered with 400, never 500', () => {
  const routes: ['post' | 'put', string, 'none' | 'user' | 'admin'][] = [
    ['post', '/api/auth/register', 'none'],
    ['post', '/api/auth/login', 'none'],
    ['post', '/api/auth/refresh', 'none'],
    ['post', '/api/orders', 'user'],
    ['post', '/api/cart', 'user'],
    ['put', '/api/profile', 'user'],
    ['post', '/api/admin/products', 'admin'],
  ];
  const headers = (who: string): Record<string, string> =>
    who === 'none' ? {} : auth(who === 'admin' ? admin : token);

  it.each(routes)('%s %s with broken JSON', async (method, path, who) => {
    for (const raw of ['{"a":', 'null', '"text"']) {
      const res = await request(app)[method](path).set(headers(who)).set('Content-Type', 'application/json').send(raw);
      expect(res.status).toBe(400);
      expect(typeof res.body.error).toBe('string');
    }
  });

  it('rejects an unsupported charset', async () => {
    const res = await request(app).post('/api/auth/login')
      .set('Content-Type', 'application/json; charset=latin9').send('{}');
    expect(res.status).toBe(400);
  });

  it.each([
    ['a NUL character', { name: 'a\u0000b', email: 'nul@test.com', password: 'Password123!' }],
    ['a lone surrogate', { name: 'a\ud800', email: 'sur@test.com', password: 'Password123!' }],
    ['an endless email', { name: 'a', email: `${'a'.repeat(9000)}@test.com`, password: 'Password123!' }],
  ])('rejects %s', async (_label, body) => {
    expect((await request(app).post('/api/auth/register').send(body)).status).toBe(400);
  });

  it('survives very deep nesting', async () => {
    const res = await request(app).post('/api/auth/register').set('Content-Type', 'application/json')
      .send('['.repeat(40_000) + ']'.repeat(40_000));
    expect(res.status).toBe(400);
  });

  it.each(['refresh', 'logout'])('rejects a refresh token that is not text (%s)', async (path) => {
    const res = await request(app).post(`/api/auth/${path}`).set(auth(token)).send({ refreshToken: { a: 1 } });
    expect(res.status).toBe(400);
  });

  it.each([
    ['an unknown category', { categoryId: '00000000-0000-4000-8000-000000000000' }],
    ['an enormous price', { price: 1e20 }],
    ['an enormous stock', { stock: 1e15 }],
  ])('rejects %s on a product', async (_label, change) => {
    const body = { name: 'n', description: 'd', price: 1, stock: 1, categoryId, ...change };
    const created = await request(app).post('/api/admin/products').set(auth(admin)).send(body);
    expect(created.status).toBe(400);
    const updated = await request(app).put(`/api/admin/products/${productId}`).set(auth(admin)).send(change);
    expect(updated.status).toBe(400);
  });
});

describe('delivery date', () => {
  const place = async (extra: object) => {
    await prisma.cartItem.deleteMany();
    await request(app).post('/api/cart').set(auth(token)).send({ productId, quantity: 1 });
    return request(app).post('/api/orders').set(auth(token)).send({ shippingAddress: 'Jalan Test 1', ...extra });
  };

  it.each(['regular', 'same_day'])('null means none (%s)', async (shippingMethod) => {
    const res = await place({ shippingMethod, deliveryDate: null });
    expect(res.status).toBe(201);
    expect(res.body.data.deliveryDate).toBeNull();
  });

  it('same_day accepts no date or today', async () => {
    expect((await place({ shippingMethod: 'same_day' })).status).toBe(201);
    const today = await place({ shippingMethod: 'same_day', deliveryDate: jakartaDate(0) });
    expect(today.status).toBe(201);
    expect(today.body.data.deliveryDate).toBe(jakartaDate(0));
  });

  it('same_day rejects any other date', async () => {
    const res = await place({ shippingMethod: 'same_day', deliveryDate: jakartaDate(1) });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Jakarta/);
  });
});
