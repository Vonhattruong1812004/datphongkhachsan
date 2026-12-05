import type { Request, Response } from "express";
import { resolveExportFormat, sendTabularReport } from "../../../shared/export/tabular-export";
import { ZodError } from "zod";
import { FeedbackService } from "../services/feedback.service";

const feedbackService = new FeedbackService();

export async function renderManageFeedback(req: Request, res: Response) {
  const mode = resolveFeedbackMode(req.query.phan_loai ?? req.query.mode ?? req.path);
  const filters = buildModeFilters(req.query, mode);
  const payload = await feedbackService.listFeedback(filters);

  return res.render("feedback/manage", {
    title: "Phản hồi & Tư vấn khách hàng",
    payload,
    mode,
    successMessage: req.query.success ? successText(req.query.success) : "",
    errorMessage: req.query.error ? errorText(req.query.error) : ""
  });
}

export async function renderFeedbackManageDetail(req: Request, res: Response) {
  const detail = await feedbackService.getFeedbackDetail(Number(req.params.id));
  const isTicketAdvisory = detail.detail.loaiDichVu === "Tư vấn";
  const mode = isTicketAdvisory ? "advisory" : "feedback";
  const listQuery = buildListQuery(req.query);
  const baseListPath = "/feedback/manage";
  const baseDetailPath = `${baseListPath}/${req.params.id}`;

  return res.render("feedback/detail", {
    title: isTicketAdvisory ? "Chi tiết câu hỏi tư vấn" : "Chi tiết phản hồi khách hàng",
    detail,
    mode,
    returnListUrl: `${baseListPath}${listQuery}`,
    returnDetailUrl: `${baseDetailPath}${listQuery}`,
    successMessage: req.query.success ? successText(req.query.success) : "",
    errorMessage: req.query.error ? errorText(req.query.error) : ""
  });
}

