import type { Request, Response } from "express";
import * as XLSX from "xlsx";
import { resolveExportFormat, sendTabularReport } from "../../../shared/export/tabular-export";
import { AccountingService } from "../services/accounting.service";

const accountingService = new AccountingService();

function appendNoticeToRefundReturn(returnTo: unknown, key: "success" | "error", message: string) {
  const raw = String(returnTo || "");
  const fallback = "/accounting/refunds";
  const safePath = raw.startsWith("/accounting/refunds") ? raw : fallback;
  const separator = safePath.includes("?") ? "&" : "?";
  return `${safePath}${separator}${key}=${encodeURIComponent(message)}`;
}

function toCsv(rows: Array<Record<string, unknown>>) {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]);
  const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, "\"\"")}"`;
  const lines = [
    headers.join(","),
    ...rows.map((row) => headers.map((header) => escape(row[header])).join(","))
  ];
  return lines.join("\n");
}

function revenueToCsv(payload: any) {
  const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, "\"\"")}"`;
  const line = (values: unknown[]) => values.map(escape).join(",");
  const lines: string[] = [
    line(["QUAN LY DOANH THU"]),
    line(["Tu ngay", payload.filters?.tu_ngay, "Den ngay", payload.filters?.den_ngay]),
    line(["Trang thai", payload.filters?.trang_thai, "Pham vi", payload.hotelContext?.label || "Toan bo co so"]),
    line([
      "Doanh thu ghi nhan",
      payload.summary?.totalRevenue || 0,
      "Da thu",
      payload.summary?.paidRevenue || 0,
      "Con phai thu",
      payload.summary?.outstandingRevenue || 0,
      "Ty le da thu",
      payload.summary?.paidCoverageFormatted || "0%"
    ]),
    line([
      "Tien phong",
      payload.summary?.roomRevenue || 0,
      "Dich vu",
      payload.summary?.serviceRevenue || 0,
      "Phu thu",
      payload.summary?.surchargeRevenue || 0,
      "Boi thuong",
      payload.summary?.damageRevenue || 0
    ]),
    line([
      "ADR",
      payload.summary?.adr || 0,
      "RevPAR",
      payload.summary?.revpar || 0,
      "Occupancy proxy",
      payload.summary?.occupancyRateFormatted || "0%",
      "Room-night",
      payload.summary?.roomNights || 0
    ]),
    "",
    line(["Ma giao dich", "Ngay giao dich", "Khach hang", "So phong", "Co so", "Thanh toan", "Tong tien", "Tien phong", "Dich vu", "Phu thu", "Boi thuong", "Doanh thu ghi nhan", "Da thu", "Con phai thu", "Trang thai"])
  ];

  for (const row of payload.rows || []) {
    lines.push(line([
      row.bookingCode || `GD-${row.id}`,
      row.ngayGiaoDichLabel,
      row.tenKh,
      row.roomCount,
      row.hotelLabel,
      row.phuongThucThanhToanLabel,
      row.tongTien,
      row.roomRevenue,
      row.serviceRevenue,
      row.surchargeRevenue,
      row.damageRevenue,
      row.recognizedAmount,
      row.paidAmount,
      row.outstandingAmount,
      row.statusMeta?.label || row.trangThai
    ]));
  }

  return `\uFEFF${lines.join("\n")}`;
}

function expenseToCsv(payload: any) {
  const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, "\"\"")}"`;
  const line = (values: unknown[]) => values.map(escape).join(",");
  const lines: string[] = [
    line(["QUAN LY CHI PHI"]),
    line(["Tu ngay", payload.filters?.tu_ngay, "Den ngay", payload.filters?.den_ngay]),
    line(["Trang thai", payload.filters?.trang_thai, "Pham vi", payload.hotelContext?.label || "Toan bo co so"]),
    line(["Tong chi phi", payload.summary?.totalExpense || 0, "Tong phieu", payload.totalRecords || 0]),
    ""
  ];

  for (const warning of payload.warnings || []) {
    lines.push(line(["Ghi chu", warning]));
  }
  if ((payload.warnings || []).length) {
    lines.push("");
  }

  lines.push(line(["Ma phieu", "Ngay chi", "Ten chi phi", "Nhom", "Nha cung cap", "So chung tu", "Phuong thuc chi", "Co so", "Noi dung", "So tien", "Trang thai"]));
  for (const row of payload.rows || []) {
    lines.push(line([
      `CP-${row.id}`,
      row.ngayChiLabel,
      row.tenChiPhi,
      row.categoryMeta?.label,
      row.vendorLabel,
      row.invoiceLabel,
      row.phuongThucChiLabel,
      row.hotelLabel,
      row.noiDung,
      row.soTien,
      row.statusMeta?.label || row.trangThai
    ]));
  }

  return `\uFEFF${lines.join("\n")}`;
}

