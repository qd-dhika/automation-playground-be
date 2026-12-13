import request from 'supertest';
import { createTestApp } from './helpers/app';
import { cleanDb, prisma, seedTestAdmin, seedTestCategory, seedTestProduct } from './helpers/db';
import { loginAs } from './helpers/login';

const app = createTestApp();
let ownerToken: string;
let otherToken: string;
let orderId: string;

beforeAll(async () => {
  await cleanDb();
  const owner = await loginAs(app, 'invoice@test.com');
  ownerToken = owner.token;
  otherToken = (await loginAs(app, 'invoice-other@test.com')).token;
  const cat = await seedTestCategory('Invoice Cat');
  const product = await seedTestProduct(cat.id);
  const order = await prisma.order.create({
    data: {
      userId: owner.user.id,
      total: 64.98,
      shippingFee: 5,
      shippingMethod: 'express',
      shippingAddress: 'Jalan Panjang 1 '.repeat(200),
      items: { create: Array.from({ length: 80 }, () => ({ productId: product.id, quantity: 2, price: 29.99 })) },
    },
  });
  orderId = order.id;
});

afterAll(async () => { await prisma.$disconnect(); });

const invoice = (id: string, token?: string) => {
  const req = request(app).get(`/api/orders/${id}/invoice`);
  return token ? req.set('Authorization', `Bearer ${token}`) : req;
};

describe('GET /api/orders/:id/invoice', () => {
  it('downloads a PDF for the owner', async () => {
    const res = await invoice(orderId, ownerToken).buffer(true).parse((response, done) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="invoice-${orderId.slice(0, 8)}.pdf"`);
    expect(res.body.subarray(0, 4).toString()).toBe('%PDF');
    expect(res.body.subarray(-7).toString()).toContain('%%EOF');
  });

  it('is 404 for another user, also for an admin', async () => {
    expect((await invoice(orderId, otherToken)).status).toBe(404);
    const admin = await seedTestAdmin();
    const login = await request(app).post('/api/auth/login').send({ email: admin.email, password: 'Admin123!' });
    expect((await invoice(orderId, login.body.data.accessToken)).status).toBe(404);
  });

  it('is 404 for an unknown order', async () => {
    expect((await invoice('00000000-0000-0000-0000-000000000000', ownerToken)).status).toBe(404);
  });

  it('needs a login', async () => {
    expect((await invoice(orderId)).status).toBe(401);
  });
});
