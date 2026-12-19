import request from 'supertest';
import { createTestApp } from './helpers/app';
import { cleanDb, prisma, seedTestAdmin, seedTestUser, seedTestCategory, seedTestProduct } from './helpers/db';
import { ensureDemoAccounts } from '../src/lib/reset';
import { maskEmail } from '../src/lib/mask';

// The setup hashes several passwords and logs in four times: slow on a busy machine
jest.setTimeout(30_000);

const app = createTestApp();
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const READ_ONLY = { error: 'Read-only for the demo admin' };

let demo: string;
let main: string;
let shopper: string;
let categoryId: string;
let builtInId: string;
let victimId: string;
let demoAdminId: string;

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (email: string, password: string) =>
  (await request(app).post('/api/auth/login').send({ email, password })).body.data;
const newProduct = () => ({ name: 'Demo made', description: 'D', price: 5, stock: 3, categoryId });

beforeAll(async () => {
  await cleanDb();
  await ensureDemoAccounts();
  const admin = await seedTestAdmin();
  victimId = (await seedTestUser({ name: 'Victim Person', email: 'regular@example.com' })).id;
  categoryId = (await seedTestCategory('Demo Cat')).id;
  builtInId = (await seedTestProduct(categoryId, { name: 'Built in', isBuiltIn: true })).id;
  const session = await login('demo-admin@example.com', 'Demo123!');
  demo = session.accessToken;
  demoAdminId = session.user.id;
  main = (await login(admin.email, 'Admin123!')).accessToken;
  shopper = (await login('user@example.com', 'User123!')).accessToken;
});

afterAll(async () => { await prisma.$disconnect(); });

describe('new fields', () => {
  it('login and profile tell whether the account is shared', async () => {
    expect((await login('demo-admin@example.com', 'Demo123!')).user).toMatchObject({ role: 'admin', isDemo: true });
    expect((await login('user@example.com', 'User123!')).user).toMatchObject({ role: 'user', isDemo: true });
    expect((await login('regular@example.com', 'Password123!')).user.isDemo).toBe(false);
    const profile = await request(app).get('/api/profile').set(auth(demo));
    expect(profile.body.data.isDemo).toBe(true);
  });

  it('products tell whether they are built in', async () => {
    const res = await request(app).get(`/api/products/${builtInId}`);
    expect(res.body.data.isBuiltIn).toBe(true);
    const list = await request(app).get('/api/products');
    expect(list.body.data[0]).toHaveProperty('isBuiltIn');
  });
});

