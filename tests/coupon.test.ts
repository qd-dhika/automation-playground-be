import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import request from 'supertest';

process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'coupon-'));

import { createTestApp } from './helpers/app';
import { cleanDb, prisma, seedTestCategory, seedTestProduct } from './helpers/db';
import { loginAs } from './helpers/login';
import { SEED_COUPONS } from '../src/lib/coupons';
import { ensureDemoAccounts, resetDemoData } from '../src/lib/reset';

jest.setTimeout(60_000);

const app = createTestApp();
const address = '123 Test Street, City';
let categoryId: string;
let productId: string; // price 50, stock 100

const authOf = (t: string) => ({ Authorization: `Bearer ${t}` });
const validate = (token: string, body: object) =>
  request(app).post('/api/coupons/validate').set(authOf(token)).send(body);
const newCoupon = (data: Record<string, unknown>) =>
  prisma.coupon.create({ data: { code: 'X', type: 'percent', value: 10, ...data } as never });
const fillCart = async (userId: string, quantity = 2) => {
  await prisma.cartItem.deleteMany({ where: { userId } });
  await prisma.cartItem.create({ data: { userId, productId, quantity } });
};
const checkout = (token: string, body: object = {}) =>
  request(app).post('/api/orders').set(authOf(token)).send({ shippingAddress: address, ...body });
const used = async (code: string) => (await prisma.coupon.findUniqueOrThrow({ where: { code } })).usedCount;

let session: { token: string; user: { id: string } };
let seq = 0;

beforeAll(async () => {
  await cleanDb();
  await prisma.coupon.deleteMany();
  session = await loginAs(app, 'coupon@test.com');
  categoryId = (await seedTestCategory('Coupon Cat')).id;
  productId = (await seedTestProduct(categoryId, { price: 50, stock: 1000 })).id;
});

beforeEach(async () => {
  await prisma.coupon.deleteMany();
});

afterAll(async () => { await prisma.$disconnect(); });

