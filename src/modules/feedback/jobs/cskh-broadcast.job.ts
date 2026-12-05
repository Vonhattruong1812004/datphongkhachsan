import { logger } from "../../../config/logger";
import { FeedbackService } from "../services/feedback.service";

const feedbackService = new FeedbackService();
let scheduleTimer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;
let isRunningTick = false;

async function runCskhBroadcastCheck() {
  if (isRunningTick) return;
  isRunningTick = true;
  try {
    const result = await feedbackService.runScheduledBroadcastTick();
    if (result.triggeredCampaigns > 0 || result.autoReminderSent > 0) {
      logger.info(
        {
          triggeredCampaigns: result.triggeredCampaigns,
          autoReminderSent: result.autoReminderSent
        },
        "CSKH scheduled email job processed due items"
      );
    }
  } catch (error) {
    logger.error({ error }, "CSKH scheduled email job failed");
  } finally {
    isRunningTick = false;
  }
}

export function startCskhBroadcastJob() {
  if (scheduleTimer) return;

  startupTimer = setTimeout(() => {
    void runCskhBroadcastCheck();
  }, 6_000);
  startupTimer.unref();

  scheduleTimer = setInterval(() => {
    void runCskhBroadcastCheck();
  }, 60_000);
  scheduleTimer.unref();
}
