import type { Request, RequestHandler } from 'express';
import { clientIp } from '../lib/rateLimit';

export interface SimulateOptions {
  /** Source of randomness for fail=random, injected so a test is deterministic */
  random?: () => number;
  /** Timer functions, injected so a test needs no real waiting */
  timers?: {
    set: (fn: () => void, ms: number) => unknown;
    clear: (id: never) => void;
  };
}

const MAX_DELAY_MS = 5000;
// Waiting requests hold a connection, so a few testers cannot use them all up
const MAX_WAITING_PER_CLIENT = 10;
const MAX_WAITING_IN_ALL = 200;
const RANDOM_STATUSES = [500, 502, 503, 504];

// Left alone so CI and monitoring stay reliable. Paths are relative to the /api mount.
function isExempt(path: string): boolean {
  const p = path.toLowerCase().replace(/\/+$/, '') || '/';
  return ['/health', '/version', '/test/reset', '/openapi.json', '/postman.json', '/docs'].includes(p)
    || p.startsWith('/docs/') || p.startsWith('/uploads/');
}

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

function parseDelay(raw: string | undefined): number | undefined {
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return undefined;
  return Math.min(Number(raw.trim()), MAX_DELAY_MS);
}

function parseFail(raw: string | undefined): number | 'random' | undefined {
  const value = raw?.trim().toLowerCase();
  if (value === 'random') return 'random';
  if (value === undefined || !/^\d{3}$/.test(value)) return undefined;
  const status = Number(value);
  return status >= 400 && status <= 599 ? status : undefined;
}

// The query wins over the header; an invalid query value falls back to the header
function pick<T>(req: Request, query: string, header: string, parse: (raw: string | undefined) => T | undefined): T | undefined {
  return parse(text(req.query[query])) ?? parse(text(req.headers[header]));
}

export function createSimulate(options: SimulateOptions = {}): RequestHandler {
  const random = options.random ?? Math.random;
  const timers = options.timers ?? { set: setTimeout, clear: clearTimeout };
  const waiting = new Map<string, number>();
  let waitingInAll = 0;

  return (req, res, next) => {
    if (isExempt(req.path)) return next();
    const delay = pick(req, 'delay', 'x-simulate-delay', parseDelay);
    let fail = pick(req, 'fail', 'x-simulate-fail', parseFail);
    if (fail === 'random') fail = random() < 0.5 ? RANDOM_STATUSES[Math.floor(random() * RANDOM_STATUSES.length)] : undefined;
    if (!delay && fail === undefined) return next();

    res.setHeader('X-Simulated', 'true');
    const answer = () => {
      if (fail === undefined) return next();
      res.status(fail).json({ error: `Simulated ${fail} error` });
    };
    if (!delay) return answer();

    const client = clientIp(req);
    if ((waiting.get(client) ?? 0) >= MAX_WAITING_PER_CLIENT || waitingInAll >= MAX_WAITING_IN_ALL) {
      res.status(429).json({ error: 'Too many simulated requests are waiting, try again in a moment' });
      return;
    }
    waiting.set(client, (waiting.get(client) ?? 0) + 1);
    waitingInAll++;
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      waitingInAll--;
      const left = (waiting.get(client) ?? 1) - 1;
      if (left > 0) waiting.set(client, left);
      else waiting.delete(client);
    };
    const timer = timers.set(() => { release(); answer(); }, delay);
    // The client gave up: nothing is left to answer, so do not keep the timer
    res.once('close', () => { timers.clear(timer as never); release(); });
  };
}
