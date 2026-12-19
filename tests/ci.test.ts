import { readFileSync } from 'fs';
import path from 'path';
import request from 'supertest';
import { createTestApp } from './helpers/app';
import { cleanDb, prisma, seedTestUser } from './helpers/db';
import { SEED_PRODUCTS } from '../src/lib/demoData';

jest.setTimeout(60_000);

const app = createTestApp();
const login = (email: string, password: string) => request(app).post('/api/auth/login').send({ email, password });

afterEach(() => {
  delete process.env.ENABLE_TEST_API;
  delete process.env.ADMIN_PASSWORD;
  delete process.env.GIT_COMMIT;
  delete process.env.npm_package_version;
});
afterAll(async () => { await prisma.$disconnect(); });

describe('GET /api/version', () => {
  it('tells which commit is running', async () => {
    process.env.GIT_COMMIT = 'abc1234';
    const res = await request(app).get('/api/version');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ version: expect.any(String), commit: 'abc1234' });
  });

  it('reports the version in package.json, whatever the environment says', async () => {
    process.env.npm_package_version = '9.9.9';
    const { version } = JSON.parse(readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    expect((await request(app).get('/api/version')).body.data.version).toBe(version);
  });

  it('says "unknown" when the build did not record a commit', async () => {
    expect((await request(app).get('/api/version')).body.data.commit).toBe('unknown');
  });
});

describe('POST /api/test/reset', () => {
  it('does not exist unless ENABLE_TEST_API is true, so the public site cannot be reset by anyone', async () => {
    await cleanDb();
    const user = await seedTestUser({ email: 'keep@test.com' });
    const res = await request(app).post('/api/test/reset');
    expect(res.status).toBe(404);
    expect(await prisma.user.count({ where: { id: user.id } })).toBe(1);
  });

  it('puts a database in the starting state, empty one included, without any login', async () => {
    process.env.ENABLE_TEST_API = 'true';
    process.env.ADMIN_PASSWORD = 'CiAdmin123!';
    await cleanDb();
    await seedTestUser({ email: 'leftover@test.com' });
    for (let run = 0; run < 2; run++) {
      const res = await request(app).post('/api/test/reset');
      expect(res.status).toBe(200);
    }
    expect(await prisma.product.count()).toBe(SEED_PRODUCTS.length);
    expect(await prisma.user.count({ where: { email: 'leftover@test.com' } })).toBe(0);
    expect((await login('user@example.com', 'User123!')).status).toBe(200);
    expect((await login('demo-admin@example.com', 'Demo123!')).status).toBe(200);
    expect((await login('admin@example.com', 'CiAdmin123!')).status).toBe(200);
  });

  it('gives the main admin the well-known local password when none is set', async () => {
    process.env.ENABLE_TEST_API = 'true';
    await cleanDb();
    await request(app).post('/api/test/reset');
    expect((await login('admin@example.com', 'Admin123!')).status).toBe(200);
  });
});