function cashflowToCsv(payload: any) {
  const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, "\"\"")}"`;
  const line = (values: unknown[]) => values.map(escape).join(",");
  const lines: string[] = [
    line(["THU CHI HOP NHAT"]),
    line(["Tu ngay", payload.filters?.tu_ngay, "Den ngay", payload.filters?.den_ngay]),
    line(["Loai dong tien", payload.filters?.loai_dong_tien, "Nhom", payload.filters?.nhom]),
    line(["Trang thai", payload.filters?.trang_thai, "Pham vi", payload.hotelContext?.label || "Toan bo co so"]),
    line(["Tong thu", payload.summary?.tongThu || 0, "Tong chi", payload.summary?.tongChi || 0, "Dong tien thuan", payload.summary?.dongTienThuan || 0]),
    ""
  ];

  for (const warning of payload.warnings || []) {
    lines.push(line(["Ghi chu", warning]));
  }
  if ((payload.warnings || []).length) {
    lines.push("");
  }

  lines.push(line(["Loai", "Ma", "Ngay", "Doi tuong", "Nhom", "Co so", "Phuong thuc", "Chung tu", "Rui ro", "Noi dung", "So tien", "Trang thai"]));
  for (const row of payload.rows || []) {
    lines.push(line([
      row.typeMeta?.label || row.loaiDongTien,
      row.maThamChieu,
      row.ngayLabel,
      row.doiTuong,
      row.groupMeta?.label || row.nhom,
      row.hotelLabel,
      row.paymentLabel || row.phuongThuc,
      row.soChungTu,
      row.riskMeta?.label || row.riskKey,
      row.noiDung,
      row.signedAmount ?? row.soTien,
      row.statusMeta?.label || row.trangThai
    ]));
  }

  return `\uFEFF${lines.join("\n")}`;
}

function debtToCsv(payload: any) {
  const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, "\"\"")}"`;
  const line = (values: unknown[]) => values.map(escape).join(",");
  const lines: string[] = [
    line(["CONG NO PHAI THU VA DOI SOAT"]),
    line(["Tu ngay", payload.filters?.tu_ngay, "Den ngay", payload.filters?.den_ngay]),
    line(["Trang thai", payload.filters?.trang_thai, "Pham vi", payload.hotelContext?.label || "Toan bo co so"]),
    line(["Tong cong no", payload.summary?.tongCongNo || 0, "Qua han", payload.summary?.overdueAmount || 0, "Sap den han", payload.summary?.dueSoonAmount || 0, "Ho so rui ro", payload.summary?.highRiskCount || 0]),
    "",
    line(["Ma giao dich", "Ma dat cho", "Ngay giao dich", "Han thanh toan", "Tuoi no", "Qua han", "Khach/Doan", "Loai doi tuong", "Lien he", "Co so", "Tong tien", "Da thanh toan", "Con lai", "Thanh toan", "Aging", "Rui ro", "Trang thai doi soat", "Huong xu ly"])
  ];

  for (const row of payload.rows || []) {
    lines.push(line([
      row.maGiaoDich,
      row.bookingCode,
      row.ngayGiaoDichLabel,
      row.ngayDenHanLabel,
      row.ageDays,
      row.overdueDays,
      row.customerName || row.groupName,
      row.doiTuongType,
      row.contactLabel,
      row.hotelLabel,
      row.tongTien,
      row.daThanhToan,
      row.conLai,
      row.paymentMeta?.label || row.phuongThucThanhToan,
      row.agingMeta?.label || row.agingBucket,
      row.riskMeta?.label || row.riskKey,
      row.statusMeta?.label || row.trangThaiCongNo,
      row.collectionAction
    ]));
  }

  return `\uFEFF${lines.join("\n")}`;
}

function refundToCsv(payload: any) {
  const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, "\"\"")}"`;
  const line = (values: unknown[]) => values.map(escape).join(",");
  const lines: string[] = [
    line(["QUAN LY HOAN TIEN"]),
    line(["Tu ngay", payload.filters?.tu_ngay, "Den ngay", payload.filters?.den_ngay]),
    line(["Trang thai", payload.filters?.trang_thai]),
    line(["Cho xu ly", payload.summary?.pendingAmount || 0, "Da hoan", payload.summary?.paidAmount || 0, "Tu choi", payload.summary?.rejectedAmount || 0]),
    "",
    line(["Ma refund", "Giao dich", "Khach", "Ngan hang", "So tai khoan", "Chu tai khoan", "Noi dung CK", "Ma GD ngan hang", "Chung tu", "Nguoi xac nhan", "Thoi gian chuyen", "Coc xet hoan", "Ty le policy", "Gio truoc check-in", "Giu lai", "So tien yeu cau", "Da hoan", "Trang thai", "Quan ly duyet luc", "Ghi chu quan ly", "Ngay tao", "Ngay xu ly", "Phieu chi"])
  ];

  for (const row of payload.rows || []) {
    lines.push(line([
      row.refundCode,
      row.maGiaoDich,
      row.customerName,
      row.bankName,
      row.bankAccountNo,
      row.bankAccountName,
      row.refundPaymentContent,
      row.refundBankTxnId,
      row.refundPaymentProof,
      row.refundPaidBy,
      row.refundPaidAtLabel,
      row.refundableBase,
      row.refundRateLabel,
      row.hoursBeforeCheckinLabel,
      row.retainedDeposit,
      row.amountRequested,
      row.amountPaid,
      row.statusMeta?.label || row.status,
      row.managerReviewedAtLabel,
      row.managerNote,
      row.createdAtLabel,
      row.processedAtLabel,
      row.expenseId ? `CP-${row.expenseId}` : ""
    ]));
  }

  return `\uFEFF${lines.join("\n")}`;
}

