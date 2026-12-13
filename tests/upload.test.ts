import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';

process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'uploads-'));

import { createTestApp } from './helpers/app';
import { cleanDb, prisma, seedTestAdmin, seedTestUser } from './helpers/db';

const app = createTestApp();
let adminToken: string;
let userToken: string;

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const JPEG = Buffer.from('ffd8ffe000104a4649460001', 'hex');
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);

const login = async (email: string, password: string) =>
  (await request(app).post('/api/auth/login').send({ email, password })).body.data.accessToken;

const upload = (token: string, type: string, body: Buffer) =>
  request(app).post('/api/admin/uploads').set('Authorization', `Bearer ${token}`)
    .set('Content-Type', type).send(body);

beforeAll(async () => {
  await cleanDb();
  const admin = await seedTestAdmin();
  const user = await seedTestUser({ email: 'upload@test.com' });
  adminToken = await login(admin.email, 'Admin123!');
  userToken = await login(user.email, 'Password123!');
});

afterAll(async () => { await prisma.$disconnect(); });

describe('product image upload', () => {
  it.each([
    ['image/png', 'png', PNG],
    ['image/jpeg', 'jpg', JPEG],
    ['image/webp', 'webp', WEBP],
  ])('stores %s and serves it back', async (type, ext, body) => {
    const res = await upload(adminToken, type, body);
    expect(res.status).toBe(201);
    expect(res.body.data.url).toMatch(new RegExp(`^/api/uploads/[0-9a-f-]+\\.${ext}$`));

    const file = await request(app).get(res.body.data.url);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe(type);
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(file.body, body)).toBe(0);
  });

  it('rejects content that is not really an image', async () => {
    const res = await upload(adminToken, 'image/png', Buffer.from('<script>alert(1)</script>'));
    expect(res.status).toBe(400);
  });

  it('rejects an unsupported type', async () => {
    const res = await upload(adminToken, 'image/svg+xml', Buffer.from('<svg/>'));
    expect(res.status).toBe(400);
  });

  it('rejects files over 2 MB', async () => {
    const res = await upload(adminToken, 'image/png', Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]));
    expect(res.status).toBe(413);
  });

  it('is admin only', async () => {
    expect((await upload(userToken, 'image/png', PNG)).status).toBe(403);
  });
});
