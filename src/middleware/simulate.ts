import type { Request, RequestHandler } from 'express';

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

    const timer = timers.set(answer, delay);
    // The client gave up: nothing is left to answer, so do not keep the timer
    res.once('close', () => timers.clear(timer as never));
  };
}