function accountingReportToCsv(payload: any) {
  const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, "\"\"")}"`;
  const line = (values: unknown[]) => values.map(escape).join(",");
  const lines: string[] = [
    line([`BAO CAO ${String(payload.filters?.loai_baocao || "").toUpperCase()}`]),
    line(["Tu ngay", payload.filters?.tu_ngay, "Den ngay", payload.filters?.den_ngay]),
    line(["Ky han", payload.filters?.ky_han, "Pham vi", payload.hotelContext?.label || "Toan bo co so"]),
    line(["Tao luc", payload.generatedAtLabel]),
    ""
  ];

  for (const warning of payload.warnings || []) {
    lines.push(line(["Ghi chu", warning]));
  }
  if ((payload.warnings || []).length) {
    lines.push("");
  }

  const type = payload.filters?.loai_baocao;
  if (type === "doanhthu") {
    lines.push(line(["Ngay", "So giao dich", "Doanh thu ghi nhan", "Da thu", "Con phai thu"]));
    for (const row of payload.revenue?.rows || []) {
      lines.push(line([row.date, row.transactionCount, row.revenue, row.paidRevenue, row.outstandingRevenue]));
    }
    lines.push("");
    lines.push(line([
      "Tong",
      payload.revenue?.transactionCount || 0,
      payload.revenue?.totalRevenue || 0,
      payload.revenue?.paidRevenue || 0,
      payload.revenue?.outstandingRevenue || 0
    ]));
  } else if (type === "chiphi") {
    lines.push(line(["Ngay", "So phieu chi", "Tong chi phi"]));
    for (const row of payload.expense?.rows || []) {
      lines.push(line([row.date, row.voucherCount, row.expense]));
    }
    lines.push("");
    lines.push(line(["Tong", payload.expense?.voucherCount || 0, payload.expense?.totalExpense || 0]));
  } else {
    lines.push(line(["Ngay", "So giao dich", "Doanh thu ghi nhan", "Da thu", "Con phai thu", "So phieu chi", "Chi phi", "Loi nhuan ghi nhan", "Loi nhuan da thu"]));
    for (const row of payload.dailySummary || []) {
      lines.push(line([
        row.date,
        row.revenueTransactionCount,
        row.revenue,
        row.paidRevenue,
        row.outstandingRevenue,
        row.expenseVoucherCount,
        row.expense,
        row.profit,
        row.realizedProfit
      ]));
    }
    lines.push("");
    lines.push(line([
      "Tong",
      payload.summary?.revenueTransactionCount || 0,
      payload.summary?.totalRevenue || 0,
      payload.summary?.paidRevenue || 0,
      payload.summary?.outstandingRevenue || 0,
      payload.summary?.expenseVoucherCount || 0,
      payload.summary?.totalExpense || 0,
      payload.summary?.profit || 0,
      payload.summary?.realizedProfit || 0
    ]));
  }

  return `\uFEFF${lines.join("\n")}`;
}

function financialStatementToCsv(payload: any) {
  const escape = (value: unknown) => `"${String(value ?? "").replace(/"/g, "\"\"")}"`;
  const line = (values: unknown[]) => values.map(escape).join(",");
  const lines: string[] = [
    line(["LAP BAO CAO TAI CHINH"]),
    line(["Ma bao cao", payload.reportCode, "Trang thai", payload.statusLabel]),
    line(["Mau bao cao", payload.reportTypeMeta?.label, "Pham vi", payload.hotelContext?.label || "Toan bo co so"]),
    line(["Tu ngay", payload.filters?.tu_ngay, "Den ngay", payload.filters?.den_ngay, "Lap luc", payload.generatedAtLabel]),
    ""
  ];

  for (const section of payload.sections || []) {
    lines.push(line([section.title]));
    lines.push(line(["Ma chi tieu", "Chi tieu", "Gia tri", "Ghi chu"]));
    for (const row of section.rows || []) {
      lines.push(line([row.code, row.label, row.value, row.note]));
    }
    lines.push("");
  }

  lines.push(line(["DOI SOAT DU LIEU"]));
  lines.push(line(["Hang muc", "So luong", "Trang thai"]));
  for (const check of payload.checks || []) {
    lines.push(line([check.label, check.value, check.status]));
  }

  return `\uFEFF${lines.join("\n")}`;
}

function buildPeriodPresets(now = new Date()) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const year = now.getFullYear();
  const monthStart = new Date(year, now.getMonth(), 1);
  const monthEnd = new Date(year, now.getMonth() + 1, 0);
  const days90 = new Date(now);
  days90.setDate(now.getDate() - 90);

  return [
    { key: "month", label: "Tháng này", tu_ngay: fmt(monthStart), den_ngay: fmt(monthEnd) },
    { key: "90d", label: "90 ngày qua", tu_ngay: fmt(days90), den_ngay: fmt(now) },
    { key: "year", label: `Cả năm ${year}`, tu_ngay: `${year}-01-01`, den_ngay: `${year}-12-31` },
    { key: "all", label: "Toàn bộ dữ liệu", tu_ngay: "2025-01-01", den_ngay: `${year + 1}-12-31` }
  ];
}

