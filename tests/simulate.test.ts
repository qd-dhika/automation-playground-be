import { EventEmitter } from 'node:events';
import request from 'supertest';
import type { NextFunction, Request, Response } from 'express';
import { createApp } from '../src/app';
import { createSimulate, type SimulateOptions } from '../src/middleware/simulate';

// A clock that never waits: it only records what was asked, so a test is fast and exact
function fakeTimers() {
  const waits: number[] = [];
  const cleared: unknown[] = [];
  const timers: NonNullable<SimulateOptions['timers']> = {
    set: (fn, ms) => { waits.push(ms); fn(); return waits.length; },
    clear: (id) => { cleared.push(id); },
  };
  return { timers, waits, cleared };
}

const appWith = (options: SimulateOptions = {}) => createApp({ simulate: options });

describe('request simulation', () => {
  describe('delay', () => {
    it('really waits before answering', async () => {
      const started = Date.now();
      const res = await request(createApp()).get('/api/categories?delay=200');
      expect(Date.now() - started).toBeGreaterThanOrEqual(180);
      expect(res.status).toBe(200);
      expect(res.headers['x-simulated']).toBe('true');
    });

    it('asks the clock for the given number of milliseconds', async () => {
      const { timers, waits } = fakeTimers();
      await request(appWith({ timers })).get('/api/categories?delay=1234');
      expect(waits).toEqual([1234]);
    });

    it('caps a long delay at 5000 ms', async () => {
      const { timers, waits } = fakeTimers();
      await request(appWith({ timers })).get('/api/categories?delay=99999');
      expect(waits).toEqual([5000]);
    });

    it.each(['abc', '-5', '1.5', '', '1e3', '10ms'])('ignores the invalid value %j', async (value) => {
      const { timers, waits } = fakeTimers();
      const res = await request(appWith({ timers })).get('/api/categories').query({ delay: value });
      expect(waits).toEqual([]);
      expect(res.status).toBe(200);
      expect(res.headers['x-simulated']).toBeUndefined();
    });

    it('accepts 0 without waiting', async () => {
      const { timers, waits } = fakeTimers();
      const res = await request(appWith({ timers })).get('/api/categories?delay=0');
      expect(waits).toEqual([]);
      expect(res.status).toBe(200);
    });

    it('does not leave a timer running when the client gives up', () => {
      const cleared: unknown[] = [];
      const handler = createSimulate({ timers: { set: () => 42, clear: (id: unknown) => { cleared.push(id); } } });
      const res = Object.assign(new EventEmitter(), { setHeader: jest.fn(), headersSent: false, writableEnded: false });
      const next = jest.fn();
      handler({ path: '/categories', query: { delay: '3000' }, headers: {} } as unknown as Request, res as unknown as Response, next as NextFunction);
      expect(next).not.toHaveBeenCalled();
      res.emit('close');
      expect(cleared).toEqual([42]);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('fail', () => {
    it.each([400, 404, 500, 503, 599])('answers %i with the simulated body', async (status) => {
      const res = await request(createApp()).get(`/api/categories?fail=${status}`);
      expect(res.status).toBe(status);
      expect(res.body).toEqual({ error: `Simulated ${status} error` });
      expect(res.headers['x-simulated']).toBe('true');
    });

    it.each(['200', '399', '600', '99', 'abc', '503.5', '-500', ''])('ignores the invalid status %j', async (value) => {
      const res = await request(createApp()).get('/api/categories').query({ fail: value });
      expect(res.status).toBe(200);
      expect(res.headers['x-simulated']).toBeUndefined();
    });

    it('answers after the delay, not before', async () => {
      const { timers, waits } = fakeTimers();
      const res = await request(appWith({ timers })).get('/api/categories?delay=700&fail=502');
      expect(waits).toEqual([700]);
      expect(res.status).toBe(502);
    });

    it('also fails POST requests before the body is read', async () => {
      const res = await request(createApp()).post('/api/auth/login').send({ email: 'x' }).query({ fail: 500 });
      expect(res.status).toBe(500);
      expect(res.body.error).toBe('Simulated 500 error');
    });
  });

  describe('fail=random', () => {
    const sequence = (...values: number[]) => { let i = 0; return () => values[i++ % values.length]; };

    it('fails when the first draw is below one half, picking a status from the second', async () => {
      const app = appWith({ random: sequence(0.1, 0, 0.1, 0.3, 0.1, 0.6, 0.1, 0.99) });
      const statuses: number[] = [];
      for (let i = 0; i < 4; i++) statuses.push((await request(app).get('/api/categories?fail=random')).status);
      expect(statuses).toEqual([500, 502, 503, 504]);
    });

    it('lets the request through when the first draw is one half or more', async () => {
      const res = await request(appWith({ random: sequence(0.5) })).get('/api/categories?fail=random');
      expect(res.status).toBe(200);
      expect(res.headers['x-simulated']).toBeUndefined();
    });

    it('marks a random failure as simulated', async () => {
      const res = await request(appWith({ random: sequence(0, 0) })).get('/api/categories?fail=random');
      expect(res.headers['x-simulated']).toBe('true');
      expect(res.body).toEqual({ error: 'Simulated 500 error' });
    });
  });

  describe('paths that are never simulated', () => {
    it.each([
      ['get', '/api/health'],
      ['get', '/api/version'],
      ['post', '/api/test/reset'],
      ['get', '/api/openapi.json'],
      ['get', '/api/postman.json'],
      ['get', '/api/docs/'],
      ['get', '/api/docs/swagger-ui.css'],
      ['get', '/api/uploads/missing.png'],
      ['get', '/API/Health/'],
    ] as const)('%s %s ignores delay and fail', async (method, path) => {
      const { timers, waits } = fakeTimers();
      const res = await request(appWith({ timers }))[method](`${path}?fail=503&delay=2000`).set('X-Simulate-Fail', '500');
      expect(res.status).not.toBe(503);
      expect(res.status).not.toBe(500);
      expect(res.headers['x-simulated']).toBeUndefined();
      expect(waits).toEqual([]);
    });
  });

  describe('headers', () => {
    it('X-Simulate-Delay and X-Simulate-Fail work like the query', async () => {
      const { timers, waits } = fakeTimers();
      const res = await request(appWith({ timers })).get('/api/categories').set('X-Simulate-Delay', '300').set('X-Simulate-Fail', '504');
      expect(waits).toEqual([300]);
      expect(res.status).toBe(504);
      expect(res.body.error).toBe('Simulated 504 error');
    });

    it('the query wins over the header', async () => {
      const { timers, waits } = fakeTimers();
      const res = await request(appWith({ timers })).get('/api/categories?delay=100&fail=502').set('X-Simulate-Delay', '900').set('X-Simulate-Fail', '503');
      expect(waits).toEqual([100]);
      expect(res.status).toBe(502);
    });

    it('falls back to the header when the query value is invalid', async () => {
      const res = await request(createApp()).get('/api/categories?fail=abc').set('X-Simulate-Fail', '503');
      expect(res.status).toBe(503);
    });

    it('caps and validates header values too', async () => {
      const { timers, waits } = fakeTimers();
      await request(appWith({ timers })).get('/api/categories').set('X-Simulate-Delay', '60000');
      expect(waits).toEqual([5000]);
      const res = await request(createApp()).get('/api/categories').set('X-Simulate-Fail', '200');
      expect(res.status).toBe(200);
    });
  });

  describe('rate limit', () => {
    beforeAll(() => { delete process.env.RATE_LIMIT; });
    afterAll(() => { process.env.RATE_LIMIT = 'off'; });

    it('still counts simulated requests', async () => {
      const app = createApp();
      const send = () => request(app).get('/api/categories?fail=503').set('x-nf-client-connection-ip', '9.9.9.9');
      for (let i = 0; i < 600; i++) expect((await send()).status).toBe(503);
      const res = await send();
      expect(res.status).toBe(429);
    }, 30_000);
  });
});
