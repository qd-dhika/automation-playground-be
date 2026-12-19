import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';

process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));

import { createTestApp } from './helpers/app';
import { cleanDb, prisma, seedTestAdmin, seedTestCategory, seedTestProduct, seedTestUser } from './helpers/db';
import { DEMO_REVIEWS } from '../src/lib/demoData';
import { ensureDemoAccounts, resetDemoData } from '../src/lib/reset';

jest.setTimeout(60_000);

const app = createTestApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (email: string, password: string) =>
  (await request(app).post('/api/auth/login').send({ email, password })).body.data;

let categoryId: string;
let productId: string;
let ana: string; // token of "Ana Putri"
let budi: string;
let admin: string;
let demoAdmin: string;
let demoShopper: string;

const post = (token: string | null, id: string, body: object) => {
  const req = request(app).post(`/api/products/${id}/reviews`);
  return (token ? req.set(auth(token)) : req).send(body);
};
const list = (id: string, query = '', token?: string) => {
  const req = request(app).get(`/api/products/${id}/reviews${query}`);
  return token ? req.set(auth(token)) : req;
};

async function addUser(name: string, email: string) {
  await seedTestUser({ name, email });
  return (await login(email, 'Password123!')).accessToken as string;
}

beforeAll(async () => {
  await cleanDb();
  await ensureDemoAccounts();
  const adminUser = await seedTestAdmin();
  categoryId = (await seedTestCategory('Reviews')).id;
  productId = (await seedTestProduct(categoryId, { name: 'Reviewed thing' })).id;
  ana = await addUser('Ana Putri', 'ana@test.com');
  budi = await addUser('Budi', 'budi@test.com');
  admin = (await login(adminUser.email, 'Admin123!')).accessToken;
  demoAdmin = (await login('demo-admin@example.com', 'Demo123!')).accessToken;
  demoShopper = (await login('user@example.com', 'User123!')).accessToken;
});

beforeEach(async () => {
  await prisma.review.deleteMany();
});

afterAll(async () => { await prisma.$disconnect(); });

describe('POST /api/products/:id/reviews', () => {
  it('creates a review and answers 201', async () => {
    const res = await post(ana, productId, { rating: 5, title: 'Great', body: 'Works well' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ rating: 5, title: 'Great', body: 'Works well', author: 'Ana P.', mine: true });
    expect(res.body.data.id).toEqual(expect.any(String));
  });

  it('accepts a review without a title', async () => {
    const res = await post(ana, productId, { rating: 3, body: 'Fine' });
    expect(res.status).toBe(201);
    expect(res.body.data.title).toBeNull();
  });

  it('needs a login', async () => {
    expect((await post(null, productId, { rating: 3, body: 'x' })).status).toBe(401);
  });

  it('refuses a second review of the same product by the same user', async () => {
    await post(ana, productId, { rating: 4, body: 'First' });
    const res = await post(ana, productId, { rating: 1, body: 'Second' });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('You already reviewed this product');
    expect(await prisma.review.count()).toBe(1);
  });

  it('lets two users review the same product', async () => {
    expect((await post(ana, productId, { rating: 4, body: 'A' })).status).toBe(201);
    expect((await post(budi, productId, { rating: 2, body: 'B' })).status).toBe(201);
  });

  it.each([
    ['no rating', { body: 'x' }],
    ['rating 0', { rating: 0, body: 'x' }],
    ['rating 6', { rating: 6, body: 'x' }],
    ['fractional rating', { rating: 3.5, body: 'x' }],
    ['text rating', { rating: '5', body: 'x' }],
    ['no body', { rating: 3 }],
    ['empty body', { rating: 3, body: '' }],
    ['blank body', { rating: 3, body: '   ' }],
    ['body of 1001 characters', { rating: 3, body: 'a'.repeat(1001) }],
    ['title of 81 characters', { rating: 3, body: 'x', title: 'a'.repeat(81) }],
    ['title that is not text', { rating: 3, body: 'x', title: 5 }],
    ['body with a NUL character', { rating: 3, body: 'a\u0000b' }],
  ])('answers 400 for %s', async (_name, body) => {
    expect((await post(ana, productId, body)).status).toBe(400);
    expect(await prisma.review.count()).toBe(0);
  });

  it('accepts the limits: a body of 1000 and a title of 80 characters', async () => {
    const res = await post(ana, productId, { rating: 1, body: 'a'.repeat(1000), title: 'b'.repeat(80) });
    expect(res.status).toBe(201);
  });

  it('answers 404 for an unknown, a malformed, an inactive or a deleted product', async () => {
    const inactive = await seedTestProduct(categoryId, { name: 'Off', isActive: false });
    const deleted = await seedTestProduct(categoryId, { name: 'Gone', deletedAt: new Date() });
    for (const id of ['11111111-1111-4111-8111-111111111111', 'not-a-uuid', inactive.id, deleted.id]) {
      expect((await post(ana, id, { rating: 3, body: 'x' })).status).toBe(404);
    }
  });

  it('lets a shared demo account review', async () => {
    expect((await post(demoShopper, productId, { rating: 5, body: 'Demo' })).status).toBe(201);
  });
});

