import request from 'supertest';
import { createTestApp } from './helpers/app';
import { cleanDb, prisma, seedTestAdmin, seedTestUser } from './helpers/db';

const app = createTestApp();
let adminToken: string;
let userId: string;

beforeAll(async () => {
  await cleanDb();
  const admin = await seedTestAdmin();
  userId = (await seedTestUser({ email: 'spender@test.com' })).id;
  const res = await request(app).post('/api/auth/login').send({ email: admin.email, password: 'Admin123!' });
  adminToken = res.body.data.accessToken;
});

afterAll(async () => { await prisma.$disconnect(); });

const revenue = async () => {
  const res = await request(app).get('/api/admin/stats').set('Authorization', `Bearer ${adminToken}`).expect(200);
  return Number(res.body.data.totalRevenue);
};

const order = (total: number, status: 'pending' | 'delivered' | 'cancelled') =>
  prisma.order.create({ data: { userId, total, status, shippingAddress: 'Jl. Test 1' } });

describe('Revenue on the admin dashboard', () => {
  it('leaves out cancelled orders', async () => {
    await order(100, 'pending');
    await order(50, 'delivered');
    await order(999, 'cancelled');
    expect(await revenue()).toBe(150);
  });
});
