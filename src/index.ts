import { createApp } from './app';
import { env } from './config/env';
import { ensureDemoAccounts, resetDemoData } from './lib/reset';
import { scheduleNightlyReset } from './lib/schedule';

async function start() {
  // A failure here must not keep the shop down
  await ensureDemoAccounts().catch((err) => console.error('Could not create the demo accounts', err));
  createApp().listen(env.PORT, () => {
    console.log(`Server running on port ${env.PORT}`);
  });
  scheduleNightlyReset(resetDemoData);
}

start();