describe('GET /api/products/:id/reviews', () => {
  let run = 0;
  const seedMany = async () => {
    const users = [];
    run++;
    for (let i = 1; i <= 7; i++) users.push(await seedTestUser({ name: `User${i} Last${i}`, email: `u${run}-${i}@test.com` }));
    for (const [i, user] of users.entries()) {
      await prisma.review.create({
        data: {
          userId: user.id,
          productId,
          rating: (i % 5) + 1, // 1,2,3,4,5,1,2
          body: `Review ${i + 1}`,
          createdAt: new Date(2026, 0, i + 1),
        },
      });
    }
  };

  it('is public and answers an empty list with a null average', async () => {
    const res = await list(productId);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(res.body.meta).toEqual({
      page: 1, limit: 5, total: 0, totalPages: 0, average: null, count: 0,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    });
  });

  it('answers 404 for an unknown product', async () => {
    expect((await list('11111111-1111-4111-8111-111111111111')).status).toBe(404);
    expect((await list('nope')).status).toBe(404);
  });

  it('pages with a default of 5, newest first', async () => {
    await seedMany();
    const first = await list(productId);
    expect(first.body.data.map((r: { body: string }) => r.body)).toEqual(
      ['Review 7', 'Review 6', 'Review 5', 'Review 4', 'Review 3'],
    );
    expect(first.body.meta).toMatchObject({ page: 1, limit: 5, total: 7, totalPages: 2, count: 7 });
    const second = await list(productId, '?page=2');
    expect(second.body.data.map((r: { body: string }) => r.body)).toEqual(['Review 2', 'Review 1']);
  });

  it('honours limit and caps it at 20', async () => {
    await seedMany();
    expect((await list(productId, '?limit=2')).body.data).toHaveLength(2);
    const capped = await list(productId, '?limit=500');
    expect(capped.body.meta.limit).toBe(20);
    expect(capped.body.data).toHaveLength(7);
  });

  it('sorts by highest and lowest rating, newest first on ties', async () => {
    await seedMany();
    const high = await list(productId, '?sort=highest&limit=20');
    expect(high.body.data.map((r: { rating: number }) => r.rating)).toEqual([5, 4, 3, 2, 2, 1, 1]);
    expect(high.body.data.map((r: { body: string }) => r.body).slice(3, 5)).toEqual(['Review 7', 'Review 2']);
    const low = await list(productId, '?sort=lowest&limit=20');
    expect(low.body.data.map((r: { rating: number }) => r.rating)).toEqual([1, 1, 2, 2, 3, 4, 5]);
  });

  it('falls back to newest for an unknown sort', async () => {
    await seedMany();
    const res = await list(productId, '?sort=banana');
    expect(res.body.data[0].body).toBe('Review 7');
  });

  it('counts the distribution and rounds the average to one decimal', async () => {
    await seedMany(); // 1,2,3,4,5,1,2 -> 18 / 7 = 2.571...
    const { meta } = (await list(productId)).body;
    expect(meta.distribution).toEqual({ 1: 2, 2: 2, 3: 1, 4: 1, 5: 1 });
    expect(meta.average).toBe(2.6);
    expect(meta.count).toBe(7);
  });

  it('rounds 4.25 style averages to one decimal', async () => {
    const ratings = [5, 4, 4, 4]; // 4.25
    for (const [i, rating] of ratings.entries()) {
      const user = await seedTestUser({ name: `Round ${i}`, email: `round${i}@test.com` });
      await prisma.review.create({ data: { userId: user.id, productId, rating, body: 'r' } });
    }
    const { meta } = (await list(productId)).body;
    expect(Number.isInteger(meta.average * 10)).toBe(true);
    expect(meta.average).toBeCloseTo(4.3, 5);
  });

  it('shows only a first name and last initial, never an email', async () => {
    const user = await seedTestUser({ name: 'Dika Pratama Putra', email: 'dika@secret.com' });
    const mail = await seedTestUser({ name: 'leak@secret.com', email: 'leak@secret.com' });
    const one = await seedTestUser({ name: 'Cher', email: 'cher@secret.com' });
    for (const u of [user, mail, one]) {
      await prisma.review.create({ data: { userId: u.id, productId, rating: 4, body: 'r' } });
    }
    const res = await list(productId);
    const authors = res.body.data.map((r: { author: string }) => r.author);
    expect(authors).toEqual(expect.arrayContaining(['Dika P.', 'Cher']));
    expect(JSON.stringify(res.body)).not.toMatch(/@|secret\.com/);
    expect(res.body.data[0]).not.toHaveProperty('userId');
    expect(res.body.data[0]).not.toHaveProperty('email');
  });

  it('marks only the caller\'s own review as mine, and works without a token', async () => {
    await post(ana, productId, { rating: 5, body: 'Mine' });
    await post(budi, productId, { rating: 1, body: 'Theirs' });
    const asAna = (await list(productId, '', ana)).body.data;
    expect(asAna.find((r: { body: string }) => r.body === 'Mine').mine).toBe(true);
    expect(asAna.find((r: { body: string }) => r.body === 'Theirs').mine).toBe(false);
    const guest = await list(productId);
    expect(guest.status).toBe(200);
    expect(guest.body.data.every((r: { mine: boolean }) => r.mine === false)).toBe(true);
  });

  it('returns the caller\'s own review as mine even when it is on another page', async () => {
    await post(ana, productId, { rating: 5, body: 'Mine' });
    for (let i = 0; i < 6; i++) {
      const user = await seedTestUser({ name: `Later ${i}`, email: `later${i}@test.com` });
      await prisma.review.create({ data: { userId: user.id, productId, rating: 3, body: 'later', createdAt: new Date(Date.now() + 60_000 + i) } });
    }
    const res = await list(productId, '', ana);
    expect(res.body.data.some((r: { mine: boolean }) => r.mine)).toBe(false);
    expect(res.body.mine).toMatchObject({ body: 'Mine', mine: true });
    expect((await list(productId)).body.mine).toBeNull();
  });

  it('treats a broken token like no token', async () => {
    await post(ana, productId, { rating: 5, body: 'Mine' });
    const res = await request(app).get(`/api/products/${productId}/reviews`).set(auth('garbage'));
    expect(res.status).toBe(200);
    expect(res.body.data[0].mine).toBe(false);
  });
});

