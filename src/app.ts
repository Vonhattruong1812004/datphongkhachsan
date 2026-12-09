import express from "express";
import fs from "node:fs";
import path from "node:path";
import pinoHttp from "pino-http";
import { env } from "./config/env";
import { configureViews } from "./config/views";
import { sessionMiddleware } from "./config/session";
import { logger } from "./config/logger";
import { aiApiRouter, aiRouter } from "./modules/ai/routes/ai.routes";
import { authRouter } from "./modules/auth/routes/auth.routes";
import { adminApiRouter, adminRouter } from "./modules/admin/routes/admin.routes";
import { accountingApiRouter, accountingRouter } from "./modules/accounting/routes/accounting.routes";
import { bookingApiRouter, bookingRouter } from "./modules/booking/routes/booking.routes";
import { customerApiRouter, customerRouter } from "./modules/customer/routes/customer.routes";
import { apiDashboardRouter, dashboardRouter } from "./modules/dashboard/routes/dashboard.routes";
import { ekycApiRouter, ekycRouter } from "./modules/ekyc/routes/ekyc.routes";
import { feedbackApiRouter, feedbackRouter } from "./modules/feedback/routes/feedback.routes";
import { frontdeskApiRouter, frontdeskRouter } from "./modules/frontdesk/routes/frontdesk.routes";
import { homeRouter } from "./modules/home/routes/home.routes";
import { managerApiRouter, managerRouter } from "./modules/manager/routes/manager.routes";
import { newsRouter } from "./modules/news/routes/news.routes";
import { notificationApiRouter, notificationRouter } from "./modules/notifications/routes/notification.routes";
import { notificationService } from "./modules/notifications/services/notification.service";
import { realtimeRouter } from "./modules/realtime/routes/realtime.routes";
import { serviceApiRouter, serviceRouter } from "./modules/service/routes/service.routes";
import { systemApiRouter } from "./modules/system/routes/system.routes";
import { tourRouter } from "./modules/tours/routes/tour.routes";
import { webhookRouter } from "./modules/webhook/routes/webhook.routes";
import { csrfProtection } from "./shared/http/csrf";
import { errorHandler } from "./shared/http/error-handler";
import { asyncHandler } from "./shared/http/async-handler";
import { refreshSessionAccess } from "./shared/auth/refresh-session";
import { serveEkycFile } from "./modules/ekyc/controllers/ekyc-file.controller";

const appRoot = path.resolve(__dirname, "..");
const legacyRoot = path.resolve(appRoot, "../code2");

function ensureRuntimeDirectories() {
  for (const rel of ["uploads/phong", "uploads/ekyc", "uploads/dichvu", "uploads/phanhoi", "storage/backups"]) {
    try {
      fs.mkdirSync(path.resolve(appRoot, rel), { recursive: true });
    } catch {
      // Ignore read-only filesystems or restricted directories during tests.
    }
  }
}

