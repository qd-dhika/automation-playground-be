import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';

process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-'));

import { createTestApp } from './helpers/app';
import { cleanDb, prisma, seedTestAdmin, seedTestUser, seedTestCategory, seedTestProduct } from './helpers/db';
import { CATEGORY_NAMES, SEED_PRODUCTS } from '../src/lib/demoData';
import { ensureDemoAccounts, resetDemoData } from '../src/lib/reset';
import { msUntilNextReset, scheduleNightlyReset } from '../src/lib/schedule';

jest.setTimeout(60_000);

const app = createTestApp();
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (email: string, password: string) =>
  (await request(app).post('/api/auth/login').send({ email, password })).body.data;
const files = () => fs.readdirSync(process.env.UPLOAD_DIR!);
const catalog = () => prisma.product.findMany({ orderBy: { name: 'asc' }, include: { category: true } });

afterAll(async () => { await prisma.$disconnect(); });

describe('seed script', () => {
  const seed = () =>
    execSync('npx ts-node prisma/seed.ts', {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, ADMIN_PASSWORD: 'FromEnv123!' },
      stdio: 'pipe',
    });

  it('creates the catalog, both demo accounts and the main admin with ADMIN_PASSWORD', async () => {
    await cleanDb();
    seed();
    seed();
    const products = await catalog();
    expect(products.length).toBe(SEED_PRODUCTS.length);
    expect(products.every((p) => p.isBuiltIn)).toBe(true);
    expect((await login('admin@example.com', 'FromEnv123!')).user).toMatchObject({ role: 'admin', isDemo: false });
    expect((await login('user@example.com', 'User123!')).user.isDemo).toBe(true);
    expect((await login('demo-admin@example.com', 'Demo123!')).user).toMatchObject({ role: 'admin', isDemo: true });
  });
});

describe('migration', () => {
  it('marks the existing demo shopper and the seeded products only', async () => {
    await cleanDb();
    const category = await seedTestCategory('Old');
    await seedTestUser({ email: 'user@example.com' });
    await seedTestUser({ email: 'other@test.com' });
    for (const { name } of SEED_PRODUCTS) {
      await seedTestProduct(category.id, { name, createdAt: new Date('2026-01-01') });
    }
    await seedTestProduct(category.id, { name: 'Added by hand' });
    const copy = await seedTestProduct(category.id, { name: 'Blender' }); // a later copy of a seeded name

    const root = path.join(__dirname, '../prisma/migrations');
    const dir = fs.readdirSync(root).find((name) => name.endsWith('_sharing'))!;
    const sql = fs.readFileSync(path.join(root, dir, 'migration.sql'), 'utf8');
    const updates = sql.replace(/^--.*$/gm, '').split(';').filter((s) => s.trim().startsWith('UPDATE'));
    for (const statement of updates) await prisma.$executeRawUnsafe(statement);

    expect((await prisma.user.findMany({ where: { isDemo: true } })).map((u) => u.email)).toEqual(['user@example.com']);
    const marked = await prisma.product.findMany({ where: { isBuiltIn: true } });
    expect(marked.map((p) => p.name).sort()).toEqual(SEED_PRODUCTS.map((p) => p.name).sort());
    expect(marked.map((p) => p.id)).not.toContain(copy.id);
  });
});

