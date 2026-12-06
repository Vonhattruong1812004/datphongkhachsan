import fs from "node:fs/promises";
import path from "node:path";
import dotenv from "dotenv";
import nodemailer from "nodemailer";
import { query } from "../../config/database";
import { logger } from "../../config/logger";
import { formatDate, formatMoney } from "../utils/format";

export interface BookingEmailCreatedAccount {
  hoTen?: string;
  username?: string;
  password?: string;
}

export interface SendBookingConfirmationOptions {
  transactionId: number;
  paidDepositAmount: number;
  fallbackEmail?: string | null;
  fallbackCustomerName?: string | null;
  createdAccounts?: BookingEmailCreatedAccount[];
}

interface BookingMailHeaderRow {
  id: number;
  bookingCode: string | null;
  total: number;
  createdAt: string;
  customerId: number | null;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  customerCccd: string | null;
  promoId: number | null;
  promoCode: string | null;
  promoName: string | null;
}

interface BookingMailRoomRow {
  roomId: number;
  roomNumber: string;
  roomType: string;
  hotelName: string;
  hotelAddress: string | null;
  guests: number;
  checkinAt: string;
  checkoutAt: string;
  unitPrice: number;
  lineTotal: number;
  guestEmail: string | null;
  guestName: string | null;
  guestPhone: string | null;
  guestCccd: string | null;
}

interface BookingMailServiceRow {
  serviceName: string;
  roomNumber: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolvePublicBaseUrl(): string {
  const configured = String(process.env.APP_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") return "https://bento-booking.onrender.com";
  const port = Number(process.env.PORT || 3010);
  return `http://127.0.0.1:${port}`;
}

let cachedSmtpTransporter: ReturnType<typeof nodemailer.createTransport> | null = null;
let cachedSmtpKey = "";
const bookingConfirmationDispatches = new Map<number, Promise<{
  sent: boolean;
  simulated?: boolean;
  recipient: string;
  outboxFile?: string;
}>>();

function ensureEnvLoaded() {
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    dotenv.config();
  }
}

export function getConfiguredMailSender(): string {
  ensureEnvLoaded();
  const smtpUser = String(process.env.SMTP_USER || "").trim();
  if (smtpUser && String(process.env.SMTP_PASS || "").trim()) {
    return smtpUser;
  }
  if (String(process.env.GMAIL_SCRIPT_URL || "").trim()) {
    return "Gmail Apps Script Relay";
  }
  return "";
}

export function isMailDeliveryConfigured(): boolean {
  return Boolean(getConfiguredMailSender());
}

export function isSyntheticDemoEmail(email: string): boolean {
  const normalized = String(email || "").trim().toLowerCase();
  const domain = normalized.split("@")[1] || "";
  if (!domain) return true;
  if (["bento.test", "example.com", "example.org", "example.net", "localhost", "invalid"].includes(domain)) {
    return true;
  }
  return domain.endsWith(".test") || domain.endsWith(".invalid") || domain.endsWith(".local") || domain.endsWith(".example");
}

function createSmtpTransporter() {
  ensureEnvLoaded();
  const user = String(process.env.SMTP_USER || "").trim();
  const pass = String(process.env.SMTP_PASS || "").replace(/\s+/g, "").trim();
  if (!user || !pass) return null;

  const host = String(process.env.SMTP_HOST || "smtp.gmail.com").trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE
    ? ["1", "true", "yes", "on"].includes(process.env.SMTP_SECURE.trim().toLowerCase())
    : port === 465;

  const cacheKey = `${host}:${port}:${secure}:${user}:${pass}`;
  if (cachedSmtpTransporter && cachedSmtpKey === cacheKey) {
    return cachedSmtpTransporter;
  }

  cachedSmtpTransporter = nodemailer.createTransport({
    pool: true,
    maxConnections: 3,
    maxMessages: 50,
    host,
    port,
    secure,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    auth: { user, pass }
  });
  cachedSmtpKey = cacheKey;
  return cachedSmtpTransporter;
}

function isTestRuntime() {
  return process.env.NODE_ENV === "test"
    || Boolean(process.env.NODE_TEST_CONTEXT)
    || process.execArgv.some((arg) => arg === "--test" || arg.startsWith("--test="))
    || process.argv.some((arg) => arg === "--test" || arg.endsWith(".test.ts"));
}

function isValidEmailAddress(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

function pickBestRecipientEmail(candidates: Array<string | null | undefined>): string {
  const valid = candidates
    .map((item) => String(item || "").trim())
    .filter((item) => isValidEmailAddress(item));
  if (!valid.length) return "";
  const realEmail = valid.find((item) => !isSyntheticDemoEmail(item));
  return realEmail || valid[0];
}

async function trySendViaAppsScriptRelay(payload: {
  to: string;
  subject: string;
  text: string;
  html: string;
  senderName: string;
}): Promise<boolean> {
  ensureEnvLoaded();
  const scriptUrl = String(process.env.GMAIL_SCRIPT_URL || "").trim();
  if (!scriptUrl) return false;

  try {
    const scriptSecret = String(process.env.GMAIL_SCRIPT_SECRET || "bento-mail-2026").trim();
    const resp = await fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: scriptSecret,
        to: payload.to,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
        senderName: payload.senderName
      }),
      redirect: "follow",
      signal: AbortSignal.timeout(12000)
    });

    const contentType = String(resp.headers.get("content-type") || "").toLowerCase();
    const rawBody = (await resp.text()).trim();

    if (!resp.ok) {
      logger.warn({ status: resp.status, recipient: payload.to }, "HTTPS Apps Script relay returned non-OK HTTP status; falling back to SMTP");
      return false;
    }

    if (
      contentType.includes("text/html")
      || /^<!doctype html|^<html/i.test(rawBody)
      || /Exception:|Lỗi\s+Exception|Error:\s+Cannot|Service invoked too many times/i.test(rawBody)
    ) {
      logger.warn(
        { recipient: payload.to, contentType, snippet: rawBody.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180) },
        "HTTPS Apps Script relay returned HTML/exception page instead of JSON success; falling back to SMTP"
      );
      return false;
    }

    if (rawBody.startsWith("{")) {
      try {
        const parsed = JSON.parse(rawBody) as Record<string, unknown>;
        if (parsed.ok === false || parsed.success === false || parsed.sent === false || parsed.status === "error" || Boolean(parsed.error)) {
          logger.warn({ recipient: payload.to, relayResponse: parsed }, "HTTPS Apps Script relay reported error JSON; falling back to SMTP");
          return false;
        }
      } catch {
        logger.warn({ recipient: payload.to, snippet: rawBody.slice(0, 140) }, "HTTPS Apps Script relay returned malformed JSON; falling back to SMTP");
        return false;
      }
    }

    return true;
  } catch (error) {
    logger.warn({ err: error, recipient: payload.to }, "HTTPS Apps Script relay request failed; falling back to SMTP");
    return false;
  }
}