function hasExplicitDateQuery(query: Request["query"]) {
  return Boolean(String(query?.tu_ngay || "").trim() || String(query?.den_ngay || "").trim());
}

function formatRefundActionError(raw: unknown) {
  const msg = String(raw || "Không thể xử lý hoàn tiền.");
  if (msg.includes("ma giao dich ngan hang")) {
    return "Vui lòng nhập mã giao dịch ngân hàng (tối thiểu 4 ký tự) trước khi xác nhận đã chuyển khoản hoàn tiền.";
  }
  if (msg.includes("Khong tim thay yeu cau hoan tien")) {
    return "Không tìm thấy yêu cầu hoàn tiền phù hợp.";
  }
  return msg;
}

export async function renderAccountingDashboard(req: Request, res: Response) {
  const presets = buildPeriodPresets();
  const yearEnd = `${new Date().getFullYear() + 1}-12-31`;

  let reportPayload = await accountingService.buildReport(req.query);
  let statementPayload = await accountingService.buildFinancialStatement(req.query);
  let autoWidenedPeriod = false;

  const reportEmpty =
    !(reportPayload.dailySummary || []).length &&
    Number(reportPayload.summary?.totalRevenue || 0) === 0 &&
    Number(reportPayload.summary?.totalExpense || 0) === 0;

  if (!hasExplicitDateQuery(req.query) && reportEmpty) {
    const allPreset = presets[presets.length - 1];
    const widenedQuery = {
      ...req.query,
      ky_han: "khoang",
      tu_ngay: allPreset.tu_ngay,
      den_ngay: allPreset.den_ngay
    };
    [reportPayload, statementPayload] = await Promise.all([
      accountingService.buildReport(widenedQuery),
      accountingService.buildFinancialStatement(widenedQuery)
    ]);
    autoWidenedPeriod = true;
  }

  const [dashboard, wideReport, pendingRefunds, openDebts] = await Promise.all([
    accountingService.buildDashboard(),
    accountingService.buildReport({ ky_han: "khoang", tu_ngay: "2025-01-01", den_ngay: yearEnd }),
    accountingService.getRefundList({ tu_ngay: "2025-01-01", den_ngay: yearEnd, trang_thai: "ChoXuLy", page: 1, limit: 8 }),
    accountingService.getDebtList({ tu_ngay: "2025-01-01", den_ngay: yearEnd, page: 1, limit: 8 })
  ]);

  return res.render("accounting/dashboard", {
    title: "Tổng quan Kế toán & Báo cáo tài chính",
    payload: dashboard,
    wideSummary: wideReport?.summary || {},
    reportPayload,
    statementPayload,
    periodPresets: presets,
    autoWidenedPeriod,
    pendingRefundRows: pendingRefunds?.rows || [],
    openDebtRows: (openDebts?.rows || []).filter((r: any) => Number(r.conLai || 0) > 0).slice(0, 8),
    openDebtSummary: openDebts?.summary || {}
  });
}

