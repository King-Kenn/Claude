import 'dotenv/config';
import cron from 'node-cron';
import { createApp } from './app';
import { db } from './db';
import { runOutreachTick } from './services/campaign';

const PORT = process.env.PORT || 3000;

async function main() {
  // Verify DB connectivity on startup
  await db.query('SELECT 1');
  console.log('[db] Connected');

  const app = createApp();

  app.listen(PORT, () => {
    console.log(`[server] Listening on http://localhost:${PORT}`);
  });

  // Outreach cron: every 5 minutes, send pending leads within active campaigns.
  // Only fires during the campaign send windows (checked inside the service).
  cron.schedule('*/5 * * * *', async () => {
    try {
      await runOutreachTick();
    } catch (err) {
      console.error('[cron] Outreach tick error:', err);
    }
  });

  console.log('[cron] Outreach scheduler started (every 5 minutes)');
}

main().catch((err) => {
  console.error('[startup] Fatal error:', err);
  process.exit(1);
});
