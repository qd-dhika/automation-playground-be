const DAY_MS = 24 * 60 * 60 * 1000;
// 03:00 Asia/Jakarta (UTC+7, no daylight saving) is 20:00 UTC
const RESET_UTC_MS = 20 * 60 * 60 * 1000;

export function msUntilNextReset(now: number): number {
  return DAY_MS - ((now - RESET_UTC_MS) % DAY_MS);
}

export function scheduleNightlyReset(run: () => Promise<unknown>): void {
  if (process.env.NIGHTLY_RESET !== 'true') return;
  const plan = (from: number) => {
    const at = from + msUntilNextReset(from);
    setTimeout(async () => {
      try {
        await run();
        console.log('Nightly reset done');
      } catch (err) {
        console.error('Nightly reset failed', err);
      }
      // A timer may fire a moment early: never plan the same night twice
      plan(Math.max(Date.now(), at));
    }, at - Date.now()).unref();
  };
  plan(Date.now());
}