export async function exportAccountingReport(req: Request, res: Response) {
  const presets = buildPeriodPresets();
  const format = String(req.query.format || "excel").toLowerCase();
  let reportPayload = await accountingService.buildReport(req.query);
  let statementPayload = await accountingService.buildFinancialStatement(req.query);

  const reportEmpty =
    !(reportPayload.dailySummary || []).length &&
    Number(reportPayload.summary?.totalRevenue || 0) === 0 &&
    Number(reportPayload.summary?.totalExpense || 0) === 0;

  if (!hasExplicitDateQuery(req.query) && reportEmpty) {
    const allPreset = presets[presets.length - 1];
    const widenedQuery = {
      ...req.query,
      ky_han: "khoang",
      tu_ngay: allPreset.tu_ngay,
      den_ngay: allPreset.den_ngay
    };
    [reportPayload, statementPayload] = await Promise.all([
      accountingService.buildReport(widenedQuery),
      accountingService.buildFinancialStatement(widenedQuery)
    ]);
  }

  if (format === "pdf" || format === "print") {
    return res.render("accounting/financial-report-print", {
      title: `Báo cáo tài chính · ${statementPayload.rangeLabel || ""}`,
      reportPayload,
      statementPayload,
      generatedBy: req.session.user?.displayName || req.session.user?.username || "Kế toán"
    });
  }

  if (format === "csv") {
    const fileSlug = `${statementPayload.filters?.tu_ngay || "ky"}_${statementPayload.filters?.den_ngay || "baocao"}`.replace(/[^a-zA-Z0-9_-]/g, "");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="Bao-cao-tai-chinh-${fileSlug}.csv"`);
    return res.send(financialStatementToCsv(statementPayload));
  }

  const wb = XLSX.utils.book_new();
  const stmtRows: Array<Array<string | number>> = [
    ["BÁO CÁO TÀI CHÍNH & THỐNG KÊ THU – CHI"],
    ["Mã báo cáo", String(statementPayload.reportCode || ""), "Trạng thái", String(statementPayload.statusLabel || "")],
    ["Mẫu báo cáo", String(statementPayload.reportTypeMeta?.label || "Tổng hợp"), "Phạm vi", String(statementPayload.hotelContext?.label || "Toàn bộ cơ sở")],
    ["Kỳ báo cáo", `${statementPayload.filters?.tu_ngay || ""} -> ${statementPayload.filters?.den_ngay || ""}`, "Thời điểm xuất", String(statementPayload.generatedAtLabel || "")],
    []
  ];

  for (const section of statementPayload.sections || []) {
    stmtRows.push([String(section.title || "").toUpperCase()]);
    stmtRows.push(["Mã chỉ tiêu", "Tên chỉ tiêu tài chính", "Số tiền (VNĐ)", "Hiển thị", "Ghi chú"]);
    for (const row of section.rows || []) {
      stmtRows.push([
        String(row.code || ""),
        String(row.label || ""),
        Number(row.value || 0),
        String(row.formatted || ""),
        String(row.note || "")
      ]);
    }
    stmtRows.push([]);
  }

  const wsSummary = XLSX.utils.aoa_to_sheet(stmtRows);
  wsSummary["!cols"] = [{ wch: 16 }, { wch: 38 }, { wch: 18 }, { wch: 20 }, { wch: 42 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, "Bao cao tai chinh");

  const dailyRows: Array<Array<string | number>> = [
    ["CHI TIẾT THU – CHI – LỢI NHUẬN THEO NGÀY"],
    ["Ngày", "Số đơn đặt", "Doanh thu ghi nhận (VNĐ)", "Đã thu thực tế (VNĐ)", "Còn phải thu (VNĐ)", "Số phiếu chi", "Chi phí (VNĐ)", "Lợi nhuận thực thu (VNĐ)"]
  ];
  for (const d of reportPayload.dailySummary || []) {
    dailyRows.push([
      String(d.dateLabel || d.date || ""),
      Number(d.revenueTransactionCount || 0),
      Number(d.revenue || 0),
      Number(d.paidRevenue || 0),
      Number(d.outstandingRevenue || 0),
      Number(d.expenseVoucherCount || 0),
      Number(d.expense || 0),
      Number(d.realizedProfit || 0)
    ]);
  }
  const wsDaily = XLSX.utils.aoa_to_sheet(dailyRows);
  wsDaily["!cols"] = [{ wch: 14 }, { wch: 12 }, { wch: 22 }, { wch: 20 }, { wch: 20 }, { wch: 14 }, { wch: 18 }, { wch: 22 }];
  XLSX.utils.book_append_sheet(wb, wsDaily, "Thu Chi theo ngay");

  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  const fileSlug = `${statementPayload.filters?.tu_ngay || "ky"}_${statementPayload.filters?.den_ngay || "baocao"}`.replace(/[^a-zA-Z0-9_-]/g, "");
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="Bao-cao-tai-chinh-${fileSlug}.xlsx"`);
  return res.send(buf);
}

export async function renderAccountingReports(req: Request, res: Response) {
  const qs = new URLSearchParams(req.query as Record<string, string>).toString();
  return res.redirect(qs ? `/accounting?${qs}#acc-report-section` : "/accounting#acc-report-section");
}

export async function renderFinancialReportsPage(req: Request, res: Response) {
  const qs = new URLSearchParams(req.query as Record<string, string>).toString();
  return res.redirect(qs ? `/accounting?${qs}#acc-report-section` : "/accounting#acc-report-section");
}

export async function renderRevenuePage(req: Request, res: Response) {
  const presets = buildPeriodPresets();
  let payload = await accountingService.getRevenueList(req.query);
  let autoWidenedPeriod = false;
  if (!hasExplicitDateQuery(req.query) && !payload.hasData) {
    const allPreset = presets[presets.length - 1];
    payload = await accountingService.getRevenueList({
      ...req.query,
      tu_ngay: allPreset.tu_ngay,
      den_ngay: allPreset.den_ngay
    });
    autoWidenedPeriod = true;
  }
  return res.render("accounting/revenue", {
    title: "Doanh thu & Công nợ",
    payload,
    periodPresets: presets,
    autoWidenedPeriod
  });
}

export async function renderExpensePage(req: Request, res: Response) {
  const presets = buildPeriodPresets();
  let payload = await accountingService.getExpenseList(req.query);
  let autoWidenedPeriod = false;
  if (!hasExplicitDateQuery(req.query) && !payload.hasData) {
    const allPreset = presets[presets.length - 1];
    payload = await accountingService.getExpenseList({
      ...req.query,
      tu_ngay: allPreset.tu_ngay,
      den_ngay: allPreset.den_ngay
    });
    autoWidenedPeriod = true;
  }
  return res.render("accounting/expenses", {
    title: "Quản lý phiếu chi",
    payload,
    periodPresets: presets,
    autoWidenedPeriod,
    notice: {
      success: req.query.success ? String(req.query.success) : "",
      error: req.query.error ? String(req.query.error) : ""
    }
  });
}