export async function sendBookingConfirmationEmail(options: SendBookingConfirmationOptions): Promise<{
  sent: boolean;
  simulated?: boolean;
  recipient: string;
  outboxFile?: string;
}> {
  if (isTestRuntime()) {
    return { sent: false, recipient: "" };
  }

  const transactionId = Number(options.transactionId || 0);
  if (!Number.isInteger(transactionId) || transactionId <= 0) {
    return { sent: false, recipient: "" };
  }

  const existingDispatch = bookingConfirmationDispatches.get(transactionId);
  if (existingDispatch) {
    return existingDispatch;
  }

  const dispatchPromise = (async () => {
    try {
      const [headerRes, roomsRes, servicesRes] = await Promise.all([
        query<BookingMailHeaderRow>(
          `
            SELECT
              gd.magiaodich AS id,
              gd.madatcho AS "bookingCode",
              COALESCE(gd.tongtien, 0)::numeric AS total,
              gd.ngaygiaodich AS "createdAt",
              gd.makhachhang AS "customerId",
              kh.tenkh AS "customerName",
              kh.email AS "customerEmail",
              kh.sdt AS "customerPhone",
              kh.cccd AS "customerCccd",
              gd.makhuyenmai AS "promoId",
              km.magiamgia AS "promoCode",
              km.tenchuongtrinh AS "promoName"
            FROM giaodich gd
            LEFT JOIN khachhang kh ON kh.makhachhang = gd.makhachhang
            LEFT JOIN khuyenmai km ON km.makhuyenmai = gd.makhuyenmai
            WHERE gd.magiaodich = $1
            LIMIT 1
          `,
          [transactionId]
        ),
        query<BookingMailRoomRow>(
          `
            SELECT
              ct.maphong AS "roomId",
              p.sophong AS "roomNumber",
              p.loaiphong AS "roomType",
              COALESCE(ks.tenkhachsan, 'Bento Booking Resort') AS "hotelName",
              ks.diachi AS "hotelAddress",
              COALESCE(ct.songuoi, 1)::int AS guests,
              ct.ngaynhandukien AS "checkinAt",
              ct.ngaytradukien AS "checkoutAt",
              COALESCE(ct.dongia, 0)::numeric AS "unitPrice",
              COALESCE(ct.thanhtien, 0)::numeric AS "lineTotal",
              ct.email AS "guestEmail",
              ct.tenkhach AS "guestName",
              ct.sdt AS "guestPhone",
              ct.cccd AS "guestCccd"
            FROM chitietgiaodich ct
            INNER JOIN phong p ON p.maphong = ct.maphong
            LEFT JOIN khachsan ks ON ks.makhachsan = p.makhachsan
            WHERE ct.magiaodich = $1
            ORDER BY ct.mactgd ASC
          `,
          [transactionId]
        ),
        query<BookingMailServiceRow>(
          `
            SELECT
              dv.tendichvu AS "serviceName",
              p.sophong AS "roomNumber",
              COALESCE(ctdv.soluong, 1)::int AS quantity,
              COALESCE(NULLIF(ctdv.giaban, 0), dv.giadichvu, 0)::numeric AS "unitPrice",
              COALESCE(ctdv.thanhtien, ctdv.soluong * COALESCE(NULLIF(ctdv.giaban, 0), dv.giadichvu, 0), 0)::numeric AS "lineTotal"
            FROM chitietdichvu ctdv
            INNER JOIN dichvu dv ON dv.madichvu = ctdv.madichvu
            LEFT JOIN phong p ON p.maphong = ctdv.maphong
            WHERE ctdv.magiaodich = $1
            ORDER BY ctdv.mactdv ASC
          `,
          [transactionId]
        )
      ]);

      const header = headerRes.rows[0];
      if (!header) {
        bookingConfirmationDispatches.delete(transactionId);
        return { sent: false, recipient: "" };
      }

      const rooms = roomsRes.rows;
      const services = servicesRes.rows;
      const firstRoom = rooms[0];

      const recipient = pickBestRecipientEmail([
        options.fallbackEmail,
        firstRoom?.guestEmail,
        header.customerEmail
      ]);

      if (!recipient) {
        bookingConfirmationDispatches.delete(transactionId);
        logger.info({ transactionId }, "Skipping booking confirmation email: no valid customer email");
        return { sent: false, recipient: "" };
      }

      const bookingCode = header.bookingCode || `GD-${header.id}`;
      const customerName = firstRoom?.guestName || options.fallbackCustomerName || header.customerName || "Quý khách";
      const customerPhone = firstRoom?.guestPhone || header.customerPhone || "—";
      const customerCccd = firstRoom?.guestCccd || header.customerCccd || "—";
      const roomSubtotal = rooms.reduce((sum, r) => sum + Math.round(Number(r.lineTotal || 0)), 0);
      const serviceSubtotal = services.reduce((sum, s) => sum + Math.round(Number(s.lineTotal || 0)), 0);
      const grossAmount = roomSubtotal + serviceSubtotal;
      const totalAmount = Math.max(0, Math.round(Number(header.total || 0)));
      const discountAmount = Math.max(0, grossAmount - totalAmount);
      const paidDeposit = Math.min(totalAmount, Math.max(0, Math.round(Number(options.paidDepositAmount || 0))));
      const remainingAmount = Math.max(0, totalAmount - paidDeposit);
      const promoLabel = header.promoName
        ? `${header.promoCode ? `${header.promoCode} · ` : ""}${header.promoName}`
        : "Khuyến mãi áp dụng";
      const baseUrl = resolvePublicBaseUrl();
      const invoiceUrl = `${baseUrl}/booking/invoice/${header.id}`;
      const bookingsUrl = `${baseUrl}/customer/bookings`;
      const checkinLabel = firstRoom?.checkinAt ? formatDate(firstRoom.checkinAt, "DD/MM/YYYY") : "—";
      const checkoutLabel = firstRoom?.checkoutAt ? formatDate(firstRoom.checkoutAt, "DD/MM/YYYY") : "—";
      const hotelLabel = Array.from(new Set(rooms.map((r) => r.hotelName).filter(Boolean))).join(", ") || "Bento Booking";
      const accounts = (options.createdAccounts || []).filter((acc) => acc?.username && acc?.password);

      const roomRowsHtml = rooms.map((room) => `
        <tr>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0">
            <strong>Phòng ${escapeHtml(room.roomNumber)}</strong> (${escapeHtml(room.roomType)})<br/>
            <span style="color:#64748b;font-size:12px">${escapeHtml(room.hotelName)} · ${room.guests} khách</span>
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:center">${formatDate(room.checkinAt, "DD/MM/YYYY")} → ${formatDate(room.checkoutAt, "DD/MM/YYYY")}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700">${escapeHtml(formatMoney(Number(room.lineTotal || 0)))}</td>
        </tr>
      `).join("");

      const serviceRowsHtml = services.length
        ? `
          <h3 style="margin:22px 0 8px;font-size:15px;color:#0f172a">Dịch vụ bổ sung đi kèm</h3>
          <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:13.5px;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden">
            <thead>
              <tr style="background:#f8fafc;color:#475569">
                <th align="left" style="padding:9px 12px;border-bottom:1px solid #e2e8f0">Dịch vụ</th>
                <th align="center" style="padding:9px 12px;border-bottom:1px solid #e2e8f0">SL</th>
                <th align="right" style="padding:9px 12px;border-bottom:1px solid #e2e8f0">Thành tiền</th>
              </tr>
            </thead>
            <tbody>
              ${services.map((svc) => `
                <tr>
                  <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0">${escapeHtml(svc.serviceName)}${svc.roomNumber ? ` (Phòng ${escapeHtml(svc.roomNumber)})` : ""}</td>
                  <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;text-align:center">${svc.quantity}</td>
                  <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700">${escapeHtml(formatMoney(Number(svc.lineTotal || 0)))}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        `
        : "";

      const accountBoxHtml = accounts.length
        ? `
          <div style="margin-top:20px;padding:14px 16px;border-radius:10px;background:#eff6ff;border:1px solid #bfdbfe">
            <div style="font-weight:700;color:#1e40af;margin-bottom:6px">Tài khoản tra cứu đơn đặt phòng của bạn đã được kích hoạt:</div>
            ${accounts.map((acc) => `
              <div style="font-size:13.5px;color:#1e293b">
                • Tên đăng nhập: <strong>${escapeHtml(acc.username)}</strong> — Mật khẩu: <code style="background:#ffffff;padding:2px 6px;border-radius:4px;border:1px solid #cbd5e1">${escapeHtml(acc.password)}</code>
              </div>
            `).join("")}
          </div>
        `
        : "";

      const subject = `[Bento Booking] Xác nhận đặt phòng & thanh toán cọc thành công — Mã ${bookingCode}`;
      const html = `
        <!DOCTYPE html>
        <html lang="vi">
        <body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a">
          <div style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #dbe4f0">
            <div style="padding:22px 26px;background:linear-gradient(135deg,#0284c7,#0f172a);color:#ffffff">
              <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9">Bento Booking · Xác nhận đặt phòng</div>
              <h1 style="margin:6px 0 0;font-size:22px">Đã nhận tiền cọc &amp; giữ phòng thành công!</h1>
            </div>
            <div style="padding:24px 26px">
              <p style="margin:0 0 16px;font-size:14.5px;line-height:1.6">
                Xin chào <strong>${escapeHtml(customerName)}</strong>,<br/>
                Hệ thống <strong>Bento Booking</strong> xác nhận đã nhận đủ khoản tiền đặt cọc qua VietQR/SePay cho đơn đặt phòng của bạn. Dưới đây là thông tin chi tiết phiếu xác nhận đặt phòng:
              </p>

              <div style="padding:14px 16px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;font-size:13.5px;line-height:1.75">
                <div><strong>Mã đặt phòng:</strong> <span style="color:#0284c7;font-weight:800">${escapeHtml(bookingCode)}</span> (Mã GD #${header.id})</div>
                <div><strong>Người nhận phòng:</strong> ${escapeHtml(customerName)} · SĐT: ${escapeHtml(customerPhone)} · CCCD: ${escapeHtml(customerCccd)}</div>
                <div><strong>Email nhận phiếu:</strong> ${escapeHtml(recipient)}</div>
                <div><strong>Cơ sở lưu trú:</strong> ${escapeHtml(hotelLabel)}${firstRoom?.hotelAddress ? ` — ${escapeHtml(firstRoom.hotelAddress)}` : ""}</div>
                <div><strong>Thời gian lưu trú:</strong> Nhận phòng <strong>${escapeHtml(checkinLabel)}</strong> · Trả phòng <strong>${escapeHtml(checkoutLabel)}</strong></div>
              </div>

              <h3 style="margin:22px 0 8px;font-size:15px;color:#0f172a">Danh sách phòng đã giữ chỗ (${rooms.length} phòng)</h3>
              <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:13.5px;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden">
                <thead>
                  <tr style="background:#f8fafc;color:#475569">
                    <th align="left" style="padding:9px 12px;border-bottom:1px solid #e2e8f0">Phòng</th>
                    <th align="center" style="padding:9px 12px;border-bottom:1px solid #e2e8f0">Ngày lưu trú</th>
                    <th align="right" style="padding:9px 12px;border-bottom:1px solid #e2e8f0">Tiền phòng</th>
                  </tr>
                </thead>
                <tbody>
                  ${roomRowsHtml}
                </tbody>
              </table>

              ${serviceRowsHtml}

              <div style="margin-top:20px;padding:14px 16px;border-radius:10px;background:#ecfdf5;border:1px solid #a7f3d0">
                <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:13.5px;color:#0f172a">
                  <tr>
                    <td style="padding:4px 0;color:#334155">Tiền phòng (${rooms.length} phòng):</td>
                    <td align="right" style="padding:4px 0;font-weight:700">${escapeHtml(formatMoney(roomSubtotal))}</td>
                  </tr>
                  ${serviceSubtotal > 0 ? `
                    <tr>
                      <td style="padding:4px 0;color:#334155">Dịch vụ bổ sung đi kèm:</td>
                      <td align="right" style="padding:4px 0;font-weight:700">${escapeHtml(formatMoney(serviceSubtotal))}</td>
                    </tr>
                  ` : ""}
                  ${discountAmount > 0 ? `
                    <tr>
                      <td style="padding:4px 0;color:#047857">Ưu đãi giảm giá (${escapeHtml(promoLabel)}):</td>
                      <td align="right" style="padding:4px 0;color:#047857;font-weight:700">- ${escapeHtml(formatMoney(discountAmount))}</td>
                    </tr>
                  ` : ""}
                  <tr>
                    <td style="padding:7px 0 4px;border-top:1px solid #a7f3d0;font-weight:800;font-size:14.5px">Tổng giá trị đơn đặt phòng:</td>
                    <td align="right" style="padding:7px 0 4px;border-top:1px solid #a7f3d0;font-weight:800;font-size:14.5px">${escapeHtml(formatMoney(totalAmount))}</td>
                  </tr>
                  <tr>
                    <td style="padding:4px 0;color:#047857;font-weight:700">Tiền cọc đã thanh toán (VietQR/SePay):</td>
                    <td align="right" style="padding:4px 0;color:#047857;font-weight:800">- ${escapeHtml(formatMoney(paidDeposit))}</td>
                  </tr>
                  <tr>
                    <td style="padding:8px 0 2px;border-top:1px dashed #6ee7b7;font-weight:800;color:#0f172a">Còn lại thanh toán khi trả phòng (Check-out):</td>
                    <td align="right" style="padding:8px 0 2px;border-top:1px dashed #6ee7b7;font-weight:900;font-size:15px;color:#0f172a">${escapeHtml(formatMoney(remainingAmount))}</td>
                  </tr>
                </table>
              </div>

              ${accountBoxHtml}

              <div style="margin-top:22px">
                <a href="${escapeHtml(invoiceUrl)}" style="display:inline-block;margin:0 10px 8px 0;padding:11px 18px;border-radius:8px;background:#0284c7;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px">Xem hóa đơn &amp; Phiếu nhận phòng</a>
                <a href="${escapeHtml(bookingsUrl)}" style="display:inline-block;margin:0 0 8px 0;padding:11px 18px;border-radius:8px;background:#e2e8f0;color:#0f172a;text-decoration:none;font-weight:700;font-size:14px">Quản lý đặt phòng</a>
              </div>

              <p style="margin:14px 0 0;font-size:12.5px;color:#64748b;line-height:1.6">
                Khi đến nhận phòng (Check-in), Quý khách vui lòng xuất trình mã đặt phòng <strong>${escapeHtml(bookingCode)}</strong> kèm CCCD/Hộ chiếu bản gốc tại quầy Lễ tân. Mọi thắc mắc vui lòng liên hệ hotline 1900 1234 567.
              </p>
            </div>
          </div>
        </body>
        </html>
      `;

      const text = [
        `BENTO BOOKING - XAC NHAN DAT PHONG & THANH TOAN COC`,
        `Ma Booking: ${bookingCode} (GD #${header.id})`,
        `Khach hang: ${customerName} | SDT: ${customerPhone} | CCCD: ${customerCccd} | Email: ${recipient}`,
        `Co so luu tru: ${hotelLabel}`,
        `Luu tru: ${checkinLabel} -> ${checkoutLabel}`,
        `Tien phong: ${formatMoney(roomSubtotal)}${serviceSubtotal > 0 ? ` | Dich vu: ${formatMoney(serviceSubtotal)}` : ""}${discountAmount > 0 ? ` | Giam gia: -${formatMoney(discountAmount)}` : ""}`,
        `Tong hoa don: ${formatMoney(totalAmount)} | Da coc: ${formatMoney(paidDeposit)} | Con lai khi tra phong: ${formatMoney(remainingAmount)}`,
        ...(accounts.map((acc) => `Tai khoan tra cuu: ${acc.username} / Mat khau: ${acc.password}`)),
        `Xem hoa don: ${invoiceUrl}`
      ].join("\n");

      const outboxDir = path.resolve(process.cwd(), "storage/mail-outbox");
      await fs.mkdir(outboxDir, { recursive: true });
      const outboxFile = path.join(outboxDir, `booking-${header.id}-${Date.now()}.html`);
      await fs.writeFile(outboxFile, html, "utf8");

      if (isSyntheticDemoEmail(recipient)) {
        logger.info({ transactionId, bookingCode, recipient, outboxFile }, "Saved booking confirmation preview to mail-outbox for synthetic demo email");
        return { sent: true, simulated: true, recipient, outboxFile };
      }

      if (await trySendViaAppsScriptRelay({ to: recipient, subject, text, html, senderName: "Bento Booking" })) {
        logger.info({ transactionId, bookingCode, recipient }, "Sent booking confirmation email via HTTPS Apps Script relay");
        return { sent: true, recipient, outboxFile };
      }

      const transporter = createSmtpTransporter();
      if (!transporter) {
        bookingConfirmationDispatches.delete(transactionId);
        logger.warn(
          { transactionId, recipient, outboxFile },
          "SMTP_USER / SMTP_PASS chua cau hinh trong .env — da luu ban xem truoc email tai storage/mail-outbox"
        );
        return { sent: false, recipient, outboxFile };
      }

      const fromAddress = String(process.env.SMTP_FROM || `"Bento Booking" <${process.env.SMTP_USER}>`).trim();
      await transporter.sendMail({
        from: fromAddress,
        to: recipient,
        subject,
        text,
        html
      });

      logger.info({ transactionId, bookingCode, recipient }, "Sent booking confirmation email via SMTP");
      return { sent: true, recipient, outboxFile };
    } catch (error) {
      bookingConfirmationDispatches.delete(transactionId);
      logger.error({ err: error, transactionId }, "Failed to send booking confirmation email");
      return { sent: false, recipient: "" };
    }
  })();

  bookingConfirmationDispatches.set(transactionId, dispatchPromise);
  return dispatchPromise;
}