describe('demo admin', () => {
  it('reads everything', async () => {
    for (const path of ['stats', 'products', 'users', 'orders']) {
      expect((await request(app).get(`/api/admin/${path}`).set(auth(demo))).status).toBe(200);
    }
  });

  it('creates, edits and deletes its own products, never as built in', async () => {
    const created = await request(app).post('/api/admin/products').set(auth(demo))
      .send({ ...newProduct(), isBuiltIn: true });
    expect(created.status).toBe(201);
    expect(created.body.data.isBuiltIn).toBe(false);
    const path = `/api/admin/products/${created.body.data.id}`;
    const updated = await request(app).put(path).set(auth(demo)).send({ name: 'Renamed', isBuiltIn: true });
    expect(updated.status).toBe(200);
    expect(updated.body.data.isBuiltIn).toBe(false);
    expect((await request(app).delete(path).set(auth(demo))).status).toBe(200);
  });

  it('uses only the shop\'s own pictures, so no outside image lands on the storefront', async () => {
    const outside = 'https://evil.example/x.png';
    const refused = await request(app).post('/api/admin/products').set(auth(demo))
      .send({ ...newProduct(), imageUrl: outside });
    expect(refused.status).toBe(403);
    expect(typeof refused.body.error).toBe('string');
    const created = await request(app).post('/api/admin/products').set(auth(demo))
      .send({ ...newProduct(), imageUrl: '/products/football.jpg' });
    expect(created.status).toBe(201);
    const path = `/api/admin/products/${created.body.data.id}`;
    expect((await request(app).put(path).set(auth(demo)).send({ imageUrl: outside })).status).toBe(403);

    // A picture the main admin chose stays editable as long as it is not changed
    expect((await request(app).put(path).set(auth(main)).send({ imageUrl: outside })).status).toBe(200);
    const kept = await request(app).put(path).set(auth(demo)).send({ name: 'Still editable', imageUrl: outside });
    expect(kept.status).toBe(200);
    await prisma.product.delete({ where: { id: created.body.data.id } });
  });

  it('cannot edit or delete a built-in product', async () => {
    const before = await prisma.product.findUniqueOrThrow({ where: { id: builtInId } });
    for (const res of [
      await request(app).put(`/api/admin/products/${builtInId}`).set(auth(demo)).send({ stock: 0 }),
      await request(app).delete(`/api/admin/products/${builtInId}`).set(auth(demo)),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body).toEqual(READ_ONLY);
    }
    expect(await prisma.product.findUniqueOrThrow({ where: { id: builtInId } })).toEqual(before);
  });

  it('gets 404 for a product that does not exist', async () => {
    expect((await request(app).delete('/api/admin/products/nope').set(auth(demo))).status).toBe(404);
  });

  it('cannot edit or delete any user, itself included', async () => {
    for (const id of [victimId, demoAdminId]) {
      for (const res of [
        await request(app).put(`/api/admin/users/${id}`).set(auth(demo)).send({ role: 'user', isActive: false }),
        await request(app).delete(`/api/admin/users/${id}`).set(auth(demo)),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body).toEqual(READ_ONLY);
      }
      expect(await prisma.user.findUniqueOrThrow({ where: { id } })).toMatchObject({ isActive: true, deletedAt: null });
    }
  });

  it('cannot upload an image or reset', async () => {
    for (const res of [
      await request(app).post('/api/admin/uploads').set(auth(demo)).set('Content-Type', 'image/png').send(PNG),
      await request(app).post('/api/admin/reset').set(auth(demo)),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body).toEqual(READ_ONLY);
    }
    expect(await prisma.user.count({ where: { id: victimId } })).toBe(1);
  });

  it('changes an order status', async () => {
    const order = await prisma.order.create({ data: { userId: victimId, total: 1, shippingAddress: 'Jalan 1' } });
    const res = await request(app).put(`/api/admin/orders/${order.id}`).set(auth(demo)).send({ status: 'shipped' });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('@');
  });

  it('sees every email masked, while the main admin sees them in full', async () => {
    for (const path of ['/api/admin/users?limit=100', '/api/admin/orders?limit=100']) {
      const masked = JSON.stringify((await request(app).get(path).set(auth(demo))).body);
      expect(masked).toContain('r***@example.com');
      expect(masked).not.toContain('regular@example.com');
      expect(masked.match(/[^"*]@/g)).toBeNull();
      const full = JSON.stringify((await request(app).get(path).set(auth(main))).body);
      expect(full).toContain('regular@example.com');
    }
  });

  it('searches users by name only', async () => {
    const search = async (token: string, term: string) =>
      (await request(app).get(`/api/admin/users?search=${term}`).set(auth(token))).body.meta.total;
    expect(await search(demo, 'regular%40')).toBe(0);
    expect(await search(demo, 'victim')).toBe(1);
    expect(await search(main, 'regular%40')).toBe(1);
  });

  it('masks an address', () => {
    expect(maskEmail('regular@example.com')).toBe('r***@example.com');
    expect(maskEmail('a@b.co')).toBe('a***@b.co');
  });

  it('refuses a profile photo from the demo admin', async () => {
    const res = await request(app).post('/api/profile/avatar').set(auth(demo)).set('Content-Type', 'image/png').send(PNG);
    expect(res.status).toBe(403);
    expect(res.body).toEqual(READ_ONLY);
  });
});

describe('shared demo accounts', () => {
  const shared = () => [
    ['user@example.com', 'User123!', shopper],
    ['demo-admin@example.com', 'Demo123!', demo],
  ];

  it('cannot change password or email', async () => {
    for (const [email, currentPassword, token] of shared()) {
      const password = await request(app).put('/api/profile/password').set(auth(token))
        .send({ currentPassword, newPassword: 'Hijacked123!' });
      expect(password.status).toBe(403);
      expect(typeof password.body.error).toBe('string');
      const change = await request(app).put('/api/profile').set(auth(token)).send({ email: 'mine@test.com' });
      expect(change.status).toBe(403);
      expect((await login(email, currentPassword)).user.email).toBe(email);
    }
  });

  it('may change the name, also when the unchanged email is sent along', async () => {
    const res = await request(app).put('/api/profile').set(auth(shopper))
      .send({ name: 'New Name', email: 'user@example.com' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: 'New Name', isDemo: true });
  });

  it('other accounts still can change both', async () => {
    const token = (await login('regular@example.com', 'Password123!')).accessToken;
    const password = await request(app).put('/api/profile/password').set(auth(token))
      .send({ currentPassword: 'Password123!', newPassword: 'Password123!' });
    expect(password.status).toBe(200);
    const email = await request(app).put('/api/profile').set(auth(token)).send({ email: 'regular@example.com' });
    expect(email.status).toBe(200);
  });

  it('are created when missing and claimed when someone else registered the address', async () => {
    const squatter = await prisma.user.update({
      where: { email: 'demo-admin@example.com' },
      data: { isDemo: false, role: 'user', password: 'x' },
    });
    await ensureDemoAccounts();
    expect((await login('demo-admin@example.com', 'Demo123!')).user).toMatchObject({
      id: squatter.id, role: 'admin', isDemo: true,
    });
    await prisma.user.update({ where: { id: squatter.id }, data: { email: 'gone@test.com', isDemo: false } });
    await ensureDemoAccounts();
    expect((await login('demo-admin@example.com', 'Demo123!')).user.isDemo).toBe(true);
  });

  it('get their password back on start, but stay deactivated if the main admin chose that', async () => {
    await prisma.user.update({ where: { email: 'user@example.com' }, data: { password: 'x', isActive: false } });
    await ensureDemoAccounts();
    const row = await prisma.user.findUniqueOrThrow({ where: { email: 'user@example.com' } });
    expect(row.password).not.toBe('x');
    expect(row.isActive).toBe(false);
    await prisma.user.update({ where: { id: row.id }, data: { isActive: true } });
    expect((await login('user@example.com', 'User123!')).accessToken).toBeDefined();
  });
});

describe('sessions', () => {
  it.each([
    ['deactivated', { isActive: false }],
    ['deleted', { deletedAt: new Date() }],
    ['removed', null],
  ])('rejects the token of a %s user', async (label, change) => {
    const user = await seedTestUser({ email: `${label}@test.com` });
    const token = (await login(user.email, 'Password123!')).accessToken;
    expect((await request(app).get('/api/cart').set(auth(token))).status).toBe(200);
    if (change) await prisma.user.update({ where: { id: user.id }, data: change });
    else await prisma.user.delete({ where: { id: user.id } });
    const res = await request(app).get('/api/cart').set(auth(token));
    expect(res.status).toBe(401);
    expect(typeof res.body.error).toBe('string');
  });

  it('takes away admin rights as soon as the role changes', async () => {
    const admin = await seedTestAdmin();
    const token = (await login(admin.email, 'Admin123!')).accessToken;
    await prisma.user.update({ where: { id: admin.id }, data: { role: 'user' } });
    expect((await request(app).get('/api/admin/stats').set(auth(token))).status).toBe(403);
  });
});
