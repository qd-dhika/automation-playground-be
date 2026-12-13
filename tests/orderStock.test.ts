import request from 'supertest';
import { createTestApp } from './helpers/app';
import { cleanDb, prisma, seedTestAdmin, seedTestUser, seedTestCategory, seedTestProduct } from './helpers/db';

const app = createTestApp();
let adminToken: string;
let userToken: string;
let categoryId: string;

beforeAll(async () => {
  await cleanDb();
  const admin = await seedTestAdmin();
  const user = await seedTestUser({ email: 'buyer@test.com' });
  categoryId = (await seedTestCategory('Stock Cat')).id;

  const adminRes = await request(app).post('/api/auth/login').send({ email: admin.email, password: 'Admin123!' });
  adminToken = adminRes.body.data.accessToken;
  const userRes = await request(app).post('/api/auth/login').send({ email: user.email, password: 'Password123!' });
  userToken = userRes.body.data.accessToken;
});

afterAll(async () => { await prisma.$disconnect(); });

/** Buys `quantity` of a fresh product that starts with 10 in stock. */
async function placeOrder(quantity: number) {
  const { id: productId } = await seedTestProduct(categoryId);
  await prisma.product.update({ where: { id: productId }, data: { stock: 10 } });
  const auth = { Authorization: `Bearer ${userToken}` };
  await request(app).post('/api/cart').set(auth).send({ productId, quantity }).expect(201);
  const res = await request(app).post('/api/orders').set(auth).send({ shippingAddress: 'Jl. Test 1' }).expect(201);
  return { orderId: res.body.data.id as string, productId };
}

const setStatus = (orderId: string, status: string) =>
  request(app).put(`/api/admin/orders/${orderId}`).set('Authorization', `Bearer ${adminToken}`).send({ status });

const stockOf = async (id: string) => (await prisma.product.findUniqueOrThrow({ where: { id } })).stock;

describe('Stock follows order status', () => {
  it('returns the stock when an order is cancelled', async () => {
    const { orderId, productId } = await placeOrder(3);
    expect(await stockOf(productId)).toBe(7);
    const res = await setStatus(orderId, 'cancelled');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('cancelled');
    expect(await stockOf(productId)).toBe(10);
  });

  it('does not return the stock twice', async () => {
    const { orderId, productId } = await placeOrder(3);
    await setStatus(orderId, 'cancelled').expect(200);
    await setStatus(orderId, 'cancelled').expect(200);
    expect(await stockOf(productId)).toBe(10);
  });

  it('leaves the stock alone for other status changes', async () => {
    const { orderId, productId } = await placeOrder(3);
    await setStatus(orderId, 'shipped').expect(200);
    expect(await stockOf(productId)).toBe(7);
  });

  it('takes the stock again when a cancelled order is reopened', async () => {
    const { orderId, productId } = await placeOrder(3);
    await setStatus(orderId, 'cancelled').expect(200);
    await setStatus(orderId, 'processing').expect(200);
    expect(await stockOf(productId)).toBe(7);
  });

  it('refuses to reopen a cancelled order when the stock is gone', async () => {
    const { orderId, productId } = await placeOrder(3);
    await setStatus(orderId, 'cancelled').expect(200);
    await prisma.product.update({ where: { id: productId }, data: { stock: 2 } });

    const res = await setStatus(orderId, 'processing');
    expect(res.status).toBe(400);
    expect(await stockOf(productId)).toBe(2);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe('cancelled');
  });

  it('returns the stock once when two cancels arrive together', async () => {
    const { orderId, productId } = await placeOrder(3);
    await Promise.all([setStatus(orderId, 'cancelled'), setStatus(orderId, 'cancelled')]);
    expect(await stockOf(productId)).toBe(10);
  });
});
