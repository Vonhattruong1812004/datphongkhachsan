import { createApp } from "./app";
import { env } from "./config/env";
import { logger } from "./config/logger";
import { startDailyBackupJob } from "./modules/admin/jobs/daily-backup.job";
import { startCskhBroadcastJob } from "./modules/feedback/jobs/cskh-broadcast.job";
import { startSepayExpiryJob } from "./modules/webhook/jobs/sepay-expiry.job";

const app = createApp();
startSepayExpiryJob();
startDailyBackupJob();
startCskhBroadcastJob();

app.listen(env.PORT, env.HOST, () => {
  logger.info(`Bento Booking listening on http://${env.HOST}:${env.PORT}`);
});