describe('PUT /api/reviews/:id', () => {
  it('lets the author change the rating, title and body', async () => {
    const id = (await post(ana, productId, { rating: 5, title: 'Old', body: 'Old body' })).body.data.id;
    const res = await request(app).put(`/api/reviews/${id}`).set(auth(ana)).send({ rating: 2, title: 'New', body: 'New body' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id, rating: 2, title: 'New', body: 'New body', mine: true });
    expect((await list(productId)).body.meta.average).toBe(2);
  });

  it('refuses someone else, even an admin', async () => {
    const id = (await post(ana, productId, { rating: 5, body: 'Mine' })).body.data.id;
    for (const token of [budi, admin]) {
      const res = await request(app).put(`/api/reviews/${id}`).set(auth(token)).send({ rating: 1, body: 'Hijack' });
      expect(res.status).toBe(403);
    }
    expect((await prisma.review.findUnique({ where: { id } }))?.body).toBe('Mine');
  });

  it('needs a login, a valid body and an existing review', async () => {
    const id = (await post(ana, productId, { rating: 5, body: 'Mine' })).body.data.id;
    expect((await request(app).put(`/api/reviews/${id}`).send({ rating: 1, body: 'x' })).status).toBe(401);
    expect((await request(app).put(`/api/reviews/${id}`).set(auth(ana)).send({ rating: 9, body: 'x' })).status).toBe(400);
    expect((await request(app).put(`/api/reviews/${id}`).set(auth(ana)).send({ rating: 3, body: '' })).status).toBe(400);
    const missing = '11111111-1111-4111-8111-111111111111';
    expect((await request(app).put(`/api/reviews/${missing}`).set(auth(ana)).send({ rating: 3, body: 'x' })).status).toBe(404);
    expect((await request(app).put('/api/reviews/nope').set(auth(ana)).send({ rating: 3, body: 'x' })).status).toBe(404);
  });
});