export interface SendSystemEmailOptions {
  to: string;
  subject: string;
  text: string;
  html: string;
  outboxPrefix?: string;
  senderName?: string;
}

export interface SendSystemEmailResult {
  sent: boolean;
  simulated?: boolean;
  recipient: string;
  outboxFile?: string;
  error?: string;
}

export async function sendSystemEmail(options: SendSystemEmailOptions): Promise<SendSystemEmailResult> {
  const recipient = String(options.to || "").trim();
  if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    return { sent: false, recipient, error: "Địa chỉ email người nhận không hợp lệ." };
  }

  if (isTestRuntime()) {
    return { sent: true, simulated: true, recipient };
  }

  try {
    const outboxDir = path.resolve(process.cwd(), "storage/mail-outbox");
    await fs.mkdir(outboxDir, { recursive: true });
    const safePrefix = String(options.outboxPrefix || "system-mail").replace(/[^a-zA-Z0-9_-]/g, "_");
    const outboxFile = path.join(outboxDir, `${safePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.html`);
    await fs.writeFile(outboxFile, options.html, "utf8");

    if (isSyntheticDemoEmail(recipient)) {
      logger.info({ recipient, outboxFile }, "Skipped external SMTP for synthetic demo email domain; saved to mail-outbox");
      return { sent: true, simulated: true, recipient, outboxFile };
    }

    const senderName = String(options.senderName || "Bento Booking CSKH").trim();
    if (await trySendViaAppsScriptRelay({
      to: recipient,
      subject: options.subject,
      text: options.text,
      html: options.html,
      senderName
    })) {
      logger.info({ recipient, subject: options.subject }, "Sent system email via HTTPS Apps Script relay");
      return { sent: true, recipient, outboxFile };
    }

    const transporter = createSmtpTransporter();
    if (!transporter) {
      logger.warn({ recipient, outboxFile }, "SMTP credentials not configured — saved email preview to storage/mail-outbox");
      return {
        sent: false,
        recipient,
        outboxFile,
        error: "Chưa cấu hình tài khoản Gmail gửi đi (SMTP_USER / SMTP_PASS)."
      };
    }

    const fromAddress = String(process.env.SMTP_FROM || `"${senderName}" <${process.env.SMTP_USER}>`).trim();
    await transporter.sendMail({
      from: fromAddress,
      to: recipient,
      subject: options.subject,
      text: options.text,
      html: options.html
    });

    logger.info({ recipient, subject: options.subject }, "Sent system email via Gmail SMTP");
    return { sent: true, recipient, outboxFile };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : "Không thể kết nối máy chủ gửi mail.";
    logger.error({ err: error, recipient }, "Failed to send system email");
    return { sent: false, recipient, error: errMsg };
  }
}

