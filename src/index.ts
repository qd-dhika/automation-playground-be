import { createApp } from './app';
import { env } from './config/env';
import { ensureDemoAccounts, resetDemoData } from './lib/reset';
import { scheduleNightlyReset } from './lib/schedule';
import { ensureStarterData } from './lib/startup';
import { resetForTests, testApiEnabled } from './lib/testApi';

async function start() {
  // A failure here must not keep the shop down
  await ensureDemoAccounts().catch((err) => console.error('Could not create the demo accounts', err));
  await ensureStarterData().catch((err) => console.error('Could not create the starter data', err));
  // A fresh CI stack starts with data, no seed step needed
  if (testApiEnabled()) await resetForTests();
  createApp().listen(env.PORT, () => {
    console.log(`Server running on port ${env.PORT}`);
  });
  scheduleNightlyReset(resetDemoData);
}

start();
