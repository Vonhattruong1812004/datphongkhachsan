import { createApp } from "./app";
import { env } from "./config/env";
import { logger } from "./config/logger";
import { startSepayExpiryJob } from "./modules/webhook/jobs/sepay-expiry.job";

const app = createApp();
startSepayExpiryJob();

app.listen(env.PORT, env.HOST, () => {
  logger.info(`Bento Booking listening on http://${env.HOST}:${env.PORT}`);
});
