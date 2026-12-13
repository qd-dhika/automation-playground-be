import request from 'supertest';
import { createTestApp } from './helpers/app';

beforeAll(() => { delete process.env.RATE_LIMIT; });
afterAll(() => { process.env.RATE_LIMIT = 'off'; });

const times = async (count: number, send: () => request.Test) => {
  const statuses = new Set<number>();
  for (let i = 0; i < count; i++) statuses.add((await send()).status);
  return [...statuses];
};
const from = (ip: string) => ({ 'x-nf-client-connection-ip': ip });

describe('rate limit', () => {
  it.each([
    ['/api/auth/login', 60],
    ['/api/auth/register', 20],
    ['/api/admin/uploads', 20],
    ['/api/profile/avatar', 20],
  ])('POST %s allows %i a minute per client', async (path, limit) => {
    const app = createTestApp();
    const send = () => request(app).post(path).set(from('1.1.1.1'));
    expect(await times(limit, send)).not.toContain(429);
    const res = await send();
    expect(res.status).toBe(429);
    expect(typeof res.body.error).toBe('string');
    // Another client has its own allowance, and other routes still answer
    expect((await request(app).post(path).set(from('2.2.2.2'))).status).not.toBe(429);
    expect((await request(app).get('/api/health').set(from('1.1.1.1'))).status).toBe(200);
  });

  it('cannot be dodged with a trailing slash or other letter case', async () => {
    const app = createTestApp();
    await times(20, () => request(app).post('/api/auth/register'));
    expect((await request(app).post('/API/Auth/Register/')).status).toBe(429);
  });

  it('allows 600 API requests a minute, then starts over', async () => {
    const app = createTestApp();
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    const send = () => request(app).get('/api/health').set(from('3.3.3.3'));
    expect(await times(600, send)).toEqual([200]);
    const res = await send();
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('60');
    clock.mockReturnValue(now + 60_000);
    expect((await send()).status).toBe(200);
    clock.mockRestore();
  }, 30_000);

  it('knows the client behind the proxies: Netlify header, then first forwarded address, then socket', async () => {
    const app = createTestApp();
    const register = (headers: Record<string, string>) =>
      request(app).post('/api/auth/register').set(headers);
    await times(20, () => register({ 'x-nf-client-connection-ip': '4.4.4.4', 'x-forwarded-for': '9.9.9.9' }));
    expect((await register({ 'x-nf-client-connection-ip': '4.4.4.4', 'x-forwarded-for': '8.8.8.8' })).status).toBe(429);
    expect((await register({ 'x-forwarded-for': '9.9.9.9' })).status).toBe(400);

    await times(20, () => register({ 'x-forwarded-for': '5.5.5.5, 10.0.0.1' }));
    expect((await register({ 'x-forwarded-for': '5.5.5.5, 10.0.0.2' })).status).toBe(429);
    expect((await register({ 'x-forwarded-for': '6.6.6.6, 10.0.0.1' })).status).toBe(400);

    await times(20, () => register({}));
    expect((await register({})).status).toBe(429);
  });

  it('is off with RATE_LIMIT=off', async () => {
    process.env.RATE_LIMIT = 'off';
    const app = createTestApp();
    expect(await times(25, () => request(app).post('/api/auth/register'))).toEqual([400]);
    delete process.env.RATE_LIMIT;
  });
});