export async function sendCskhBroadcastEmail(options: {
  to: string;
  customerName?: string | null;
  title: string;
  message: string;
  bookingCode?: string | null;
  hotelName?: string | null;
}): Promise<SendSystemEmailResult> {
  const customerName = String(options.customerName || "").trim() || "Quý khách";
  const baseUrl = resolvePublicBaseUrl();
  const bookingsUrl = `${baseUrl}/customer/bookings`;
  const searchUrl = `${baseUrl}/booking/search`;
  const subject = `[Bento Booking] ${options.title}`;

  const formattedParagraphs = escapeHtml(options.message)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p style="margin:0 0 12px;font-size:14.5px;line-height:1.7;color:#1e293b">${line}</p>`)
    .join("");

  const metaBoxHtml = (options.bookingCode && options.bookingCode !== "-") || (options.hotelName && options.hotelName !== "Đối tác lưu trú")
    ? `
      <div style="margin:16px 0;padding:12px 16px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;font-size:13.5px;line-height:1.65;color:#334155">
        ${options.bookingCode && options.bookingCode !== "-" ? `<div><strong>Mã đặt phòng:</strong> <span style="color:#0284c7;font-weight:800">${escapeHtml(options.bookingCode)}</span></div>` : ""}
        ${options.hotelName && options.hotelName !== "Đối tác lưu trú" ? `<div><strong>Cơ sở lưu trú:</strong> ${escapeHtml(options.hotelName)}</div>` : ""}
      </div>
    `
    : "";

  const html = `
    <!DOCTYPE html>
    <html lang="vi">
    <body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a">
      <div style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #dbe4f0">
        <div style="padding:20px 26px;background:linear-gradient(135deg,#0284c7,#0f172a);color:#ffffff">
          <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9">Bento Booking · Chăm sóc khách hàng</div>
          <h1 style="margin:6px 0 0;font-size:20px;line-height:1.35">${escapeHtml(options.title)}</h1>
        </div>
        <div style="padding:24px 26px">
          <p style="margin:0 0 14px;font-size:14.5px;color:#0f172a">
            Kính gửi <strong>${escapeHtml(customerName)}</strong>,
          </p>
          ${formattedParagraphs}
          ${metaBoxHtml}
          <div style="margin-top:22px;display:flex;gap:12px;flex-wrap:wrap">
            <a href="${escapeHtml(bookingsUrl)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#0284c7;color:#ffffff;text-decoration:none;font-weight:700;font-size:13.5px">Xem đơn đặt phòng của tôi</a>
            <a href="${escapeHtml(searchUrl)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#e2e8f0;color:#0f172a;text-decoration:none;font-weight:700;font-size:13.5px">Khám phá phòng &amp; Ưu đãi</a>
          </div>
          <p style="margin:20px 0 0;padding-top:14px;border-top:1px solid #e2e8f0;font-size:12.5px;color:#64748b;line-height:1.6">
            Thư này được gửi từ bộ phận Chăm sóc khách hàng <strong>Bento Booking</strong>. Nếu cần hỗ trợ thêm, Quý khách có thể phản hồi trực tiếp lại email này hoặc gọi hotline 1900 1234 567.
          </p>
        </div>
      </div>
    </body>
    </html>
  `;

  const text = [
    `BENTO BOOKING - CHAM SOC KHACH HANG`,
    options.title,
    `Kinh gui ${customerName},`,
    "",
    options.message,
    options.bookingCode && options.bookingCode !== "-" ? `Ma dat phong: ${options.bookingCode}` : "",
    `Quan ly dat phong: ${bookingsUrl}`
  ].filter(Boolean).join("\n");

  return sendSystemEmail({
    to: options.to,
    subject,
    text,
    html,
    outboxPrefix: "cskh-broadcast",
    senderName: "Bento Booking CSKH"
  });
}

export async function sendCskhReplyEmail(options: {
  to: string;
  customerName?: string | null;
  feedbackId: number;
  isAdvisory: boolean;
  customerMessage?: string | null;
  staffReply: string;
  staffName?: string | null;
  statusLabel?: string | null;
}): Promise<SendSystemEmailResult> {
  const customerName = String(options.customerName || "").trim() || "Quý khách";
  const staffName = String(options.staffName || "").trim() || "Bộ phận Chăm sóc khách hàng";
  const baseUrl = resolvePublicBaseUrl();
  const feedbackUrl = `${baseUrl}${options.isAdvisory ? "/feedback/advisory/new" : "/feedback/new"}`;
  const kindLabel = options.isAdvisory ? "yêu cầu tư vấn" : "ý kiến phản hồi";
  const subject = `[Bento Booking CSKH] Phản hồi ${kindLabel} #${options.feedbackId}`;

  const html = `
    <!DOCTYPE html>
    <html lang="vi">
    <body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a">
      <div style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #dbe4f0">
        <div style="padding:20px 26px;background:linear-gradient(135deg,#0284c7,#0f172a);color:#ffffff">
          <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9">Bento Booking · Hỗ trợ khách hàng</div>
          <h1 style="margin:6px 0 0;font-size:20px">Phản hồi cho ${escapeHtml(kindLabel)} #${options.feedbackId}</h1>
        </div>
        <div style="padding:24px 26px">
          <p style="margin:0 0 14px;font-size:14.5px;line-height:1.6">
            Xin chào <strong>${escapeHtml(customerName)}</strong>,<br/>
            <strong>${escapeHtml(staffName)}</strong> từ Bento Booking vừa gửi nội dung giải đáp cho ${escapeHtml(kindLabel)} của bạn:
          </p>

          <div style="padding:14px 16px;border-radius:10px;background:#ecfdf5;border:1px solid #a7f3d0;font-size:14.5px;line-height:1.7;color:#064e3b;white-space:pre-line">${escapeHtml(options.staffReply)}</div>

          ${options.customerMessage ? `
            <div style="margin-top:16px;padding:12px 16px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;font-size:13px;line-height:1.6;color:#475569">
              <div style="font-weight:700;color:#334155;margin-bottom:4px">Nội dung bạn đã gửi trước đó:</div>
              <div style="white-space:pre-line">${escapeHtml(options.customerMessage)}</div>
            </div>
          ` : ""}

          <div style="margin-top:20px">
            <a href="${escapeHtml(feedbackUrl)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#0284c7;color:#ffffff;text-decoration:none;font-weight:700;font-size:13.5px">Xem lịch sử trao đổi trên Bento Booking</a>
          </div>
        </div>
      </div>
    </body>
    </html>
  `;

  const text = [
    `BENTO BOOKING CSKH - PHAN HOI #${options.feedbackId}`,
    `Xin chao ${customerName},`,
    `${staffName} vua phan hoi:`,
    options.staffReply,
    "",
    `Xem chi tiet: ${feedbackUrl}`
  ].join("\n");

  return sendSystemEmail({
    to: options.to,
    subject,
    text,
    html,
    outboxPrefix: `cskh-reply-${options.feedbackId}`,
    senderName: "Bento Booking CSKH"
  });
}