describe('DELETE /api/reviews/:id', () => {
  it('lets the author delete, after which they may review again', async () => {
    const id = (await post(ana, productId, { rating: 5, body: 'Mine' })).body.data.id;
    const res = await request(app).delete(`/api/reviews/${id}`).set(auth(ana));
    expect(res.status).toBe(200);
    expect(await prisma.review.count()).toBe(0);
    expect((await post(ana, productId, { rating: 4, body: 'Again' })).status).toBe(201);
  });

  it('refuses another user and keeps the review', async () => {
    const id = (await post(ana, productId, { rating: 5, body: 'Mine' })).body.data.id;
    expect((await request(app).delete(`/api/reviews/${id}`).set(auth(budi))).status).toBe(403);
    expect(await prisma.review.count()).toBe(1);
  });

  it('lets a main admin delete any review', async () => {
    const id = (await post(ana, productId, { rating: 1, body: 'Rude' })).body.data.id;
    expect((await request(app).delete(`/api/reviews/${id}`).set(auth(admin))).status).toBe(200);
    expect(await prisma.review.count()).toBe(0);
  });

  it('keeps the demo admin from deleting others\' reviews, but not its own', async () => {
    const theirs = (await post(ana, productId, { rating: 1, body: 'Rude' })).body.data.id;
    const res = await request(app).delete(`/api/reviews/${theirs}`).set(auth(demoAdmin));
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Read-only for the demo admin' });
    expect(await prisma.review.count()).toBe(1);

    const own = (await post(demoAdmin, productId, { rating: 4, body: 'Own' })).body.data.id;
    expect((await request(app).delete(`/api/reviews/${own}`).set(auth(demoAdmin))).status).toBe(200);
  });

  it('needs a login and an existing review', async () => {
    const id = (await post(ana, productId, { rating: 5, body: 'Mine' })).body.data.id;
    expect((await request(app).delete(`/api/reviews/${id}`)).status).toBe(401);
    expect((await request(app).delete('/api/reviews/11111111-1111-4111-8111-111111111111').set(auth(ana))).status).toBe(404);
    expect((await request(app).delete('/api/reviews/nope').set(auth(ana))).status).toBe(404);
  });

  it('disappears with the product and with the user', async () => {
    const product = await seedTestProduct(categoryId, { name: 'Short lived' });
    const user = await seedTestUser({ name: 'Short Lived', email: 'short@test.com' });
    await prisma.review.create({ data: { userId: user.id, productId: product.id, rating: 3, body: 'a' } });
    await prisma.review.create({ data: { userId: user.id, productId, rating: 3, body: 'b' } });
    await prisma.product.delete({ where: { id: product.id } });
    expect(await prisma.review.count()).toBe(1);
    await prisma.user.delete({ where: { id: user.id } });
    expect(await prisma.review.count()).toBe(0);
  });
});

