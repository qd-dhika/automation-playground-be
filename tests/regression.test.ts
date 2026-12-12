import request from 'supertest';
import { createTestApp } from './helpers/app';
import { cleanDb, prisma, seedTestAdmin, seedTestUser, seedTestCategory, seedTestProduct } from './helpers/db';

const app = createTestApp();
let adminToken: string;
let userToken: string;
let userRefresh: string;
let userId: string;
let categoryId: string;

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (email: string, password: string) =>
  (await request(app).post('/api/auth/login').send({ email, password })).body.data;

beforeAll(async () => {
  await cleanDb();
  const admin = await seedTestAdmin();
  const user = await seedTestUser({ email: 'reg@test.com' });
  userId = user.id;
  categoryId = (await seedTestCategory('Reg Cat')).id;
  adminToken = (await login(admin.email, 'Admin123!')).accessToken;
  const u = await login(user.email, 'Password123!');
  userToken = u.accessToken;
  userRefresh = u.refreshToken;
});

afterAll(async () => { await prisma.$disconnect(); });

describe('admin user update', () => {
  it('rejects fields other than isActive and role', async () => {
    const res = await request(app).put(`/api/admin/users/${userId}`).set(auth(adminToken))
      .send({ password: 'plain', email: 'hijack@test.com' });
    expect(res.status).toBe(400);
    const row = await prisma.user.findUnique({ where: { id: userId } });
    expect(row!.email).toBe('reg@test.com');
    expect(row!.password).not.toBe('plain');
  });
});

describe('bad input returns 400, not 500', () => {
  it('tolerates a non numeric page', async () => {
    const res = await request(app).get('/api/products?page=abc&limit=xyz');
    expect(res.status).toBe(200);
  });
  it('rejects an unknown order status filter', async () => {
    const res = await request(app).get('/api/admin/orders?status=nope').set(auth(adminToken));
    expect(res.status).toBe(400);
  });
  it('rejects an unknown order status update', async () => {
    const res = await request(app).put('/api/admin/orders/x').set(auth(adminToken)).send({ status: 'nope' });
    expect(res.status).toBe(400);
  });
  it('rejects a refresh call without a body', async () => {
    const res = await request(app).post('/api/auth/refresh');
    expect(res.status).toBe(400);
  });
});

describe('stock', () => {
  it('limits cart quantity to the stock', async () => {
    const p = await seedTestProduct(categoryId, { stock: 3 });
    const add = await request(app).post('/api/cart').set(auth(userToken)).send({ productId: p.id, quantity: 2 });
    const again = await request(app).post('/api/cart').set(auth(userToken)).send({ productId: p.id, quantity: 2 });
    expect(again.status).toBe(400);
    const upd = await request(app).put(`/api/cart/${add.body.data.id}`).set(auth(userToken)).send({ quantity: 9 });
    expect(upd.status).toBe(400);
  });

  it('reduces stock on checkout', async () => {
    await prisma.cartItem.deleteMany({ where: { userId } });
    const p = await seedTestProduct(categoryId, { stock: 5 });
    await request(app).post('/api/cart').set(auth(userToken)).send({ productId: p.id, quantity: 2 });
    const res = await request(app).post('/api/orders').set(auth(userToken)).send({ shippingAddress: 'Jalan Test 1' });
    expect(res.status).toBe(201);
    expect((await prisma.product.findUnique({ where: { id: p.id } }))!.stock).toBe(3);
  });

  it('refuses to sell a deleted product still in the cart', async () => {
    const p = await seedTestProduct(categoryId, { stock: 5 });
    await request(app).post('/api/cart').set(auth(userToken)).send({ productId: p.id, quantity: 1 });
    await prisma.product.update({ where: { id: p.id }, data: { deletedAt: new Date() } });
    const res = await request(app).post('/api/orders').set(auth(userToken)).send({ shippingAddress: 'Jalan Test 1' });
    expect(res.status).toBe(400);
  });
});

describe('deactivated user', () => {
  it('cannot refresh an access token', async () => {
    await prisma.user.update({ where: { id: userId }, data: { isActive: false } });
    const res = await request(app).post('/api/auth/refresh').send({ refreshToken: userRefresh });
    expect(res.status).toBe(401);
  });
});