export function createApp() {
  ensureRuntimeDirectories();
  const app = express();

  if (env.TRUST_PROXY) {
    app.set("trust proxy", 1);
  }

  configureViews(app);

  app.use(pinoHttp({ logger }));
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(self), geolocation=(self), autoplay=(self)");
    next();
  });
  app.use(express.urlencoded({ extended: true, limit: "2mb" }));
  app.use(express.json({ limit: "2mb" }));
  app.use(sessionMiddleware);
  app.use(asyncHandler(async (req, res, next) => {
    await refreshSessionAccess(req, res);
    next();
  }));
  app.use((req, res, next) => {
    const unsafeMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);
    const origin = req.get("origin");

    if (origin && unsafeMethods.has(req.method)) {
      if (req.path === "/api/webhook/sepay") {
        return next();
      }

      const forwardedHost = req.get("x-forwarded-host")?.split(",")[0]?.trim();
      const currentHost = forwardedHost || req.get("host");
      let originHost = "";

      try {
        originHost = new URL(origin).host;
      } catch (_error) {
        originHost = "";
      }

      if (currentHost && originHost !== currentHost) {
        if (req.path.startsWith("/api/")) {
          return res.status(403).json({ ok: false, message: "Request bi chan vi khac origin." });
        }

        return res.status(403).render("dashboard/error", {
          title: "Khong co quyen thuc hien",
          message: "Request bi chan vi khac origin.",
          stack: ""
        });
      }
    }

    return next();
  });
  const staticCacheOpts = { maxAge: "1h" };
  app.use(express.static(path.resolve(appRoot, "public"), staticCacheOpts));
  app.use("/uploads/phong", express.static(path.resolve(appRoot, "uploads/phong"), staticCacheOpts));
  app.use("/uploads/ekyc", asyncHandler(serveEkycFile));
  app.use("/uploads/dichvu", express.static(path.resolve(appRoot, "uploads/dichvu"), staticCacheOpts));
  app.use("/uploads/dichvu", express.static(path.resolve(legacyRoot, "public/uploads/dichvu"), staticCacheOpts));
  // Never mount the entire uploads root: encoded paths could bypass private-file guards.
  app.use("/uploads/phanhoi", express.static(path.resolve(appRoot, "uploads/phanhoi"), staticCacheOpts));
  app.use("/uploads/destinations", express.static(path.resolve(appRoot, "uploads/destinations"), staticCacheOpts));
  // Dynamic pages can contain customer records, credentials or CSRF tokens.
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
  });
  app.use(async (req, res, next) => {
    res.locals.currentUser = req.session?.user ?? null;
    res.locals.currentPath = req.path;
    res.locals.query = req.query;
    res.locals.headerNotifications = [];

    try {
      res.locals.headerNotifications = await notificationService.listForHeader(req.session?.user, 8);
    } catch (error) {
      req.log?.warn({ err: error }, "Khong the tai thong bao header");
    }

    next();
  });

  app.use(csrfProtection);

  app.use("/", homeRouter);
  app.use("/ai", aiRouter);
  app.use("/auth", authRouter);
  app.use("/admin", adminRouter);
  app.use("/accounting", accountingRouter);
  app.use("/dashboard", dashboardRouter);
  app.use("/customer", customerRouter);
  app.use("/ekyc", ekycRouter);
  app.use("/feedback", feedbackRouter);
  app.use("/frontdesk", frontdeskRouter);
  app.use("/manager", managerRouter);
  app.use("/news", newsRouter);
  app.use("/notifications", notificationRouter);
  app.use("/tours", tourRouter);
  app.use("/service", serviceRouter);
  app.use("/booking", bookingRouter);
  app.use("/api/admin", adminApiRouter);
  app.use("/api/ai", aiApiRouter);
  app.use("/api/accounting", accountingApiRouter);
  app.use("/api/booking", bookingApiRouter);
  app.use("/api/dashboard", apiDashboardRouter);
  app.use("/api/customer", customerApiRouter);
  app.use("/api/ekyc", ekycApiRouter);
  app.use("/api/feedback", feedbackApiRouter);
  app.use("/api/frontdesk", frontdeskApiRouter);
  app.use("/api/manager", managerApiRouter);
  app.use("/api/notifications", notificationApiRouter);
  app.use("/api/realtime", realtimeRouter);
  app.use("/api/service", serviceApiRouter);
  app.use("/api/system", systemApiRouter);
  app.use("/api/webhook", webhookRouter);

  app.use((req, res) => {
    if (req.path.startsWith("/api/") || req.originalUrl.startsWith("/api/")) {
      return res.status(404).json({
        ok: false,
        message: "Đường dẫn API không tồn tại."
      });
    }
    res.status(404).render("dashboard/error", {
      title: "Khong tim thay trang",
      message: "Duong dan ban vua mo khong ton tai.",
      stack: ""
    });
  });

  app.use(errorHandler);

  return app;
}