describe('ratings on the product endpoints', () => {
  let rated: string;
  let lowRated: string;
  let unrated: string;

  beforeEach(async () => {
    await prisma.product.deleteMany();
    rated = (await seedTestProduct(categoryId, { name: 'Rated high' })).id;
    lowRated = (await seedTestProduct(categoryId, { name: 'Rated low' })).id;
    unrated = (await seedTestProduct(categoryId, { name: 'Unrated' })).id;
    const give = async (id: string, ratings: number[]) => {
      for (const rating of ratings) {
        const user = await seedTestUser({ name: 'Some One', email: `rt-${Math.random()}@test.com` });
        await prisma.review.create({ data: { userId: user.id, productId: id, rating, body: 'r' } });
      }
    };
    await give(rated, [5, 4, 5]); // 4.666 -> 4.7
    await give(lowRated, [2, 1]); // 1.5
  });

  const names = async (query: string) => {
    const res = await request(app).get(`/api/products?${query}`);
    expect(res.status).toBe(200);
    return res.body.data.map((p: { name: string }) => p.name);
  };

  it('adds ratingAverage and reviewCount to the list and the detail', async () => {
    const res = await request(app).get('/api/products?limit=50');
    const byName = Object.fromEntries(res.body.data.map((p: any) => [p.name, p]));
    expect(byName['Rated high']).toMatchObject({ ratingAverage: 4.7, reviewCount: 3 });
    expect(byName['Rated low']).toMatchObject({ ratingAverage: 1.5, reviewCount: 2 });
    expect(byName.Unrated).toMatchObject({ ratingAverage: null, reviewCount: 0 });

    const detail = await request(app).get(`/api/products/${rated}`);
    expect(detail.body.data).toMatchObject({ ratingAverage: 4.7, reviewCount: 3 });
    const none = await request(app).get(`/api/products/${unrated}`);
    expect(none.body.data).toMatchObject({ ratingAverage: null, reviewCount: 0 });
  });

  it('filters with minRating', async () => {
    expect(await names('minRating=4')).toEqual(['Rated high']);
    expect((await names('minRating=1')).sort()).toEqual(['Rated high', 'Rated low']);
    expect(await names('minRating=2')).toEqual(['Rated high']);
    expect(await names('minRating=5')).toEqual([]);
  });

  it.each(['minRating=abc', 'minRating=0', 'minRating=9', 'minRating=', 'minRating=-1', 'minRating=1&minRating=5'])(
    'ignores or survives %s',
    async (query) => {
      const res = await request(app).get(`/api/products?${query}`);
      expect(res.status).toBe(200);
    },
  );

  it('ignores an invalid minRating', async () => {
    expect((await names('minRating=abc')).length).toBe(3);
    expect((await names('minRating=0')).length).toBe(3);
  });

  it('combines minRating with the other filters and keeps the total right', async () => {
    const res = await request(app).get('/api/products?minRating=1&search=low&limit=1');
    expect(res.body.data.map((p: { name: string }) => p.name)).toEqual(['Rated low']);
    expect(res.body.meta.total).toBe(1);
  });

  it('sorts by rating, best first, unrated last', async () => {
    expect(await names('sort=rating')).toEqual(['Rated high', 'Rated low', 'Unrated']);
  });
});

describe('reset', () => {
  it('deletes every review and restores the seeded ones of the demo accounts', async () => {
    await resetDemoData();
    const seeded = async () => prisma.review.findMany({ include: { user: true, product: true }, orderBy: { createdAt: 'asc' } });
    const first = await seeded();
    expect(first.length).toBe(DEMO_REVIEWS.length);
    expect(new Set(first.map((r) => r.productId)).size).toBe(3);
    expect(first.every((r) => r.user.isDemo && r.product.isBuiltIn)).toBe(true);

    await post(ana, first[0].productId, { rating: 1, body: 'Will vanish' });
    await prisma.review.update({ where: { id: first[0].id }, data: { body: 'tampered', rating: 1 } });
    await prisma.review.delete({ where: { id: first[1].id } });

    await resetDemoData();
    const again = await seeded();
    expect(again.map((r) => [r.user.email, r.product.name, r.rating, r.title, r.body])).toEqual(
      first.map((r) => [r.user.email, r.product.name, r.rating, r.title, r.body]),
    );
    expect(again.some((r) => r.body === 'Will vanish')).toBe(false);
  });

  it('shows the seeded reviews through the API', async () => {
    await resetDemoData();
    const product = await prisma.product.findFirstOrThrow({ where: { reviews: { some: {} } } });
    const res = await list(product.id);
    expect(res.body.meta.count).toBeGreaterThan(0);
    expect(res.body.data[0].author).toMatch(/^\w+ \w\.$/);
  });
});
