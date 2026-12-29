import { config } from './config.js';
import { createApp } from './application.js';
import { runRetentionCleanup } from './jobs/retention.js';

const { app, db } = createApp();

// Run retention cleanup on boot and every 6 hours
runRetentionCleanup(db);
const retentionTimer = setInterval(() => {
  runRetentionCleanup(db);
}, 6 * 60 * 60 * 1000);
retentionTimer.unref();

app.listen(config.port, () => {
  console.log(`AccessLens API listening on http://localhost:${config.port}`);
});
