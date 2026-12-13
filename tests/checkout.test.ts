import request from 'supertest';
import { createTestApp } from './helpers/app';
import { cleanDb, prisma, seedTestAdmin, seedTestCategory, seedTestProduct } from './helpers/db';
import { loginAs } from './helpers/login';

const app = createTestApp();
let token: string;
let userId: string;
let productId: string;

const auth = (t = token) => ({ Authorization: `Bearer ${t}` });
const place = (body: object) => request(app).post('/api/orders').set(auth()).send(body);
const fillCart = async (quantity = 2) => {
  await prisma.cartItem.deleteMany({ where: { userId } });
  await prisma.cartItem.create({ data: { userId, productId, quantity } });
};
// Calendar date in Asia/Jakarta, `offset` days from today
const jakartaDate = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(Date.now() + offset * 86_400_000);
const address = '123 Test Street, City';

beforeAll(async () => {
  await cleanDb();
  const session = await loginAs(app, 'checkout@test.com');
  token = session.token;
  userId = session.user.id;
  const cat = await seedTestCategory('Checkout Cat');
  productId = (await seedTestProduct(cat.id, { price: 50, stock: 100 })).id;
});

afterAll(async () => { await prisma.$disconnect(); });

describe('POST /api/orders options', () => {
  it('treats the old body as regular delivery, cash on delivery, no fee', async () => {
    await fillCart();
    const res = await place({ shippingAddress: address });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ shippingMethod: 'regular', paymentMethod: 'cod', deliveryDate: null });
    expect(typeof res.body.data.shippingFee).toBe('string');
    expect(Number(res.body.data.shippingFee)).toBe(0);
    expect(Number(res.body.data.total)).toBe(100);
  });

  it.each([['express', 5], ['same_day', 12]])('adds the %s fee to the total', async (shippingMethod, fee) => {
    await fillCart();
    const res = await place({ shippingAddress: address, shippingMethod, paymentMethod: 'card' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ shippingMethod, paymentMethod: 'card' });
    expect(Number(res.body.data.shippingFee)).toBe(fee);
    expect(Number(res.body.data.total)).toBe(100 + fee);
  });

  it.each([0, 30])('accepts a delivery date %i days from today and returns it', async (offset) => {
    await fillCart();
    const deliveryDate = jakartaDate(offset);
    const res = await place({ shippingAddress: address, deliveryDate, paymentMethod: 'bank_transfer' });
    expect(res.status).toBe(201);
    expect(res.body.data.deliveryDate).toBe(deliveryDate);

    const detail = await request(app).get(`/api/orders/${res.body.data.id}`).set(auth());
    expect(detail.body.data).toMatchObject({ deliveryDate, paymentMethod: 'bank_transfer', shippingMethod: 'regular' });
    const list = await request(app).get('/api/orders').set(auth());
    expect(list.body.data.find((o: { id: string }) => o.id === res.body.data.id).deliveryDate).toBe(deliveryDate);
  });

  it.each([
    ['yesterday', { deliveryDate: jakartaDate(-1) }],
    ['31 days ahead', { deliveryDate: jakartaDate(31) }],
    ['an impossible date', { deliveryDate: '2027-02-30' }],
    ['a wrong date format', { deliveryDate: '01/01/2027' }],
    ['an unknown shipping method', { shippingMethod: 'drone' }],
    ['an unknown payment method', { paymentMethod: 'crypto' }],
    ['a short address', { shippingAddress: 'abc' }],
  ])('rejects %s', async (_label, extra) => {
    await fillCart();
    const res = await place({ shippingAddress: address, ...extra });
    expect(res.status).toBe(400);
    expect(typeof res.body.error).toBe('string');
    expect(await prisma.cartItem.count({ where: { userId } })).toBe(1);
  });

  it('creates only one order when the same cart is submitted twice at once', async () => {
    await fillCart();
    const before = await prisma.order.count({ where: { userId } });
    const stockBefore = (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stock;

    const results = await Promise.all([place({ shippingAddress: address }), place({ shippingAddress: address })]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(await prisma.order.count({ where: { userId } })).toBe(before + 1);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(stockBefore - 2);
  });

  it('shows the new fields to the admin too', async () => {
    const admin = await seedTestAdmin();
    const login = await request(app).post('/api/auth/login').send({ email: admin.email, password: 'Admin123!' });
    const adminAuth = auth(login.body.data.accessToken);
    await fillCart();
    const deliveryDate = jakartaDate(1);
    const order = await place({ shippingAddress: address, deliveryDate });

    const list = await request(app).get('/api/admin/orders?limit=100').set(adminAuth);
    expect(list.body.data.find((o: { id: string }) => o.id === order.body.data.id).deliveryDate).toBe(deliveryDate);
    const updated = await request(app).put(`/api/admin/orders/${order.body.data.id}`).set(adminAuth)
      .send({ status: 'shipped' });
    expect(updated.body.data.deliveryDate).toBe(deliveryDate);
  });
});

describe('GET /api/orders status and sort', () => {
  let listToken: string;

  beforeAll(async () => {
    const session = await loginAs(app, 'orderlist@test.com');
    listToken = session.token;
    const rows = [
      { total: 20, status: 'pending' as const, createdAt: new Date('2026-01-01') },
      { total: 30, status: 'shipped' as const, createdAt: new Date('2026-01-02') },
      { total: 10, status: 'pending' as const, createdAt: new Date('2026-01-03') },
    ];
    for (const row of rows) {
      await prisma.order.create({ data: { ...row, userId: session.user.id, shippingAddress: address } });
    }
  });

  const totals = async (query: string) => {
    const res = await request(app).get(`/api/orders${query}`).set(auth(listToken));
    expect(res.status).toBe(200);
    return res.body.data.map((o: { total: string }) => Number(o.total));
  };

  it.each([
    ['', [10, 30, 20]],
    ['?sort=date_desc', [10, 30, 20]],
    ['?sort=date_asc', [20, 30, 10]],
    ['?sort=total_desc', [30, 20, 10]],
    ['?sort=total_asc', [10, 20, 30]],
    ['?sort=banana', [10, 30, 20]],
    ['?status=pending', [10, 20]],
    ['?status=shipped&sort=total_asc', [30]],
    ['?status=delivered', []],
  ])('"%s"', async (query, expected) => {
    expect(await totals(query)).toEqual(expected);
  });

  it('counts only the filtered orders', async () => {
    const res = await request(app).get('/api/orders?status=pending&limit=1').set(auth(listToken));
    expect(res.body.meta).toMatchObject({ total: 2, totalPages: 2 });
  });

  it('rejects an unknown status', async () => {
    const res = await request(app).get('/api/orders?status=lost').set(auth(listToken));
    expect(res.status).toBe(400);
  });
});