describe('POST /api/coupons/validate', () => {
  it('needs a login', async () => {
    const res = await request(app).post('/api/coupons/validate').send({ code: 'A', subtotal: 10 });
    expect(res.status).toBe(401);
  });

  it('answers with the discount for a percent coupon, whatever the case of the input', async () => {
    await newCoupon({ code: 'WELCOME10' });
    for (const code of ['WELCOME10', 'welcome10', ' WeLcOmE10 ']) {
      const res = await validate(session.token, { code, subtotal: 120 });
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ code: 'WELCOME10', type: 'percent', value: 10, discount: 12 });
    }
  });

  it('rounds a percent discount to cents', async () => {
    await newCoupon({ code: 'P10' });
    expect((await validate(session.token, { code: 'p10', subtotal: 33.33 })).body.data.discount).toBe(3.33);
    expect((await validate(session.token, { code: 'p10', subtotal: 10.05 })).body.data.discount).toBe(1.01);
    await newCoupon({ code: 'P33', value: 33 });
    expect((await validate(session.token, { code: 'P33', subtotal: 0.99 })).body.data.discount).toBe(0.33);
  });

  it('takes a fixed amount off, never more than the subtotal', async () => {
    await newCoupon({ code: 'FIVE', type: 'fixed', value: 5 });
    expect((await validate(session.token, { code: 'FIVE', subtotal: 40 })).body.data).toMatchObject({
      type: 'fixed', value: 5, discount: 5,
    });
    expect((await validate(session.token, { code: 'FIVE', subtotal: 3.5 })).body.data.discount).toBe(3.5);
  });

  it('does not know a code that does not exist', async () => {
    const res = await validate(session.token, { code: 'NOPE', subtotal: 40 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Coupon not found' });
  });

  it('refuses an expired coupon', async () => {
    await newCoupon({ code: 'OLD', expiresAt: new Date('2020-01-01') });
    const res = await validate(session.token, { code: 'OLD', subtotal: 40 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Coupon has expired' });
    await newCoupon({ code: 'FUTURE', expiresAt: new Date(Date.now() + 86_400_000) });
    expect((await validate(session.token, { code: 'FUTURE', subtotal: 40 })).status).toBe(200);
  });

  it('refuses an inactive coupon', async () => {
    await newCoupon({ code: 'OFF', isActive: false });
    const res = await validate(session.token, { code: 'OFF', subtotal: 40 });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Coupon is not active' });
  });

  it('refuses a coupon that is used up, but not one with uses left', async () => {
    await newCoupon({ code: 'GONE', maxUses: 2, usedCount: 2 });
    await newCoupon({ code: 'LEFT', maxUses: 2, usedCount: 1 });
    expect((await validate(session.token, { code: 'GONE', subtotal: 40 })).body).toEqual({ error: 'Coupon has been used up' });
    expect((await validate(session.token, { code: 'LEFT', subtotal: 40 })).status).toBe(200);
    expect(await used('LEFT')).toBe(1); // validating does not use it
  });

  it('wants the minimum order, inclusive', async () => {
    await newCoupon({ code: 'MIN30', type: 'fixed', value: 5, minSubtotal: 30 });
    const low = await validate(session.token, { code: 'MIN30', subtotal: 29.99 });
    expect(low.status).toBe(400);
    expect(low.body).toEqual({ error: 'Minimum order is $30' });
    expect((await validate(session.token, { code: 'MIN30', subtotal: 30 })).status).toBe(200);
  });

  it('rejects a body that is not a code and a subtotal', async () => {
    expect((await validate(session.token, {})).status).toBe(400);
    expect((await validate(session.token, { code: 'A' })).status).toBe(400);
    expect((await validate(session.token, { code: 'A', subtotal: -1 })).status).toBe(400);
    expect((await validate(session.token, { code: 'A', subtotal: 'ten' })).status).toBe(400);
    expect((await validate(session.token, { code: 5, subtotal: 10 })).status).toBe(400);
  });
});

describe('POST /api/orders with a coupon', () => {
  it('takes the discount off the items, not off shipping, and stores it on the order', async () => {
    await newCoupon({ code: 'WELCOME10' });
    await fillCart(session.user.id, 2); // items 100
    const res = await checkout(session.token, { couponCode: 'welcome10', shippingMethod: 'express' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ couponCode: 'WELCOME10' });
    expect(Number(res.body.data.discount)).toBe(10);
    expect(Number(res.body.data.shippingFee)).toBe(5);
    expect(Number(res.body.data.total)).toBe(95); // 100 + 5 - 10
    expect(await used('WELCOME10')).toBe(1);

    const detail = await request(app).get(`/api/orders/${res.body.data.id}`).set(authOf(session.token));
    expect(detail.body.data).toMatchObject({ couponCode: 'WELCOME10' });
    expect(Number(detail.body.data.discount)).toBe(10);
    const list = await request(app).get('/api/orders').set(authOf(session.token));
    expect(list.body.data.find((o: { id: string }) => o.id === res.body.data.id).couponCode).toBe('WELCOME10');
  });

  it('never makes the total negative', async () => {
    await newCoupon({ code: 'HUGE', type: 'fixed', value: 500 });
    await fillCart(session.user.id, 1); // items 50
    const res = await checkout(session.token, { couponCode: 'HUGE', shippingMethod: 'express' });
    expect(res.status).toBe(201);
    expect(Number(res.body.data.discount)).toBe(50);
    expect(Number(res.body.data.total)).toBe(5); // shipping only
  });

  it('leaves an order without a coupon as it was', async () => {
    await fillCart(session.user.id, 1);
    const res = await checkout(session.token);
    expect(res.status).toBe(201);
    expect(res.body.data.couponCode).toBeNull();
    expect(Number(res.body.data.discount)).toBe(0);
    expect(Number(res.body.data.total)).toBe(50);
    await fillCart(session.user.id, 1);
    expect((await checkout(session.token, { couponCode: '' })).body.data.couponCode).toBeNull();
    await fillCart(session.user.id, 1);
    expect((await checkout(session.token, { couponCode: null })).body.data.couponCode).toBeNull();
  });

  it.each([
    ['Coupon not found', { code: 'NOPE' }],
    ['Coupon has expired', { code: 'OLD', expiresAt: new Date('2020-01-01') }],
    ['Coupon is not active', { code: 'OFF', isActive: false }],
    ['Coupon has been used up', { code: 'GONE', maxUses: 1, usedCount: 1 }],
    ['Minimum order is $200', { code: 'BIGONLY', minSubtotal: 200 }],
  ])('refuses the order with "%s" and changes nothing', async (message, data) => {
    if (data.code !== 'NOPE') await newCoupon(data);
    await fillCart(session.user.id, 2);
    const stock = (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stock;
    const ordersBefore = await prisma.order.count();
    const res = await checkout(session.token, { couponCode: data.code });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: message });
    expect(await prisma.order.count()).toBe(ordersBefore);
    expect(await prisma.cartItem.count({ where: { userId: session.user.id } })).toBe(1);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stock).toBe(stock);
  });

  it('lets only one of two checkouts use a coupon that can be used once', async () => {
    await newCoupon({ code: 'ONCE50', value: 50, maxUses: 1 });
    const buyers = await Promise.all(
      [1, 2, 3, 4].map((n) => loginAs(app, `race${n}-${++seq}@test.com`)),
    );
    for (const buyer of buyers) await fillCart(buyer.user.id, 2);
    const results = await Promise.all(buyers.map((b) => checkout(b.token, { couponCode: 'ONCE50' })));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 400, 400, 400]);
    for (const loser of results.filter((r) => r.status === 400)) {
      expect(loser.body).toEqual({ error: 'Coupon has been used up' });
    }
    expect(await used('ONCE50')).toBe(1);
    expect(await prisma.order.count({ where: { couponCode: 'ONCE50' } })).toBe(1);
    // The losers still have their carts
    expect(await prisma.cartItem.count({ where: { userId: { in: buyers.map((b) => b.user.id) } } })).toBe(3);
  });
});

