import request from 'supertest';
import { createTestApp } from './helpers/app';
import { cleanDb, prisma, seedTestCategory, seedTestProduct } from './helpers/db';

const app = createTestApp();
let a: string;
let b: string;
let c: string;

beforeAll(async () => {
  await cleanDb();
  a = (await seedTestCategory('A')).id;
  b = (await seedTestCategory('B')).id;
  c = (await seedTestCategory('C')).id;
  await seedTestProduct(a, { name: 'Banana', price: 10, stock: 5 });
  await seedTestProduct(b, { name: 'Apple', price: 20, stock: 0 });
  await seedTestProduct(c, { name: 'Cherry', price: 30, stock: 1 });
});

afterAll(async () => { await prisma.$disconnect(); });

const names = async (query: string) => {
  const res = await request(app).get(`/api/products?${query}`);
  expect(res.status).toBe(200);
  expect(res.body.meta.total).toBe(res.body.data.length);
  return res.body.data.map((p: { name: string }) => p.name);
};

describe('GET /api/products filters', () => {
  it('still accepts one category id', async () => {
    expect(await names(`categoryId=${a}`)).toEqual(['Banana']);
  });

  it('accepts a comma list of category ids', async () => {
    expect(await names(`categoryId=${a},${b}&sort=name_asc`)).toEqual(['Apple', 'Banana']);
  });

  it('filters by price range, edges included', async () => {
    expect(await names('minPrice=20&sort=price_asc')).toEqual(['Apple', 'Cherry']);
    expect(await names('maxPrice=20&sort=price_asc')).toEqual(['Banana', 'Apple']);
    expect(await names('minPrice=20&maxPrice=20')).toEqual(['Apple']);
  });

  it('returns an empty list when minPrice is above maxPrice', async () => {
    expect(await names('minPrice=30&maxPrice=10')).toEqual([]);
  });

  it.each(['minPrice=-5', 'minPrice=abc', 'maxPrice=', 'maxPrice=-1', 'minPrice=1&minPrice=2', 'maxPrice=1e300'])(
    'ignores or survives %s',
    async (query) => {
      expect((await names(query)).length).toBe(3);
    },
  );

  it('returns nothing for a huge minPrice', async () => {
    expect(await names('minPrice=1e300')).toEqual([]);
  });

  it('hides sold out products with inStock=true only', async () => {
    expect(await names('inStock=true&sort=name_asc')).toEqual(['Banana', 'Cherry']);
    expect((await names('inStock=false')).length).toBe(3);
  });

  it('sorts by name both ways', async () => {
    expect(await names('sort=name_asc')).toEqual(['Apple', 'Banana', 'Cherry']);
    expect(await names('sort=name_desc')).toEqual(['Cherry', 'Banana', 'Apple']);
  });
});
