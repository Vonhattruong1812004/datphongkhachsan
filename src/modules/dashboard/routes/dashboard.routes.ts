import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { requireRole } from "../../../shared/auth/guards";
import { asyncHandler } from "../../../shared/http/async-handler";
import { ROLE } from "../../../shared/constants/roles";
import {
  dashboardRoomBoardApi,
  dashboardStatsApi,
  exportAdminReport,
  exportCskhReport,
  exportDichVuReport,
  exportLetanReport,
  renderDashboard
} from "../controllers/dashboard.controller";

export const dashboardRouter = Router();
export const apiDashboardRouter = Router();

function bindScope(scope: string) {
  return (_req: Request, res: Response, next: NextFunction) => {
    res.locals.dashboardScope = scope;
    next();
  };
}

dashboardRouter.get("/admin", requireRole([ROLE.ADMIN]), bindScope("admin"), asyncHandler(renderDashboard));
dashboardRouter.get("/admin/export", requireRole([ROLE.ADMIN]), asyncHandler(exportAdminReport));
dashboardRouter.get("/letan", requireRole([ROLE.LE_TAN]), bindScope("letan"), asyncHandler(renderDashboard));
dashboardRouter.get("/letan/export", requireRole([ROLE.LE_TAN]), asyncHandler(exportLetanReport));
dashboardRouter.get("/ketoan", requireRole([ROLE.KE_TOAN]), (_req, res) => res.redirect("/accounting"));
dashboardRouter.get("/dichvu", requireRole([ROLE.DICH_VU]), bindScope("dichvu"), asyncHandler(renderDashboard));
dashboardRouter.get("/dichvu/export", requireRole([ROLE.DICH_VU]), asyncHandler(exportDichVuReport));
dashboardRouter.get("/quanly", requireRole([ROLE.QUAN_LY]), bindScope("quanly"), asyncHandler(renderDashboard));
dashboardRouter.get("/quanly/export", requireRole([ROLE.QUAN_LY]), asyncHandler(exportLetanReport));
dashboardRouter.get("/cskh", requireRole([ROLE.CSKH]), bindScope("cskh"), asyncHandler(renderDashboard));
dashboardRouter.get("/cskh/export", requireRole([ROLE.CSKH]), asyncHandler(exportCskhReport));

apiDashboardRouter.get("/stats", asyncHandler(dashboardStatsApi));
apiDashboardRouter.get("/room-board", asyncHandler(dashboardRoomBoardApi));