// Text of a PDF made by pdfkit: the content streams are compressed and the text is hex strings
function pdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  let text = '';
  for (const [, body] of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let content: string;
    try { content = zlib.inflateSync(Buffer.from(body, 'latin1')).toString('latin1'); } catch { continue; }
    for (const [, hex] of content.matchAll(/<([0-9a-fA-F]+)>/g)) text += Buffer.from(hex, 'hex').toString('latin1');
  }
  return text;
}

describe('invoice', () => {
  it('shows the coupon and the discount', async () => {
    await newCoupon({ code: 'SAVE5', type: 'fixed', value: 5 });
    await fillCart(session.user.id, 1);
    const order = (await checkout(session.token, { couponCode: 'save5' })).body.data;
    const res = await request(app).get(`/api/orders/${order.id}/invoice`).set(authOf(session.token))
      .buffer(true).parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    const text = pdfText(res.body);
    expect(text).toContain('Coupon: SAVE5');
    expect(text).toContain('Discount');
    expect(text).toContain('-$5.00');
    expect(text).toContain('$45.00'); // total
    expect(text).toContain('$50.00'); // subtotal before the discount
  });

  it('has no discount line without a coupon', async () => {
    await fillCart(session.user.id, 1);
    const order = (await checkout(session.token)).body.data;
    const res = await request(app).get(`/api/orders/${order.id}/invoice`).set(authOf(session.token))
      .buffer(true).parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      });
    expect(pdfText(res.body)).not.toContain('Discount');
  });
});

describe('seeded coupons and the nightly reset', () => {
  it('lists the six coupons', () => {
    expect(SEED_COUPONS.map((c) => c.code).sort()).toEqual(
      ['BIG20', 'EXPIRED15', 'OFFLINE25', 'ONCE50', 'SAVE5', 'WELCOME10'],
    );
  });

  it('puts them back, with their uses counted from zero, and removes the ones testers added', async () => {
    await cleanDb();
    await ensureDemoAccounts();
    await resetDemoData();
    const start = await prisma.coupon.findMany({ orderBy: { code: 'asc' } });
    const shape = (c: (typeof start)[number]) => [
      c.code, c.type, Number(c.value), c.minSubtotal === null ? null : Number(c.minSubtotal),
      c.expiresAt?.toISOString() ?? null, c.maxUses, c.usedCount, c.isActive,
    ];
    expect(start.map(shape)).toEqual([
      ['BIG20', 'percent', 20, 100, null, null, 0, true],
      ['EXPIRED15', 'percent', 15, null, '2020-01-01T00:00:00.000Z', null, 0, true],
      ['OFFLINE25', 'percent', 25, null, null, null, 0, false],
      ['ONCE50', 'percent', 50, null, null, 1, 0, true],
      ['SAVE5', 'fixed', 5, 30, null, null, 0, true],
      ['WELCOME10', 'percent', 10, null, null, null, 0, true],
    ]);

    await prisma.coupon.update({ where: { code: 'ONCE50' }, data: { usedCount: 1, isActive: false, value: 1 } });
    await prisma.coupon.update({ where: { code: 'WELCOME10' }, data: { value: 99, maxUses: 3 } });
    await prisma.coupon.delete({ where: { code: 'SAVE5' } });
    await prisma.coupon.create({ data: { code: 'MINE', type: 'fixed', value: 1 } });

    await resetDemoData();
    expect((await prisma.coupon.findMany({ orderBy: { code: 'asc' } })).map(shape)).toEqual(start.map(shape));
  });
});
