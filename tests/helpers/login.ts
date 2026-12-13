import request from 'supertest';
import type { Express } from 'express';
import { seedTestUser } from './db';

export async function loginAs(app: Express, email: string) {
  const user = await seedTestUser({ email });
  const res = await request(app).post('/api/auth/login').send({ email, password: 'Password123!' });
  return { user, token: res.body.data.accessToken as string };
}
