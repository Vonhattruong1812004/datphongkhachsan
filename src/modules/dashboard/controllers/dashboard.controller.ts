import type { Request, Response } from "express";
import * as XLSX from "xlsx";
import { ROLE, ROLE_LABELS } from "../../../shared/constants/roles";
import { resolveExportFormat, sendTabularReport } from "../../../shared/export/tabular-export";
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
    const [stats, usersData, backupsData] = await Promise.all([
      dashboardService.getStatsSnapshot(scope),
      adminService.listUsers({ per_page: "8" }),
      adminService.getBackupDashboard()
    ]);
    return res.render("dashboard/admin", {
      title: "Tổng quan Quản trị",
      scope,
      hero,
      cards,
      actions,
      stats,
      usersSummary: usersData.summary,
      recentUsers: usersData.users || [],
      backupsData
    });
  }

  if (scope === "letan") {
    const [stats, report] = await Promise.all([
      dashboardService.getStatsSnapshot(scope),
      frontdeskService.getOperationsDashboardPayload({
        period: typeof req.query.period === "string" ? req.query.period : undefined,
        month: typeof req.query.month === "string" ? req.query.month : undefined,
        from: typeof req.query.from === "string" ? req.query.from : undefined,
        to: typeof req.query.to === "string" ? req.query.to : undefined,
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        hotelId: typeof req.query.hotel_id === "string" ? req.query.hotel_id : undefined,
        keyword: typeof req.query.keyword === "string" ? req.query.keyword : undefined,
        limit: 200
      })
    ]);
    return res.render("dashboard/letan", {
      title: "Tổng quan Lễ tân",
      scope,
      hero,
      cards,
      actions,
      stats,
      report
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
    const [stats, rooms, customersOverview, refundsOverview, promotions, report] = await Promise.all([
      dashboardService.getStatsSnapshot(scope),
      managerService.listRooms(),
      managerService.listCustomers({ limit: 5 }),
      managerService.listRefundApprovals({ trang_thai: "ChoQuanLyDuyet" }),
      managerService.listPromotions(),
      frontdeskService.getOperationsDashboardPayload({
        period: typeof req.query.period === "string" ? req.query.period : undefined,
        month: typeof req.query.month === "string" ? req.query.month : undefined,
        from: typeof req.query.from === "string" ? req.query.from : undefined,
        to: typeof req.query.to === "string" ? req.query.to : undefined,
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        hotelId: typeof req.query.hotel_id === "string" ? req.query.hotel_id : undefined,
        keyword: typeof req.query.keyword === "string" ? req.query.keyword : undefined,
        limit: 200
      })
    ]);
    return res.render("dashboard/quanly", {
      title: "Tổng quan Quản lý",
      scope,
      hero,
      cards,
      actions,
      stats,
      rooms,
      customersOverview,
      refundsOverview,
      promotions,
      report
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

export async function exportAdminReport(req: Request, res: Response) {
  const format = resolveExportFormat(req.query.format, "excel");
  const [stats, usersData, backupsData] = await Promise.all([
    dashboardService.getStatsSnapshot("admin"),
    adminService.listUsers({ per_page: "500" }),
    adminService.getBackupDashboard()
  ]);
  const overview = stats?.overview || {};
  const uSum = usersData.summary || {};
  const backups = backupsData?.backups || [];
  const staffName = req.session.user?.displayName || req.session.user?.username || "Quản trị viên";

  return sendTabularReport(res, {
    format,
    filenameBase: "Bao-cao-quan-tri-he-thong",
    sheetName: "Tong quan quan tri",
    department: "Quản trị hệ thống",
    title: "BÁO CÁO TỔNG QUAN QUẢN TRỊ & TÀI KHOẢN HỆ THỐNG",
    subtitle: `Tổng hợp tài khoản, quy mô dữ liệu và trạng thái sao lưu (${backups.length} bản lưu)`,
    generatedBy: staffName,
    summaryItems: [
      { label: "Tổng số tài khoản", value: Number(uSum.total || 0) },
      { label: "Tài khoản đang hoạt động", value: Number(uSum.active || 0) },
      { label: "Tổng số phòng toàn chuỗi", value: Number(overview.totalRooms || 0) },
      { label: "Tổng giao dịch đặt phòng", value: Number(overview.totalTransactions || 0) },
      { label: "Số tệp sao lưu (.sql)", value: backups.length }
    ],
    headers: ["Mã TK", "Tên đăng nhập", "Họ tên", "Vai trò", "Email", "Số điện thoại", "Trạng thái"],
    rows: (usersData.users || []).map((u: any) => [
      u.id,
      u.tenDangNhap || u.username || "",
      u.hoTen || u.displayName || "—",
      ROLE_LABELS[Number(u.maVaiTro) as keyof typeof ROLE_LABELS] || `Vai trò ${u.maVaiTro}`,
      u.email || "—",
      u.sdt || "—",
      u.trangThai === "HoatDong" ? "Đang hoạt động" : u.trangThai === "Khoa" ? "Tạm khóa" : (u.trangThai || "—")
    ])
  });
}

export async function exportDichVuReport(req: Request, res: Response) {
  const format = resolveExportFormat(req.query.format, "excel");
  const payload = await serviceModuleService.buildPagePayload();
  const roomFeed = payload?.roomFeed || { summary: {}, items: [] };
  const orders = Array.isArray(payload?.recentOrders) ? payload.recentOrders : [];
  const openOrders = orders.filter((item: any) => item.canUpdateStatus);
  const staffName = req.session.user?.displayName || req.session.user?.username || "Nhân viên dịch vụ";

  return sendTabularReport(res, {
    format,
    filenameBase: "Bao-cao-ca-dich-vu-buong-phong",
    sheetName: "Dich vu Buong phong",
    department: "Bộ phận Dịch vụ & Buồng phòng",
    title: "BÁO CÁO CA TRỰC DỊCH VỤ & KIỂM DỌN BUỒNG PHÒNG",
    subtitle: `Tổng hợp phiếu phục vụ dịch vụ phát sinh và tình trạng dọn phòng hiện tại`,
    generatedBy: staffName,
    summaryItems: [
      { label: "Phòng cần dọn vệ sinh", value: Number(roomFeed.summary?.cleaning || 0) },
      { label: "Phòng đang bảo trì", value: Number(roomFeed.summary?.maintenance || 0) },
      { label: "Phòng trống sạch sẵn sàng", value: Number(roomFeed.summary?.available || 0) },
      { label: "Phiếu dịch vụ chờ giao", value: openOrders.length }
    ],
    headers: ["Mã phiếu", "Phòng", "Khách hàng / Đơn", "Cơ sở", "Tên dịch vụ", "Số lượng", "Thành tiền", "Trạng thái phục vụ", "Ghi chú"],
    rows: orders.map((order: any) => [
      `#${order.id}`,
      order.roomNumber ? `P${order.roomNumber}` : "—",
      order.guestName || order.bookingCode || `Đơn #${order.transactionId}`,
      order.hotelName || "—",
      order.tenDichVu || "",
      Number(order.soLuong || 1),
      order.thanhTienFormatted || "0 đ",
      order.statusLabel || order.trangThaiDichVu || "",
      order.ghiChu || "—"
    ])
  });
}

export async function exportCskhReport(req: Request, res: Response) {
  const format = resolveExportFormat(req.query.format, "excel");
  const [feedbackPayload, advisoryPayload, broadcastOverview] = await Promise.all([
    feedbackService.listFeedback({ exclude_advisory: "1", limit: 1000 }),
    feedbackService.listFeedback({ loai_dich_vu: "Tư vấn", limit: 1000 }),
    feedbackService.getBroadcastCenterPayload({})
  ]);

  const fbSum = feedbackPayload.statusSummary || feedbackPayload.summary || {};
  const advSum = advisoryPayload.statusSummary || advisoryPayload.summary || {};
  const bcStats = broadcastOverview.stats || {};
  const staffName = req.session.user?.displayName || req.session.user?.username || "Nhân viên CSKH";
  const allItems = [...(feedbackPayload.items || []), ...(advisoryPayload.items || [])];

  return sendTabularReport(res, {
    format,
    filenameBase: "Bao-cao-cham-soc-khach-hang",
    sheetName: "Tong quan CSKH",
    department: "Chăm sóc khách hàng",
    title: "BÁO CÁO TỔNG QUAN CHĂM SÓC & PHẢN HỒI KHÁCH HÀNG",
    subtitle: `Tổng hợp đánh giá lưu trú, câu hỏi tư vấn và tệp khách nhận thông báo chăm sóc`,
    generatedBy: staffName,
    summaryItems: [
      { label: "Phản hồi chờ trả lời", value: Number(fbSum.chua_xu_ly || 0) },
      { label: "Điểm hài lòng TB", value: `${Number((feedbackPayload.summary || {}).danh_gia_tb || 0)}/5 ★` },
      { label: "Câu hỏi chờ tư vấn", value: Number(advSum.chua_xu_ly || 0) },
      { label: "Khách có Email / SĐT", value: Number(bcStats.contactableCustomers || 0) }
    ],
    headers: ["Mã phiếu", "Ngày gửi", "Khách hàng", "Liên hệ", "Phân loại", "Đánh giá", "Cảm xúc", "Trạng thái", "Nội dung khách gửi"],
    rows: allItems.map((item: any) => [
      `#${item.id}`,
      item.ngayTaoLabel || "",
      item.tenKh || "Khách hàng",
      item.email || item.sdt || "—",
      item.loaiDichVu || "Lưu trú",
      item.loaiDichVu === "Tư vấn" ? "Tư vấn" : `${item.danhGia || 5} ★`,
      item.sentimentLabel || "—",
      item.statusLabel || item.trangThai || "",
      item.noiDung || ""
    ])
  });
}

export async function exportLetanReport(req: Request, res: Response) {
  const isManager = req.path.includes("quanly") || Number(req.session.user?.maVaiTro) === ROLE.QUAN_LY;
  const format = String(req.query.format || "excel").trim().toLowerCase();
  const [stats, report] = await Promise.all([
    dashboardService.getStatsSnapshot(isManager ? "quanly" : "letan"),
    frontdeskService.getOperationsDashboardPayload({
      period: typeof req.query.period === "string" ? req.query.period : undefined,
      month: typeof req.query.month === "string" ? req.query.month : undefined,
      from: typeof req.query.from === "string" ? req.query.from : undefined,
      to: typeof req.query.to === "string" ? req.query.to : undefined,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      hotelId: typeof req.query.hotel_id === "string" ? req.query.hotel_id : undefined,
      keyword: typeof req.query.keyword === "string" ? req.query.keyword : undefined,
      limit: 5000
    })
  ]);

  const staffName = req.session.user?.displayName || (isManager ? "Quản lý cơ sở" : "Nhân viên Lễ tân");
  const selectedHotelName = report.filters.hotelId
    ? report.hotels.find((h) => Number(h.id) === Number(report.filters.hotelId))?.name || `Cơ sở #${report.filters.hotelId}`
    : "Toàn bộ cơ sở trong hệ thống";

  if (format === "pdf") {
    return res.render("dashboard/letan-report-print", {
      title: `${isManager ? "Báo cáo điều hành Quản lý" : "Báo cáo vận hành Lễ tân"} — ${report.periodLabel}`,
      stats,
      report,
      staffName,
      selectedHotelName,
      isManager,
      backHref: isManager ? "/dashboard/quanly" : "/dashboard/letan"
    });
  }

  const summaryRows = [
    ["BÁO CÁO THỐNG KÊ & KIỂM SOÁT VẬN HÀNH QUẦY LỄ TÂN — BENTO BOOKING"],
    ["Kỳ báo cáo", report.periodLabel],
    ["Phạm vi cơ sở", selectedHotelName],
    ["Người xuất báo cáo", staffName],
    ["Thời điểm lập biểu", report.generatedAtLabel],
    [],
    ["CHỈ TIÊU THỐNG KÊ TRONG KỲ", "GIÁ TRỊ"],
    ["Tổng số đơn đặt phòng (Booking)", report.periodStats.totalBookings],
    ["Tổng số lượt phòng đặt", report.periodStats.totalRoomsBooked],
    ["Đơn chờ nhận phòng", report.periodStats.bookedCount],
    ["Đơn đang lưu trú", report.periodStats.stayedCount],
    ["Đơn đã trả phòng / hoàn tất", report.periodStats.completedCount],
    ["Đơn đã hủy", report.periodStats.cancelledCount],
    ["Đơn đặt trực tiếp tại quầy", report.periodStats.directSourceCount],
    ["Đơn đặt trực tuyến (Web)", report.periodStats.onlineSourceCount],
    ["Tổng giá trị giao dịch hợp lệ (VNĐ)", report.periodStats.activeRevenue],
    ["Tổng giá trị đơn đã hủy (VNĐ)", report.periodStats.cancelledAmount],
    [],
    ["TÌNH TRẠNG QUỸ PHÒNG HIỆN TẠI", "SỐ PHÒNG"],
    ["Tổng số phòng toàn hệ thống", Number(stats?.overview?.totalRooms || 0)],
    ["Phòng trống sẵn sàng", Number(stats?.overview?.availableRooms || 0)],
    ["Phòng đã đặt chờ nhận", Number(stats?.overview?.bookedRooms || 0)],
    ["Phòng đang có khách ở", Number(stats?.overview?.stayedRooms || 0)],
    ["Phòng chờ dọn vệ sinh", Number(stats?.overview?.cleaningRooms || 0)],
    ["Phòng đang bảo trì", Number(stats?.overview?.maintenanceRooms || 0)]
  ];

  const detailHeader = [
    "STT",
    "Mã Booking",
    "Mã GD",
    "Ngày tạo đơn",
    "Khách hàng đại diện",
    "Số điện thoại",
    "CCCD / Hộ chiếu",
    "Cơ sở lưu trú",
    "Danh sách phòng",
    "Số phòng",
    "Ngày nhận dự kiến",
    "Ngày trả dự kiến",
    "Nguồn đặt",
    "Hình thức thanh toán",
    "Trạng thái đơn",
    "Tổng tiền (VNĐ)"
  ];

  const detailRows = report.bookings.map((item, index) => [
    index + 1,
    item.bookingCode,
    item.id,
    item.createdAtLabel,
    item.customerName,
    item.customerPhone || "—",
    item.cccd || "—",
    item.hotelName,
    item.roomSummary,
    item.roomCount,
    item.checkinLabel,
    item.checkoutLabel,
    item.sourceLabel,
    item.paymentLabel,
    item.statusLabel,
    item.total
  ]);

  const workbook = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary["!cols"] = [{ wch: 38 }, { wch: 32 }];
  XLSX.utils.book_append_sheet(workbook, wsSummary, "Tong hop van hanh");

  const wsDetails = XLSX.utils.aoa_to_sheet([detailHeader, ...detailRows]);
  wsDetails["!cols"] = [
    { wch: 6 },
    { wch: 20 },
    { wch: 9 },
    { wch: 18 },
    { wch: 24 },
    { wch: 15 },
    { wch: 16 },
    { wch: 28 },
    { wch: 18 },
    { wch: 10 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 }
  ];
  XLSX.utils.book_append_sheet(workbook, wsDetails, "Danh sach Booking");

  if (format === "csv") {
    const csvContent = XLSX.utils.sheet_to_csv(wsDetails);
    const csvFilename = `${isManager ? "Bao-cao-quan-ly" : "Bao-cao-van-hanh-le-tan"}-${report.fileSlug}.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${csvFilename}"`);
    return res.send(`\uFEFF${csvContent}`);
  }

  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
  const filename = `${isManager ? "Bao-cao-quan-ly" : "Bao-cao-van-hanh-le-tan"}-${report.fileSlug}.xlsx`;
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  return res.send(buffer);
}