export async function renderExpenseDetailPage(req: Request, res: Response) {
  const payload = await accountingService.getExpenseDetail(req.params.id);
  return res.render("accounting/expense-detail", {
    title: "Chi tiết phiếu chi",
    payload,
    notice: {
      success: req.query.success ? String(req.query.success) : "",
      error: req.query.error ? String(req.query.error) : ""
    }
  });
}

export async function renderCashflowPage(_req: Request, res: Response) {
  return res.redirect("/accounting#acc-report-section");
}

export async function renderDebtPage(req: Request, res: Response) {
  const nextParams = new URLSearchParams();
  nextParams.set("trang_thai", "cong_no");
  if (req.query.search) nextParams.set("search", String(req.query.search));
  if (req.query.tu_ngay) nextParams.set("tu_ngay", String(req.query.tu_ngay));
  if (req.query.den_ngay) nextParams.set("den_ngay", String(req.query.den_ngay));
  if (req.query.hotel_id) nextParams.set("hotel_id", String(req.query.hotel_id));
  return res.redirect(`/accounting/revenue?${nextParams.toString()}`);
}

export async function renderRefundPage(req: Request, res: Response) {
  const presets = buildPeriodPresets();
  let payload = await accountingService.getRefundList(req.query);
  let autoWidenedPeriod = false;
  if (!hasExplicitDateQuery(req.query) && !(payload.rows || []).length) {
    const allPreset = presets[presets.length - 1];
    payload = await accountingService.getRefundList({
      ...req.query,
      tu_ngay: allPreset.tu_ngay,
      den_ngay: allPreset.den_ngay
    });
    autoWidenedPeriod = true;
  }
  return res.render("accounting/refunds", {
    title: "Xử lý hoàn tiền cọc",
    payload,
    periodPresets: presets,
    autoWidenedPeriod,
    notice: {
      success: req.query.success ? String(req.query.success) : "",
      error: req.query.error ? String(req.query.error) : ""
    }
  });
}

export async function renderRefundDetailPage(req: Request, res: Response) {
  const payload = await accountingService.getRefundDetail(req.params.id);
  return res.render("accounting/refund-detail", {
    title: "Chi tiết hoàn tiền cọc",
    payload,
    notice: {
      success: req.query.success ? String(req.query.success) : "",
      error: req.query.error ? String(req.query.error) : ""
    }
  });
}

export async function createExpenseAction(req: Request, res: Response) {
  await accountingService.createExpense(req.body);
  return res.redirect(`/accounting/expenses?success=${encodeURIComponent("Đã tạo phiếu chi mới thành công.")}`);
}

export async function updateExpenseAction(req: Request, res: Response) {
  const result = await accountingService.updateExpense({
    ...req.body,
    id: req.params.id
  });
  return res.redirect(`/accounting/expenses/${result.id}?success=${encodeURIComponent("Đã lưu cập nhật phiếu chi.")}`);
}

export async function updateExpenseStatusAction(req: Request, res: Response) {
  await accountingService.updateExpenseStatus({
    id: req.params.id,
    trang_thai: req.body.trang_thai
  });
  const query = req.body.return_to ? String(req.body.return_to) : "";
  return res.redirect(query.startsWith("/accounting/expenses") ? query : "/accounting/expenses");
}

export async function processRefundAction(req: Request, res: Response) {
  const returnTo = req.body.return_to || (req.body.refund_id ? `/accounting/refunds/${req.body.refund_id}` : "/accounting/refunds");
  try {
    const payload = await accountingService.processRefund({
      ...req.body,
      actor_username: req.session.user?.username || "ketoan"
    });
    const actionLabel = payload.action === "approve" ? "Đã xác nhận chuyển khoản hoàn tiền" : "Đã từ chối yêu cầu hoàn tiền";
    return res.redirect(appendNoticeToRefundReturn(returnTo, "success", `${actionLabel} ${payload.refundCode}.`));
  } catch (error: any) {
    return res.redirect(appendNoticeToRefundReturn(returnTo, "error", formatRefundActionError(error?.message)));
  }
}

export async function accountingDashboardApi(_req: Request, res: Response) {
  const payload = await accountingService.buildDashboard();
  return res.json({ ok: true, message: "Tai dashboard ke toan thanh cong.", data: payload });
}

