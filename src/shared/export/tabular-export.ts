import type { Response } from "express";
import * as XLSX from "xlsx";

export type ReportExportFormat = "excel" | "pdf" | "csv";

export interface TabularReportOptions {
  format: ReportExportFormat;
  filenameBase: string;
  sheetName?: string;
  department?: string;
  title: string;
  subtitle?: string;
  generatedBy?: string;
  summaryItems?: Array<{ label: string; value: string | number }>;
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeCsvCell(raw: unknown): string {
  return `"${String(raw ?? "").replace(/"/g, "\"\"")}"`;
}

export function resolveExportFormat(raw: unknown, fallback: ReportExportFormat = "csv"): ReportExportFormat {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "excel" || val === "xlsx" || val === "xls") return "excel";
  if (val === "pdf" || val === "print") return "pdf";
  if (val === "csv") return "csv";
  return fallback;
}

export function sendTabularReport(res: Response, opts: TabularReportOptions) {
  const nowStr = new Date().toLocaleString("vi-VN");
  const dateSlug = new Date().toISOString().slice(0, 10);
  const safeBase = opts.filenameBase.replace(/[^a-zA-Z0-9_-]/g, "-") || "Bao-cao";

  if (opts.format === "csv") {
    const lines: string[] = [
      [opts.title].map(escapeCsvCell).join(","),
      opts.subtitle ? [opts.subtitle].map(escapeCsvCell).join(",") : "",
      ...(opts.summaryItems || []).map((item) => [item.label, item.value].map(escapeCsvCell).join(",")),
      "",
      opts.headers.map(escapeCsvCell).join(","),
      ...opts.rows.map((r) => r.map((c) => escapeCsvCell(c ?? "")).join(","))
    ].filter((l, idx) => l !== "" || idx === 3);

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${safeBase}-${dateSlug}.csv"`);
    return res.send(`\uFEFF${lines.join("\n")}`);
  }

  if (opts.format === "excel") {
    const wb = XLSX.utils.book_new();
    const aoa: Array<Array<string | number>> = [
      [opts.title.toUpperCase()],
      [opts.subtitle || `Xuất lúc: ${nowStr}`],
      []
    ];
    if (opts.summaryItems && opts.summaryItems.length) {
      for (const item of opts.summaryItems) {
        aoa.push([item.label, item.value]);
      }
      aoa.push([]);
    }
    aoa.push(opts.headers);
    for (const r of opts.rows) {
      aoa.push(r.map((c) => (c === null || c === undefined ? "" : c)));
    }

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = opts.headers.map((h, colIdx) => {
      let maxLen = String(h || "").length;
      for (let i = 0; i < Math.min(opts.rows.length, 60); i += 1) {
        const cellLen = String(opts.rows[i]?.[colIdx] ?? "").length;
        if (cellLen > maxLen) maxLen = cellLen;
      }
      return { wch: Math.min(44, Math.max(12, maxLen + 4)) };
    });

    const cleanSheet = (opts.sheetName || "Bao cao").slice(0, 31);
    XLSX.utils.book_append_sheet(wb, ws, cleanSheet);
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${safeBase}-${dateSlug}.xlsx"`);
    return res.send(buffer);
  }

  // Printable A4 PDF report
  const summaryHtml = (opts.summaryItems || []).length
    ? `<div class="kpis">${(opts.summaryItems || [])
        .map((i) => `<div class="kpi"><span>${escapeHtml(i.label)}</span><strong>${escapeHtml(i.value)}</strong></div>`)
        .join("")}</div>`
    : "";

  const theadHtml = `<tr>${opts.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr>`;
  const tbodyHtml = opts.rows.length
    ? opts.rows
        .map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c ?? "")}</td>`).join("")}</tr>`)
        .join("")
    : `<tr><td colspan="${opts.headers.length}" style="text-align:center;padding:20px;color:#64748b">Không có dữ liệu trong kỳ đang lọc</td></tr>`;

  const html = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(opts.title)}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px 28px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #f1f5f9; line-height: 1.45; }
    .toolbar { max-width: 1080px; margin: 0 auto 14px; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
    .btn { display: inline-flex; align-items: center; gap: 6px; padding: 9px 16px; border-radius: 8px; border: 1px solid #cbd5e1; background: #ffffff; color: #0f172a; font-size: 13.5px; font-weight: 700; text-decoration: none; cursor: pointer; }
    .btn--primary { background: #0057d9; border-color: #0057d9; color: #ffffff; }
    .sheet { max-width: 1080px; margin: 0 auto; background: #ffffff; padding: 28px 32px; border-radius: 12px; box-shadow: 0 12px 32px rgba(15, 23, 42, 0.08); }
    .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 18px; }
    .head h1 { margin: 4px 0; font-size: 20px; font-weight: 900; }
    .meta { font-size: 12.5px; color: #475569; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-bottom: 18px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; background: #f8fafc; }
    .kpi span { display: block; font-size: 11.5px; font-weight: 700; color: #64748b; }
    .kpi strong { display: block; margin-top: 4px; font-size: 15.5px; font-weight: 900; color: #0f172a; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 7px 9px; text-align: left; vertical-align: top; }
    th { background: #f1f5f9; font-weight: 800; color: #0f172a; }
    .sign { margin-top: 28px; display: grid; grid-template-columns: 1fr 1fr; text-align: center; font-size: 13px; }
    .sign p { margin: 4px 0 52px; color: #64748b; font-size: 12px; }
    @media print {
      body { background: #ffffff; padding: 0; }
      .toolbar { display: none !important; }
      .sheet { box-shadow: none; padding: 0; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button class="btn" type="button" onclick="window.close(); if (!window.closed) history.back();">← Quay lại</button>
    <button class="btn btn--primary" type="button" onclick="window.print()">In báo cáo / Lưu thành PDF</button>
  </div>
  <div class="sheet">
    <div class="head">
      <div>
        <div class="meta">HỆ THỐNG KHÁCH SẠN &amp; NGHỈ DƯỠNG BENTO${opts.department ? ` · ${escapeHtml(opts.department.toUpperCase())}` : ""}</div>
        <h1>${escapeHtml(opts.title)}</h1>
        ${opts.subtitle ? `<div class="meta">${escapeHtml(opts.subtitle)}</div>` : ""}
      </div>
      <div class="meta" style="text-align:right">
        <div>Tổng số dòng: <strong>${opts.rows.length.toLocaleString("vi-VN")}</strong></div>
        <div>Lập lúc: ${escapeHtml(nowStr)}</div>
      </div>
    </div>
    ${summaryHtml}
    <table>
      <thead>${theadHtml}</thead>
      <tbody>${tbodyHtml}</tbody>
    </table>
    <div class="sign">
      <div>
        <strong>Người lập báo cáo</strong>
        <p>(Ký và ghi rõ họ tên)</p>
        <div><strong>${escapeHtml(opts.generatedBy || "")}</strong></div>
      </div>
      <div>
        <strong>Quản lý phê duyệt</strong>
        <p>(Ký, đóng dấu xác nhận)</p>
      </div>
    </div>
  </div>
</body>
</html>`;

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  return res.send(html);
}