export async function exportFeedbackReportCsv(req: Request, res: Response) {
  const mode = resolveFeedbackMode(req.query.phan_loai ?? req.query.mode ?? req.path);
  const filters = buildModeFilters({
    ...req.query,
    page: "1",
    limit: "5000",
    id: ""
  }, mode);
  const payload = await feedbackService.listFeedback(filters);
  const type = mode === "advisory" ? "tu-van" : "phan-hoi-tu-van";
  const format = resolveExportFormat(req.query.format, "csv");

  if (format === "csv") {
    const timestamp = new Date().toISOString().slice(0, 10);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="cskh-${type}-${timestamp}.csv"`);
    return res.send(feedbackReportToCsv(payload, mode));
  }

  const summary = payload.summary || {};
  return sendTabularReport(res, {
    format,
    filenameBase: mode === "advisory" ? "Bao-cao-tu-van-CSKH" : "Bao-cao-phan-hoi-va-tu-van-CSKH",
    sheetName: mode === "advisory" ? "Tu van CSKH" : "Phan hoi va Tu van",
    department: "Chăm sóc khách hàng",
    title: mode === "advisory" ? "BÁO CÁO TIẾP NHẬN & TRẢ LỜI TƯ VẤN" : "BÁO CÁO PHẢN HỒI & TƯ VẤN KHÁCH HÀNG",
    subtitle: `Tổng số phiếu: ${Number(summary.tong || 0).toLocaleString("vi-VN")}`,
    generatedBy: req.session.user?.displayName || req.session.user?.username || "CSKH",
    summaryItems: [
      { label: "Tổng số phiếu", value: Number(summary.tong || 0) },
      { label: "Chờ xử lý", value: Number(summary.chua_xu_ly || 0) },
      { label: "Đang xử lý", value: Number(summary.dang_xu_ly || 0) },
      { label: "Đã hoàn tất", value: Number(summary.da_xu_ly || 0) }
    ],
    headers: ["Mã", "Ngày gửi", "Khách hàng", "Số điện thoại", "Mảng / Chủ đề", "Đánh giá", "Cảm xúc", "Trạng thái", "Nội dung khách gửi", "Phản hồi gần nhất"],
    rows: (payload.items || []).map((item: any) => [
      item.id,
      item.ngayTaoLabel,
      item.tenKh || "Khách hàng",
      item.sdt || item.email || "—",
      mode === "advisory" ? (item.advisoryIntentLabel || item.loaiDichVu) : item.loaiDichVu,
      item.danhGia ? `${item.danhGia} ★` : "—",
      item.sentimentLabel || item.sentiment || "—",
      item.statusLabel || item.trangThai,
      item.noiDung || "",
      item.noiDungTraLoiMoiNhat || "Chưa trả lời"
    ])
  });
}

export async function renderCreateFeedback(req: Request, res: Response) {
  const user = req.session.user!;
  const mode = resolveFeedbackMode(req.query.mode ?? req.path);
  const payload = await feedbackService.getCustomerFeedbackPayload(Number(user.maKhachHang), advisoryFormSeed(mode));

  return res.render("feedback/new", {
    title: mode === "advisory" ? "Gửi yêu cầu tư vấn" : "Gửi phản hồi và đánh giá",
    payload,
    mode,
    successMessage: req.query.success ? (mode === "advisory" ? "Yêu cầu tư vấn đã được gửi. Bộ phận CSKH sẽ phản hồi sớm nhất." : "Cảm ơn phản hồi của bạn! Bộ phận CSKH sẽ xử lý sớm nhất.") : "",
    errorMessage: ""
  });
}

export async function renderBroadcastCenter(req: Request, res: Response) {
  const selectedId = Number(req.query.id || 0);
  const payload = await feedbackService.getBroadcastCenterPayload(req.query as Record<string, unknown>, selectedId);

  return res.render("feedback/broadcast", {
    title: "Gửi Email chăm sóc khách hàng",
    payload,
    successMessage: req.query.success ? broadcastSuccessText(req.query) : "",
    errorMessage: req.query.error ? errorText(req.query.error) : ""
  });
}

export async function createFeedbackAction(req: Request, res: Response) {
  const user = req.session.user!;
  const file = (req as Request & { file?: Express.Multer.File }).file;
  const mode = resolveFeedbackMode(req.body.mode ?? req.query.mode ?? req.path);
  const formInput = withModePayload(req.body, mode);

  try {
    await feedbackService.createFeedback(formInput, {
      maKhachHang: Number(user.maKhachHang),
      name: user.displayName,
      email: user.email,
      phone: user.phone
    }, file?.filename || "");
  } catch (error) {
    const payload = await feedbackService.getCustomerFeedbackPayload(Number(user.maKhachHang), formInput);

    return res.status(422).render("feedback/new", {
      title: mode === "advisory" ? "Gửi yêu cầu tư vấn" : "Gửi phản hồi và đánh giá",
      payload,
      mode,
      successMessage: "",
      errorMessage: extractErrorMessage(error)
    });
  }

  return res.redirect(mode === "advisory" ? "/feedback/advisory/new?success=1" : "/feedback/new?success=1");
}

export async function feedbackListApi(req: Request, res: Response) {
  const payload = await feedbackService.listFeedback(req.query);
  return res.json({ ok: true, message: "Tải danh sách feedback thành công.", data: payload });
}

export async function feedbackDetailApi(req: Request, res: Response) {
  const payload = await feedbackService.getFeedbackDetail(Number(req.params.id));
  return res.json({ ok: true, message: "Tải chi tiết feedback thành công.", data: payload });
}

export async function createFeedbackApi(req: Request, res: Response) {
  const user = req.session.user!;
  const file = (req as Request & { file?: Express.Multer.File }).file;
  const mode = resolveFeedbackMode(req.body.mode ?? req.query.mode ?? req.path);
  const payload = await feedbackService.createFeedback(withModePayload(req.body, mode), {
    maKhachHang: Number(user.maKhachHang),
    name: user.displayName,
    email: user.email,
    phone: user.phone
  }, file?.filename || "");

  return res.json({ ok: true, message: "Gửi phản hồi thành công.", data: payload });
}

export async function createBroadcastCampaignAction(req: Request, res: Response) {
  const employeeId = req.session.user?.maNhanVien ?? null;

  try {
    const result = await feedbackService.createBroadcastCampaign(req.body, employeeId);
    if (result.scheduled) {
      return res.redirect(
        `/feedback/broadcast/manage?success=scheduled&id=${result.id}&total=${result.recipientCount}&at=${encodeURIComponent(result.scheduledAtLabel || "")}`
      );
    }
    const sent = Number(result.deliveryOutcome?.sent || 0);
    const failed = Number(result.deliveryOutcome?.failed || 0);
    return res.redirect(`/feedback/broadcast/manage?success=1&id=${result.id}&sent=${sent}&failed=${failed}`);
  } catch (error) {
    const payload = await feedbackService.getBroadcastCenterPayload(req.body as Record<string, unknown>);

    return res.status(422).render("feedback/broadcast", {
      title: "Gửi Email chăm sóc khách hàng",
      payload,
      successMessage: "",
      errorMessage: extractErrorMessage(error)
    });
  }
}

export async function saveBroadcastAutoConfigAction(req: Request, res: Response) {
  try {
    const saved = await feedbackService.saveAutoMailConfig(req.body as Record<string, unknown>);
    const state = saved.enabled ? "enabled" : "disabled";
    return res.redirect(`/feedback/broadcast/manage?success=autoconfig&state=${state}&time=${encodeURIComponent(saved.runTime)}`);
  } catch (error) {
    return res.redirect(`/feedback/broadcast/manage?error=${encodeURIComponent(extractErrorMessage(error))}`);
  }
}

export async function sendScheduledBroadcastNowAction(req: Request, res: Response) {
  try {
    const outcome = await feedbackService.sendScheduledCampaignNow(Number(req.params.id));
    return res.redirect(`/feedback/broadcast/manage?success=1&id=${req.params.id}&sent=${outcome.sent}&failed=${outcome.failed}`);
  } catch (error) {
    return res.redirect(`/feedback/broadcast/manage?error=${encodeURIComponent(extractErrorMessage(error))}`);
  }
}

export async function cancelScheduledBroadcastAction(req: Request, res: Response) {
  try {
    await feedbackService.cancelScheduledCampaign(Number(req.params.id));
    return res.redirect("/feedback/broadcast/manage?success=cancelled");
  } catch (error) {
    return res.redirect(`/feedback/broadcast/manage?error=${encodeURIComponent(extractErrorMessage(error))}`);
  }
}

function broadcastSuccessText(query: Request["query"]) {
  const kind = String(query.success || "");
  if (kind === "scheduled") {
    const total = Number(query.total || 0);
    const at = String(query.at || "").trim();
    return `Đã hẹn lịch gửi tự động lúc ${at || "giờ cài đặt"} cho ${total.toLocaleString("vi-VN")} khách hàng. Đến đúng giờ hệ thống sẽ tự động gửi Gmail!`;
  }
  if (kind === "autoconfig") {
    const state = String(query.state || "") === "enabled";
    const time = String(query.time || "08:00");
    return state
      ? `Đã bật chế độ tự động gửi Email nhắc nhận phòng hằng ngày vào lúc ${time}.`
      : "Đã tạm tắt chế độ tự động gửi Email nhắc nhận phòng hằng ngày.";
  }
  if (kind === "cancelled") {
    return "Đã hủy lịch hẹn gửi Email thành công.";
  }
  const sent = Number(query.sent || 0);
  const failed = Number(query.failed || 0);
  if (failed > 0) {
    return `Đã gửi thành công tới ${sent.toLocaleString("vi-VN")} khách hàng qua hộp thư kết nối (có ${failed.toLocaleString("vi-VN")} địa chỉ lỗi không gửi được).`;
  }
  return `Đã gửi thành công tới ${sent.toLocaleString("vi-VN")} khách hàng qua hộp thư Gmail kết nối!`;
}

export async function replyFeedbackAction(req: Request, res: Response) {
  const fallback = `/feedback/manage?id=${req.params.id}`;
  const returnTo = safeManageReturnTo(req.body.return_to, fallback);

  try {
    await feedbackService.replyFeedback({
      feedback_id: req.params.id,
      status: req.body.status || "DaXuLy",
      reply: req.body.reply
    }, req.session.user?.maNhanVien ?? null);
  } catch (error) {
    return res.redirect(withFlash(returnTo, "error", extractErrorMessage(error)));
  }

  return res.redirect(withFlash(returnTo, "success", "reply"));
}

export async function updateFeedbackStatusAction(req: Request, res: Response) {
  const fallback = `/feedback/manage?id=${req.params.id}`;
  const returnTo = safeManageReturnTo(req.body.return_to, fallback);

  try {
    await feedbackService.updateStatus({
      feedback_id: req.params.id,
      status: req.body.status
    });
  } catch (error) {
    return res.redirect(withFlash(returnTo, "error", extractErrorMessage(error)));
  }

  return res.redirect(withFlash(returnTo, "success", "status"));
}

export async function replyFeedbackApi(req: Request, res: Response) {
  const payload = await feedbackService.replyFeedback({
    feedback_id: req.params.id,
    status: req.body.status,
    reply: req.body.reply
  }, req.session.user?.maNhanVien ?? null);

  return res.json({ ok: true, message: "Trả lời feedback thành công.", data: payload });
}

export async function updateFeedbackStatusApi(req: Request, res: Response) {
  const payload = await feedbackService.updateStatus({
    feedback_id: req.params.id,
    status: req.body.status
  });

  return res.json({ ok: true, message: "Cập nhật trạng thái feedback thành công.", data: payload });
}

function extractErrorMessage(error: unknown) {
  if (error instanceof ZodError) {
    return error.issues[0]?.message || "Vui lòng kiểm tra lại thông tin phản hồi.";
  }

  if (error instanceof Error) {
    return error.message;
  }

  return "Không thể gửi phản hồi lúc này. Vui lòng thử lại sau.";
}

function safeManageReturnTo(rawValue: unknown, fallback: string) {
  const value = typeof rawValue === "string" ? rawValue.trim() : "";
  if (!value || value.startsWith("//") || /^https?:\/\//i.test(value)) {
    return fallback;
  }

  return value.startsWith("/feedback/manage") || value.startsWith("/feedback/advisory/manage") ? value : fallback;
}

function withFlash(path: string, key: "success" | "error", value: string) {
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}${key}=${encodeURIComponent(value)}`;
}

function buildListQuery(rawQuery: Request["query"]) {
  const params = new URLSearchParams();
  const allowedKeys = ["keyword", "khach_hang", "phan_loai", "trang_thai", "danh_gia", "loai_dich_vu", "tu_van_nhom", "sentiment", "uu_tien", "thang", "tu_ngay", "den_ngay", "page"];
  for (const key of allowedKeys) {
    const value = rawQuery[key];
    if (typeof value !== "string" || !value || value === "all") continue;
    if (key === "page" && Number(value) <= 1) continue;
    params.set(key, value);
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

function successText(value: unknown) {
  const text = String(value || "");
  if (text === "reply") {
    return "Đã gửi trả lời và cập nhật tiến độ phản hồi.";
  }
  if (text === "status") {
    return "Đã cập nhật trạng thái phản hồi.";
  }
  return "Thao tác phản hồi đã được xử lý.";
}

function errorText(value: unknown) {
  const text = String(value || "").trim();
  return text || "Không thể xử lý phản hồi lúc này. Vui lòng thử lại.";
}

function feedbackReportToCsv(payload: any, mode: "all" | "feedback" | "advisory") {
  const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, "\"\"")}"`;
  const line = (values: unknown[]) => values.map(escape).join(",");
  const summary = payload.summary || {};
  const filters = payload.filters || {};
  const title = mode === "advisory" ? "BAO CAO TU VAN KHACH HANG" : "BAO CAO PHAN HOI KHACH HANG";
  const lines: string[] = [
    line([title]),
    line(["Tu khoa", filters.keyword || "Tat ca", "Khach hang", filters.khach_hang || "Tat ca", "Thang", filters.thang || "", "Tu ngay", filters.tu_ngay || "", "Den ngay", filters.den_ngay || ""]),
    line(["Trang thai", filters.trang_thai || "all", "Loai dich vu", filters.loai_dich_vu || "all", "Danh gia", filters.danh_gia || "all", "Cam xuc", filters.sentiment || "all", "Uu tien", filters.uu_tien || "all"]),
    line(["Tong", summary.tong || 0, "Chua xu ly", summary.chua_xu_ly || 0, "Dang xu ly", summary.dang_xu_ly || 0, "Da xu ly", summary.da_xu_ly || 0, "Qua SLA", summary.qua_sla || 0]),
    line(["Tich cuc", summary.tich_cuc || 0, "Trung lap", summary.trung_lap || 0, "Tieu cuc", summary.tieu_cuc || 0, "Danh gia TB", summary.danh_gia_tb || 0]),
    "",
    line(["Ma", "Ngay gui", "Khach hang", "Email", "So dien thoai", "Loai dich vu", "Danh gia", "Cam xuc", "Uu tien", "SLA", "Trang thai", "So tra loi", "Noi dung", "Tra loi gan nhat", "Nguoi tra loi gan nhat", "Ngay tra loi gan nhat"])
  ];

  for (const item of payload.items || []) {
    lines.push(line([
      item.id,
      item.ngayTaoLabel,
      item.tenKh,
      item.email,
      item.sdt,
      mode === "advisory" ? (item.advisoryIntentLabel || item.loaiDichVu) : item.loaiDichVu,
      item.danhGia,
      item.sentimentLabel || item.sentiment,
      item.priorityLabel,
      item.slaLabel,
      item.statusLabel || item.trangThai,
      item.replyCount,
      item.noiDung,
      item.noiDungTraLoiMoiNhat,
      item.nguoiTraLoiMoiNhat,
      item.ngayTraLoiMoiNhatLabel
    ]));
  }

  return `\uFEFF${lines.join("\n")}`;
}

function resolveFeedbackMode(rawValue: unknown): "all" | "feedback" | "advisory" {
  const value = String(rawValue || "").trim().toLowerCase();
  if (value === "advisory" || value === "tu_van" || value.includes("/advisory/")) return "advisory";
  if (value === "danh_gia") return "feedback";
  return "all";
}

function advisoryFormSeed(mode: "all" | "feedback" | "advisory") {
  if (mode !== "advisory") {
    return {};
  }

  return {
    loai_dich_vu: "Tư vấn",
    muc_do_hai_long: "5"
  };
}

function withModePayload(rawInput: Record<string, unknown>, mode: "all" | "feedback" | "advisory") {
  if (mode !== "advisory") {
    return rawInput;
  }

  return {
    ...rawInput,
    loai_dich_vu: "Tư vấn",
    muc_do_hai_long: rawInput.muc_do_hai_long || "5",
    mode: "advisory"
  };
}

function buildModeFilters(rawQuery: Request["query"], mode: "all" | "feedback" | "advisory") {
  const query = {
    ...rawQuery
  };
  const month = typeof query.thang === "string" ? query.thang.trim() : "";
  if (/^\d{4}-\d{2}$/.test(month)) {
    const [yearText, monthText] = month.split("-");
    const year = Number(yearText);
    const monthIndex = Number(monthText);
    const lastDay = new Date(year, monthIndex, 0).getDate();
    query.tu_ngay = query.tu_ngay || `${month}-01`;
    query.den_ngay = query.den_ngay || `${month}-${String(lastDay).padStart(2, "0")}`;
  }

  if (mode === "advisory") {
    return {
      ...query,
      phan_loai: "tu_van",
      loai_dich_vu: "Tư vấn"
    };
  }

  if (mode === "feedback") {
    return {
      ...query,
      phan_loai: "danh_gia",
      exclude_advisory: "1"
    };
  }

  return {
    ...query,
    phan_loai: typeof query.phan_loai === "string" && ["all", "danh_gia", "tu_van"].includes(query.phan_loai)
      ? query.phan_loai
      : "all"
  };
}