export async function revenueApi(req: Request, res: Response) {
  const rawFormat = String(req.query.format || "").trim().toLowerCase();
  if (rawFormat === "csv" || rawFormat === "excel" || rawFormat === "xlsx" || rawFormat === "pdf" || rawFormat === "print") {
    const payload = await accountingService.getRevenueList({ ...req.query, page: 1, limit: 5000 });
    const format = resolveExportFormat(rawFormat, "csv");
    if (format === "csv") {
      const timestamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
      res.setHeader("Content-Disposition", `attachment; filename="doanhthu_${timestamp}.csv"`);
      res.type("text/csv").send(revenueToCsv(payload));
      return;
    }
    return sendTabularReport(res, {
      format,
      filenameBase: payload.filters?.trang_thai === "cong_no" ? "Bao-cao-cong-no-phai-thu" : "Bao-cao-doanh-thu-cong-no",
      sheetName: "Doanh thu Cong no",
      department: "Phòng Kế toán",
      title: payload.filters?.trang_thai === "cong_no" ? "BÁO CÁO CÔNG NỢ PHẢI THU" : "BÁO CÁO DOANH THU & CÔNG NỢ",
      subtitle: `Kỳ: ${payload.filters?.tu_ngay || ""} -> ${payload.filters?.den_ngay || ""} · Phạm vi: ${payload.hotelContext?.label || "Toàn bộ cơ sở"}`,
      generatedBy: req.session.user?.displayName || req.session.user?.username || "Kế toán",
      summaryItems: [
        { label: "Tổng doanh thu ghi nhận", value: `${Math.round(Number(payload.summary?.totalRevenue || 0)).toLocaleString("vi-VN")} đ` },
        { label: "Đã thu thực tế", value: `${Math.round(Number(payload.summary?.paidRevenue || 0)).toLocaleString("vi-VN")} đ` },
        { label: "Còn phải thu (Công nợ)", value: `${Math.round(Number(payload.summary?.outstandingRevenue || 0)).toLocaleString("vi-VN")} đ` },
        { label: "Số hóa đơn", value: Number(payload.totalRecords || 0) }
      ],
      headers: ["Mã đơn", "Ngày ghi nhận", "Khách hàng", "Liên hệ", "Cơ sở", "Phòng", "Hình thức thu", "Đã thu (VNĐ)", "Còn nợ (VNĐ)", "Tổng tiền (VNĐ)", "Trạng thái"],
      rows: (payload.rows || []).map((row: any) => [
        row.bookingCode || `GD-${row.id}`,
        row.ngayGiaoDichLabel,
        row.tenKh || "Khách lẻ",
        row.sdt || row.email || "—",
        row.hotelLabel,
        row.roomLabel,
        row.phuongThucThanhToanLabel,
        Number(row.paidAmount || 0),
        Number(row.outstandingAmount || 0),
        Number(row.tongTien || 0),
        row.statusMeta?.label || row.trangThai
      ])
    });
  }
  const payload = await accountingService.getRevenueList(req.query);
  return res.json({ ok: true, message: "Tai doanh thu thanh cong.", data: payload });
}

export async function expenseApi(req: Request, res: Response) {
  const rawFormat = String(req.query.format || "").trim().toLowerCase();
  if (rawFormat === "csv" || rawFormat === "excel" || rawFormat === "xlsx" || rawFormat === "pdf" || rawFormat === "print") {
    const payload = await accountingService.getExpenseList({ ...req.query, page: 1, limit: 5000 });
    const format = resolveExportFormat(rawFormat, "csv");
    if (format === "csv") {
      const timestamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
      res.setHeader("Content-Disposition", `attachment; filename="chiphi_${timestamp}.csv"`);
      res.type("text/csv").send(expenseToCsv(payload));
      return;
    }
    return sendTabularReport(res, {
      format,
      filenameBase: "Bao-cao-chi-phi-van-hanh",
      sheetName: "Phieu chi",
      department: "Phòng Kế toán",
      title: "BÁO CÁO QUẢN LÝ CHI PHÍ VẬN HÀNH",
      subtitle: `Kỳ: ${payload.filters?.tu_ngay || ""} -> ${payload.filters?.den_ngay || ""} · Phạm vi: ${payload.hotelContext?.label || "Toàn bộ cơ sở"}`,
      generatedBy: req.session.user?.displayName || req.session.user?.username || "Kế toán",
      summaryItems: [
        { label: "Tổng chi phí ghi nhận", value: `${Math.round(Number(payload.summary?.totalExpense || 0)).toLocaleString("vi-VN")} đ` },
        { label: "Tổng số phiếu chi", value: Number(payload.totalRecords || 0) }
      ],
      headers: ["Mã phiếu", "Ngày chi", "Khoản chi", "Nhóm", "Nhà cung cấp", "Số chứng từ", "Cơ sở", "Số tiền (VNĐ)", "Trạng thái"],
      rows: (payload.rows || []).map((row: any) => [
        `CP-${row.id}`,
        row.ngayChiLabel,
        row.tenChiPhi,
        row.categoryMeta?.label || "",
        row.vendorLabel || "—",
        row.invoiceLabel || "—",
        row.hotelLabel || "Toàn hệ thống",
        Number(row.soTien || 0),
        row.statusMeta?.label || row.trangThai
      ])
    });
  }
  const payload = await accountingService.getExpenseList(req.query);
  return res.json({ ok: true, message: "Tai chi phi thanh cong.", data: payload });
}

export async function cashflowApi(req: Request, res: Response) {
  const payload = await accountingService.getCashflowList(req.query);
  if (String(req.query.format || "") === "csv") {
    const timestamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
    res.setHeader("Content-Disposition", `attachment; filename="thuchi_${timestamp}.csv"`);
    res.type("text/csv").send(cashflowToCsv(payload));
    return;
  }
  return res.json({ ok: true, message: "Tai thu chi hop nhat thanh cong.", data: payload });
}

