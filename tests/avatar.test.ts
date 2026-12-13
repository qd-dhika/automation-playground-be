import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';

process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'avatars-'));

import { createTestApp } from './helpers/app';
import { cleanDb, prisma } from './helpers/db';
import { loginAs } from './helpers/login';

const app = createTestApp();
let token: string;

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const JPEG = Buffer.from('ffd8ffe000104a4649460001', 'hex');

const auth = () => ({ Authorization: `Bearer ${token}` });
const upload = (body: Buffer, type = 'image/png') =>
  request(app).post('/api/profile/avatar').set(auth()).set('Content-Type', type).send(body);
const files = () => fs.readdirSync(process.env.UPLOAD_DIR!);
const currentAvatar = async () => (await request(app).get('/api/profile').set(auth())).body.data.avatarUrl;

beforeAll(async () => {
  await cleanDb();
  token = (await loginAs(app, 'avatar@test.com')).token;
});

afterAll(async () => { await prisma.$disconnect(); });

describe('POST /api/profile/avatar', () => {
  it('profile has a null avatarUrl before any upload', async () => {
    const res = await request(app).get('/api/profile').set(auth());
    expect(res.body.data).toHaveProperty('avatarUrl', null);
    const updated = await request(app).put('/api/profile').set(auth()).send({ name: 'A', avatarUrl: '/x' });
    expect(updated.body.data).toHaveProperty('avatarUrl', null);
  });

  it('stores the image, returns the profile and serves the file', async () => {
    const res = await upload(PNG);
    expect(res.status).toBe(200);
    expect(res.body.data.email).toBe('avatar@test.com');
    expect(res.body.data.password).toBeUndefined();
    expect(res.body.data.avatarUrl).toMatch(/^\/api\/uploads\/[0-9a-f-]+\.png$/);
    expect((await request(app).get(res.body.data.avatarUrl)).status).toBe(200);
    expect(await currentAvatar()).toBe(res.body.data.avatarUrl);
  });

  it('removes the previous file when replaced', async () => {
    const old = await currentAvatar();
    const res = await upload(JPEG, 'application/octet-stream');
    expect(res.status).toBe(200);
    expect(res.body.data.avatarUrl).toMatch(/\.jpg$/);
    expect(files()).toEqual([path.basename(res.body.data.avatarUrl)]);
    expect((await request(app).get(old)).status).toBe(404);
  });

  it.each([
    ['a non-image sent as PNG', Buffer.from('not really a png'), 400],
    ['an empty body', Buffer.alloc(0), 400],
    ['a file over 2 MB', Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]), 413],
  ])('rejects %s and keeps the old one', async (_label, body, status) => {
    const before = await currentAvatar();
    const res = await upload(body);
    expect(res.status).toBe(status);
    expect(typeof res.body.error).toBe('string');
    expect(await currentAvatar()).toBe(before);
    expect(files()).toEqual([path.basename(before)]);
  });

  it('needs a login', async () => {
    const res = await request(app).post('/api/profile/avatar').set('Content-Type', 'image/png').send(PNG);
    expect(res.status).toBe(401);
  });
});