describe('POST /api/admin/reset', () => {
  let adminToken: string;
  let adminRefresh: string;
  let shopperRefresh: string;
  let strangerToken: string;
  let adminId: string;
  let before: Awaited<ReturnType<typeof catalog>>;
  let renamedId: string;

  // Everything a day of testing can leave behind
  async function mess() {
    await cleanDb();
    await ensureDemoAccounts();
    await resetDemoData();
    before = await catalog();

    const admin = await seedTestAdmin();
    adminId = admin.id;
    const stranger = await seedTestUser({ email: 'stranger@test.com' });
    const adminSession = await login(admin.email, 'Admin123!');
    adminToken = adminSession.accessToken;
    adminRefresh = adminSession.refreshToken;
    const shopper = await login('user@example.com', 'User123!');
    shopperRefresh = shopper.refreshToken;
    strangerToken = (await login(stranger.email, 'Password123!')).accessToken;
    await login('demo-admin@example.com', 'Demo123!');

    const extra = await seedTestCategory('Extra');
    const added = await seedTestProduct(extra.id, { name: 'Added product' });
    const copy = await seedTestProduct(extra.id, { name: 'Blender' });
    renamedId = before.find((p) => p.name === 'Football')!.id;
    await prisma.product.update({ where: { id: renamedId }, data: { name: 'Renamed ball' } });
    await prisma.product.update({
      where: { id: before[0].id },
      data: { price: 1, stock: 0, categoryId: extra.id, isActive: false, deletedAt: new Date(), description: 'x' },
    });
    for (const userId of [stranger.id, shopper.user.id, admin.id]) {
      await prisma.cartItem.create({ data: { userId, productId: added.id } });
      await prisma.order.create({
        data: {
          userId, total: 1, shippingAddress: 'Jalan 1',
          items: { create: { productId: copy.id, quantity: 1, price: 1 } },
        },
      });
    }
    fs.writeFileSync(path.join(process.env.UPLOAD_DIR!, 'a.png'), 'a');
    await prisma.user.updateMany({ data: { avatarUrl: '/api/uploads/a.png' } });
    await prisma.user.update({
      where: { id: shopper.user.id },
      data: { name: 'Vandal', isActive: false, deletedAt: new Date(), role: 'admin' },
    });
  }

  it('is for the main admin only', async () => {
    await mess();
    expect((await request(app).post('/api/admin/reset')).status).toBe(401);
    expect((await request(app).post('/api/admin/reset').set(auth(strangerToken))).status).toBe(403);
  });

  it('restores the starting data', async () => {
    await mess();
    const demoIds = (await prisma.user.findMany({ where: { isDemo: true } })).map((u) => u.id);

    const res = await request(app).post('/api/admin/reset').set(auth(adminToken));
    expect(res.status).toBe(200);
    expect(typeof res.body.data.message).toBe('string');

    expect(await prisma.order.count()).toBe(0);
    expect(await prisma.orderItem.count()).toBe(0);
    expect(await prisma.cartItem.count()).toBe(0);
    expect(files()).toEqual([]);

    const users = await prisma.user.findMany();
    expect(users.map((u) => u.id).sort()).toEqual([adminId, ...demoIds].sort());
    expect(users.every((u) => u.avatarUrl === null && u.isActive && !u.deletedAt)).toBe(true);
    expect((await prisma.refreshToken.findMany()).map((t) => t.token)).toEqual([adminRefresh]);
    expect((await request(app).post('/api/auth/refresh').send({ refreshToken: shopperRefresh })).status).toBe(401);
    expect((await login('user@example.com', 'User123!')).user).toMatchObject({ name: 'Regular User', role: 'user' });
    expect((await request(app).get('/api/cart').set(auth(strangerToken))).status).toBe(401);

    const after = await catalog();
    expect((await prisma.category.findMany()).map((c) => c.name).sort()).toEqual([...CATEGORY_NAMES].sort());
    const shape = (p: (typeof after)[number]) =>
      [p.name, p.description, Number(p.price), p.stock, p.imageUrl, p.category.name, p.isActive, p.isBuiltIn, p.deletedAt];
    expect(after.map(shape)).toEqual(before.map(shape));
    for (const product of after) {
      const old = before.find((p) => p.name === product.name)!;
      if (old.id === renamedId) expect(product.id).not.toBe(renamedId);
      else expect(product.id).toBe(old.id);
    }
  });

  it('changes nothing when one step fails', async () => {
    await mess();
    const snapshot = async () => [
      await catalog(),
      await prisma.user.findMany({ orderBy: { id: 'asc' } }),
      await prisma.order.count(),
      await prisma.cartItem.count(),
      await prisma.refreshToken.count(),
      files(),
    ];
    const start = await snapshot();
    // Fails at the last step, after everything has been deleted
    await prisma.$executeRawUnsafe(
      `CREATE FUNCTION fail_reset() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$ LANGUAGE plpgsql`,
    );
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER fail_reset BEFORE INSERT OR UPDATE ON users FOR EACH ROW WHEN (NEW.is_demo) EXECUTE FUNCTION fail_reset()`,
    );
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await request(app).post('/api/admin/reset').set(auth(adminToken))).status).toBe(500);
      expect(await snapshot()).toEqual(start);
    } finally {
      spy.mockRestore();
      await prisma.$executeRawUnsafe('DROP TRIGGER fail_reset ON users');
      await prisma.$executeRawUnsafe('DROP FUNCTION fail_reset');
    }
  });

  it('gives a clear answer to someone who is checking out at the same moment', async () => {
    await cleanDb();
    await ensureDemoAccounts();
    await resetDemoData();
    const product = (await catalog())[0];
    for (let round = 0; round < 8; round++) {
      const token = (await login('user@example.com', 'User123!')).accessToken;
      await request(app).post('/api/cart').set(auth(token)).send({ productId: product.id, quantity: 1 });
      const [order] = await Promise.all([
        request(app).post('/api/orders').set(auth(token)).send({ shippingAddress: 'Jalan Test 1' }),
        resetDemoData(),
      ]);
      expect([201, 400]).toContain(order.status);
      expect(await prisma.order.count()).toBe(0);
      expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).stock).toBe(product.stock);
    }
  });
});

describe('nightly schedule (03:00 Asia/Jakarta = 20:00 UTC)', () => {
  const HOUR = 3_600_000;

  it.each([
    ['2026-12-14T19:00:00Z', HOUR],
    ['2026-12-14T20:00:00Z', 24 * HOUR],
    ['2026-12-14T21:00:00Z', 23 * HOUR],
    ['2026-12-31T23:00:00Z', 21 * HOUR],
  ])('from %s', (now, wait) => {
    expect(msUntilNextReset(Date.parse(now))).toBe(wait);
  });

  it('runs once a day when NIGHTLY_RESET=true, and keeps going after a failure', async () => {
    jest.useFakeTimers({ now: Date.parse('2026-12-14T19:00:00Z') });
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const run = jest.fn().mockRejectedValue(new Error('db down'));
    try {
      process.env.NIGHTLY_RESET = 'false';
      scheduleNightlyReset(run);
      await jest.advanceTimersByTimeAsync(48 * HOUR);
      expect(run).not.toHaveBeenCalled();

      process.env.NIGHTLY_RESET = 'true';
      jest.setSystemTime(Date.parse('2026-12-14T19:00:00Z'));
      scheduleNightlyReset(run);
      await jest.advanceTimersByTimeAsync(HOUR - 1);
      expect(run).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(run).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(48 * HOUR);
      expect(run).toHaveBeenCalledTimes(3);
    } finally {
      delete process.env.NIGHTLY_RESET;
      jest.clearAllTimers();
      jest.useRealTimers();
      spy.mockRestore();
    }
  });
});