export async function debtApi(req: Request, res: Response) {
  const payload = await accountingService.getDebtList(req.query);
  if (String(req.query.format || "") === "csv") {
    const timestamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
    res.setHeader("Content-Disposition", `attachment; filename="congno_${timestamp}.csv"`);
    res.type("text/csv").send(debtToCsv(payload));
    return;
  }
  return res.json({ ok: true, message: "Tai cong no thanh cong.", data: payload });
}

export async function refundApi(req: Request, res: Response) {
  const rawFormat = String(req.query.format || "").trim().toLowerCase();
  if (rawFormat === "csv" || rawFormat === "excel" || rawFormat === "xlsx" || rawFormat === "pdf" || rawFormat === "print") {
    const payload = await accountingService.getRefundList({ ...req.query, page: 1, limit: 5000 });
    const format = resolveExportFormat(rawFormat, "csv");
    if (format === "csv") {
      const timestamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
      res.setHeader("Content-Disposition", `attachment; filename="hoantien_${timestamp}.csv"`);
      res.type("text/csv").send(refundToCsv(payload));
      return;
    }
    return sendTabularReport(res, {
      format,
      filenameBase: "Bao-cao-hoan-tien-coc",
      sheetName: "Hoan tien coc",
      department: "Phòng Kế toán",
      title: "BÁO CÁO THỰC HIỆN HOÀN TIỀN CỌC",
      subtitle: `Kỳ: ${payload.filters?.tu_ngay || ""} -> ${payload.filters?.den_ngay || ""}`,
      generatedBy: req.session.user?.displayName || req.session.user?.username || "Kế toán",
      summaryItems: [
        { label: "Chờ Kế toán chuyển khoản", value: payload.summary?.pendingAmountFormatted || "0 đ" },
        { label: "Đã chi hoàn", value: payload.summary?.paidAmountFormatted || "0 đ" },
        { label: "Đã từ chối", value: payload.summary?.rejectedAmountFormatted || "0 đ" }
      ],
      headers: ["Mã hoàn cọc", "Mã GD", "Khách hàng", "Ngân hàng", "Số tài khoản", "Chủ tài khoản", "Số tiền hoàn (VNĐ)", "Mã GD ngân hàng", "Trạng thái", "Ngày xử lý"],
      rows: (payload.rows || []).map((row: any) => [
        row.refundCode,
        row.maGiaoDich,
        row.customerName || "Khách đặt phòng",
        row.bankName || "—",
        row.bankAccountNo || "—",
        row.bankAccountName || "—",
        Number(row.amountRequested || 0),
        row.refundBankTxnId || "—",
        row.statusMeta?.label || row.status,
        row.processedAtLabel || row.createdAtLabel || "—"
      ])
    });
  }
  const payload = await accountingService.getRefundList(req.query);
  return res.json({ ok: true, message: "Tai danh sach hoan tien thanh cong.", data: payload });
}

export async function reportApi(req: Request, res: Response) {
  const payload = await accountingService.buildReport(req.query);
  if (String(req.query.format || req.query.dinh_dang || "") === "csv") {
    const type = String(payload.filters?.loai_baocao || "tonghop");
    const timestamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
    res.setHeader("Content-Disposition", `attachment; filename="baocao_${type}_${timestamp}.csv"`);
    res.type("text/csv").send(accountingReportToCsv(payload));
    return;
  }
  return res.json({ ok: true, message: "Tai thong ke tai chinh thanh cong.", data: payload });
}

export async function financialStatementApi(req: Request, res: Response) {
  const payload = await accountingService.buildFinancialStatement(req.query);
  if (String(req.query.format || req.query.dinh_dang || "") === "csv") {
    const timestamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
    res.setHeader("Content-Disposition", `attachment; filename="baocao_taichinh_${timestamp}.csv"`);
    res.type("text/csv").send(financialStatementToCsv(payload));
    return;
  }
  return res.json({ ok: true, message: "Lap bao cao tai chinh thanh cong.", data: payload });
}

export async function reportAiInsightsApi(req: Request, res: Response) {
  const payload = await accountingService.buildReportChartInsights(req.query);
  return res.json({ ok: true, message: "AI da phan tich bieu do tai chinh.", data: payload });
}

export async function createExpenseApi(req: Request, res: Response) {
  const payload = await accountingService.createExpense(req.body);
  return res.json({ ok: true, message: "Them chi phi thanh cong.", data: payload });
}

export async function updateExpenseStatusApi(req: Request, res: Response) {
  const payload = await accountingService.updateExpenseStatus({
    id: req.params.id || req.body.id,
    trang_thai: req.body.trang_thai
  });
  return res.json({ ok: true, message: "Cap nhat trang thai chi phi thanh cong.", data: payload });
}

export async function processRefundApi(req: Request, res: Response) {
  const payload = await accountingService.processRefund({
    ...req.body,
    actor_username: req.session.user?.username || "ketoan"
  });
  return res.json({ ok: true, message: "Xu ly hoan tien thanh cong.", data: payload });
}
