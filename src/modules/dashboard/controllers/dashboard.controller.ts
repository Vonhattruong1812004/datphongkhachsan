import type { Request, Response } from "express";
import { ROLE, ROLE_LABELS } from "../../../shared/constants/roles";
import { HttpError } from "../../../shared/http/http-error";
import { AdminService } from "../../admin/services/admin.service";
import { EkycService } from "../../ekyc/services/ekyc.service";
import { FeedbackService } from "../../feedback/services/feedback.service";
import { FrontdeskService } from "../../frontdesk/services/frontdesk.service";
import { ManagerService } from "../../manager/services/manager.service";
import { ServiceModuleService } from "../../service/services/service.service";
import { DashboardService } from "../services/dashboard.service";

const dashboardService = new DashboardService();
const adminService = new AdminService();
const frontdeskService = new FrontdeskService();
const ekycService = new EkycService();
const serviceModuleService = new ServiceModuleService();
const feedbackService = new FeedbackService();
const managerService = new ManagerService();

export async function renderDashboard(req: Request, res: Response) {
  const scope = res.locals.dashboardScope as string;
  const cards = dashboardService.getScopeCards(scope);
  const hero = dashboardService.getHero(scope);
  const actions = dashboardService.getActions(scope);
  if (scope === "admin") {
    const [stats, usersData, runtime, system, backupsData] = await Promise.all([
      dashboardService.getStatsSnapshot(scope),
      adminService.listUsers({ per_page: "5" }),
      adminService.runtimeDiagnostics(),
      adminService.systemReadiness(),
      adminService.getBackupDashboard()
    ]);
    return res.render("dashboard/admin", {
      title: "Bảng điều hành Quản trị hệ thống",
      scope,
      hero,
      cards,
      actions,
      stats,
      usersSummary: usersData.summary,
      runtime,
      system,
      backupsData
    });
  }

  if (scope === "letan") {
    const [stats, activity, ekycQueue] = await Promise.all([
      dashboardService.getStatsSnapshot(scope),
      frontdeskService.getActivityLookupPayload({ keyword: "", days: 7 }),
      ekycService.getReviewQueue({})
    ]);
    return res.render("dashboard/letan", {
      title: "Bảng điều hành ca trực Lễ tân",
      scope,
      hero,
      cards,
      actions,
      stats,
      activity,
      ekycOverview: ekycQueue?.overview || { total: 0, pending: 0, approved: 0, rejected: 0, needsAttention: 0 }
    });
  }

  if (scope === "cskh") {
    const [stats, feedbackOverview, advisoryOverview, broadcastOverview, promotions] = await Promise.all([
      dashboardService.getStatsSnapshot(scope),
      feedbackService.listFeedback({ exclude_advisory: "1", limit: 6 }),
      feedbackService.listFeedback({ loai_dich_vu: "Tư vấn", limit: 6 }),
      feedbackService.getBroadcastCenterPayload({}),
      managerService.listPromotions()
    ]);
    return res.render("dashboard/cskh", {
      title: "Bảng điều hành Chăm sóc khách hàng",
      scope,
      hero,
      cards,
      actions,
      stats,
      feedbackOverview,
      advisoryOverview,
      broadcastOverview,
      promotionsOverview: { promotions }
    });
  }

  if (scope === "dichvu") {
    const [stats, serviceOverview] = await Promise.all([
      dashboardService.getStatsSnapshot(scope),
      serviceModuleService.buildPagePayload()
    ]);
    return res.render("dashboard/dichvu", {
      title: "Bảng điều hành ca Dịch vụ & Buồng phòng",
      scope,
      hero,
      cards,
      actions,
      stats,
      serviceOverview,
      notice: {
        success: String(req.query.success ?? "").trim(),
        error: String(req.query.error ?? "").trim()
      }
    });
  }

  if (scope === "quanly") {
    const [stats, rooms, customersOverview, refundsOverview, ekycQueue, promotions] = await Promise.all([
      dashboardService.getStatsSnapshot(scope),
      managerService.listRooms(),
      managerService.listCustomers({ limit: 5 }),
      managerService.listRefundApprovals({ trang_thai: "ChoQuanLyDuyet" }),
      ekycService.getReviewQueue({}),
      managerService.listPromotions()
    ]);
    return res.render("dashboard/quanly", {
      title: "Bảng điều hành Quản lý cơ sở",
      scope,
      hero,
      cards,
      actions,
      stats,
      rooms,
      customersOverview,
      refundsOverview,
      ekycOverview: ekycQueue?.overview || { total: 0, pending: 0, approved: 0, rejected: 0, needsAttention: 0 },
      ekycItems: Array.isArray(ekycQueue?.items) ? ekycQueue.items : [],
      promotions
    });
  }

  return res.render("dashboard/index", {
    title: `Dashboard ${scope}`,
    scope,
    hero,
    cards,
    actions,
    enableRoomBoard: ["admin", "letan", "dichvu", "quanly"].includes(scope)
  });
}

const scopeRoles: Record<string, number[]> = {
  admin: [ROLE.ADMIN],
  letan: [ROLE.LE_TAN],
  ketoan: [ROLE.KE_TOAN],
  dichvu: [ROLE.DICH_VU],
  quanly: [ROLE.QUAN_LY],
  cskh: [ROLE.CSKH]
};

function resolveScope(req: Request, allowedScopes?: string[]) {
  const user = req.session.user;
  if (!user) {
    throw new HttpError(401, "Vui long dang nhap de tiep tuc.");
  }

  const fallbackScope = ROLE_LABELS[user.maVaiTro]?.toLowerCase() ?? "letan";
  const requestedScope = String(req.query.scope || fallbackScope).toLowerCase();

  if (!scopeRoles[requestedScope]) {
    throw new HttpError(422, "Scope dashboard khong hop le.");
  }

  if (allowedScopes && !allowedScopes.includes(requestedScope)) {
    throw new HttpError(422, "Scope room board khong ho tro.");
  }

  if (!scopeRoles[requestedScope].includes(user.maVaiTro)) {
    throw new HttpError(403, "Ban khong co quyen xem dashboard nay.");
  }

  return requestedScope;
}

export async function dashboardStatsApi(req: Request, res: Response) {
  const scope = resolveScope(req);
  const payload = await dashboardService.getStatsSnapshot(scope);

  return res.json({
    ok: true,
    message: "Tai dashboard stats thanh cong.",
    data: payload
  });
}

export async function dashboardRoomBoardApi(req: Request, res: Response) {
  const scope = resolveScope(req, ["admin", "letan", "dichvu", "quanly"]);
  const payload = await dashboardService.getRoomBoardSnapshot(scope);

  return res.json({
    ok: true,
    message: "Tai room board thanh cong.",
    data: payload
  });
}
