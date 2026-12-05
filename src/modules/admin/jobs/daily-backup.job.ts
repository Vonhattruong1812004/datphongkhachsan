import { logger } from "../../../config/logger";
import { AdminService } from "../services/admin.service";

const adminService = new AdminService();
let scheduleTimer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;

async function runScheduledBackupCheck() {
  try {
    const result = await adminService.ensureDailyBackup("lich_tu_dong");
    if (!result.skipped) {
      logger.info({ backup: result.payload }, "Scheduled automatic SQL backup completed");
    }
  } catch (error) {
    logger.error({ error }, "Scheduled automatic SQL backup job failed");
  }
}

export function startDailyBackupJob() {
  if (scheduleTimer) return;

  // Check 4 seconds after boot to catch up any missed scheduled window while server was offline
  startupTimer = setTimeout(() => {
    void runScheduledBackupCheck();
  }, 4_000);
  startupTimer.unref();

  // Check every 60 seconds so custom HH:mm schedules (daily, every 3 days, weekly, monthly) fire right on time
  scheduleTimer = setInterval(() => {
    void runScheduledBackupCheck();
  }, 60_000);
  scheduleTimer.unref();
}
