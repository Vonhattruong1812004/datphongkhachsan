import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { query, withTransaction } from "../../../config/database";
import { realtimeHub } from "../../realtime/services/realtime.service";
import { HttpError } from "../../../shared/http/http-error";
import { formatDate, formatMoney, nightsBetween } from "../../../shared/utils/format";
import { expireOutdatedPromotions } from "../../../shared/promotions/promotion-maintenance";
import {
  SEPAY_HOLD_MINUTES,
  appendNote,
  buildSepayDepositAppliedNote,
  buildSepayCheckoutContent,
  buildSepayMetadata,
  buildSepayPaidNote,
  buildSepayTransferPayload,
  getSepayAppliedAmount,
  parseSepayMetadata,
  replaceSepayMetadata
} from "../../payment/sepay";
import { directBookingHoldStore, type DirectBookingHold, type DirectBookingHoldInput } from "../../payment/direct-booking-hold-store";
import { customerBookingHoldStore } from "../../payment/customer-booking-hold-store";
import { sepayHoldRepository } from "../../payment/sepay-hold-repository";
import { sendBookingConfirmationEmail } from "../../../shared/mail/booking-mailer";

type PaymentMethod = "TienMat" | "The" | "ChuyenKhoan" | "ViDienTu";
const inFlightCheckoutFinalizations = new Map<string, Promise<unknown>>();
const inFlightDirectHoldFinalizations = new Map<number, Promise<{
  transactionId: number;
  bookingCode?: string;
  createdAccounts?: DirectBookingHold["createdAccounts"];
  total?: number;
  depositAmount?: number;
  totalFormatted?: string;
  depositAmountFormatted?: string;
  message: string;
}>>();
type RoomCondition = "Tot" | "CanVeSinh" | "HuHaiNhe" | "HuHaiNang" | "DangBaoTri";
type CancelScope = "all" | "partial";
type CancelRefundPolicy = {
  key: string;
  label: string;
  rate: number;
  ratePercent: number;
  hoursBeforeCheckIn: number | null;
  daysBeforeCheckIn: number | null;
  noRefund: boolean;
  note: string;
};
type CancelRefundQuote = {
  policy: CancelRefundPolicy;
  paidDeposit: number;
  alreadyRequested: number;
  availableDeposit: number;
  refundableBase: number;
  retainedDeposit: number;
  refundAmount: number;
};

const AI_SERVICE_NOTE_MARKER = "[AI_PRESELECT]";
const TRANSFER_BANK_CODE = "ICB";
const TRANSFER_BANK_NAME = "VietinBank";
const TRANSFER_ACCOUNT_NO = "108875396650";
const TRANSFER_ACCOUNT_NAME = "VO NHAT TRUONG";
const DIRECT_BOOKING_DEFAULT_CUSTOMER_PASSWORD = "123456";
const CANCEL_POLICY_TIERS = [
  { minHours: 168, key: "REFUND_100_7D", label: "Hoàn 100%", rate: 1, note: "Hủy trước ngày nhận phòng từ 7 ngày trở lên." },
  { minHours: 72, key: "REFUND_70_3D", label: "Hoàn 70%", rate: 0.7, note: "Hủy trước ngày nhận phòng từ 3 đến dưới 7 ngày." },
  { minHours: 24, key: "REFUND_50_24H", label: "Hoàn 50%", rate: 0.5, note: "Hủy trước ngày nhận phòng từ 24 giờ đến dưới 3 ngày." },
  { minHours: 0, key: "NO_REFUND_24H", label: "Không hoàn cọc", rate: 0, note: "Hủy trong vòng 24 giờ trước giờ nhận phòng hoặc đã qua giờ nhận phòng." }
];
const CANCEL_GRACE_MINUTES = 30;

interface TransactionLookupRow {
  maGiaoDich: number;
  maKhachHang: number | null;
  maKhuyenMai: number | null;
  maDatCho: string | null;
  trangThai: string;
  tongTien: number;
  phuongThucThanhToan: string;
  ngayGiaoDich: string;
  ghiChu: string | null;
  roomCount: number;
  roomSummary: string;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  cccd: string | null;
}

interface RoomStayRow {
  maCtgd: number;
  maPhong: number;
  soNguoi: number;
  maKhachSan: number;
  soPhong: string;
  loaiPhong: string;
  soKhachToiDa: number;
  donGia: number;
  trangThai: string;
  tinhTrangPhong: string;
  ngayNhanDuKien: string | null;
  ngayTraDuKien: string | null;
  ngayCheckIn: string | null;
  ngayCheckOut: string | null;
  thanhTien: number;
  tienPhuThu: number;
  tienBoiThuong: number;
  tenKhach: string | null;
  cccd: string | null;
  sdt: string | null;
  email: string | null;
  hotelName: string;
  hotelCity: string;
}

interface ServiceRow {
  maCtDv: number;
  maDichVu: number;
  maPhong: number | null;
  tenDichVu: string;
  soLuong: number;
  giaBan: number;
  thanhTien: number;
  trangThaiDichVu: string;
  ghiChu: string | null;
}

interface AnnotatedServiceRow extends ServiceRow {
  cleanNote: string;
  source: "ai_preselect" | "manual";
  sourceLabel: string;
}

interface DirectBookingSearchRow {
  id: number;
  soPhong: string;
  loaiPhong: string;
  loaiGiuong: string | null;
  viewPhong: string | null;
  gia: number;
  soKhachToiDa: number;
  tinhTrangPhong: string;
  khachSan: string;
  tinhThanh: string;
}

interface DirectServiceCatalogRow {
  id: number;
  tenDichVu: string;
  giaDichVu: number;
}

interface DirectPromotionRow {
  id: number;
  maGiamGia?: string | null;
  tenChuongTrinh: string;
  mucUuDai: number;
  loaiUuDai: string;
  trangThai: string;
}

interface DirectBookingCustomerRow {
  id: number;
  tenKhach: string;
  sdt: string | null;
  email: string | null;
  cccd: string | null;
  diaChi: string | null;
  loaiKhach: string | null;
  trangThaiEkyc: string | null;
  hasAccount: boolean;
  bookingCount: number;
  lastBookingAt: string | null;
}

interface FrontdeskActivityRecentRow {
  maGiaoDich: number;
  maDatCho: string | null;
  trangThai: string;
  phuongThucThanhToan: string | null;
  ngayGiaoDich: string;
  tongTien: number;
  customerName: string | null;
  customerPhone: string | null;
  cccd: string | null;
  roomCount: number;
  roomSummary: string | null;
  checkinAt: string | null;
  checkoutAt: string | null;
}

interface FrontdeskActivityRoomRow {
  maGiaoDich: number;
  maCtgd: number;
  maPhong: number;
  soPhong: string;
  loaiPhong: string;
  tenKhach: string | null;
  sdt: string | null;
  cccd: string | null;
  ngayNhanDuKien: string | null;
  ngayTraDuKien: string | null;
  ngayCheckIn: string | null;
  tongTien: number;
  trangThaiGiaoDich: string;
}

interface FrontdeskActivityEventRow {
  id: string;
  category: string;
  title: string;
  detail: string;
  source: string;
  happenedAt: string;
}

interface EditBookingFormInput {
  transactionId: number;
  oldRoomId: number;
  newRoomId: number;
  tenKhach: string;
  cccd: string;
  sdt: string;
  email: string;
  ngayDen: string;
  ngayDi: string;
  soNguoi: number;
  services?: Record<string, string | number>;
  serviceRooms?: Record<string, string | number>;
  removeServices?: number[];
}

interface AddRoomToBookingInput {
  transactionId: number;
  roomId: number;
  tenKhach: string;
  cccd: string;
  sdt: string;
  email: string;
  ngayDen: string;
  ngayDi: string;
  soNguoi: number;
}

interface CheckInConfirmInput {
  transactionId: number;
  scope: "all" | "partial";
  roomIds: number[];
  confirmedIdentity: boolean;
}

interface CancelBookingInput {
  transactionId: number;
  scope: CancelScope;
  roomIds: number[];
  reason: string;
  refundBankName?: string;
  refundAccountNo?: string;
  refundAccountName?: string;
  refundNote?: string;
}

export class FrontdeskService {
  async getActivityLookupPayload(input: { keyword?: string; days?: number } = {}) {
    const keyword = String(input.keyword || "").trim();
    const search = `%${keyword}%`;
    const days = Math.min(30, Math.max(1, Number(input.days || 7)));
    const now = new Date();

    const [recentResult, overdueCheckinResult, dueCheckoutResult, inHouseResult, eventResult] = await Promise.all([
      query<FrontdeskActivityRecentRow>(
        `
          SELECT
            gd.magiaodich AS "maGiaoDich",
            gd.madatcho AS "maDatCho",
            gd.trangthai AS "trangThai",
            gd.phuongthucthanhtoan AS "phuongThucThanhToan",
            gd.ngaygiaodich AS "ngayGiaoDich",
            COALESCE(gd.tongtien, 0) AS "tongTien",
            kh.tenkh AS "customerName",
            kh.sdt AS "customerPhone",
            kh.cccd AS "cccd",
            COUNT(ct.mactgd)::int AS "roomCount",
            STRING_AGG(CONCAT('P', p.sophong), ', ' ORDER BY p.sophong) AS "roomSummary",
            MIN(ct.ngaynhandukien) AS "checkinAt",
            MAX(ct.ngaytradukien) AS "checkoutAt"
          FROM giaodich gd
          LEFT JOIN khachhang kh ON kh.makhachhang = gd.makhachhang
          INNER JOIN chitietgiaodich ct ON ct.magiaodich = gd.magiaodich
          INNER JOIN phong p ON p.maphong = ct.maphong
          WHERE gd.ngaygiaodich >= NOW() - ($1::int * INTERVAL '1 day')
            AND ($2 = ''
              OR gd.magiaodich::text ILIKE $3
              OR COALESCE(gd.madatcho, '') ILIKE $3
              OR COALESCE(kh.tenkh, '') ILIKE $3
              OR COALESCE(kh.sdt, '') ILIKE $3
              OR COALESCE(kh.cccd, '') ILIKE $3
              OR p.sophong::text ILIKE $3)
          GROUP BY gd.magiaodich, kh.makhachhang
          ORDER BY gd.ngaygiaodich DESC
          LIMIT 16
        `,
        [days, keyword, search]
      ),
      query<FrontdeskActivityRoomRow>(
        `
          SELECT
            gd.magiaodich AS "maGiaoDich",
            ct.mactgd AS "maCtgd",
            ct.maphong AS "maPhong",
            p.sophong AS "soPhong",
            p.loaiphong AS "loaiPhong",
            COALESCE(NULLIF(ct.tenkhach, ''), kh.tenkh) AS "tenKhach",
            COALESCE(NULLIF(ct.sdt, ''), kh.sdt) AS "sdt",
            COALESCE(NULLIF(ct.cccd, ''), kh.cccd) AS "cccd",
            ct.ngaynhandukien AS "ngayNhanDuKien",
            ct.ngaytradukien AS "ngayTraDuKien",
            ct.ngaycheckin AS "ngayCheckIn",
            COALESCE(gd.tongtien, 0) AS "tongTien",
            gd.trangthai AS "trangThaiGiaoDich"
          FROM chitietgiaodich ct
          INNER JOIN giaodich gd ON gd.magiaodich = ct.magiaodich
          INNER JOIN phong p ON p.maphong = ct.maphong
          LEFT JOIN khachhang kh ON kh.makhachhang = gd.makhachhang
          WHERE ct.trangthai = 'Booked'
            AND gd.trangthai = 'Booked'
            AND ct.ngaycheckin IS NULL
            AND ct.ngaynhandukien < NOW()
            AND ($1 = ''
              OR gd.magiaodich::text ILIKE $2
              OR COALESCE(gd.madatcho, '') ILIKE $2
              OR COALESCE(ct.tenkhach, kh.tenkh, '') ILIKE $2
              OR COALESCE(ct.sdt, kh.sdt, '') ILIKE $2
              OR COALESCE(ct.cccd, kh.cccd, '') ILIKE $2
              OR p.sophong::text ILIKE $2)
          ORDER BY ct.ngaynhandukien ASC
          LIMIT 20
        `,
        [keyword, search]
      ),
      query<FrontdeskActivityRoomRow>(
        `
          SELECT
            gd.magiaodich AS "maGiaoDich",
            ct.mactgd AS "maCtgd",
            ct.maphong AS "maPhong",
            p.sophong AS "soPhong",
            p.loaiphong AS "loaiPhong",
            COALESCE(NULLIF(ct.tenkhach, ''), kh.tenkh) AS "tenKhach",
            COALESCE(NULLIF(ct.sdt, ''), kh.sdt) AS "sdt",
            COALESCE(NULLIF(ct.cccd, ''), kh.cccd) AS "cccd",
            ct.ngaynhandukien AS "ngayNhanDuKien",
            ct.ngaytradukien AS "ngayTraDuKien",
            ct.ngaycheckin AS "ngayCheckIn",
            COALESCE(gd.tongtien, 0) AS "tongTien",
            gd.trangthai AS "trangThaiGiaoDich"
          FROM chitietgiaodich ct
          INNER JOIN giaodich gd ON gd.magiaodich = ct.magiaodich
          INNER JOIN phong p ON p.maphong = ct.maphong
          LEFT JOIN khachhang kh ON kh.makhachhang = gd.makhachhang
          WHERE ct.trangthai = 'CheckedIn'
            AND gd.trangthai IN ('Booked', 'Stayed')
            AND ct.ngaycheckout IS NULL
            AND ct.ngaytradukien <= NOW() + INTERVAL '12 hours'
            AND ($1 = ''
              OR gd.magiaodich::text ILIKE $2
              OR COALESCE(gd.madatcho, '') ILIKE $2
              OR COALESCE(ct.tenkhach, kh.tenkh, '') ILIKE $2
              OR COALESCE(ct.sdt, kh.sdt, '') ILIKE $2
              OR COALESCE(ct.cccd, kh.cccd, '') ILIKE $2
              OR p.sophong::text ILIKE $2)
          ORDER BY ct.ngaytradukien ASC
          LIMIT 20
        `,
        [keyword, search]
      ),
      query<{ total: number }>(
        `
          SELECT COUNT(*)::int AS total
          FROM chitietgiaodich ct
          INNER JOIN giaodich gd ON gd.magiaodich = ct.magiaodich
          WHERE ct.trangthai = 'CheckedIn'
            AND gd.trangthai IN ('Booked', 'Stayed')
            AND ct.ngaycheckout IS NULL
        `
      ),
      query<FrontdeskActivityEventRow>(
        `
          WITH booking_scope AS (
            SELECT
              gd.magiaodich,
              gd.madatcho,
              gd.trangthai,
              gd.nguondat,
              gd.ngaygiaodich,
              gd.ghichu,
              COALESCE(kh.tenkh, '') AS customer_name,
              COALESCE(kh.sdt, '') AS customer_phone,
              COALESCE(kh.cccd, '') AS customer_cccd,
              COALESCE(room_info.room_summary, '') AS room_summary
            FROM giaodich gd
            LEFT JOIN khachhang kh ON kh.makhachhang = gd.makhachhang
            LEFT JOIN LATERAL (
              SELECT STRING_AGG(DISTINCT p.sophong::text, ', ' ORDER BY p.sophong::text) AS room_summary
              FROM chitietgiaodich ct
              INNER JOIN phong p ON p.maphong = ct.maphong
              WHERE ct.magiaodich = gd.magiaodich
            ) room_info ON TRUE
            WHERE ($2 = ''
                OR gd.magiaodich::text ILIKE $3
                OR COALESCE(gd.madatcho, '') ILIKE $3
                OR COALESCE(kh.tenkh, '') ILIKE $3
                OR COALESCE(kh.sdt, '') ILIKE $3
                OR COALESCE(kh.cccd, '') ILIKE $3
                OR COALESCE(room_info.room_summary, '') ILIKE $3
                OR COALESCE(gd.ghichu, '') ILIKE $3)
          ), note_events AS (
            SELECT
              ('booking-note-' || bs.magiaodich || '-' || n.ordinality)::text AS id,
              'audit'::text AS category,
              CONCAT('Booking ', COALESCE(NULLIF(bs.madatcho, ''), '#' || bs.magiaodich), ' được cập nhật') AS title,
              TRIM(n.note) AS detail,
              CASE
                WHEN n.note ILIKE '%hủy%' OR n.note ILIKE '%huy%' OR n.note ILIKE '%REFUND_REQUEST%' THEN 'Hủy/Hoàn tiền'
                WHEN n.note ILIKE '%cập nhật%' OR n.note ILIKE '%cap nhat%' OR n.note ILIKE '%CUSTOMER_EDIT%' OR n.note ILIKE '%sửa%' OR n.note ILIKE '%sua%' THEN 'Sửa booking'
                WHEN n.note ILIKE '%SEPAY_PAID%' OR n.note ILIKE '%thanh toan%' OR n.note ILIKE '%thanh toán%' THEN 'Thanh toán'
                WHEN n.note ILIKE '%Them phong%' OR n.note ILIKE '%thêm phòng%' THEN 'Thêm phòng'
                ELSE 'Audit'
              END AS source,
              COALESCE(
                (regexp_match(n.note, 'at=(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)'))[1]::timestamptz,
                to_timestamp(replace((regexp_match(n.note, '(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})'))[1], 'T', ' '), 'YYYY-MM-DD HH24:MI:SS'),
                bs.ngaygiaodich
              ) AS "happenedAt"
            FROM booking_scope bs
            CROSS JOIN LATERAL regexp_split_to_table(COALESCE(bs.ghichu, ''), '\s*\|\s*') WITH ORDINALITY AS n(note, ordinality)
            WHERE TRIM(n.note) <> ''
              AND (
                n.note ILIKE '%hủy%'
                OR n.note ILIKE '%huy%'
                OR n.note ILIKE '%cập nhật%'
                OR n.note ILIKE '%cap nhat%'
                OR n.note ILIKE '%CUSTOMER_EDIT%'
                OR n.note ILIKE '%sửa%'
                OR n.note ILIKE '%sua%'
                OR n.note ILIKE '%REFUND_REQUEST%'
                OR n.note ILIKE '%SEPAY_PAID%'
                OR n.note ILIKE '%Them phong%'
                OR n.note ILIKE '%Check-in%'
                OR n.note ILIKE '%Check-out%'
              )
          ), detail_note_events AS (
            SELECT
              ('detail-note-' || ct.mactgd || '-' || n.ordinality)::text AS id,
              'audit'::text AS category,
              CONCAT('P', p.sophong, ' · GD-', gd.magiaodich) AS title,
              TRIM(n.note) AS detail,
              CASE
                WHEN n.note ILIKE '%hủy%' OR n.note ILIKE '%huy%' THEN 'Hủy booking'
                WHEN n.note ILIKE '%cập nhật%' OR n.note ILIKE '%cap nhat%' OR n.note ILIKE '%sửa%' OR n.note ILIKE '%sua%' THEN 'Sửa booking'
                ELSE 'Chi tiết phòng'
              END AS source,
              COALESCE(
                to_timestamp(replace((regexp_match(n.note, '(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})'))[1], 'T', ' '), 'YYYY-MM-DD HH24:MI:SS'),
                gd.ngaygiaodich
              ) AS "happenedAt"
            FROM chitietgiaodich ct
            INNER JOIN giaodich gd ON gd.magiaodich = ct.magiaodich
            INNER JOIN phong p ON p.maphong = ct.maphong
            LEFT JOIN khachhang kh ON kh.makhachhang = gd.makhachhang
            CROSS JOIN LATERAL regexp_split_to_table(COALESCE(ct.ghichu, ''), '\s*\|\s*') WITH ORDINALITY AS n(note, ordinality)
            WHERE ct.ghichu IS NOT NULL
              AND ($2 = ''
                OR gd.magiaodich::text ILIKE $3
                OR COALESCE(gd.madatcho, '') ILIKE $3
                OR COALESCE(kh.tenkh, '') ILIKE $3
                OR COALESCE(kh.sdt, '') ILIKE $3
                OR COALESCE(kh.cccd, '') ILIKE $3
                OR p.sophong::text ILIKE $3
                OR COALESCE(ct.ghichu, '') ILIKE $3)
              AND TRIM(n.note) <> ''
              AND (n.note ILIKE '%hủy%' OR n.note ILIKE '%huy%' OR n.note ILIKE '%cập nhật%' OR n.note ILIKE '%cap nhat%' OR n.note ILIKE '%sửa%' OR n.note ILIKE '%sua%')
          ), customer_audit_events AS (
            SELECT
              ('customer-audit-' || al.maaudit)::text AS id,
              'customer_audit'::text AS category,
              CASE
                WHEN al.hanhdong::text = 'CREATE' THEN CONCAT('Khách đặt phòng · ', COALESCE(NULLIF(kh.tenkh, ''), 'Khách hàng'))
                WHEN al.hanhdong::text = 'UPDATE' THEN CONCAT('Khách chỉnh sửa booking · ', COALESCE(NULLIF(kh.tenkh, ''), 'Khách hàng'))
                WHEN al.hanhdong::text = 'DELETE' THEN CONCAT('Khách hủy booking · ', COALESCE(NULLIF(kh.tenkh, ''), 'Khách hàng'))
                ELSE CONCAT('Audit khách hàng · ', COALESCE(NULLIF(kh.tenkh, ''), 'Khách hàng'))
              END AS title,
              CONCAT(
                COALESCE(NULLIF(al.ghichu, ''), 'Ghi nhận audit khách hàng.'),
                CASE
                  WHEN COALESCE(al.dulieumoi, '') <> '' THEN ' · Dữ liệu mới: ' || LEFT(al.dulieumoi, 220)
                  ELSE ''
                END
              ) AS detail,
              CASE
                WHEN al.hanhdong::text = 'CREATE' THEN 'Khách hàng đặt phòng'
                WHEN al.hanhdong::text = 'UPDATE' THEN 'Khách hàng chỉnh sửa'
                WHEN al.hanhdong::text = 'DELETE' THEN 'Khách hàng hủy đơn'
                ELSE 'Audit khách hàng'
              END AS source,
              al.thoigian AS "happenedAt"
            FROM audit_log_khachhang al
            LEFT JOIN khachhang kh ON kh.makhachhang = al.makhachhang
            WHERE al.thoigian >= NOW() - ($1::int * INTERVAL '1 day')
              AND COALESCE(al.usernamethuchien, '') = 'customer_online'
              AND ($2 = ''
                OR al.maaudit::text ILIKE $3
                OR al.hanhdong::text ILIKE $3
                OR COALESCE(al.ghichu, '') ILIKE $3
                OR COALESCE(al.dulieucu, '') ILIKE $3
                OR COALESCE(al.dulieumoi, '') ILIKE $3
                OR COALESCE(kh.tenkh, '') ILIKE $3
                OR COALESCE(kh.sdt, '') ILIKE $3
                OR COALESCE(kh.cccd, '') ILIKE $3
                OR COALESCE(kh.email, '') ILIKE $3)
          ), room_events AS (
            SELECT
              ('room-' || rsl.malog)::text AS id,
              'room'::text AS category,
              CONCAT('P', p.sophong, ' đổi trạng thái') AS title,
              CONCAT(COALESCE(NULLIF(rsl.trangthaicu, ''), '?'), ' -> ', COALESCE(NULLIF(rsl.trangthaimoi, ''), '?'), CASE WHEN COALESCE(rsl.ghichu, '') <> '' THEN ' · ' || rsl.ghichu ELSE '' END) AS detail,
              COALESCE(NULLIF(rsl.nguonthaydoi::text, ''), 'HeThong') AS source,
              rsl.thoidiem AS "happenedAt"
            FROM room_status_log rsl
            INNER JOIN phong p ON p.maphong = rsl.maphong
            LEFT JOIN giaodich gd ON gd.magiaodich = rsl.magiaodich
            LEFT JOIN khachhang kh ON kh.makhachhang = gd.makhachhang
            WHERE rsl.thoidiem >= NOW() - ($1::int * INTERVAL '1 day')
              AND ($2 = ''
                OR COALESCE(gd.magiaodich::text, '') ILIKE $3
                OR COALESCE(gd.madatcho, '') ILIKE $3
                OR COALESCE(kh.tenkh, '') ILIKE $3
                OR COALESCE(kh.sdt, '') ILIKE $3
                OR COALESCE(kh.cccd, '') ILIKE $3
                OR p.sophong::text ILIKE $3
                OR COALESCE(rsl.ghichu, '') ILIKE $3)
          ), booking_created_events AS (
            SELECT
              ('booking-' || bs.magiaodich)::text AS id,
              'booking'::text AS category,
              CONCAT('Booking ', COALESCE(NULLIF(bs.madatcho, ''), '#' || bs.magiaodich)) AS title,
              CONCAT(bs.trangthai::text, ' · ', COALESCE(NULLIF(bs.customer_name, ''), 'Khách hàng'), CASE WHEN bs.room_summary <> '' THEN ' · P' || bs.room_summary ELSE '' END) AS detail,
              CASE
                WHEN COALESCE(bs.nguondat::text, '') = 'Web' THEN 'Khách hàng đặt phòng'
                WHEN COALESCE(bs.nguondat::text, '') ILIKE '%LeTan%' OR COALESCE(bs.nguondat::text, '') ILIKE '%Frontdesk%' THEN 'Lễ tân đặt phòng'
                ELSE COALESCE(NULLIF(bs.nguondat::text, ''), 'Booking')
              END AS source,
              bs.ngaygiaodich AS "happenedAt"
            FROM booking_scope bs
          )
          SELECT *
          FROM (
            SELECT * FROM room_events
            UNION ALL
            SELECT * FROM booking_created_events
            UNION ALL
            SELECT * FROM note_events
            UNION ALL
            SELECT * FROM detail_note_events
            UNION ALL
            SELECT * FROM customer_audit_events
          ) events
          WHERE "happenedAt" >= NOW() - ($1::int * INTERVAL '1 day')
          ORDER BY "happenedAt" DESC
          LIMIT 80
        `,
        [days, keyword, search]
      )
    ]);

    const overdueCheckins = overdueCheckinResult.rows.map((row) => this.mapActivityRoom(row, now, "checkin"));
    const dueCheckouts = dueCheckoutResult.rows.map((row) => this.mapActivityRoom(row, now, "checkout"));

    return {
      filters: { keyword, days },
      generatedAtLabel: formatDate(now, "DD/MM/YYYY HH:mm"),
      summary: {
        recentBookings: recentResult.rows.length,
        overdueCheckins: overdueCheckins.length,
        dueCheckouts: dueCheckouts.length,
        inHouse: Number(inHouseResult.rows[0]?.total || 0)
      },
      recentBookings: recentResult.rows.map((row) => ({
        id: row.maGiaoDich,
        bookingCode: row.maDatCho || `#${row.maGiaoDich}`,
        customerName: row.customerName || "Khách hàng",
        customerPhone: row.customerPhone || "",
        cccd: row.cccd || "",
        roomSummary: row.roomSummary || "Chưa gắn phòng",
        roomCount: Number(row.roomCount || 0),
        status: row.trangThai,
        paymentMethod: row.phuongThucThanhToan || "ChuaThanhToan",
        totalFormatted: formatMoney(row.tongTien),
        createdAtLabel: formatDate(row.ngayGiaoDich, "DD/MM/YYYY HH:mm"),
        stayLabel: `${formatDate(row.checkinAt)} - ${formatDate(row.checkoutAt)}`,
        detailHref: `/frontdesk/edit-booking?keyword=${encodeURIComponent(String(row.maGiaoDich))}`
      })),
      overdueCheckins,
      dueCheckouts,
      recentEvents: eventResult.rows.map((row) => ({
        ...row,
        happenedAtLabel: formatDate(row.happenedAt, "DD/MM/YYYY HH:mm")
      }))
    };
  }

  async getOperationsDashboardPayload(input: {
    period?: string;
    month?: string;
    from?: string;
    to?: string;
    status?: string;
    hotelId?: number | string;
    keyword?: string;
    limit?: number;
  } = {}) {
    const now = new Date();
    const pad2 = (n: number) => String(n).padStart(2, "0");
    const toYmd = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    const fmtDmy = (ymd: string) => {
      const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return m ? `${m[3]}/${m[2]}/${m[1]}` : ymd;
    };

    const currentYm = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
    const todayYmd = toYmd(now);

    const rawPeriod = String(input.period || "").trim().toLowerCase();
    const rawMonth = String(input.month || "").trim();
    const rawFrom = String(input.from || "").trim();
    const rawTo = String(input.to || "").trim();

    type PeriodMode = "month" | "range" | "today" | "7d" | "30d" | "all";
    let period: PeriodMode = "month";
    if (["month", "range", "today", "7d", "30d", "all"].includes(rawPeriod)) {
      period = rawPeriod as PeriodMode;
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(rawFrom) || /^\d{4}-\d{2}-\d{2}$/.test(rawTo)) {
      period = "range";
    } else if (/^\d{4}-\d{2}$/.test(rawMonth)) {
      period = "month";
    }

    const selectedMonth = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : currentYm;
    let startDate: string | null = null;
    let endDate: string | null = null;
    let periodLabel = "";
    let fileSlug = "";

    if (period === "month") {
      const [yStr, mStr] = selectedMonth.split("-");
      const year = Number(yStr);
      const monthNum = Number(mStr);
      const lastDay = new Date(year, monthNum, 0).getDate();
      startDate = `${year}-${pad2(monthNum)}-01`;
      endDate = `${year}-${pad2(monthNum)}-${pad2(lastDay)}`;
      periodLabel = `Tháng ${pad2(monthNum)}/${year} (01/${pad2(monthNum)}/${year} – ${pad2(lastDay)}/${pad2(monthNum)}/${year})`;
      fileSlug = `thang-${pad2(monthNum)}-${year}`;
    } else if (period === "today") {
      startDate = todayYmd;
      endDate = todayYmd;
      periodLabel = `Hôm nay (${fmtDmy(todayYmd)})`;
      fileSlug = `ngay-${todayYmd}`;
    } else if (period === "7d") {
      const startObj = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
      startDate = toYmd(startObj);
      endDate = todayYmd;
      periodLabel = `7 ngày gần đây (${fmtDmy(startDate)} – ${fmtDmy(endDate)})`;
      fileSlug = `7-ngay-${endDate}`;
    } else if (period === "30d") {
      const startObj = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
      startDate = toYmd(startObj);
      endDate = todayYmd;
      periodLabel = `30 ngày gần đây (${fmtDmy(startDate)} – ${fmtDmy(endDate)})`;
      fileSlug = `30-ngay-${endDate}`;
    } else if (period === "range") {
      let s = /^\d{4}-\d{2}-\d{2}$/.test(rawFrom) ? rawFrom : `${currentYm}-01`;
      let e = /^\d{4}-\d{2}-\d{2}$/.test(rawTo) ? rawTo : todayYmd;
      if (s > e) [s, e] = [e, s];
      startDate = s;
      endDate = e;
      periodLabel = `Từ ${fmtDmy(s)} đến ${fmtDmy(e)}`;
      fileSlug = `tu-${s}-den-${e}`;
    } else {
      startDate = null;
      endDate = null;
      periodLabel = "Toàn bộ thời gian";
      fileSlug = "toan-bo-thoi-gian";
    }

    const validStatuses = new Set(["", "Booked", "Stayed", "Completed", "Cancelled"]);
    const status = validStatuses.has(String(input.status || "")) ? String(input.status || "") : "";
    const hotelId = Math.max(0, Number(input.hotelId || 0) || 0);
    const keyword = String(input.keyword || "").trim();
    const search = `%${keyword}%`;
    const rowLimit = Math.min(5000, Math.max(20, Number(input.limit || 200)));

    interface ReportBookingRow {
      maGiaoDich: number;
      maDatCho: string | null;
      trangThai: string;
      nguonDat: string | null;
      phuongThucThanhToan: string | null;
      ngayGiaoDich: string;
      tongTien: number;
      customerName: string | null;
      customerPhone: string | null;
      cccd: string | null;
      customerEmail: string | null;
      hotelName: string | null;
      roomCount: number;
      roomSummary: string | null;
      checkinAt: string | null;
      checkoutAt: string | null;
    }

    interface PeriodStatsRow {
      totalBookings: number;
      totalRoomsBooked: number;
      bookedCount: number;
      stayedCount: number;
      completedCount: number;
      cancelledCount: number;
      directSourceCount: number;
      onlineSourceCount: number;
      activeRevenue: number;
      cancelledAmount: number;
    }

    const filterCteSql = `
      WITH filtered_bookings AS (
        SELECT
          gd.magiaodich AS "maGiaoDich",
          gd.madatcho AS "maDatCho",
          gd.trangthai::text AS "trangThai",
          COALESCE(gd.nguondat::text, '') AS "nguonDat",
          COALESCE(gd.phuongthucthanhtoan::text, 'ChuaThanhToan') AS "phuongThucThanhToan",
          gd.ngaygiaodich AS "ngayGiaoDich",
          COALESCE(gd.tongtien, 0)::numeric AS "tongTien",
          kh.tenkh AS "customerName",
          kh.sdt AS "customerPhone",
          kh.cccd AS "cccd",
          kh.email AS "customerEmail",
          STRING_AGG(DISTINCT ks.tenkhachsan, ', ' ORDER BY ks.tenkhachsan) AS "hotelName",
          COUNT(ct.mactgd)::int AS "roomCount",
          STRING_AGG(CONCAT('P', p.sophong), ', ' ORDER BY p.sophong) AS "roomSummary",
          MIN(ct.ngaynhandukien) AS "checkinAt",
          MAX(ct.ngaytradukien) AS "checkoutAt"
        FROM giaodich gd
        LEFT JOIN khachhang kh ON kh.makhachhang = gd.makhachhang
        INNER JOIN chitietgiaodich ct ON ct.magiaodich = gd.magiaodich
        INNER JOIN phong p ON p.maphong = ct.maphong
        LEFT JOIN khachsan ks ON ks.makhachsan = p.makhachsan
        WHERE ($1::date IS NULL OR gd.ngaygiaodich >= $1::date)
          AND ($2::date IS NULL OR gd.ngaygiaodich < ($2::date + INTERVAL '1 day'))
          AND ($3::int = 0 OR p.makhachsan = $3::int)
          AND (
            $4 = ''
            OR ($4 = 'Booked' AND gd.trangthai::text = 'Booked')
            OR ($4 = 'Stayed' AND gd.trangthai::text IN ('Stayed', 'CheckedIn'))
            OR ($4 = 'Completed' AND gd.trangthai::text IN ('Paid', 'CheckedOut'))
            OR ($4 = 'Cancelled' AND gd.trangthai::text IN ('DaHuy', 'Cancelled'))
          )
          AND (
            $5 = ''
            OR gd.magiaodich::text ILIKE $6
            OR COALESCE(gd.madatcho, '') ILIKE $6
            OR COALESCE(kh.tenkh, '') ILIKE $6
            OR COALESCE(kh.sdt, '') ILIKE $6
            OR COALESCE(kh.cccd, '') ILIKE $6
            OR p.sophong::text ILIKE $6
            OR COALESCE(ks.tenkhachsan, '') ILIKE $6
          )
        GROUP BY gd.magiaodich, kh.makhachhang
      )
    `;

    const filterParams = [startDate, endDate, hotelId, status, keyword, search];

    const [
      statsRes,
      bookingsRes,
      hotelsRes,
      monthsRes,
      activityBase
    ] = await Promise.all([
      query<PeriodStatsRow>(
        `
          ${filterCteSql}
          SELECT
            COUNT(*)::int AS "totalBookings",
            COALESCE(SUM("roomCount"), 0)::int AS "totalRoomsBooked",
            COUNT(*) FILTER (WHERE "trangThai" = 'Booked')::int AS "bookedCount",
            COUNT(*) FILTER (WHERE "trangThai" IN ('Stayed', 'CheckedIn'))::int AS "stayedCount",
            COUNT(*) FILTER (WHERE "trangThai" IN ('Paid', 'CheckedOut'))::int AS "completedCount",
            COUNT(*) FILTER (WHERE "trangThai" IN ('DaHuy', 'Cancelled'))::int AS "cancelledCount",
            COUNT(*) FILTER (
              WHERE "nguonDat" ILIKE '%LeTan%'
                 OR "nguonDat" ILIKE '%Frontdesk%'
                 OR COALESCE("maDatCho", '') ILIKE 'DIR-%'
            )::int AS "directSourceCount",
            COUNT(*) FILTER (
              WHERE NOT (
                "nguonDat" ILIKE '%LeTan%'
                OR "nguonDat" ILIKE '%Frontdesk%'
                OR COALESCE("maDatCho", '') ILIKE 'DIR-%'
              )
            )::int AS "onlineSourceCount",
            COALESCE(SUM("tongTien") FILTER (WHERE "trangThai" NOT IN ('DaHuy', 'Cancelled')), 0)::numeric AS "activeRevenue",
            COALESCE(SUM("tongTien") FILTER (WHERE "trangThai" IN ('DaHuy', 'Cancelled')), 0)::numeric AS "cancelledAmount"
          FROM filtered_bookings
        `,
        filterParams
      ),
      query<ReportBookingRow>(
        `
          ${filterCteSql}
          SELECT *
          FROM filtered_bookings
          ORDER BY "ngayGiaoDich" DESC, "maGiaoDich" DESC
          LIMIT $7::int
        `,
        [...filterParams, rowLimit]
      ),
      query<{ id: number; name: string }>(
        `
          SELECT makhachsan AS id, tenkhachsan AS name
          FROM khachsan
          ORDER BY makhachsan ASC
        `
      ),
      query<{ ym: string; total: number }>(
        `
          SELECT to_char(ngaygiaodich, 'YYYY-MM') AS ym, COUNT(*)::int AS total
          FROM giaodich
          WHERE ngaygiaodich IS NOT NULL
          GROUP BY 1
          ORDER BY 1 DESC
          LIMIT 12
        `
      ),
      this.getActivityLookupPayload({ keyword, days: 30 })
    ]);

    const rawStats = statsRes.rows[0] || {
      totalBookings: 0,
      totalRoomsBooked: 0,
      bookedCount: 0,
      stayedCount: 0,
      completedCount: 0,
      cancelledCount: 0,
      directSourceCount: 0,
      onlineSourceCount: 0,
      activeRevenue: 0,
      cancelledAmount: 0
    };

    const statusLabelMap: Record<string, string> = {
      Booked: "Chờ nhận phòng",
      CheckedIn: "Đang lưu trú",
      Stayed: "Đang lưu trú",
      CheckedOut: "Đã trả phòng",
      Paid: "Đã tất toán",
      DaHuy: "Đã hủy",
      Cancelled: "Đã hủy",
      ChuaThanhToan: "Chờ thanh toán"
    };

    const paymentLabelMap: Record<string, string> = {
      TienMat: "Tiền mặt",
      ChuyenKhoan: "Chuyển khoản QR",
      The: "Quẹt thẻ (POS)",
      ViDienTu: "Ví điện tử",
      ChuaThanhToan: "Chờ thanh toán"
    };

    const bookings = bookingsRes.rows.map((row) => {
      const isDirect = /letan|frontdesk/i.test(row.nguonDat || "") || /^DIR-/i.test(row.maDatCho || "");
      const quickActionHref = row.trangThai === "Booked"
        ? `/frontdesk/checkin?keyword=${encodeURIComponent(String(row.maGiaoDich))}`
        : ["Stayed", "CheckedIn"].includes(row.trangThai)
          ? `/frontdesk/checkout-v2?keyword=${encodeURIComponent(String(row.maGiaoDich))}`
          : `/frontdesk/edit-booking?keyword=${encodeURIComponent(String(row.maGiaoDich))}`;
      const quickActionLabel = row.trangThai === "Booked"
        ? "Check-in"
        : ["Stayed", "CheckedIn"].includes(row.trangThai)
          ? "Check-out"
          : "Chi tiết";

      return {
        id: row.maGiaoDich,
        bookingCode: row.maDatCho || `GD-${row.maGiaoDich}`,
        createdAtLabel: formatDate(row.ngayGiaoDich, "DD/MM/YYYY HH:mm"),
        customerName: row.customerName || "Khách lẻ",
        customerPhone: row.customerPhone || "",
        cccd: row.cccd || "",
        customerEmail: row.customerEmail || "",
        hotelName: row.hotelName || "Bento Booking",
        roomSummary: row.roomSummary || "—",
        roomCount: Number(row.roomCount || 0),
        checkinLabel: row.checkinAt ? formatDate(row.checkinAt, "DD/MM/YYYY") : "—",
        checkoutLabel: row.checkoutAt ? formatDate(row.checkoutAt, "DD/MM/YYYY") : "—",
        stayLabel: `${row.checkinAt ? formatDate(row.checkinAt, "DD/MM/YYYY") : "—"} → ${row.checkoutAt ? formatDate(row.checkoutAt, "DD/MM/YYYY") : "—"}`,
        sourceLabel: isDirect ? "Trực tiếp tại quầy" : "Trực tuyến (Web)",
        paymentMethod: row.phuongThucThanhToan || "ChuaThanhToan",
        paymentLabel: paymentLabelMap[row.phuongThucThanhToan || ""] || row.phuongThucThanhToan || "Chờ thanh toán",
        status: row.trangThai,
        statusLabel: statusLabelMap[row.trangThai] || row.trangThai || "Đang xử lý",
        total: Math.round(Number(row.tongTien || 0)),
        totalFormatted: formatMoney(Number(row.tongTien || 0)),
        detailHref: `/frontdesk/edit-booking?keyword=${encodeURIComponent(String(row.maGiaoDich))}`,
        quickActionHref,
        quickActionLabel
      };
    });

    return {
      filters: {
        period,
        month: selectedMonth,
        from: startDate || `${currentYm}-01`,
        to: endDate || todayYmd,
        status,
        hotelId,
        keyword
      },
      periodLabel,
      fileSlug,
      generatedAtLabel: formatDate(now, "DD/MM/YYYY HH:mm"),
      hotels: hotelsRes.rows,
      availableMonths: monthsRes.rows.map((m) => {
        const [yy, mm] = m.ym.split("-");
        return { ym: m.ym, label: `Tháng ${mm}/${yy}`, total: m.total };
      }),
      periodStats: {
        totalBookings: Number(rawStats.totalBookings || 0),
        totalRoomsBooked: Number(rawStats.totalRoomsBooked || 0),
        bookedCount: Number(rawStats.bookedCount || 0),
        stayedCount: Number(rawStats.stayedCount || 0),
        completedCount: Number(rawStats.completedCount || 0),
        cancelledCount: Number(rawStats.cancelledCount || 0),
        directSourceCount: Number(rawStats.directSourceCount || 0),
        onlineSourceCount: Number(rawStats.onlineSourceCount || 0),
        activeRevenue: Math.round(Number(rawStats.activeRevenue || 0)),
        activeRevenueFormatted: formatMoney(Number(rawStats.activeRevenue || 0)),
        cancelledAmount: Math.round(Number(rawStats.cancelledAmount || 0)),
        cancelledAmountFormatted: formatMoney(Number(rawStats.cancelledAmount || 0))
      },
      bookings,
      overdueCheckins: activityBase.overdueCheckins,
      dueCheckouts: activityBase.dueCheckouts,
      recentEvents: activityBase.recentEvents
    };
  }

  async lookupTransaction(keyword: string) {
    const normalized = keyword.trim();
    if (!normalized) {
      throw new HttpError(422, "Vui long nhap ma giao dich hoac CCCD.");
    }

    const byTransaction = /^\d+$/.test(normalized)
      ? await this.findTransactionById(Number(normalized))
      : null;

    if (byTransaction) {
      return this.getTransactionSnapshot(byTransaction.maGiaoDich);
    }

    const byIdentity = await query<{ maGiaoDich: number }>(
      `
        SELECT DISTINCT gd.magiaodich AS "maGiaoDich"
        FROM giaodich gd
        LEFT JOIN chitietgiaodich ct ON ct.magiaodich = gd.magiaodich
        WHERE ct.cccd = $1
        ORDER BY "maGiaoDich" DESC
        LIMIT 1
      `,
      [normalized]
    );

    const transactionId = byIdentity.rows[0]?.maGiaoDich ?? 0;
    if (!transactionId) {
      throw new HttpError(404, "Khong tim thay giao dich phu hop.");
    }

    return this.getTransactionSnapshot(transactionId);
  }

  async getTransactionSnapshot(transactionId: number) {
    const transaction = await this.findTransactionById(transactionId);
    if (!transaction) {
      throw new HttpError(404, "Khong tim thay giao dich.");
    }

    const rooms = await this.getTransactionRooms(transactionId);
    return {
      transaction: {
        ...transaction,
        tongTienFormatted: formatMoney(transaction.tongTien),
        ngayGiaoDichLabel: formatDate(transaction.ngayGiaoDich, "DD/MM/YYYY HH:mm")
      },
      rooms: rooms.map((room) => ({
        ...room,
        thanhTienFormatted: formatMoney(room.thanhTien),
        tienPhuThuFormatted: formatMoney(room.tienPhuThu),
        tienBoiThuongFormatted: formatMoney(room.tienBoiThuong),
        ngayNhanLabel: formatDate(room.ngayNhanDuKien),
        ngayTraLabel: formatDate(room.ngayTraDuKien),
        ngayCheckInLabel: formatDate(room.ngayCheckIn, "DD/MM/YYYY HH:mm"),
        ngayCheckOutLabel: formatDate(room.ngayCheckOut, "DD/MM/YYYY HH:mm")
      }))
    };
  }

  async getEditBookingPayload(keyword: string, selectedRoomId?: number) {
    const normalized = keyword.trim();
    if (!normalized) {
      return null;
    }

    const transactionId = await this.findTransactionIdForEdit(normalized);
    if (!transactionId) {
      throw new HttpError(404, "Khong tim thay giao dich phu hop.");
    }

    const snapshot = await this.getTransactionSnapshot(transactionId);
    if (!snapshot.rooms.length) {
      throw new HttpError(404, "Giao dich chua co chi tiet phong.");
    }

    const chosenRoom = snapshot.rooms.find((room) => room.maPhong === selectedRoomId)
      ?? snapshot.rooms.find((room) => room.trangThai === "Booked")
      ?? snapshot.rooms[0];

    const customer = await this.getCustomerForEdit(snapshot.transaction.maKhachHang);
    const leader = {
      tenKhach: customer?.tenKhach || snapshot.transaction.customerName || snapshot.rooms[0]?.tenKhach || "",
      cccd: customer?.cccd || snapshot.transaction.cccd || snapshot.rooms[0]?.cccd || "",
      sdt: customer?.sdt || snapshot.transaction.customerPhone || snapshot.rooms[0]?.sdt || "",
      email: customer?.email || snapshot.transaction.customerEmail || snapshot.rooms[0]?.email || ""
    };
    const form = {
      maGiaoDich: snapshot.transaction.maGiaoDich,
      maPhongCu: chosenRoom.maPhong,
      tenKhach: chosenRoom.tenKhach || leader.tenKhach,
      cccd: chosenRoom.cccd || leader.cccd,
      sdt: chosenRoom.sdt || leader.sdt,
      email: chosenRoom.email || leader.email,
      ngayDen: this.toInputDate(chosenRoom.ngayNhanDuKien),
      ngayDi: this.toInputDate(chosenRoom.ngayTraDuKien),
      soNguoi: Number(chosenRoom.soNguoi || 1),
      maPhong: chosenRoom.maPhong,
      maKhachSan: chosenRoom.maKhachSan,
      trangThai: chosenRoom.trangThai
    };
    const facility = {
      id: Number(chosenRoom.maKhachSan || 0),
      label: [chosenRoom.hotelName, chosenRoom.hotelCity].filter(Boolean).join(" · ") || "Chua phan co so"
    };

    const [availableRooms, addRoomOptions, services, serviceCatalog, promotion, money] = await Promise.all([
      this.getRoomsForEdit(form.ngayDen, form.ngayDi, form.soNguoi, chosenRoom.maPhong, transactionId, facility.id),
      this.getRoomsForAdd(form.ngayDen, form.ngayDi, 1, facility.id),
      this.getTransactionServices(transactionId),
      this.getActiveServiceCatalog(),
      this.getPromotionForTransaction(snapshot.transaction.maKhuyenMai),
      this.calculateEditMoney(transactionId, chosenRoom.maPhong)
    ]);
    const serviceQuantityById = services.reduce<Map<number, number>>((map, service) => {
      const serviceId = Number(service.maDichVu || 0);
      map.set(serviceId, (map.get(serviceId) || 0) + Number(service.soLuong || 0));
      return map;
    }, new Map());
    const serviceRoomById = services.reduce<Map<number, number>>((map, service) => {
      const serviceId = Number(service.maDichVu || 0);
      if (serviceId > 0 && Number(service.maPhong || 0) > 0 && !map.has(serviceId)) {
        map.set(serviceId, Number(service.maPhong));
      }
      return map;
    }, new Map());
    const catalogIds = new Set(serviceCatalog.map((service) => Number(service.id)));
    const mergedServiceCatalog = [
      ...serviceCatalog.map((service) => ({
        ...service,
        giaDichVu: Number(service.giaDichVu || 0),
        giaFormatted: formatMoney(Number(service.giaDichVu || 0)),
        soLuongHienTai: serviceQuantityById.get(Number(service.id)) || 0,
        maPhongHienTai: serviceRoomById.get(Number(service.id)) || form.maPhong
      })),
      ...services
        .filter((service) => !catalogIds.has(Number(service.maDichVu)))
        .map((service) => ({
          id: Number(service.maDichVu),
          tenDichVu: service.tenDichVu,
          giaDichVu: Number(service.giaBan || 0),
          giaFormatted: formatMoney(Number(service.giaBan || 0)),
          soLuongHienTai: serviceQuantityById.get(Number(service.maDichVu)) || Number(service.soLuong || 0),
          maPhongHienTai: serviceRoomById.get(Number(service.maDichVu)) || form.maPhong
        }))
    ];
    const totalCapacity = snapshot.rooms
      .filter((room) => ["Booked", "CheckedIn"].includes(room.trangThai))
      .reduce((sum, room) => sum + Number(room.soKhachToiDa || 0), 0);
    const totalGuests = snapshot.rooms
      .filter((room) => ["Booked", "CheckedIn"].includes(room.trangThai))
      .reduce((sum, room) => sum + Number(room.soNguoi || 0), 0);

    return {
      ...snapshot,
      edit: {
        form,
        leader,
        facility,
        availableRooms,
        addRoomOptions,
        serviceCatalog: mergedServiceCatalog,
        capacity: {
          selectedRoomCapacity: Number(chosenRoom.soKhachToiDa || 0),
          totalCapacity,
          totalGuests
        },
        services: services.map((service) => ({
          ...service,
          giaBanFormatted: formatMoney(service.giaBan),
          thanhTienFormatted: formatMoney(service.thanhTien)
        })),
        promotion,
        money
      }
    };
  }

  async getCancelBookingPayload(keyword: string) {
    const normalized = keyword.trim();
    if (!normalized) {
      return null;
    }

    const transactionId = await this.findTransactionIdForEdit(normalized);
    if (!transactionId) {
      throw new HttpError(404, "Khong tim thay giao dich phu hop.");
    }

    const snapshot = await this.getTransactionSnapshot(transactionId);
    if (!snapshot.rooms.length) {
      throw new HttpError(404, "Giao dich khong co chi tiet phong.");
    }

    const customer = await this.getCustomerForEdit(snapshot.transaction.maKhachHang);
    const bookedRooms = snapshot.rooms.filter((room) => room.trangThai === "Booked");
    const checkedInRooms = snapshot.rooms.filter((room) => room.trangThai === "CheckedIn");
    const cancelledRooms = snapshot.rooms.filter((room) => ["Cancelled", "DaHuy"].includes(room.trangThai));
    const firstRoom = snapshot.rooms[0];
    const lockedStatus = ["DaHuy", "Stayed", "Paid"].includes(snapshot.transaction.trangThai);
    const allowCancel = !lockedStatus && bookedRooms.length > 0 && checkedInRooms.length === 0;
    const refund = await this.buildCancelRefundPreview(snapshot);

    return {
      ...snapshot,
      cancel: {
        leaderName: customer?.tenKhach || snapshot.transaction.customerName || firstRoom?.tenKhach || "",
        leaderCccd: customer?.cccd || snapshot.transaction.cccd || firstRoom?.cccd || "",
        hotelLabel: [firstRoom?.hotelName, firstRoom?.hotelCity].filter(Boolean).join(" · ") || "Chua phan co so",
        allowCancel,
        lockedStatus,
        cancelableCount: bookedRooms.length,
        refund,
        counts: {
          booked: bookedRooms.length,
          checkedIn: checkedInRooms.length,
          cancelled: cancelledRooms.length
        }
      }
    };
  }

  async updateEditBookingFromForm(input: EditBookingFormInput) {
    this.validateEditBookingInput(input);

    const snapshot = await this.getTransactionSnapshot(input.transactionId);
    const currentRoom = snapshot.rooms.find((room) => room.maPhong === input.oldRoomId);
    if (!currentRoom) {
      throw new HttpError(404, "Khong tim thay phong can sua trong giao dich.");
    }

    if (!["Booked", "CheckedIn"].includes(currentRoom.trangThai)) {
      throw new HttpError(409, "Chi phong dang dat hoac dang o moi duoc sua thong tin.");
    }

    if (currentRoom.trangThai === "CheckedIn" && input.oldRoomId !== input.newRoomId) {
      throw new HttpError(409, "Phong dang co khach o chi duoc gia han hoac sua thong tin tren phong hien tai. Vui long dung quy trinh doi phong rieng neu can chuyen phong.");
    }

    if (currentRoom.trangThai === "CheckedIn" && this.toInputDate(currentRoom.ngayNhanDuKien) !== input.ngayDen) {
      throw new HttpError(409, "Phong dang co khach o khong duoc doi ngay nhan; chi duoc dieu chinh ngay tra neu con kha dung.");
    }

    const currentCheckoutDate = this.toInputDate(currentRoom.ngayTraDuKien);
    if (currentRoom.trangThai === "CheckedIn" && currentCheckoutDate && input.ngayDi < currentCheckoutDate) {
      throw new HttpError(409, "Phong dang co khach o khong duoc rut ngay tra trong man sua booking. Neu khach tra som, vui long dung check-out de tinh tien va dong phong dung nghiep vu.");
    }

    const roomMeta = await this.getRoomMeta(input.newRoomId);
    if (!roomMeta) {
      throw new HttpError(404, "Phong moi khong ton tai.");
    }

    if (Number(roomMeta.maKhachSan || 0) !== Number(currentRoom.maKhachSan || 0)) {
      throw new HttpError(409, "Chi duoc doi sang phong trong cung co so voi booking hien tai.");
    }

    if (input.soNguoi > roomMeta.soKhachToiDa) {
      throw new HttpError(422, "So nguoi vuot qua suc chua toi da cua phong.");
    }

    await this.assertRoomAvailableForEdit(
      input.newRoomId,
      input.transactionId,
      input.oldRoomId,
      input.ngayDen,
      input.ngayDi
    );

    const nights = Math.max(1, nightsBetween(input.ngayDen, input.ngayDi));
    const roomTotal = roomMeta.gia * nights;

    await withTransaction(async (client) => {
      const currentRoomBelongsToLeader = !currentRoom.cccd
        || !snapshot.transaction.cccd
        || String(currentRoom.cccd) === String(snapshot.transaction.cccd);
      if (snapshot.transaction.maKhachHang && currentRoomBelongsToLeader) {
        await client.query(
          `
            UPDATE khachhang
            SET tenkh = $2,
                cccd = $3,
                sdt = $4,
                email = $5
            WHERE makhachhang = $1
          `,
          [
            snapshot.transaction.maKhachHang,
            input.tenKhach,
            input.cccd,
            input.sdt,
            input.email
          ]
        );
      }

      const updateResult = await client.query(
        `
          UPDATE chitietgiaodich
          SET maphong = $3,
              songuoi = $4,
              ngaynhandukien = $5::timestamptz,
              ngaytradukien = $6::timestamptz,
              dongia = $7,
              thanhtien = $8,
              tenkhach = $9,
              cccd = $10,
              sdt = $11,
              email = $12
          WHERE magiaodich = $1
            AND maphong = $2
            AND trangthai IN ('Booked', 'CheckedIn')
        `,
        [
          input.transactionId,
          input.oldRoomId,
          input.newRoomId,
          input.soNguoi,
          input.ngayDen,
          input.ngayDi,
          roomMeta.gia,
          roomTotal,
          input.tenKhach,
          input.cccd,
          input.sdt,
          input.email
        ]
      ) as { rowCount: number };

      if (!updateResult.rowCount) {
        throw new HttpError(409, "Khong cap nhat duoc chi tiet dat phong.");
      }

      if (input.oldRoomId !== input.newRoomId) {
        if (currentRoom.trangThai !== "Booked") {
          throw new HttpError(409, "Chi booking chua check-in moi duoc doi phong.");
        }

        const lockNewRoom = await client.query(
          `
            UPDATE phong
            SET trangthai = 'Booked',
                trangthairealtime = 'Booked'
            WHERE maphong = $1
              AND makhachsan = $5::int
              AND trangthai IN ('Trong', 'Booked')
              AND COALESCE(NULLIF(tinhtrangphong::text, ''), 'Tot') = 'Tot'
              AND COALESCE(NULLIF(trangthairealtime::text, ''), 'Available') NOT IN ('Stayed', 'Cleaning', 'Maintenance')
              AND NOT EXISTS (
                SELECT 1
                FROM chitietgiaodich ct
                JOIN giaodich gd ON gd.magiaodich = ct.magiaodich
                WHERE ct.maphong = phong.maphong
                  AND ct.magiaodich <> $2
                  AND gd.trangthai IN ('Booked', 'Stayed')
                  AND ct.trangthai IN ('Booked', 'CheckedIn')
                  AND tstzrange(ct.ngaynhandukien, ct.ngaytradukien, '[)')
                    && tstzrange($3::timestamptz, $4::timestamptz, '[)')
              )
            RETURNING maphong
          `,
          [input.newRoomId, input.transactionId, input.ngayDen, input.ngayDi, roomMeta.maKhachSan]
        ) as { rowCount: number | null };

        if (!lockNewRoom.rowCount) {
          throw new HttpError(409, "Phong moi vua khong con san sang. Vui long chon phong khac.");
        }

        await client.query(
          `
            UPDATE phong
            SET trangthai = CASE
                  WHEN tinhtrangphong IN ('HuHaiNhe', 'HuHaiNang', 'DangBaoTri') THEN 'BaoTri'::phong_trangthai
                  ELSE 'Trong'::phong_trangthai
                END,
                trangthairealtime = CASE
                  WHEN tinhtrangphong IN ('HuHaiNhe', 'HuHaiNang', 'DangBaoTri') THEN 'Maintenance'::phong_trangthairealtime
                  WHEN tinhtrangphong = 'CanVeSinh' THEN 'Cleaning'::phong_trangthairealtime
                  ELSE 'Available'::phong_trangthairealtime
                END
            WHERE maphong = $1
          `,
          [input.oldRoomId]
        );
        await this.insertRoomStatusLog(client, input.oldRoomId, "Booked", "Trong", input.transactionId, "LeTan", "Doi phong khi sua thong tin dat phong");
        await this.insertRoomStatusLog(client, input.newRoomId, "Trong", "Booked", input.transactionId, "LeTan", "Doi phong khi sua thong tin dat phong");
      }

      await this.syncEditServices(
        client,
        input.transactionId,
        input.newRoomId,
        input.services || {},
        input.serviceRooms || {},
        input.removeServices || []
      );

      const totals = await this.recalculateTransactionWithPromotion(
        client,
        input.transactionId,
        snapshot.transaction.maKhuyenMai
      );
      await client.query("UPDATE giaodich SET tongtien = $2 WHERE magiaodich = $1", [
        input.transactionId,
        totals.total
      ]);

      await client.query(
        `
          UPDATE doan d
          SET songuoi = COALESCE(guest_summary.total_guests, d.songuoi)
          FROM giaodich gd
          LEFT JOIN LATERAL (
            SELECT SUM(ct.songuoi)::int AS total_guests
            FROM chitietgiaodich ct
            WHERE ct.magiaodich = gd.magiaodich
              AND ct.trangthai IN ('Booked', 'CheckedIn')
          ) guest_summary ON TRUE
          WHERE gd.magiaodich = $1
            AND d.madoan = gd.madoan
        `,
        [input.transactionId]
      );
    });

    realtimeHub.publish({
      type: "booking_updated",
      scopes: ["admin", "letan", "quanly", "dichvu"],
      data: {
        transactionId: input.transactionId,
        oldRoomId: input.oldRoomId,
        newRoomId: input.newRoomId,
        ngayDen: input.ngayDen,
        ngayDi: input.ngayDi,
        soNguoi: input.soNguoi
      }
    });

    return this.getEditBookingPayload(String(input.transactionId), input.newRoomId);
  }

  async addRoomToEditBooking(input: AddRoomToBookingInput) {
    this.validateAddRoomToBookingInput(input);

    const snapshot = await this.getTransactionSnapshot(input.transactionId);
    if (["DaHuy", "Cancelled", "Paid"].includes(snapshot.transaction.trangThai)) {
      throw new HttpError(409, "Giao dich da ket thuc/huy nen khong the them phong.");
    }

    const roomMeta = await this.getRoomMeta(input.roomId);
    if (!roomMeta) {
      throw new HttpError(404, "Phong can them khong ton tai.");
    }

    const firstActiveRoom = snapshot.rooms.find((room) => ["Booked", "CheckedIn"].includes(room.trangThai)) ?? snapshot.rooms[0];
    if (Number(roomMeta.maKhachSan || 0) !== Number(firstActiveRoom?.maKhachSan || 0)) {
      throw new HttpError(409, "Chi duoc them phong trong cung co so voi booking hien tai.");
    }

    if (input.soNguoi > roomMeta.soKhachToiDa) {
      throw new HttpError(422, "So nguoi vuot qua suc chua toi da cua phong can them.");
    }

    const nights = Math.max(1, nightsBetween(input.ngayDen, input.ngayDi));
    const roomTotal = roomMeta.gia * nights;

    await withTransaction(async (client) => {
      const lockResult = await client.query(
        `
          UPDATE phong
          SET trangthai = 'Booked',
              trangthairealtime = 'Booked'
          WHERE maphong = $1
            AND makhachsan = $4::int
            AND trangthai IN ('Trong', 'Booked')
            AND COALESCE(NULLIF(tinhtrangphong::text, ''), 'Tot') = 'Tot'
            AND COALESCE(NULLIF(trangthairealtime::text, ''), 'Available') NOT IN ('Stayed', 'Cleaning', 'Maintenance')
            AND NOT EXISTS (
              SELECT 1
              FROM chitietgiaodich ct
              INNER JOIN giaodich gd ON gd.magiaodich = ct.magiaodich
              WHERE ct.maphong = phong.maphong
                AND ct.trangthai IN ('Booked', 'CheckedIn')
                AND gd.trangthai IN ('Booked', 'Stayed')
                AND tstzrange(ct.ngaynhandukien, ct.ngaytradukien, '[)')
                  && tstzrange($2::timestamptz, $3::timestamptz, '[)')
            )
          RETURNING maphong
        `,
        [input.roomId, input.ngayDen, input.ngayDi, roomMeta.maKhachSan]
      ) as { rowCount: number | null };

      if (!lockResult.rowCount) {
        throw new HttpError(409, "Phong can them vua khong con san sang. Vui long chon phong khac.");
      }

      await client.query(
        `
          INSERT INTO chitietgiaodich (
            magiaodich, maphong, songuoi, ngaynhandukien, ngaytradukien,
            dongia, thanhtien, trangthai, tenkhach, cccd, sdt, email, makhuyenmai
          )
          VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz, $6, $7, 'Booked', $8, $9, $10, $11, $12)
        `,
        [
          input.transactionId,
          input.roomId,
          input.soNguoi,
          input.ngayDen,
          input.ngayDi,
          roomMeta.gia,
          roomTotal,
          input.tenKhach,
          input.cccd,
          input.sdt || null,
          input.email || null,
          snapshot.transaction.maKhuyenMai
        ]
      );

      if (snapshot.transaction.maKhachHang) {
        await client.query(
          `
            INSERT INTO booking_history (makhachhang, maphong, magiaodich, ngaydat, songuoi, dongia, ketqua)
            VALUES ($1, $2, $3, NOW(), $4, $5, 'Booked')
          `,
          [snapshot.transaction.maKhachHang, input.roomId, input.transactionId, input.soNguoi, roomMeta.gia]
        );
      }

      await this.insertRoomStatusLog(client, input.roomId, "Trong", "Booked", input.transactionId, "LeTan", "Them phong vao giao dich hien co.");

      const totals = await this.recalculateTransactionWithPromotion(
        client,
        input.transactionId,
        snapshot.transaction.maKhuyenMai
      );
      await client.query(
        `
          UPDATE giaodich
          SET tongtien = $2,
              ghichu = COALESCE(ghichu, '') || ' | Them phong ' || to_char(NOW(), 'YYYY-MM-DD HH24:MI:SS')
          WHERE magiaodich = $1
        `,
        [input.transactionId, totals.total]
      );

      await client.query(
        `
          UPDATE doan d
          SET songuoi = COALESCE(guest_summary.total_guests, d.songuoi)
          FROM giaodich gd
          LEFT JOIN LATERAL (
            SELECT SUM(ct.songuoi)::int AS total_guests
            FROM chitietgiaodich ct
            WHERE ct.magiaodich = gd.magiaodich
              AND ct.trangthai IN ('Booked', 'CheckedIn')
          ) guest_summary ON TRUE
          WHERE gd.magiaodich = $1
            AND d.madoan = gd.madoan
        `,
        [input.transactionId]
      );
    });

    realtimeHub.publish({
      type: "booking_room_added",
      scopes: ["admin", "letan", "quanly", "dichvu"],
      data: {
        transactionId: input.transactionId,
        roomId: input.roomId,
        ngayDen: input.ngayDen,
        ngayDi: input.ngayDi,
        soNguoi: input.soNguoi
      }
    });

    return this.getEditBookingPayload(String(input.transactionId), input.roomId);
  }

  async getCheckInPayload(keyword: string) {
    const normalized = keyword.trim();
    if (!normalized) {
      return null;
    }

    const transactionId = await this.findTransactionIdForEdit(normalized);
    if (!transactionId) {
      throw new HttpError(404, "Không tìm thấy đơn đặt phòng phù hợp.");
    }

    const snapshot = await this.getTransactionSnapshot(transactionId);
    if (!snapshot.rooms.length) {
      throw new HttpError(404, "Đơn đặt phòng này chưa có thông tin phòng.");
    }

    const customer = await this.getCustomerForEdit(snapshot.transaction.maKhachHang);
    const bookedRooms = snapshot.rooms.filter((room) => room.trangThai === "Booked");
    const checkedInRooms = snapshot.rooms.filter((room) => room.trangThai === "CheckedIn");
    const cancelledRooms = snapshot.rooms.filter((room) => ["Cancelled", "DaHuy"].includes(room.trangThai));
    const totalGuests = snapshot.rooms.reduce((sum, room) => sum + Number(room.soNguoi || 0), 0);
    const firstRoom = snapshot.rooms[0];

    return {
      ...snapshot,
      checkin: {
        leaderName: customer?.tenKhach || snapshot.transaction.customerName || firstRoom?.tenKhach || "",
        leaderCccd: customer?.cccd || snapshot.transaction.cccd || firstRoom?.cccd || "",
        totalGuests,
        hotelLabel: [firstRoom?.hotelName, firstRoom?.hotelCity].filter(Boolean).join(" · ") || "Chưa phân cơ sở",
        counts: {
          booked: bookedRooms.length,
          checkedIn: checkedInRooms.length,
          cancelled: cancelledRooms.length
        }
      }
    };
  }

  async getCheckoutPayload(keyword: string, selectedRoomId = 0) {
    const normalized = keyword.trim();
    if (!normalized) {
      return null;
    }

    const transactionId = await this.findTransactionIdForEdit(normalized);
    if (!transactionId) {
      throw new HttpError(404, "Không tìm thấy đơn đặt phòng.");
    }

    const snapshot = await this.getTransactionSnapshot(transactionId);
    const checkedInRooms = snapshot.rooms.filter((room) => room.trangThai === "CheckedIn");
    if (!checkedInRooms.length) {
      throw new HttpError(409, "Đơn đặt phòng này hiện không có phòng nào đang ở để trả phòng.");
    }

    const customer = await this.getCustomerForEdit(snapshot.transaction.maKhachHang);
    const firstRoom = checkedInRooms[0];
    const explicitRoom = selectedRoomId ? checkedInRooms.find((room) => room.maPhong === selectedRoomId) ?? null : null;
    const selectedRoom = explicitRoom ?? firstRoom ?? null;
    let preview = null;
    if (selectedRoom) {
      if (explicitRoom) {
        preview = await this.getCheckoutPreview(transactionId, selectedRoom.maPhong);
      } else {
        try {
          preview = await this.getCheckoutPreview(transactionId, selectedRoom.maPhong);
        } catch {
          preview = null;
        }
      }
    }

    return {
      ...snapshot,
      rooms: checkedInRooms,
      checkout: {
        leaderName: customer?.tenKhach || snapshot.transaction.customerName || firstRoom?.tenKhach || "",
        leaderCccd: customer?.cccd || snapshot.transaction.cccd || firstRoom?.cccd || "",
        leaderPhone: customer?.sdt || snapshot.transaction.customerPhone || firstRoom?.sdt || "",
        hotelLabel: [firstRoom?.hotelName, firstRoom?.hotelCity].filter(Boolean).join(" · ") || "Chưa phân cơ sở",
        selectedRoomId: preview && selectedRoom ? selectedRoom.maPhong : (explicitRoom?.maPhong ?? 0),
        preview,
        counts: {
          checkedIn: checkedInRooms.length,
          checkedOut: snapshot.rooms.filter((room) => room.trangThai === "CheckedOut").length,
          booked: snapshot.rooms.filter((room) => room.trangThai === "Booked").length
        }
      }
    };
  }

  async confirmCheckIn(input: CheckInConfirmInput) {
    if (!input.transactionId || input.transactionId <= 0) {
      throw new HttpError(422, "Thieu ma giao dich.");
    }

    if (!input.confirmedIdentity) {
      throw new HttpError(422, "Vui long xac nhan da kiem tra giay to.");
    }

    const payload = await this.getCheckInPayload(String(input.transactionId));
    if (!payload) {
      throw new HttpError(404, "Khong tim thay giao dich.");
    }

    const sepayMeta = parseSepayMetadata(payload.transaction.ghiChu);
    if (sepayMeta && sepayMeta.status !== "PAID") {
      throw new HttpError(409, "Booking dang giu phong cho thanh toan coc SePay. Vui long thanh toan coc truoc khi check-in.");
    }

    const bookedRoomIds = payload.rooms
      .filter((room) => room.trangThai === "Booked")
      .map((room) => Number(room.maPhong));

    if (!bookedRoomIds.length) {
      if (payload.checkin.counts.checkedIn > 0) {
        throw new HttpError(409, "Giao dich da check-in truoc do.");
      }
      throw new HttpError(409, "Khong co phong Booked nao de check-in.");
    }

    const selectedRoomIds = input.scope === "all"
      ? bookedRoomIds
      : input.roomIds.filter((roomId, index, list) => roomId > 0 && list.indexOf(roomId) === index);

    if (!selectedRoomIds.length) {
      throw new HttpError(422, "Vui long chon it nhat mot phong.");
    }

    const eligibility = this.evaluateCheckInEligibility(payload.rooms, selectedRoomIds);
    if (eligibility.errors.length) {
      throw new HttpError(422, eligibility.errors.join(" "));
    }

    const roomIds = eligibility.eligibleRoomIds;
    if (!roomIds.length) {
      throw new HttpError(422, "Khong co phong du dieu kien check-in.");
    }

    await withTransaction(async (client) => {
      for (const roomId of roomIds) {
        const beforeRoom = payload.rooms.find((room) => room.maPhong === roomId);
        const updateResult = await client.query(
          `
            UPDATE chitietgiaodich
            SET trangthai = 'CheckedIn',
                ngaycheckin = NOW()
            WHERE magiaodich = $1
              AND maphong = $2
              AND trangthai = 'Booked'
          `,
          [input.transactionId, roomId]
        ) as { rowCount: number };

        if (!updateResult.rowCount) {
          throw new HttpError(409, `Khong cap nhat duoc phong ${beforeRoom?.soPhong || roomId}.`);
        }

        await client.query(
          `
            UPDATE phong
            SET trangthai = 'Stayed',
                trangthairealtime = 'Stayed'
            WHERE maphong = $1
          `,
          [roomId]
        );

        await this.insertRoomStatusLog(
          client,
          roomId,
          "Booked",
          "Stayed",
          input.transactionId,
          "LeTan",
          "Check-in le tan hoan tat."
        );
      }

      await client.query(
        `
          UPDATE giaodich
          SET trangthai = 'Stayed',
              ghichu = COALESCE(ghichu, '') || ' | Check-in ' || to_char(NOW(), 'YYYY-MM-DD HH24:MI:SS')
          WHERE magiaodich = $1
        `,
        [input.transactionId]
      );
    });

    realtimeHub.publish({
      type: "checkin_completed",
      scopes: ["admin", "letan", "dichvu", "quanly"],
      data: {
        transactionId: input.transactionId,
        roomIds
      }
    });

    return this.getCheckInPayload(String(input.transactionId));
  }

  async checkInRoom(transactionId: number, roomId: number) {
    return this.confirmCheckIn({
      transactionId,
      scope: "partial",
      roomIds: [roomId],
      confirmedIdentity: true
    });
  }

  async getCheckoutPreview(transactionId: number, roomId: number, roomCondition?: RoomCondition, client?: { query: typeof query }) {
    if (!transactionId || transactionId <= 0) {
      throw new HttpError(422, "Thieu ma giao dich.");
    }

    if (!roomId || roomId <= 0) {
      throw new HttpError(422, "Thieu ma phong.");
    }

    const transaction = await this.findTransactionById(transactionId, client);
    if (!transaction) {
      throw new HttpError(404, "Khong tim thay giao dich.");
    }

    const room = await this.getRoomDetail(transactionId, roomId, client);
    if (!room) {
      throw new HttpError(404, "Khong tim thay phong trong giao dich.");
    }

    if (room.trangThai !== "CheckedIn") {
      throw new HttpError(409, "Chi phong dang CheckedIn moi co the checkout.");
    }

    const storedRoomCondition = this.coerceRoomCondition(room.tinhTrangPhong, "Tot");
    const checkoutCondition = roomCondition === undefined
      ? storedRoomCondition
      : this.requireRoomCondition(roomCondition);
    const allRooms = await this.getTransactionRooms(transactionId, client);
    const billableRooms = allRooms.filter(item => ["Booked", "CheckedIn", "CheckedOut"].includes(item.trangThai));
    const assignmentCheck = await (client ?? { query }).query<{ count: number }>(`
      SELECT COUNT(*)::int AS count
      FROM chitietdichvu service
      WHERE service.magiaodich = $1
        AND (
          (service.maphong IS NULL AND $2::int <> 1)
          OR (service.maphong IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM chitietgiaodich detail
            WHERE detail.magiaodich = service.magiaodich
              AND detail.maphong = service.maphong
              AND detail.trangthai IN ('Booked', 'CheckedIn', 'CheckedOut')
          ))
        )
    `, [transactionId, billableRooms.length]);
    if (Number(assignmentCheck.rows[0]?.count || 0) > 0) {
      throw new HttpError(409, "Dich vu chua duoc gan dung phong trong giao dich. Can doi soat dich vu truoc khi checkout.");
    }
    const roomsStayed = allRooms.filter((item) => item.trangThai === "CheckedIn");
    if (!roomsStayed.length) {
      throw new HttpError(409, "Giao dich khong co phong nao dang check-in.");
    }

    const services = (await this.getRoomServices(transactionId, roomId, client)).map((service) => this.annotateServiceSource(service));
    const serviceTotal = services.reduce((sum, item) => sum + Number(item.thanhTien), 0);
    const damageFee = this.damageFeeForCondition(checkoutCondition);
    const roomFee = Number(room.thanhTien || 0);
    const surchargeFee = Number(room.tienPhuThu || 0);
    const beforeDiscount = roomFee + surchargeFee + serviceTotal + damageFee;
    const discountFee = await this.calculatePromotionDiscount(transaction.maKhuyenMai, beforeDiscount, client);
    const total = Math.max(0, beforeDiscount - discountFee);
    const promotion = await this.getPromotionForTransaction(transaction.maKhuyenMai, client);
    const deposit = this.calculateDepositCreditForCheckout(transaction.ghiChu, total, {
      bookedRooms: allRooms.filter((item) => item.trangThai === "Booked").length,
      checkedInRoomsAfterThis: roomsStayed.filter((item) => item.maPhong !== roomId).length
    });
    const dueTotal = Math.max(0, total - deposit.credit);
    const paymentTransfer = this.buildTransferPaymentPayload(transactionId, roomId, room.soPhong, dueTotal);

    return {
      transactionId,
      transaction: {
        ...transaction,
        tongTienFormatted: formatMoney(transaction.tongTien),
        ngayGiaoDichLabel: formatDate(transaction.ngayGiaoDich, "DD/MM/YYYY HH:mm")
      },
      rooms: roomsStayed.map((item) => ({
        ...item,
        thanhTienFormatted: formatMoney(item.thanhTien),
        ngayNhanLabel: formatDate(item.ngayNhanDuKien),
        ngayTraLabel: formatDate(item.ngayTraDuKien),
        ngayCheckInLabel: formatDate(item.ngayCheckIn, "DD/MM/YYYY HH:mm")
      })),
      room: {
        ...room,
        checkoutCondition,
        thanhTienFormatted: formatMoney(room.thanhTien),
        tienPhuThuFormatted: formatMoney(room.tienPhuThu),
        conditionLabel: this.roomConditionLabel(checkoutCondition),
        hotelLabel: [room.hotelName, room.hotelCity].filter(Boolean).join(" · ") || "Chua phan co so",
        ngayNhanLabel: formatDate(room.ngayNhanDuKien),
        ngayTraLabel: formatDate(room.ngayTraDuKien),
        ngayCheckInLabel: formatDate(room.ngayCheckIn, "DD/MM/YYYY HH:mm")
      },
      services: services.map((item) => ({
        ...item,
        giaBanFormatted: formatMoney(item.giaBan),
        thanhTienFormatted: formatMoney(item.thanhTien),
        cleanNote: item.cleanNote,
        source: item.source,
        sourceLabel: item.sourceLabel
      })),
      promotion,
      paymentTransfer,
      summary: {
        roomFee,
        serviceFee: serviceTotal,
        surchargeFee,
        damageFee,
        discountFee,
        paidDeposit: deposit.paidDeposit,
        appliedDeposit: deposit.appliedDeposit,
        remainingDepositBeforeCheckout: deposit.remainingCredit,
        depositCredit: deposit.credit,
        beforeDiscount,
        totalBeforeDeposit: total,
        total: dueTotal,
        roomFeeFormatted: formatMoney(roomFee),
        serviceFeeFormatted: formatMoney(serviceTotal),
        surchargeFeeFormatted: formatMoney(surchargeFee),
        damageFeeFormatted: formatMoney(damageFee),
        discountFeeFormatted: formatMoney(discountFee),
        paidDepositFormatted: formatMoney(deposit.paidDeposit),
        appliedDepositFormatted: formatMoney(deposit.appliedDeposit),
        remainingDepositBeforeCheckoutFormatted: formatMoney(deposit.remainingCredit),
        depositCreditFormatted: formatMoney(deposit.credit),
        beforeDiscountFormatted: formatMoney(beforeDiscount),
        totalBeforeDepositFormatted: formatMoney(total),
        totalFormatted: formatMoney(dueTotal)
      }
    };
  }

  async checkoutRoom(
    transactionId: number,
    roomId: number,
    paymentMethod: PaymentMethod | string,
    roomCondition?: RoomCondition | string,
    note = "",
    sepayPaidAmount?: number
  ) {
    const normalizedPaymentMethod = this.normalizePaymentMethod(paymentMethod);
    const completed = await withTransaction(async (client) => {
      // Serialize all rooms of a booking before calculating the remaining shared deposit.
      await client.query("SELECT magiaodich FROM giaodich WHERE magiaodich = $1 FOR UPDATE", [transactionId]);
      await client.query("SELECT mactgd FROM chitietgiaodich WHERE magiaodich = $1 FOR UPDATE", [transactionId]);
      await client.query("SELECT mactdv FROM chitietdichvu WHERE magiaodich = $1 FOR UPDATE", [transactionId]);
      const preview = await this.getCheckoutPreview(transactionId, roomId, roomCondition as RoomCondition | undefined, client);
      if (sepayPaidAmount !== undefined && (!Number.isSafeInteger(sepayPaidAmount) || sepayPaidAmount <= 0
        || sepayPaidAmount < Math.round(preview.summary.total))) {
        throw new HttpError(409, "So tien SePay chua du cho hoa don checkout hien tai.");
      }
      const checkoutCondition = this.requireRoomCondition(preview.room.checkoutCondition || roomCondition || preview.room.tinhTrangPhong);
      const nextRoomStatus = this.roomStatusForCondition(checkoutCondition);
      const nextRealtimeStatus = this.realtimeStatusForCondition(checkoutCondition);
      const depositAppliedNote = preview.summary.depositCredit > 0
        ? buildSepayDepositAppliedNote(roomId, preview.summary.depositCredit)
        : "";
      const checkoutNote = appendNote(this.buildCheckoutNote(preview, note), depositAppliedNote);

      const detailUpdate = await client.query(
        `
          UPDATE chitietgiaodich
          SET trangthai = 'CheckedOut',
              ngaycheckout = NOW(),
              tienboithuong = $3,
              ghichu = CASE
                WHEN COALESCE(ghichu, '') = '' THEN $4
                ELSE ghichu || ' | ' || $4
              END
          WHERE magiaodich = $1
            AND maphong = $2
            AND trangthai = 'CheckedIn'
        `,
        [
          transactionId,
          roomId,
          preview.summary.damageFee,
          note.trim() || "Checkout V2 tu Node frontdesk"
        ]
      ) as { rowCount: number };

      if (!detailUpdate.rowCount) {
        throw new HttpError(409, "Phong nay khong con o trang thai CheckedIn de checkout.");
      }

      await client.query(
        `
          UPDATE phong
          SET trangthai = $2,
              tinhtrangphong = $3,
              trangthairealtime = $4
          WHERE maphong = $1
        `,
        [
          roomId,
          nextRoomStatus,
          checkoutCondition,
          nextRealtimeStatus
        ]
      );

      await client.query(
        `
          UPDATE chitietdichvu
          SET trangthaidichvu = 'DaSuDung',
              ghichu = CASE
                WHEN COALESCE(ghichu, '') = '' THEN $3
                ELSE ghichu || ' | ' || $3
              END
          WHERE magiaodich = $1
            AND maphong = $2
            AND trangthaidichvu IN ('ChuaSuDung', 'DangSuDung')
        `,
        [transactionId, roomId, `Checkout phong ${preview.room.soPhong}`]
      );

      const totals = await this.recalculateCheckoutTransactionTotal(client, transactionId, preview.transaction.maKhuyenMai);
      const statusResult = await client.query(
        `
          SELECT
            COUNT(*) FILTER (WHERE trangthai = 'Booked')::int AS "bookedRooms",
            COUNT(*) FILTER (WHERE trangthai = 'CheckedIn')::int AS "checkedInRooms",
            COUNT(*) FILTER (WHERE trangthai = 'CheckedOut')::int AS "checkedOutRooms"
          FROM chitietgiaodich
          WHERE magiaodich = $1
        `,
        [transactionId]
      ) as { rows: Array<{ bookedRooms: number; checkedInRooms: number; checkedOutRooms: number }> };

      const statusRow = statusResult.rows[0];
      const bookedRooms = Number(statusRow?.bookedRooms || 0);
      const checkedInRooms = Number(statusRow?.checkedInRooms || 0);
      const nextTransactionStatus = checkedInRooms > 0
        ? "Stayed"
        : bookedRooms > 0
          ? "Booked"
          : "Paid";
      const shouldSetPaymentMethod = nextTransactionStatus === "Paid";

      await client.query(
        `
          UPDATE giaodich
          SET tongtien = $2,
              trangthai = $3,
              phuongthucthanhtoan = CASE
                WHEN $4::boolean THEN $5
                ELSE phuongthucthanhtoan
              END,
              ghichu = CASE
                WHEN COALESCE(ghichu, '') = '' THEN $6
                ELSE ghichu || ' | ' || $6
              END
          WHERE magiaodich = $1
        `,
        [
          transactionId,
          totals.total,
          nextTransactionStatus,
          shouldSetPaymentMethod,
          normalizedPaymentMethod,
          checkoutNote
        ]
      );

      await this.insertRoomStatusLog(
        client,
        roomId,
        "Stayed",
        nextRoomStatus,
        transactionId,
        "LeTan",
        `Checkout V2 hoan tat, tinh trang phong: ${checkoutCondition}.`
      );
      return { nextRoomStatus, checkoutCondition, nextRealtimeStatus };
    });
    const { nextRoomStatus, checkoutCondition, nextRealtimeStatus } = completed;
    const snapshot = await this.getTransactionSnapshot(transactionId);
    realtimeHub.publish({
      type: "room_status_changed",
      scopes: ["admin", "letan", "dichvu", "quanly"],
      data: {
        roomId,
        transactionId,
        fromStatus: "Stayed",
        toStatus: nextRoomStatus,
        roomCondition: checkoutCondition,
        realtimeStatus: nextRealtimeStatus,
        paymentMethod: normalizedPaymentMethod,
        source: "frontdesk",
        note: "Checkout V2 hoan tat."
      }
    });
    return snapshot;
  }

  async getCheckoutPaymentStatus(transactionId: number, roomId: number) {
    if (!transactionId || transactionId <= 0 || !roomId || roomId <= 0) {
      throw new HttpError(422, "Thieu thong tin checkout.");
    }

    const room = await this.getRoomDetail(transactionId, roomId);
    if (!room) {
      throw new HttpError(404, "Khong tim thay phong trong giao dich.");
    }

    if (room.trangThai === "CheckedOut") {
      return {
        status: "PAID",
        transactionId,
        roomId,
        roomNumber: room.soPhong,
        message: "Checkout da thanh toan va hoan tat."
      };
    }

    if (room.trangThai === "CheckedIn") {
      const checkoutKey = `${transactionId}:${roomId}`;
      const existingCheckout = inFlightCheckoutFinalizations.get(checkoutKey);
      if (existingCheckout) {
        await existingCheckout.catch(() => null);
      }
      const latestRoom = existingCheckout ? await this.getRoomDetail(transactionId, roomId) : room;
      if (latestRoom?.trangThai === "CheckedOut") {
        return {
          status: "PAID",
          transactionId,
          roomId,
          roomNumber: latestRoom.soPhong,
          message: "Checkout da thanh toan va hoan tat."
        };
      }
      const preview = await this.getCheckoutPreview(transactionId, roomId).catch(() => null);
      const requiredAmount = preview ? Math.max(0, Math.round(preview.summary.total)) : 0;
      if (requiredAmount > 0) {
        const apiPaidAmount = await sepayHoldRepository.checkSepayUserApiCheckoutTransfer(transactionId, roomId, requiredAmount);
        if (apiPaidAmount >= requiredAmount) {
          await this.confirmCheckoutPaymentFromSepay(transactionId, roomId, apiPaidAmount, preview?.paymentTransfer?.content || "");
          const refreshedRoom = await this.getRoomDetail(transactionId, roomId);
          if (refreshedRoom?.trangThai === "CheckedOut") {
            return {
              status: "PAID",
              transactionId,
              roomId,
              roomNumber: refreshedRoom.soPhong,
              message: "Checkout da thanh toan va hoan tat."
            };
          }
        }
      }
    }

    return {
      status: "PENDING",
      transactionId,
      roomId,
      roomNumber: room.soPhong,
      message: "Dang cho SePay xac nhan thanh toan checkout."
    };
  }

  async confirmCheckoutPaymentFromSepay(transactionId: number, roomId: number, paidAmount: number, content = "") {
    if (!transactionId || transactionId <= 0 || !roomId || roomId <= 0) {
      return { status: "OK", message: "Invalid checkout content." };
    }
    const checkoutKey = `${transactionId}:${roomId}`;
    const existingPromise = inFlightCheckoutFinalizations.get(checkoutKey);
    if (existingPromise) {
      return existingPromise as ReturnType<FrontdeskService["confirmCheckoutPaymentFromSepayInternal"]>;
    }
    const execution = this.confirmCheckoutPaymentFromSepayInternal(transactionId, roomId, paidAmount, content);
    inFlightCheckoutFinalizations.set(checkoutKey, execution);
    try {
      return await execution;
    } finally {
      if (inFlightCheckoutFinalizations.get(checkoutKey) === execution) {
        inFlightCheckoutFinalizations.delete(checkoutKey);
      }
    }
  }

  private async confirmCheckoutPaymentFromSepayInternal(transactionId: number, roomId: number, paidAmount: number, content = "") {

    const room = await this.getRoomDetail(transactionId, roomId);
    if (!room) {
      return { status: "OK", message: "Checkout room not found." };
    }

    if (room.trangThai === "CheckedOut") {
      return {
        status: "OK",
        message: "Checkout already paid.",
        transactionId,
        roomId,
        roomNumber: room.soPhong
      };
    }

    if (room.trangThai !== "CheckedIn") {
      return { status: "OK", message: "Room is not checked-in." };
    }

    const preview = await this.getCheckoutPreview(transactionId, roomId);
    const requiredAmount = Math.max(0, Math.round(preview.summary.total));
    if (Math.round(paidAmount) < requiredAmount) {
      return {
        status: "OK",
        message: "Insufficient checkout amount.",
        requiredAmount,
        paidAmount: Math.round(paidAmount)
      };
    }

    const postStayCondition = ["HuHaiNhe", "HuHaiNang", "DangBaoTri"].includes(String(preview.room.checkoutCondition || ""))
      ? preview.room.checkoutCondition
      : "CanVeSinh";
    const snapshot = await this.checkoutRoom(
      transactionId,
      roomId,
      "ChuyenKhoan",
      postStayCondition,
      `SePay checkout content="${content || preview.paymentTransfer.content}" paid=${Math.round(paidAmount)}`,
      paidAmount
    );

    realtimeHub.publish({
      type: "checkout_payment_paid",
      scopes: ["admin", "letan", "quanly", "ketoan"],
      data: {
        transactionId,
        roomId,
        roomNumber: preview.room.soPhong,
        amount: Math.round(paidAmount),
        requiredAmount,
        content: content || preview.paymentTransfer.content
      }
    });

    return {
      status: "OK",
      message: "Checkout paid.",
      transactionId,
      roomId,
      roomNumber: preview.room.soPhong,
      snapshot
    };
  }

  async cancelBooking(
    transactionId: number,
    scope: CancelScope,
    roomIds: number[],
    reason: string,
    refund?: Pick<CancelBookingInput, "refundBankName" | "refundAccountNo" | "refundAccountName" | "refundNote">
  ) {
    return this.cancelBookingFromForm({
      transactionId,
      scope,
      roomIds,
      reason,
      refundBankName: refund?.refundBankName,
      refundAccountNo: refund?.refundAccountNo,
      refundAccountName: refund?.refundAccountName,
      refundNote: refund?.refundNote
    });
  }

  async cancelBookingFromForm(input: CancelBookingInput) {
    if (!input.transactionId || input.transactionId <= 0) {
      throw new HttpError(422, "Thieu ma giao dich.");
    }

    const reason = input.reason.trim();
    if (!reason) {
      throw new HttpError(422, "Vui long nhap ly do huy dat phong.");
    }

    const payload = await this.getCancelBookingPayload(String(input.transactionId));
    if (!payload) {
      throw new HttpError(404, "Khong tim thay giao dich.");
    }

    if (payload.transaction.trangThai === "DaHuy") {
      throw new HttpError(409, "Giao dich da bi huy truoc do.");
    }

    if (payload.transaction.trangThai === "Stayed" || payload.cancel.counts.checkedIn > 0) {
      throw new HttpError(409, "Khong the huy giao dich da check-in.");
    }

    if (payload.transaction.trangThai === "Paid") {
      throw new HttpError(409, "Khong the huy giao dich da thanh toan.");
    }

    const cancelableRoomIds = payload.rooms
      .filter((room) => room.trangThai === "Booked")
      .map((room) => Number(room.maPhong));

    if (!cancelableRoomIds.length) {
      throw new HttpError(409, "Khong co phong Booked nao de huy.");
    }

    const targetRoomIds = input.scope === "all"
      ? cancelableRoomIds
      : input.roomIds.filter((roomId, index, list) => roomId > 0 && list.indexOf(roomId) === index);

    if (!targetRoomIds.length) {
      throw new HttpError(422, "Vui long chon it nhat mot phong de huy.");
    }

    const invalidRoom = targetRoomIds.find((roomId) => !cancelableRoomIds.includes(roomId));
    if (invalidRoom) {
      throw new HttpError(409, "Chi duoc huy cac phong dang Booked.");
    }

    const note = `Huy dat phong luc ${formatDate(new Date(), "YYYY-MM-DD HH:mm:ss")}; Ly do: ${reason}`;
    const sepayMeta = parseSepayMetadata(payload.transaction.ghiChu);
    const paidDeposit = sepayMeta?.status === "PAID"
      ? Math.max(0, Math.round(sepayMeta.paidAmount || sepayMeta.depositAmount || 0))
      : 0;
    const refundBankName = String(input.refundBankName || "").trim();
    const refundAccountNo = String(input.refundAccountNo || "").replace(/\s+/g, "").trim();
    const refundAccountName = String(input.refundAccountName || "").trim();
    const refundNote = String(input.refundNote || "").trim();
    const refundQuote = await this.calculateCancelRefundQuote(payload, targetRoomIds, paidDeposit);

    if (refundQuote.refundAmount > 0) {
      if (!refundBankName || !refundAccountNo || !refundAccountName) {
        throw new HttpError(422, "Booking da co tien coc. Vui long nhap ngan hang, so tai khoan va chu tai khoan de tao yeu cau hoan tien.");
      }
      if (!/^[0-9]{4,32}$/.test(refundAccountNo)) {
        throw new HttpError(422, "So tai khoan refund chi gom 4-32 chu so.");
      }
    }

    const cancellation = await withTransaction(async (client) => {
      await this.ensureRefundRequestTable(client);
      const updateResult = await client.query(
        `
          UPDATE chitietgiaodich
          SET trangthai = 'Cancelled',
              ghichu = CASE
                WHEN COALESCE(ghichu, '') = '' THEN $3
                ELSE ghichu || ' | ' || $3
              END
          WHERE magiaodich = $1
            AND maphong = ANY($2::int[])
            AND trangthai = 'Booked'
        `,
        [input.transactionId, targetRoomIds, note]
      ) as { rowCount: number };

      if (Number(updateResult.rowCount || 0) !== targetRoomIds.length) {
        throw new HttpError(409, "Mot so phong da thay doi trang thai, vui long tai lai giao dich.");
      }

      for (const roomId of targetRoomIds) {
        await client.query(
          `
            UPDATE phong
            SET trangthai = CASE
                  WHEN tinhtrangphong IN ('HuHaiNhe', 'HuHaiNang', 'DangBaoTri') THEN 'BaoTri'::phong_trangthai
                  ELSE 'Trong'::phong_trangthai
                END,
                trangthairealtime = CASE
                  WHEN tinhtrangphong IN ('HuHaiNhe', 'HuHaiNang', 'DangBaoTri') THEN 'Maintenance'::phong_trangthairealtime
                  WHEN tinhtrangphong = 'CanVeSinh' THEN 'Cleaning'::phong_trangthairealtime
                  ELSE 'Available'::phong_trangthairealtime
                END
            WHERE maphong = $1
          `,
          [roomId]
        );

        await this.insertRoomStatusLog(
          client,
          roomId,
          "Booked",
          "Trong",
          input.transactionId,
          "LeTan",
          `Huy dat phong boi le tan. Ly do: ${reason}`
        );
      }

      await client.query(
        `
          DELETE FROM chitietdichvu
          WHERE magiaodich = $1
            AND maphong = ANY($2::int[])
            AND trangthaidichvu = 'ChuaSuDung'
        `,
        [input.transactionId, targetRoomIds]
      );

      const remaining = await client.query(
        `
          SELECT COUNT(*) FILTER (WHERE trangthai <> 'Cancelled')::int AS active_count
          FROM chitietgiaodich
          WHERE magiaodich = $1
        `,
        [input.transactionId]
      ) as { rows: Array<{ active_count: number }> };

      const hasRemainingDetails = Number(remaining.rows[0]?.active_count || 0) > 0;
      const nextStatus = hasRemainingDetails ? payload.transaction.trangThai : "DaHuy";
      const refundQuoteInTx = await this.calculateCancelRefundQuote(payload, targetRoomIds, paidDeposit, client);
      const totals = hasRemainingDetails
        ? await this.recalculateTransactionWithPromotion(client, input.transactionId, payload.transaction.maKhuyenMai)
        : { total: refundQuoteInTx.retainedDeposit };
      const alreadyRequested = refundQuoteInTx.alreadyRequested;
      const retainedDeposit = refundQuoteInTx.retainedDeposit;
      const refundAmount = refundQuoteInTx.refundAmount;
      const shouldCreateRefundRequest = paidDeposit > 0;
      const refundCode = shouldCreateRefundRequest ? `RF-${input.transactionId}-${Date.now().toString(36).toUpperCase()}` : "";
      const refundRequestNote = shouldCreateRefundRequest
        ? `Yeu cau hoan tien ${refundCode}: ${formatMoney(refundAmount)}; ${refundQuoteInTx.policy.label}; STK ${refundBankName || "chua nhap"} ${refundAccountNo || "chua nhap"} ${refundAccountName || "chua nhap"}`
        : "";

      await client.query(
        `
          UPDATE giaodich
          SET trangthai = $2,
              tongtien = $4,
              ghichu = CASE
                WHEN COALESCE(ghichu, '') = '' THEN $3
                ELSE ghichu || ' | ' || $3
              END
          WHERE magiaodich = $1
        `,
        [input.transactionId, nextStatus, note, totals.total]
      );

      if (shouldCreateRefundRequest) {
        await client.query(
          `
            INSERT INTO refund_requests (
              magiaodich,
              refund_code,
              scope,
              room_ids,
              customer_name,
              customer_phone,
              customer_email,
              bank_name,
              bank_account_no,
              bank_account_name,
              reason,
              note,
              deposit_paid,
              retained_deposit,
              already_requested,
              refundable_base,
              refund_rate,
              hours_before_checkin,
              cancellation_policy_key,
              cancellation_policy_label,
              cancellation_policy_note,
              amount_requested,
              status,
              created_by_role
            )
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,'ChoQuanLyDuyet','LeTan')
          `,
          [
            input.transactionId,
            refundCode,
            input.scope,
            targetRoomIds.join(","),
            payload.transaction.customerName || payload.cancel.leaderName || "",
            payload.transaction.customerPhone || "",
            payload.transaction.customerEmail || "",
            refundBankName,
            refundAccountNo,
            refundAccountName,
            reason,
            refundNote || `Yeu cau tao tu UC huy dat phong. ${refundRequestNote}`,
            paidDeposit,
            retainedDeposit,
            alreadyRequested,
            refundQuoteInTx.refundableBase,
            refundQuoteInTx.policy.ratePercent,
            refundQuoteInTx.policy.hoursBeforeCheckIn,
            refundQuoteInTx.policy.key,
            refundQuoteInTx.policy.label,
            refundQuoteInTx.policy.note,
            refundAmount
          ]
        );

        await client.query(
          `
            UPDATE giaodich
            SET ghichu = CASE
              WHEN COALESCE(ghichu, '') = '' THEN $2
              ELSE ghichu || ' | ' || $2
            END
            WHERE magiaodich = $1
          `,
          [input.transactionId, `[REFUND_REQUEST code=${refundCode} amount=${refundAmount} status=ChoQuanLyDuyet source=LeTan]`]
        );
      }

      return {
        refundRequestCreated: shouldCreateRefundRequest,
        refundCode,
        refundAmount,
        retainedDeposit,
        paidDeposit,
        policy: refundQuoteInTx.policy,
        bankName: refundBankName,
        bankAccountNo: refundAccountNo,
        bankAccountName: refundAccountName
      };
    });

    realtimeHub.publish({
      type: "booking_cancelled",
      scopes: ["admin", "letan", "quanly", "dichvu"],
      data: {
        transactionId: input.transactionId,
        roomIds: targetRoomIds,
        scope: input.scope,
        reason
      }
    });

    const refreshed = await this.getCancelBookingPayload(String(input.transactionId));
    return {
      ...(refreshed || payload),
      cancellationResult: {
        ...cancellation,
        refundAmountFormatted: formatMoney(cancellation.refundAmount),
        retainedDepositFormatted: formatMoney(cancellation.retainedDeposit),
        paidDepositFormatted: formatMoney(cancellation.paidDeposit),
        message: cancellation.refundRequestCreated
          ? (cancellation.refundAmount > 0
            ? `Da huy dat phong va tao yeu cau hoan tien ${formatMoney(cancellation.refundAmount)} cho quan ly duyet.`
            : "Da huy dat phong va tao ho so hoan tien 0 d cho quan ly kiem tra/tu choi theo chinh sach.")
          : "Da huy dat phong. Giao dich chua ghi nhan coc SePay nen khong tao yeu cau hoan tien."
      }
    };
  }

  async updateBookedRoom(
    transactionId: number,
    roomId: number,
    input: {
      tenKhach?: string;
      cccd?: string;
      sdt?: string;
      email?: string;
      soNguoi?: number;
      ngayNhan?: string;
      ngayTra?: string;
    }
  ) {
    const room = await this.getRoomDetail(transactionId, roomId);
    if (!room) {
      throw new HttpError(404, "Khong tim thay phong trong giao dich.");
    }

    if (room.trangThai !== "Booked") {
      throw new HttpError(409, "Chi phong dang Booked moi duoc sua thong tin dat phong.");
    }

    const roomMeta = await query<{ soKhachToiDa: number; gia: number }>(
      `
        SELECT sokhachtoida AS "soKhachToiDa", gia
        FROM phong
        WHERE maphong = $1
        LIMIT 1
      `,
      [roomId]
    );

    const soNguoi = Number(input.soNguoi || 0) || 1;
    if (soNguoi > Number(roomMeta.rows[0]?.soKhachToiDa ?? 1)) {
      throw new HttpError(422, "So nguoi vuot qua suc chua toi da cua phong.");
    }

    const ngayNhan = String(input.ngayNhan || room.ngayNhanDuKien || "");
    const ngayTra = String(input.ngayTra || room.ngayTraDuKien || "");
    if (!ngayNhan || !ngayTra || new Date(ngayTra).getTime() <= new Date(ngayNhan).getTime()) {
      throw new HttpError(422, "Ngay nhan va ngay tra khong hop le.");
    }

    const overlap = await query<{ total: number }>(
      `
        SELECT COUNT(*)::int AS total
        FROM chitietgiaodich
        WHERE maphong = $1
          AND magiaodich <> $2
          AND trangthai IN ('Booked', 'CheckedIn')
          AND tstzrange(ngaynhandukien, ngaytradukien, '[)')
            && tstzrange($3::timestamptz, $4::timestamptz, '[)')
      `,
      [roomId, transactionId, ngayNhan, ngayTra]
    );

    if (Number(overlap.rows[0]?.total ?? 0) > 0) {
      throw new HttpError(409, "Khung ngay moi bi trung voi dat phong khac.");
    }

    const unitPrice = Number(roomMeta.rows[0]?.gia ?? room.thanhTien);
    const nights = Math.max(1, Math.ceil((new Date(ngayTra).getTime() - new Date(ngayNhan).getTime()) / (1000 * 60 * 60 * 24)));
    const roomTotal = unitPrice * nights;

    await withTransaction(async (client) => {
      await client.query(
        `
          UPDATE chitietgiaodich
          SET songuoi = $3,
              ngaynhandukien = $4::timestamptz,
              ngaytradukien = $5::timestamptz,
              thanhtien = $6,
              tenkhach = $7,
              cccd = $8,
              sdt = $9,
              email = $10
          WHERE magiaodich = $1
            AND maphong = $2
            AND trangthai = 'Booked'
        `,
        [
          transactionId,
          roomId,
          soNguoi,
          ngayNhan,
          ngayTra,
          roomTotal,
          input.tenKhach || room.tenKhach,
          input.cccd || room.cccd,
          input.sdt || room.sdt,
          input.email || room.email
        ]
      );

      const recalculated = await this.recalculateTransaction(client, transactionId);
      await client.query("UPDATE giaodich SET tongtien = $2 WHERE magiaodich = $1", [transactionId, recalculated.total]);
    });

    realtimeHub.publish({
      type: "booking_updated",
      scopes: ["admin", "letan", "quanly"],
      data: {
        transactionId,
        roomId,
        ngayNhan,
        ngayTra,
        soNguoi
      }
    });

    return this.getTransactionSnapshot(transactionId);
  }

  async searchDirectBookingRooms(rawFilters: {
    ngay_den?: string;
    ngay_di?: string;
    so_nguoi?: number;
  }, excludeHoldId?: number) {
    const { ngayDen, ngayDi } = this.validateDirectBookingDates(rawFilters.ngay_den, rawFilters.ngay_di);
    const soNguoi = Math.max(1, Number(rawFilters.so_nguoi || 1));

    const result = await query<DirectBookingSearchRow>(
      `
        SELECT
          p.maphong AS id,
          p.sophong AS "soPhong",
          p.loaiphong AS "loaiPhong",
          p.loaigiuong AS "loaiGiuong",
          p.viewphong AS "viewPhong",
          p.gia,
          p.sokhachtoida AS "soKhachToiDa",
          p.tinhtrangphong AS "tinhTrangPhong",
          ks.tenkhachsan AS "khachSan",
          ks.tinhthanh AS "tinhThanh"
        FROM phong p
        INNER JOIN khachsan ks ON ks.makhachsan = p.makhachsan
        WHERE p.trangthai IN ('Trong', 'Booked')
          AND COALESCE(NULLIF(p.tinhtrangphong::text, ''), 'Tot') = 'Tot'
          AND COALESCE(NULLIF(p.trangthairealtime::text, ''), 'Available') NOT IN ('Stayed', 'Cleaning', 'Maintenance')
          AND p.sokhachtoida >= $1
          AND NOT EXISTS (
            SELECT 1
            FROM chitietgiaodich ct
            INNER JOIN giaodich gd ON gd.magiaodich = ct.magiaodich
            WHERE ct.maphong = p.maphong
              AND ct.trangthai IN ('Booked', 'CheckedIn')
              AND gd.trangthai IN ('Booked', 'Stayed')
              AND tstzrange(ct.ngaynhandukien, ct.ngaytradukien, '[)')
                && tstzrange($2::timestamptz, $3::timestamptz, '[)')
          )
        ORDER BY p.douutienhienthi DESC, p.gia ASC, p.maphong DESC
      `,
      [soNguoi, ngayDen, ngayDi]
    );
    const heldRoomIds = new Set([
      ...directBookingHoldStore.getActiveRoomIds(ngayDen, ngayDi, excludeHoldId),
      ...customerBookingHoldStore.getActiveRoomIds(ngayDen, ngayDi)
    ]);

    return {
      filters: {
        ngay_den: ngayDen,
        ngay_di: ngayDi,
        so_nguoi: soNguoi
      },
      items: result.rows
        .filter((row) => !heldRoomIds.has(Number(row.id)))
        .map((row) => ({
          ...row,
          giaFormatted: formatMoney(row.gia)
        }))
    };
  }

  async getDirectBookingFormData(rawFilters: { ngay_den?: string; ngay_di?: string; so_nguoi?: number }) {
    await expireOutdatedPromotions();
    const [services, promotions] = await Promise.all([
      query<DirectServiceCatalogRow>(
        `
          SELECT
            madichvu AS id,
            tendichvu AS "tenDichVu",
            giadichvu AS "giaDichVu"
          FROM dichvu
          WHERE trangthai = 'HoatDong'
          ORDER BY madichvu DESC
        `
      ),
      query<DirectPromotionRow>(
        `
          SELECT
            makhuyenmai AS id,
            magiamgia AS "maGiamGia",
            tenchuongtrinh AS "tenChuongTrinh",
            mucuudai AS "mucUuDai",
            loaiuudai AS "loaiUuDai",
            trangthai AS "trangThai"
          FROM khuyenmai
          WHERE trangthai = 'DangApDung'
            AND (ngaybatdau IS NULL OR ngaybatdau <= CURRENT_DATE)
            AND (ngayketthuc IS NULL OR ngayketthuc >= CURRENT_DATE)
          ORDER BY makhuyenmai DESC
        `
      )
    ]);

    let search = null;
    if (rawFilters.ngay_den && rawFilters.ngay_di) {
      try {
        search = await this.searchDirectBookingRooms(rawFilters);
      } catch {
        search = null;
      }
    }

    return {
      search,
      services: services.rows.map((item) => ({
        ...item,
        giaDichVuFormatted: formatMoney(item.giaDichVu)
      })),
      promotions: promotions.rows
    };
  }

  async searchDirectBookingCustomers(keyword: string) {
    const normalized = String(keyword || "").trim();
    if (normalized.length < 2) {
      throw new HttpError(422, "Nhap it nhat 2 ky tu de tim khach hang cu.");
    }

    const exactCccd = /^\d{9,12}$/.test(normalized) ? normalized : "";
    const like = `%${normalized.replace(/[%_]/g, "\\$&")}%`;
    const result = await query<DirectBookingCustomerRow>(
      `
        WITH matched AS (
          SELECT
            kh.makhachhang AS id,
            kh.tenkh AS "tenKhach",
            kh.sdt,
            kh.email,
            kh.cccd,
            kh.diachi AS "diaChi",
            kh.loaikhach AS "loaiKhach",
            kh.trangthaiekyc AS "trangThaiEkyc",
            EXISTS (
              SELECT 1
              FROM taikhoan tk
              WHERE tk.makhachhang = kh.makhachhang
              LIMIT 1
            ) AS "hasAccount",
            COUNT(gd.magiaodich)::int AS "bookingCount",
            MAX(gd.ngaygiaodich)::text AS "lastBookingAt",
            CASE WHEN $1 <> '' AND kh.cccd = $1 THEN 0 ELSE 1 END AS "exactRank"
          FROM khachhang kh
          LEFT JOIN giaodich gd ON gd.makhachhang = kh.makhachhang
          WHERE ($1 <> '' AND kh.cccd = $1)
             OR kh.tenkh ILIKE $2 ESCAPE '\\'
             OR kh.email ILIKE $2 ESCAPE '\\'
             OR kh.sdt ILIKE $2 ESCAPE '\\'
             OR kh.cccd ILIKE $2 ESCAPE '\\'
          GROUP BY kh.makhachhang
        ),
        deduped AS (
          SELECT DISTINCT ON (
            CASE
              WHEN COALESCE(TRIM(cccd), '') <> '' THEN 'CCCD:' || TRIM(cccd)
              ELSE 'ID:' || id::text
            END
          ) *
          FROM matched
          ORDER BY
            CASE
              WHEN COALESCE(TRIM(cccd), '') <> '' THEN 'CCCD:' || TRIM(cccd)
              ELSE 'ID:' || id::text
            END,
            "hasAccount" DESC,
            "bookingCount" DESC,
            id ASC
        )
        SELECT
          id, "tenKhach", sdt, email, cccd, "diaChi", "loaiKhach", "trangThaiEkyc",
          "hasAccount", "bookingCount", "lastBookingAt"
        FROM deduped
        ORDER BY
          "exactRank" ASC,
          "bookingCount" DESC,
          "lastBookingAt" DESC NULLS LAST,
          id ASC
        LIMIT 8
      `,
      [exactCccd, like]
    );

    return result.rows.map((item) => ({
      ...item,
      label: `${item.tenKhach} · ${item.cccd || "Chua co CCCD"}`,
      bookingCount: Number(item.bookingCount || 0)
    }));
  }

  async createDirectBookingPaymentHold(rawInput: DirectBookingHoldInput) {
    const quote = await this.buildDirectBookingQuote(rawInput);
    const hold = directBookingHoldStore.create(quote.input, {
      roomAmount: quote.roomAmount,
      serviceAmount: quote.serviceAmount,
      discountAmount: quote.discountAmount,
      total: quote.total,
      depositAmount: quote.depositAmount
    });
    await sepayHoldRepository.saveDirectHold(hold);

    return {
      holdId: hold.id,
      content: hold.content,
      roomIds: hold.roomIds,
      roomAmount: quote.roomAmount,
      serviceAmount: quote.serviceAmount,
      discountAmount: quote.discountAmount,
      total: quote.total,
      depositAmount: quote.depositAmount,
      expiresAt: hold.expiresAt,
      paymentPending: true,
      paymentTransfer: buildSepayTransferPayload(hold.id, quote.depositAmount),
      roomAmountFormatted: formatMoney(quote.roomAmount),
      serviceAmountFormatted: formatMoney(quote.serviceAmount),
      discountAmountFormatted: formatMoney(quote.discountAmount),
      totalFormatted: formatMoney(quote.total),
      depositAmountFormatted: formatMoney(quote.depositAmount)
    };
  }

  async getDirectBookingHoldStatus(holdId: number) {
    const cleanId = Number(holdId || 0);
    const inFlight = inFlightDirectHoldFinalizations.get(cleanId);
    if (inFlight) {
      await inFlight.catch(() => null);
    }
    let hold = directBookingHoldStore.get(cleanId);
    if (!hold || hold.status !== "PAID") {
      const dbHold = await sepayHoldRepository.loadDirectHold(cleanId);
      if (dbHold) {
        hold = directBookingHoldStore.hydrate(dbHold);
      }
    }
    if (!hold) {
      return {
        holdId,
        status: "UNKNOWN",
        message: "Khong tim thay ma giu cho hoac da qua thoi gian luu trang thai."
      };
    }

    if (hold.status === "PENDING" && new Date(hold.expiresAt).getTime() >= Date.now()) {
      const apiPaidAmount = await sepayHoldRepository.checkSepayUserApiTransfer(hold.id, hold.summary.depositAmount);
      if (apiPaidAmount >= Math.round(hold.summary.depositAmount)) {
        await this.finalizeDirectBookingHold(hold, apiPaidAmount);
        hold = directBookingHoldStore.get(cleanId) || hold;
      }
    } else if (hold.status === "PENDING" && new Date(hold.expiresAt).getTime() < Date.now()) {
      const expired = directBookingHoldStore.expire(hold.id);
      if (expired) {
        hold = expired;
        await sepayHoldRepository.saveDirectHold(expired);
      }
    }

    return {
      holdId: hold.id,
      status: hold.status,
      transactionId: hold.transactionId || 0,
      bookingCode: hold.bookingCode || "",
      createdAccounts: hold.createdAccounts || [],
      expiresAt: hold.expiresAt,
      total: hold.summary.total,
      depositAmount: hold.summary.depositAmount,
      totalFormatted: formatMoney(hold.summary.total),
      depositAmountFormatted: formatMoney(hold.summary.depositAmount),
      message: hold.status === "PAID"
        ? "Thanh toan coc thanh cong. He thong da tao giao dich dat phong."
        : hold.status === "EXPIRED"
          ? "Ma giu cho da het han thanh toan."
          : "Dang cho SePay xac nhan tien coc."
    };
  }

  async finalizeDirectBookingHold(hold: DirectBookingHold, paidAmount: number) {
    const existingPromise = inFlightDirectHoldFinalizations.get(hold.id);
    if (existingPromise) {
      return existingPromise;
    }

    const latestHold = directBookingHoldStore.get(hold.id) || hold;
    if (latestHold.status !== "PENDING") {
      return {
        transactionId: latestHold.transactionId || 0,
        bookingCode: latestHold.bookingCode || "",
        createdAccounts: latestHold.createdAccounts || [],
        message: "Hold already handled."
      };
    }

    if (new Date(latestHold.expiresAt).getTime() < Date.now()) {
      const expired = directBookingHoldStore.expire(latestHold.id);
      if (expired) await sepayHoldRepository.saveDirectHold(expired);
      throw new HttpError(409, "Hold thanh toan da het han.");
    }

    if (Math.round(paidAmount) < Math.round(latestHold.summary.depositAmount)) {
      throw new HttpError(422, "So tien coc chua du.");
    }

    const execution = (async () => {
      const created = await this.createDirectBookingV2(latestHold.input, { hold: latestHold, paidAmount });
      const settledHold = directBookingHoldStore.get(latestHold.id);
      if (settledHold) {
        await sepayHoldRepository.saveDirectHold(settledHold);
      }
      void sendBookingConfirmationEmail({
        transactionId: created.transactionId,
        paidDepositAmount: Math.round(paidAmount),
        fallbackEmail: latestHold.input.leader_email || "",
        fallbackCustomerName: latestHold.input.leader_ten_kh || "",
        createdAccounts: created.createdAccounts || []
      });

      realtimeHub.publish({
        type: "booking_created_after_deposit",
        scopes: ["admin", "letan", "quanly", "ketoan"],
        data: {
          holdId: latestHold.id,
          transactionId: created.transactionId,
          bookingCode: created.bookingCode,
          total: created.total,
          depositAmount: latestHold.summary.depositAmount,
          totalFormatted: formatMoney(created.total),
          depositAmountFormatted: formatMoney(latestHold.summary.depositAmount),
          amount: Math.round(paidAmount)
        }
      });

      return {
        transactionId: created.transactionId,
        bookingCode: created.bookingCode,
        createdAccounts: created.createdAccounts,
        total: created.total,
        depositAmount: latestHold.summary.depositAmount,
        totalFormatted: formatMoney(created.total),
        depositAmountFormatted: formatMoney(latestHold.summary.depositAmount),
        message: "Deposit paid and booking created."
      };
    })();

    inFlightDirectHoldFinalizations.set(hold.id, execution);
    try {
      return await execution;
    } finally {
      if (inFlightDirectHoldFinalizations.get(hold.id) === execution) {
        inFlightDirectHoldFinalizations.delete(hold.id);
      }
    }
  }

  private async buildDirectBookingQuote(rawInput: DirectBookingHoldInput) {
    const input: DirectBookingHoldInput = {
      ...rawInput,
      room_ids: Array.from(new Set((rawInput.room_ids || []).map(Number).filter(Boolean))),
      services: (rawInput.services || [])
        .map((item) => ({
          service_id: Number(item?.service_id || 0),
          room_id: Number(item?.room_id || 0),
          quantity: Number(item?.quantity || 0),
          note: String(item?.note || "")
        }))
        .filter((item) => Number(item.service_id) > 0 && Number(item.quantity) > 0)
    };
    const { ngayDen, ngayDi } = this.validateDirectBookingDates(input.ngay_den, input.ngay_di);
    const roomIds = input.room_ids || [];
    if (!roomIds.length) {
      throw new HttpError(422, "Chua chon phong.");
    }

    await this.validateDirectBookingIdentity(input);

    const roomSearch = await this.searchDirectBookingRooms({
      ngay_den: ngayDen,
      ngay_di: ngayDi,
      so_nguoi: Math.max(1, Number(input.so_nguoi || 1))
    });
    const roomMap = new Map(roomSearch.items.map((item) => [Number(item.id), item]));
    for (const roomId of roomIds) {
      if (!roomMap.has(roomId)) {
        throw new HttpError(409, `Phong ${roomId} dang duoc giu hoac khong con san sang.`);
      }
    }

    let roomAmount = 0;
    for (const roomId of roomIds) {
      const roomMeta = roomMap.get(roomId)!;
      roomAmount += Number(roomMeta.gia || 0) * nightsBetween(ngayDen, ngayDi);
    }

    let serviceAmount = 0;
    for (const item of input.services || []) {
      const roomId = Number(item.room_id || 0);
      if (!roomIds.includes(roomId)) {
        throw new HttpError(422, "Dich vu phai gan voi mot phong trong booking.");
      }

      const serviceCatalog = await query<{ id: number; giaDichVu: number }>(
        `
          SELECT madichvu AS id, giadichvu AS "giaDichVu"
          FROM dichvu
          WHERE madichvu = $1
            AND trangthai = 'HoatDong'
          LIMIT 1
        `,
        [Number(item.service_id)]
      );
      if (!serviceCatalog.rows[0]) {
        throw new HttpError(422, `Dich vu ${item.service_id} khong hop le.`);
      }

      serviceAmount += Number(serviceCatalog.rows[0].giaDichVu || 0) * Math.max(1, Number(item.quantity || 1));
    }

    const discountAmount = await this.calculatePromotionDiscount(input.ma_khuyen_mai ? Number(input.ma_khuyen_mai) : null, roomAmount + serviceAmount);
    const total = Math.max(0, roomAmount + serviceAmount - discountAmount);

    return {
      input,
      roomAmount,
      serviceAmount,
      discountAmount,
      total,
      depositAmount: Math.ceil(total * 0.5)
    };
  }

  private async resolveExistingDirectBookingCustomer(
    customerMode: string | undefined,
    rawExistingId: number | undefined,
    leader: { cccd: string; sdt: string; email: string }
  ): Promise<{ id: number; cccd: string | null; sdt: string | null; email: string | null } | null> {
    if (String(customerMode || "") !== "existing") {
      return null;
    }

    const explicitId = Math.max(0, Number(rawExistingId || 0));
    if (explicitId > 0) {
      const selectedCustomer = await query<{ id: number; cccd: string | null; sdt: string | null; email: string | null }>(
        `
          SELECT makhachhang AS id, cccd, sdt, email
          FROM khachhang
          WHERE makhachhang = $1
          LIMIT 1
        `,
        [explicitId]
      );
      if (!selectedCustomer.rows[0]) {
        throw new HttpError(404, "Hồ sơ khách hàng cũ đã chọn không tồn tại.");
      }
      if (String(selectedCustomer.rows[0].cccd || "").trim() && String(selectedCustomer.rows[0].cccd || "").trim() !== leader.cccd) {
        throw new HttpError(409, "Số CCCD trên biểu mẫu không khớp với hồ sơ khách hàng cũ đã chọn.");
      }
      return selectedCustomer.rows[0];
    }

    const fallbackMatch = await query<{ id: number; cccd: string | null; sdt: string | null; email: string | null }>(
      `
        SELECT kh.makhachhang AS id, kh.cccd, kh.sdt, kh.email
        FROM khachhang kh
        WHERE kh.cccd = $1
        ORDER BY
          EXISTS (SELECT 1 FROM taikhoan tk WHERE tk.makhachhang = kh.makhachhang) DESC,
          kh.makhachhang ASC
        LIMIT 1
      `,
      [leader.cccd]
    );
    if (!fallbackMatch.rows[0]) {
      throw new HttpError(422, "Vui lòng tìm và bấm chọn hồ sơ khách cũ trong danh sách gợi ý.");
    }
    return fallbackMatch.rows[0];
  }

  private async validateDirectBookingIdentity(input: DirectBookingHoldInput) {
    const leader = {
      tenKhach: String(input.leader_ten_kh || "").trim(),
      cccd: String(input.leader_cccd || "").trim(),
      sdt: String(input.leader_sdt || "").trim(),
      email: String(input.leader_email || "").trim()
    };
    if (!leader.tenKhach) throw new HttpError(422, "Vui lòng nhập họ tên người đại diện.");
    if (!/^\d{9,12}$/.test(leader.cccd)) throw new HttpError(422, "Số CCCD người đại diện không hợp lệ.");
    if (!leader.sdt || !/^(0|\+84)\d{8,10}$/.test(leader.sdt)) throw new HttpError(422, "Số điện thoại người đại diện không hợp lệ.");
    if (!leader.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(leader.email)) throw new HttpError(422, "Địa chỉ Email người đại diện không hợp lệ.");

    const usedCccds = new Set<string>([leader.cccd]);
    for (const guest of input.room_guests || []) {
      const cccd = String(guest?.cccd || "").trim();
      if (cccd) {
        if (!/^\d{9,12}$/.test(cccd)) throw new HttpError(422, `Số CCCD khách phòng ${guest.room_id} không hợp lệ.`);
        if (usedCccds.has(cccd)) throw new HttpError(422, `Số CCCD bị trùng trên biểu mẫu: ${cccd}`);
        usedCccds.add(cccd);
      }
    }
    for (const member of input.members || []) {
      const cccd = String(member?.cccd || "").trim();
      if (cccd) {
        if (!/^\d{9,12}$/.test(cccd)) throw new HttpError(422, `Số CCCD thành viên đoàn không hợp lệ: ${cccd}`);
        if (usedCccds.has(cccd)) throw new HttpError(422, `Số CCCD bị trùng trên biểu mẫu: ${cccd}`);
        usedCccds.add(cccd);
      }
    }

    const existingCustomer = await this.resolveExistingDirectBookingCustomer(
      input.customer_mode,
      input.existing_customer_id,
      leader
    );
    if (existingCustomer) {
      input.customer_mode = "existing";
      input.existing_customer_id = existingCustomer.id;
    }

    await this.assertDirectBookingIdentifiersAvailable({
      leader,
      roomGuests: input.room_guests || [],
      members: input.members || [],
      excludedCustomerId: existingCustomer ? existingCustomer.id : 0,
      existingCustomer
    });
  }

  private async assertDirectBookingIdentifiersAvailable(input: {
    leader: { cccd?: string; sdt?: string; email?: string };
    roomGuests?: Array<{ cccd?: string; sdt?: string; email?: string }>;
    members?: Array<{ cccd?: string; sdt?: string; email?: string }>;
    excludedCustomerId?: number;
    existingCustomer?: { id: number; cccd: string | null; sdt: string | null; email: string | null } | null;
  }) {
    const excludedCustomerId = Math.max(0, Number(input.excludedCustomerId || input.existingCustomer?.id || 0));
    const existingCustomer = input.existingCustomer || null;
    const people = [input.leader, ...(input.roomGuests || []), ...(input.members || [])];
    const formCccds = new Set<string>();
    const formPhones = new Set<string>();
    const formEmails = new Set<string>();

    for (const person of people) {
      const cccd = String(person?.cccd || "").trim();
      const phone = this.normalizePhoneForCompare(person?.sdt || "");
      const email = String(person?.email || "").trim().toLowerCase();

      if (cccd) {
        if (formCccds.has(cccd)) {
          throw new HttpError(422, `Số CCCD bị trùng trên biểu mẫu: ${cccd}`);
        }
        formCccds.add(cccd);
      }
      if (phone) {
        if (formPhones.has(phone)) {
          throw new HttpError(422, `Số điện thoại bị trùng trên biểu mẫu: ${phone}`);
        }
        formPhones.add(phone);
      }
      if (email) {
        if (formEmails.has(email)) {
          throw new HttpError(422, `Địa chỉ Email bị trùng trên biểu mẫu: ${email}`);
        }
        formEmails.add(email);
      }
    }

    const dbCccds = new Set<string>();
    const dbPhones = new Set<string>();
    const dbEmails = new Set<string>();

    if (!existingCustomer) {
      const leaderCccd = String(input.leader?.cccd || "").trim();
      const leaderPhone = this.normalizePhoneForCompare(input.leader?.sdt || "");
      const leaderEmail = String(input.leader?.email || "").trim().toLowerCase();
      if (leaderCccd) dbCccds.add(leaderCccd);
      if (leaderPhone) dbPhones.add(leaderPhone);
      if (leaderEmail) dbEmails.add(leaderEmail);
    } else {
      const leaderPhone = this.normalizePhoneForCompare(input.leader?.sdt || "");
      const savedPhone = this.normalizePhoneForCompare(existingCustomer.sdt || "");
      if (leaderPhone && leaderPhone !== savedPhone) {
        dbPhones.add(leaderPhone);
      }
      const leaderEmail = String(input.leader?.email || "").trim().toLowerCase();
      const savedEmail = String(existingCustomer.email || "").trim().toLowerCase();
      if (leaderEmail && leaderEmail !== savedEmail) {
        dbEmails.add(leaderEmail);
      }
    }

    for (const extra of [...(input.roomGuests || []), ...(input.members || [])]) {
      const cccd = String(extra?.cccd || "").trim();
      const phone = this.normalizePhoneForCompare(extra?.sdt || "");
      const email = String(extra?.email || "").trim().toLowerCase();
      if (cccd) dbCccds.add(cccd);
      if (phone) dbPhones.add(phone);
      if (email) dbEmails.add(email);
    }

    if (dbCccds.size > 0 || dbPhones.size > 0 || dbEmails.size > 0) {
      const sameCitizenCccd = String(existingCustomer?.cccd || "").trim();
      const conflicts = await query<{
        makhachhang: number;
        tenkh: string | null;
        cccd: string | null;
        sdt: string | null;
        email: string | null;
      }>(
        `
          SELECT makhachhang, tenkh, cccd, sdt, email
          FROM khachhang
          WHERE ($1::int = 0 OR makhachhang <> $1::int)
            AND ($5::varchar = '' OR COALESCE(TRIM(cccd), '') <> $5::varchar)
            AND (
              (cardinality($2::varchar[]) > 0 AND cccd = ANY($2::varchar[]))
              OR (cardinality($3::varchar[]) > 0 AND regexp_replace(COALESCE(sdt, ''), '[^0-9]', '', 'g') = ANY($3::varchar[]))
              OR (cardinality($4::varchar[]) > 0 AND lower(COALESCE(email, '')) = ANY($4::varchar[]))
            )
          LIMIT 5
        `,
        [excludedCustomerId, [...dbCccds], [...dbPhones], [...dbEmails], sameCitizenCccd]
      );

      if (conflicts.rows.length) {
        const conflictLabels = new Set<string>();
        for (const row of conflicts.rows) {
          if (row.cccd && dbCccds.has(String(row.cccd))) conflictLabels.add(`CCCD ${row.cccd}`);
          const phone = this.normalizePhoneForCompare(row.sdt || "");
          if (phone && dbPhones.has(phone)) conflictLabels.add(`SĐT ${row.sdt}`);
          const email = String(row.email || "").trim().toLowerCase();
          if (email && dbEmails.has(email)) conflictLabels.add(`Email ${row.email}`);
        }

        if (existingCustomer) {
          throw new HttpError(
            409,
            `Thông tin vừa nhập thêm (${[...conflictLabels].join(", ") || "CCCD/SĐT/Email"}) đang trùng với một khách hàng khác. Vui lòng kiểm tra lại.`
          );
        }

        throw new HttpError(
          409,
          `Khách hàng này đã có hồ sơ trên hệ thống (${[...conflictLabels].join(", ") || "CCCD/SĐT/Email"}). Vui lòng chuyển sang mục "Khách cũ đã lưu trú" để chọn nhanh hồ sơ có sẵn.`
        );
      }
    }

    const usernameCandidates = [...dbPhones];
    if (!excludedCustomerId && usernameCandidates.length) {
      const accountConflicts = await query<{ username: string }>(
        `
          SELECT username
          FROM taikhoan
          WHERE lower(username) = ANY($1::varchar[])
          LIMIT 5
        `,
        [usernameCandidates.map((item) => item.toLowerCase())]
      );

      if (accountConflicts.rows.length) {
        throw new HttpError(
          409,
          `Số điện thoại ${accountConflicts.rows.map((item) => item.username).join(", ")} đã có tài khoản khách hàng. Vui lòng chuyển sang mục "Khách cũ đã lưu trú" để chọn hồ sơ.`
        );
      }
    }
  }

  async createDirectBookingV2(rawInput: {
    customer_mode?: string;
    existing_customer_id?: number;
    ngay_den?: string;
    ngay_di?: string;
    so_nguoi?: number;
    leader_ten_kh?: string;
    leader_cccd?: string;
    leader_sdt?: string;
    leader_email?: string;
    leader_diachi?: string;
    group_name?: string;
    ghi_chu?: string;
    ma_khuyen_mai?: number | null;
    room_ids?: number[];
    room_guests?: Array<{ room_id?: number; ten_khach?: string; cccd?: string; sdt?: string; email?: string; dia_chi?: string }>;
    members?: Array<{ ten_khach?: string; cccd?: string; sdt?: string; email?: string; dia_chi?: string }>;
    services?: Array<{ service_id?: number; room_id?: number; quantity?: number; note?: string }>;
  }, payment?: { hold: DirectBookingHold; paidAmount: number }) {
    const { ngayDen, ngayDi } = this.validateDirectBookingDates(rawInput.ngay_den, rawInput.ngay_di);
    const soNguoi = Math.max(1, Number(rawInput.so_nguoi || 1));
    const roomIds = Array.from(new Set((rawInput.room_ids || []).map(Number).filter(Boolean)));
    const leader = {
      tenKhach: String(rawInput.leader_ten_kh || "").trim(),
      cccd: String(rawInput.leader_cccd || "").trim(),
      sdt: String(rawInput.leader_sdt || "").trim(),
      email: String(rawInput.leader_email || "").trim(),
      diaChi: String(rawInput.leader_diachi || "").trim()
    };
    const roomGuests = (rawInput.room_guests || [])
      .map((item) => ({
        room_id: Number(item?.room_id || 0),
        ten_khach: String(item?.ten_khach || "").trim(),
        cccd: String(item?.cccd || "").trim(),
        sdt: String(item?.sdt || "").trim(),
        email: String(item?.email || "").trim(),
        dia_chi: String(item?.dia_chi || "").trim()
      }))
      .filter((item) => item.room_id > 0 && (item.ten_khach || item.cccd || item.email || item.sdt || item.dia_chi));
    const members = (rawInput.members || [])
      .map((item) => ({
        ten_khach: String(item?.ten_khach || "").trim(),
        cccd: String(item?.cccd || "").trim(),
        sdt: String(item?.sdt || "").trim(),
        email: String(item?.email || "").trim(),
        dia_chi: String(item?.dia_chi || "").trim()
      }))
      .filter((item) => item.ten_khach || item.cccd || item.email || item.sdt || item.dia_chi);
    const services = (rawInput.services || []).filter((item) => Number(item?.service_id) > 0 && Number(item?.quantity || 0) > 0);
    const maKhuyenMai = rawInput.ma_khuyen_mai ? Number(rawInput.ma_khuyen_mai) : null;
    const ghiChu = String(rawInput.ghi_chu || "").trim();
    const groupName = String(rawInput.group_name || "").trim();

    if (!leader.tenKhach) throw new HttpError(422, "Thieu ten truong doan.");
    if (!/^\d{9,12}$/.test(leader.cccd)) throw new HttpError(422, "CCCD truong doan khong hop le.");
    if (!leader.sdt || !/^(0|\+84)\d{8,10}$/.test(leader.sdt)) throw new HttpError(422, "SDT truong doan khong hop le.");
    if (!leader.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(leader.email)) throw new HttpError(422, "Email truong doan khong hop le.");
    if (!roomIds.length) throw new HttpError(422, "Chua chon phong.");

    const usedCccds = new Set<string>([leader.cccd]);
    const roomGuestMap = new Map<number, { tenKhach: string; cccd: string; sdt: string; email: string; diaChi: string }>();

    for (const guest of roomGuests) {
      if (!roomIds.includes(guest.room_id)) {
        throw new HttpError(422, `Khach theo phong ${guest.room_id} khong nam trong danh sach phong da chon.`);
      }
      if (!guest.ten_khach) {
        throw new HttpError(422, `Thieu ten khach phong ${guest.room_id}.`);
      }
      if (!/^\d{9,12}$/.test(String(guest.cccd))) {
        throw new HttpError(422, `CCCD khach phong ${guest.room_id} khong hop le.`);
      }
      if (guest.sdt && !/^(0|\+84)\d{8,10}$/.test(String(guest.sdt))) {
        throw new HttpError(422, `SDT khach phong ${guest.room_id} khong hop le.`);
      }
      if (guest.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(guest.email))) {
        throw new HttpError(422, `Email khach phong ${guest.room_id} khong hop le.`);
      }
      if (usedCccds.has(String(guest.cccd))) {
        throw new HttpError(422, `CCCD bi trung trong form: ${guest.cccd}`);
      }

      usedCccds.add(String(guest.cccd));
      roomGuestMap.set(guest.room_id, {
        tenKhach: guest.ten_khach,
        cccd: guest.cccd,
        sdt: guest.sdt,
        email: guest.email,
        diaChi: guest.dia_chi
      });
    }

    for (const member of members) {
      if (!member.ten_khach || !member.cccd) {
        throw new HttpError(422, "Thanh vien doan phai co ten va CCCD.");
      }
      if (!/^\d{9,12}$/.test(String(member.cccd))) {
        throw new HttpError(422, `CCCD thanh vien khong hop le: ${member.cccd}`);
      }
      if (usedCccds.has(String(member.cccd))) {
        throw new HttpError(422, `CCCD bi trung trong form: ${member.cccd}`);
      }
      usedCccds.add(String(member.cccd));
    }

    const resolvedExistingCustomer = await this.resolveExistingDirectBookingCustomer(
      rawInput.customer_mode,
      rawInput.existing_customer_id,
      leader
    );
    const resolvedExistingCustomerId = resolvedExistingCustomer ? resolvedExistingCustomer.id : 0;
    const useExistingCustomer = Boolean(resolvedExistingCustomer && resolvedExistingCustomerId > 0);

    await this.assertDirectBookingIdentifiersAvailable({
      leader,
      roomGuests,
      members,
      excludedCustomerId: resolvedExistingCustomerId,
      existingCustomer: resolvedExistingCustomer
    });

    const roomSearch = await this.searchDirectBookingRooms({ ngay_den: ngayDen, ngay_di: ngayDi, so_nguoi: soNguoi }, payment?.hold.id);
    const roomMap = new Map(roomSearch.items.map((item) => [item.id, item]));
    for (const roomId of roomIds) {
      if (!roomMap.has(roomId)) {
        throw new HttpError(409, `Phong ${roomId} khong con san sang de dat truc tiep.`);
      }
    }

    const created = await withTransaction(async (client) => {
      let maKhachHang = 0;
      if (useExistingCustomer) {
        const existingLeader = await client.query(
          `
            UPDATE khachhang
            SET tenkh = $2,
                sdt = COALESCE(NULLIF($3, ''), sdt),
                email = COALESCE(NULLIF($4, ''), email),
                diachi = COALESCE(NULLIF($5, ''), diachi),
                loaikhach = 'TruongDoan'
            WHERE makhachhang = $1
            RETURNING makhachhang
          `,
          [resolvedExistingCustomerId, leader.tenKhach, leader.sdt || "", leader.email || "", leader.diaChi || ""]
        ) as { rows: Array<{ makhachhang: number }> };
        if (!existingLeader.rows[0]) {
          throw new HttpError(404, "Khach hang cu da chon khong ton tai.");
        }
        maKhachHang = existingLeader.rows[0].makhachhang;
      } else {
        const leaderResult = await client.query(
          `
            INSERT INTO khachhang (tenkh, sdt, email, cccd, diachi, loaikhach, trangthaiekyc)
            VALUES ($1, $2, $3, $4, $5, 'TruongDoan', 'ChuaXacThuc')
            RETURNING makhachhang
          `,
          [leader.tenKhach, leader.sdt || null, leader.email, leader.cccd, leader.diaChi || null]
        ) as { rows: Array<{ makhachhang: number }> };
        maKhachHang = leaderResult.rows[0].makhachhang;
      }
      const groupResult = await client.query(
        `
          INSERT INTO doan (tendoan, matruongdoan, songuoi, ngayden, ngaydi, ghichu)
          VALUES ($1, $2, $3, $4::date, $5::date, $6)
          RETURNING madoan
        `,
        [groupName || `Doan cua ${leader.tenKhach}`, maKhachHang, soNguoi, ngayDen, ngayDi, ghiChu || null]
      ) as { rows: Array<{ madoan: number }> };
      const maDoan = groupResult.rows[0].madoan;

      const bookingCode = this.generateDirectBookingCode();
      const transactionResult = await client.query(
        `
          INSERT INTO giaodich (
            makhachhang,
            madoan,
            madatcho,
            ngaygiaodich,
            loaigiaodich,
            nguondat,
            tongtien,
            trangthai,
            phuongthucthanhtoan,
            ghichu,
            makhuyenmai
          )
          VALUES ($1, $2, $3, NOW(), 'ThueTrucTiep', 'LeTan', 0, 'Booked', 'ChuaThanhToan', $4, $5)
          RETURNING magiaodich
        `,
        [maKhachHang, maDoan, bookingCode, ghiChu || "Dat phong truc tiep V2 tu Node", maKhuyenMai]
      ) as { rows: Array<{ magiaodich: number }> };

      const maGiaoDich = transactionResult.rows[0].magiaodich;
      let tongPhong = 0;

      for (let index = 0; index < roomIds.length; index += 1) {
        const roomId = roomIds[index];
        const roomMeta = roomMap.get(roomId)!;
        const locked = await client.query(
          `
            UPDATE phong
            SET trangthai = 'Booked',
                trangthairealtime = 'Booked'
            WHERE maphong = $1
              AND trangthai IN ('Trong', 'Booked')
              AND COALESCE(NULLIF(tinhtrangphong::text, ''), 'Tot') = 'Tot'
              AND COALESCE(NULLIF(trangthairealtime::text, ''), 'Available') NOT IN ('Stayed', 'Cleaning', 'Maintenance')
              AND NOT EXISTS (
                SELECT 1
                FROM chitietgiaodich ct
                INNER JOIN giaodich gd ON gd.magiaodich = ct.magiaodich
                WHERE ct.maphong = phong.maphong
                  AND ct.trangthai IN ('Booked', 'CheckedIn')
                  AND gd.trangthai IN ('Booked', 'Stayed')
                  AND tstzrange(ct.ngaynhandukien, ct.ngaytradukien, '[)')
                    && tstzrange($2::timestamptz, $3::timestamptz, '[)')
              )
            RETURNING maphong
          `,
          [roomId, ngayDen, ngayDi]
        ) as { rowCount: number | null };

        if (!locked.rowCount) {
          throw new HttpError(409, `Phong ${roomMeta.soPhong} vua duoc dat boi giao dich khac.`);
        }

        const roomContact = roomGuestMap.get(roomId) || leader;
        const roomTotal = Number(roomMeta.gia) * nightsBetween(ngayDen, ngayDi);
        tongPhong += roomTotal;

        await client.query(
          `
            INSERT INTO chitietgiaodich (
              magiaodich, maphong, songuoi, ngaynhandukien, ngaytradukien,
              dongia, thanhtien, trangthai, tenkhach, cccd, sdt, email, makhuyenmai
            )
            VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz, $6, $7, 'Booked', $8, $9, $10, $11, $12)
          `,
          [maGiaoDich, roomId, soNguoi, ngayDen, ngayDi, roomMeta.gia, roomTotal, roomContact.tenKhach, roomContact.cccd, roomContact.sdt || null, roomContact.email || null, maKhuyenMai]
        );

        await client.query(
          `
            INSERT INTO booking_history (makhachhang, maphong, magiaodich, ngaydat, songuoi, dongia, ketqua)
            VALUES ($1, $2, $3, NOW(), $4, $5, 'Booked')
          `,
          [maKhachHang, roomId, maGiaoDich, soNguoi, roomMeta.gia]
        );

        await this.insertRoomStatusLog(client, roomId, "Trong", "Booked", maGiaoDich, "LeTan", "Dat phong truc tiep V2 thanh cong.");
      }

      let tongDichVu = 0;
      for (const item of services) {
        const serviceCatalog = await client.query(
          `
            SELECT madichvu AS id, tendichvu AS "tenDichVu", giadichvu AS "giaDichVu"
            FROM dichvu
            WHERE madichvu = $1
              AND trangthai = 'HoatDong'
            LIMIT 1
          `,
          [Number(item.service_id)]
        ) as { rows: Array<{ id: number; tenDichVu: string; giaDichVu: number }> };

        if (!serviceCatalog.rows[0]) {
          throw new HttpError(422, `Dich vu ${item.service_id} khong hop le.`);
        }

        const roomId = Number(item.room_id || 0);
        if (!roomIds.includes(roomId)) {
          throw new HttpError(422, "Dich vu phai gan voi mot phong trong booking.");
        }

        const quantity = Math.max(1, Number(item.quantity || 1));
        const total = Number(serviceCatalog.rows[0].giaDichVu) * quantity;
        tongDichVu += total;

        await client.query(
          `
            INSERT INTO chitietdichvu (magiaodich, maphong, madichvu, soluong, giaban, thanhtien, ghichu, trangthaidichvu)
            VALUES ($1, $2, $3, $4, $5, $6, $7, 'ChuaSuDung')
          `,
          [maGiaoDich, roomId, Number(item.service_id), quantity, serviceCatalog.rows[0].giaDichVu, total, item.note || null]
        );
      }

      let discount = 0;
      if (maKhuyenMai) {
        await expireOutdatedPromotions(client);
        const promotionResult = await client.query(
          `
            SELECT makhuyenmai AS id, mucuudai AS "mucUuDai", loaiuudai AS "loaiUuDai", doituong AS "doiTuong"
            FROM khuyenmai
            WHERE makhuyenmai = $1
              AND trangthai = 'DangApDung'
              AND (ngaybatdau IS NULL OR ngaybatdau <= CURRENT_DATE)
              AND (ngayketthuc IS NULL OR ngayketthuc >= CURRENT_DATE)
            LIMIT 1
          `,
          [maKhuyenMai]
        ) as { rows: Array<{ id: number; mucUuDai: number; loaiUuDai: string; doiTuong: string | null }> };

        const promotion = promotionResult.rows[0];
        if (!promotion) {
          throw new HttpError(422, "Khuyen mai da chon khong con trong thoi gian ap dung.");
        }

        if (promotion) {
          const subtotal = tongPhong + tongDichVu;
          const meta = this.parsePromotionMeta(promotion.doiTuong);
          if (subtotal >= meta.minAmount && !meta.blackoutDates.includes(this.toInputDate(new Date()))) {
            discount = promotion.loaiUuDai === "FIXED"
              ? Number(promotion.mucUuDai)
              : subtotal * (Number(promotion.mucUuDai) / 100);
            discount = Math.min(discount, subtotal);
          }
        }
      }

      const total = Math.max(0, tongPhong + tongDichVu - discount);
      const depositAmount = Math.ceil(total * 0.5);
      const expiresAt = new Date(Date.now() + SEPAY_HOLD_MINUTES * 60 * 1000);
      const sepayNote = payment
        ? appendNote(replaceSepayMetadata("", {
            content: payment.hold.content,
            expiresAt: payment.hold.expiresAt,
            depositAmount: payment.hold.summary.depositAmount,
            paidAmount: Math.round(payment.paidAmount),
            status: "PAID"
          }), buildSepayPaidNote(payment.paidAmount))
        : buildSepayMetadata(maGiaoDich, depositAmount, expiresAt);
      await client.query(
        `
          UPDATE giaodich
          SET tongtien = $2,
              phuongthucthanhtoan = CASE WHEN $4::boolean THEN 'ChuyenKhoan' ELSE phuongthucthanhtoan END,
              ghichu = CASE
                WHEN COALESCE(ghichu, '') = '' THEN $3
                ELSE ghichu || ' | ' || $3
              END
          WHERE magiaodich = $1
        `,
        [maGiaoDich, total, sepayNote, Boolean(payment)]
      );

      const accountPrefix = maDoan ? `D${String(maDoan).padStart(3, "0")}` : `GD${maGiaoDich}`;
      const createdAccounts = [];
      const leaderAccount = await this.ensureCustomerAccount(
        client,
        maKhachHang,
        this.normalizePhoneForCompare(leader.sdt) || `${accountPrefix}_Leader`
      );
      if (leaderAccount) {
        createdAccounts.push({ hoTen: leader.tenKhach, vaiTro: useExistingCustomer ? "Truong doan (khach cu, cap tai khoan moi)" : "Truong doan", ...leaderAccount });
      }

      for (let index = 0; index < roomGuests.length; index += 1) {
        const member = roomGuests[index];
        const memberResult = await client.query(
          `
            INSERT INTO khachhang (tenkh, sdt, email, cccd, diachi, loaikhach, trangthaiekyc)
            VALUES ($1, $2, $3, $4, $5, 'ThanhVien', 'ChuaXacThuc')
            RETURNING makhachhang
          `,
          [member.ten_khach, member.sdt || null, member.email || null, member.cccd, member.dia_chi || null]
        ) as { rows: Array<{ makhachhang: number }> };

        const account = await this.createCustomerAccount(client, memberResult.rows[0].makhachhang, `${accountPrefix}_M${index + 1}`);
        const roomLabel = roomMap.get(member.room_id)?.soPhong || `#${member.room_id}`;
        createdAccounts.push({ hoTen: String(member.ten_khach || ""), vaiTro: `Thanh vien (phong ${roomLabel})`, ...account });
      }

      if (!roomGuests.length) {
        for (let index = 0; index < members.length; index += 1) {
          const member = members[index];
          const memberResult = await client.query(
            `
              INSERT INTO khachhang (tenkh, sdt, email, cccd, diachi, loaikhach, trangthaiekyc)
              VALUES ($1, $2, $3, $4, $5, 'ThanhVien', 'ChuaXacThuc')
              RETURNING makhachhang
            `,
            [member.ten_khach, member.sdt || null, member.email || null, member.cccd, member.dia_chi || null]
          ) as { rows: Array<{ makhachhang: number }> };

          const account = await this.createCustomerAccount(client, memberResult.rows[0].makhachhang, `${accountPrefix}_M${index + 1}`);
          createdAccounts.push({ hoTen: String(member.ten_khach || ""), vaiTro: `Thanh vien ${index + 1}`, ...account });
        }
      }

      return {
        transactionId: maGiaoDich,
        bookingCode,
        customerId: maKhachHang,
        roomIds,
        roomAmount: tongPhong,
        serviceAmount: tongDichVu,
        discountAmount: discount,
        total,
        depositAmount,
        expiresAt: expiresAt.toISOString(),
        paymentTransfer: buildSepayTransferPayload(maGiaoDich, depositAmount),
        paymentPending: !payment,
        createdAccounts
      };
    });

    // Payment and booking were committed together; never retry creation after a view-query failure.
    if (payment) directBookingHoldStore.completeSnapshot(payment.hold, created.transactionId, created.bookingCode, created.createdAccounts);
    const { createdAccounts: _credentials, ...publicBooking } = created;
    realtimeHub.publish({
      type: "booking_created_direct_v2",
      scopes: ["admin", "letan", "quanly", "dichvu"],
      data: publicBooking
    });

    const detail = await this.getTransactionSnapshot(created.transactionId);
  return {
      ...created,
      roomAmountFormatted: formatMoney(created.roomAmount),
      serviceAmountFormatted: formatMoney(created.serviceAmount),
      discountAmountFormatted: formatMoney(created.discountAmount),
      totalFormatted: formatMoney(created.total),
      depositAmountFormatted: formatMoney(created.depositAmount),
      snapshot: detail
    };
  }

  private validateEditBookingInput(input: EditBookingFormInput) {
    if (!input.transactionId || input.transactionId <= 0) {
      throw new HttpError(422, "Thieu ma giao dich.");
    }

    if (!input.oldRoomId || input.oldRoomId <= 0 || !input.newRoomId || input.newRoomId <= 0) {
      throw new HttpError(422, "Vui long chon phong can sua.");
    }

    if (!input.tenKhach.trim() || input.tenKhach.trim().length < 2 || /\d/.test(input.tenKhach)) {
      throw new HttpError(422, "Ho ten truong doan khong hop le.");
    }

    if (!/^\d{9,12}$/.test(input.cccd.trim())) {
      throw new HttpError(422, "CMND/CCCD phai gom 9 den 12 so.");
    }

    if (!/^0\d{8,10}$/.test(input.sdt.trim())) {
      throw new HttpError(422, "So dien thoai khong hop le.");
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
      throw new HttpError(422, "Email khong hop le.");
    }

    if (!input.ngayDen || !input.ngayDi || new Date(input.ngayDi).getTime() <= new Date(input.ngayDen).getTime()) {
      throw new HttpError(422, "Ngay den va ngay di khong hop le.");
    }

    if (!input.soNguoi || input.soNguoi <= 0) {
      throw new HttpError(422, "So nguoi phai lon hon 0.");
    }
  }

  private validateAddRoomToBookingInput(input: AddRoomToBookingInput) {
    if (!input.transactionId || input.transactionId <= 0) {
      throw new HttpError(422, "Thieu ma giao dich.");
    }

    if (!input.roomId || input.roomId <= 0) {
      throw new HttpError(422, "Vui long chon phong can them.");
    }

    if (!input.tenKhach.trim() || input.tenKhach.trim().length < 2 || /\d/.test(input.tenKhach)) {
      throw new HttpError(422, "Ho ten khach o phong them khong hop le.");
    }

    if (!/^\d{9,12}$/.test(input.cccd.trim())) {
      throw new HttpError(422, "CMND/CCCD phong them phai gom 9 den 12 so.");
    }

    if (!/^0\d{8,10}$/.test(input.sdt.trim())) {
      throw new HttpError(422, "So dien thoai phong them khong hop le.");
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
      throw new HttpError(422, "Email phong them khong hop le.");
    }

    if (!input.ngayDen || !input.ngayDi || new Date(input.ngayDi).getTime() <= new Date(input.ngayDen).getTime()) {
      throw new HttpError(422, "Ngay den va ngay di cua phong them khong hop le.");
    }

    if (!input.soNguoi || input.soNguoi <= 0) {
      throw new HttpError(422, "So nguoi phong them phai lon hon 0.");
    }
  }

  private async findTransactionIdForEdit(keyword: string) {
    const normalized = keyword.trim().replace(/\D/g, "");
    if (!normalized) {
      throw new HttpError(422, "Vui lòng nhập mã giao dịch, mã đặt chỗ, CCCD hoặc số điện thoại.");
    }

    const maybeTransactionId = Number(normalized);
    if (Number.isSafeInteger(maybeTransactionId) && maybeTransactionId > 0 && maybeTransactionId <= 2147483647) {
      const transaction = await this.findTransactionById(maybeTransactionId);
      if (transaction?.maGiaoDich) {
        return transaction.maGiaoDich;
      }
    }

    const result = await query<{ maGiaoDich: number }>(
      `
        SELECT gd.magiaodich AS "maGiaoDich"
        FROM giaodich gd
        LEFT JOIN khachhang kh ON kh.makhachhang = gd.makhachhang
        LEFT JOIN doan d ON d.madoan = gd.madoan
        LEFT JOIN khachhang kh_td ON kh_td.makhachhang = d.matruongdoan
        WHERE regexp_replace(COALESCE(gd.madatcho, ''), '\\D', '', 'g') = $1
           OR regexp_replace(COALESCE(kh.cccd, ''), '\\D', '', 'g') = $1
           OR regexp_replace(COALESCE(kh.sdt, ''), '\\D', '', 'g') = $1
           OR regexp_replace(COALESCE(kh_td.cccd, ''), '\\D', '', 'g') = $1
           OR regexp_replace(COALESCE(kh_td.sdt, ''), '\\D', '', 'g') = $1
           OR EXISTS (
                SELECT 1
                FROM chitietgiaodich ct
                WHERE ct.magiaodich = gd.magiaodich
                  AND (
                    regexp_replace(COALESCE(ct.cccd, ''), '\\D', '', 'g') = $1
                    OR regexp_replace(COALESCE(ct.sdt, ''), '\\D', '', 'g') = $1
                  )
              )
        ORDER BY gd.ngaygiaodich DESC, gd.magiaodich DESC
        LIMIT 1
      `,
      [normalized]
    );

    return result.rows[0]?.maGiaoDich ?? null;
  }

  private async getCustomerForEdit(customerId: number | null) {
    if (!customerId) {
      return null;
    }

    const result = await query<{
      tenKhach: string | null;
      cccd: string | null;
      sdt: string | null;
      email: string | null;
    }>(
      `
        SELECT
          tenkh AS "tenKhach",
          cccd,
          sdt,
          email
        FROM khachhang
        WHERE makhachhang = $1
        LIMIT 1
      `,
      [customerId]
    );

    return result.rows[0] ?? null;
  }

  private async getRoomMeta(roomId: number) {
    const result = await query<{
      maKhachSan: number;
      soKhachToiDa: number;
      gia: number;
      trangThai: string;
      tinhTrangPhong: string | null;
      trangThaiRealtime: string | null;
    }>(
      `
        SELECT
          makhachsan AS "maKhachSan",
          sokhachtoida AS "soKhachToiDa",
          gia,
          trangthai AS "trangThai",
          tinhtrangphong AS "tinhTrangPhong",
          trangthairealtime AS "trangThaiRealtime"
        FROM phong
        WHERE maphong = $1
        LIMIT 1
      `,
      [roomId]
    );

    const row = result.rows[0];
    return row
      ? {
          maKhachSan: Number(row.maKhachSan || 0),
          soKhachToiDa: Number(row.soKhachToiDa || 1),
          gia: Number(row.gia || 0),
          trangThai: row.trangThai,
          tinhTrangPhong: row.tinhTrangPhong,
          trangThaiRealtime: row.trangThaiRealtime
        }
      : null;
  }

  private async getRoomsForEdit(
    ngayDen: string,
    ngayDi: string,
    soNguoi: number,
    currentRoomId: number,
    transactionId: number,
    hotelId: number
  ) {
    const result = await query<{
      maPhong: number;
      soPhong: string;
      loaiPhong: string;
      gia: number;
      soKhachToiDa: number;
    }>(
      `
        SELECT
          p.maphong AS "maPhong",
          p.sophong AS "soPhong",
          p.loaiphong AS "loaiPhong",
          p.gia,
          p.sokhachtoida AS "soKhachToiDa"
        FROM phong p
        WHERE (p.maphong = $4 OR (
            p.trangthai IN ('Trong', 'Booked')
            AND COALESCE(NULLIF(p.tinhtrangphong::text, ''), 'Tot') = 'Tot'
            AND COALESCE(NULLIF(p.trangthairealtime::text, ''), 'Available') NOT IN ('Stayed', 'Cleaning', 'Maintenance')
          ))
          AND ($6::int = 0 OR p.makhachsan = $6::int)
          AND p.sokhachtoida >= $3
          AND (
                p.maphong = $4
             OR NOT EXISTS (
                  SELECT 1
                  FROM chitietgiaodich ct
                  JOIN giaodich gd ON gd.magiaodich = ct.magiaodich
                  WHERE ct.maphong = p.maphong
                    AND NOT (ct.magiaodich = $5 AND ct.maphong = $4)
                    AND gd.trangthai IN ('Booked', 'Stayed')
                    AND ct.trangthai IN ('Booked', 'CheckedIn')
                    AND tstzrange(ct.ngaynhandukien, ct.ngaytradukien, '[)')
                      && tstzrange($1::timestamptz, $2::timestamptz, '[)')
                )
          )
        ORDER BY p.sophong ASC
      `,
      [ngayDen, ngayDi, soNguoi, currentRoomId, transactionId, hotelId]
    );

    return result.rows.map((room) => ({
      ...room,
      gia: Number(room.gia || 0),
      giaFormatted: formatMoney(Number(room.gia || 0)),
      selected: room.maPhong === currentRoomId
    }));
  }

  private async getRoomsForAdd(
    ngayDen: string,
    ngayDi: string,
    soNguoi: number,
    hotelId: number
  ) {
    const result = await query<{
      maPhong: number;
      soPhong: string;
      loaiPhong: string;
      gia: number;
      soKhachToiDa: number;
    }>(
      `
        SELECT
          p.maphong AS "maPhong",
          p.sophong AS "soPhong",
          p.loaiphong AS "loaiPhong",
          p.gia,
          p.sokhachtoida AS "soKhachToiDa"
        FROM phong p
        WHERE p.trangthai IN ('Trong', 'Booked')
          AND ($4::int = 0 OR p.makhachsan = $4::int)
          AND COALESCE(NULLIF(p.tinhtrangphong::text, ''), 'Tot') = 'Tot'
          AND COALESCE(NULLIF(p.trangthairealtime::text, ''), 'Available') NOT IN ('Stayed', 'Cleaning', 'Maintenance')
          AND p.sokhachtoida >= $3
          AND NOT EXISTS (
            SELECT 1
            FROM chitietgiaodich ct
            JOIN giaodich gd ON gd.magiaodich = ct.magiaodich
            WHERE ct.maphong = p.maphong
              AND gd.trangthai IN ('Booked', 'Stayed')
              AND ct.trangthai IN ('Booked', 'CheckedIn')
              AND tstzrange(ct.ngaynhandukien, ct.ngaytradukien, '[)')
                && tstzrange($1::timestamptz, $2::timestamptz, '[)')
          )
        ORDER BY p.sokhachtoida ASC, p.sophong ASC
      `,
      [ngayDen, ngayDi, soNguoi, hotelId]
    );

    return result.rows.map((room) => ({
      ...room,
      gia: Number(room.gia || 0),
      soKhachToiDa: Number(room.soKhachToiDa || 1),
      giaFormatted: formatMoney(Number(room.gia || 0))
    }));
  }

  private async assertRoomAvailableForEdit(
    newRoomId: number,
    transactionId: number,
    oldRoomId: number,
    ngayDen: string,
    ngayDi: string
  ) {
    const overlap = await query<{ total: number }>(
      `
        SELECT COUNT(*)::int AS total
        FROM chitietgiaodich ct
        JOIN giaodich gd ON gd.magiaodich = ct.magiaodich
        WHERE ct.maphong = $1
          AND NOT (ct.magiaodich = $2 AND ct.maphong = $3)
          AND gd.trangthai IN ('Booked', 'Stayed')
          AND ct.trangthai IN ('Booked', 'CheckedIn')
          AND tstzrange(ct.ngaynhandukien, ct.ngaytradukien, '[)')
            && tstzrange($4::timestamptz, $5::timestamptz, '[)')
      `,
      [newRoomId, transactionId, oldRoomId, ngayDen, ngayDi]
    );

    if (Number(overlap.rows[0]?.total ?? 0) > 0) {
      throw new HttpError(409, "Phong moi bi trung lich voi giao dich khac.");
    }

    if (newRoomId === oldRoomId) {
      return;
    }

    const status = await query<{ total: number }>(
      `
        SELECT COUNT(*)::int AS total
        FROM phong
        WHERE maphong = $1
          AND trangthai IN ('Trong', 'Booked')
          AND COALESCE(NULLIF(tinhtrangphong::text, ''), 'Tot') = 'Tot'
          AND COALESCE(NULLIF(trangthairealtime::text, ''), 'Available') NOT IN ('Stayed', 'Cleaning', 'Maintenance')
      `,
      [newRoomId]
    );

    if (Number(status.rows[0]?.total ?? 0) <= 0) {
      throw new HttpError(409, "Phong moi chua san sang de doi: phong phai trong, tot va realtime Available.");
    }
  }

  private async getTransactionServices(transactionId: number) {
    const result = await query<ServiceRow>(
      `
        SELECT
          ctdv.mactdv AS "maCtDv",
          ctdv.madichvu AS "maDichVu",
          ctdv.maphong AS "maPhong",
          dv.tendichvu AS "tenDichVu",
          ctdv.soluong AS "soLuong",
          COALESCE(NULLIF(ctdv.giaban, 0), dv.giadichvu, 0) AS "giaBan",
          COALESCE(ctdv.thanhtien, ctdv.soluong * COALESCE(NULLIF(ctdv.giaban, 0), dv.giadichvu, 0), 0) AS "thanhTien",
          ctdv.trangthaidichvu AS "trangThaiDichVu",
          ctdv.ghichu AS "ghiChu"
        FROM chitietdichvu ctdv
        INNER JOIN dichvu dv ON dv.madichvu = ctdv.madichvu
        WHERE ctdv.magiaodich = $1
        ORDER BY ctdv.mactdv ASC
      `,
      [transactionId]
    );

    return result.rows.map((row) => ({
      ...row,
      soLuong: Number(row.soLuong || 0),
      giaBan: Number(row.giaBan || 0),
      thanhTien: Number(row.thanhTien || 0)
    }));
  }

  private async getActiveServiceCatalog() {
    const result = await query<DirectServiceCatalogRow>(
      `
        SELECT
          madichvu AS id,
          tendichvu AS "tenDichVu",
          giadichvu AS "giaDichVu"
        FROM dichvu
        WHERE trangthai = 'HoatDong'
        ORDER BY tendichvu ASC, madichvu ASC
      `
    );

    return result.rows.map((row) => ({
      ...row,
      giaDichVu: Number(row.giaDichVu || 0)
    }));
  }

  private async getPromotionForTransaction(promotionId: number | null, client?: { query: typeof query }) {
    if (!promotionId) {
      return {
        id: null,
        label: "Không áp dụng",
        value: 0,
        type: "PERCENT",
        meta: { minAmount: 0, blackoutDates: [] }
      };
    }

    const result = await (client ?? { query }).query<{
      id: number;
      tenChuongTrinh: string;
      mucUuDai: number;
      loaiUuDai: string;
      doiTuong: string | null;
    }>(
      `
        SELECT
          makhuyenmai AS id,
          tenchuongtrinh AS "tenChuongTrinh",
          mucuudai AS "mucUuDai",
          loaiuudai AS "loaiUuDai",
          doituong AS "doiTuong"
        FROM khuyenmai
        WHERE makhuyenmai = $1
        LIMIT 1
      `,
      [promotionId]
    );

    const promotion = result.rows[0];
    if (!promotion) {
      return {
        id: null,
        label: "Không áp dụng",
        value: 0,
        type: "PERCENT",
        meta: { minAmount: 0, blackoutDates: [] }
      };
    }

    const value = Number(promotion.mucUuDai || 0);
    const type = String(promotion.loaiUuDai || "PERCENT").toUpperCase();
    const suffix = type === "FIXED" ? "d" : "%";
    return {
      id: promotion.id,
      name: promotion.tenChuongTrinh,
      value,
      type,
      meta: this.parsePromotionMeta(promotion.doiTuong),
      label: `${promotion.tenChuongTrinh} (${value}${suffix})`
    };
  }

  private mapActivityRoom(row: FrontdeskActivityRoomRow, now: Date, action: "checkin" | "checkout") {
    const targetDate = new Date(action === "checkin" ? row.ngayNhanDuKien || "" : row.ngayTraDuKien || "");
    const diffMs = Number.isNaN(targetDate.getTime()) ? 0 : targetDate.getTime() - now.getTime();
    const absHours = Math.max(0, Math.ceil(Math.abs(diffMs) / (1000 * 60 * 60)));
    const timeDelta = Number.isNaN(targetDate.getTime())
      ? "Chưa có mốc giờ"
      : diffMs < 0
        ? `Quá hạn ${absHours >= 24 ? `${Math.ceil(absHours / 24)} ngày` : `${Math.max(1, absHours)} giờ`}`
        : `Còn ${absHours >= 24 ? `${Math.ceil(absHours / 24)} ngày` : `${Math.max(1, absHours)} giờ`}`;

    return {
      transactionId: row.maGiaoDich,
      roomId: row.maPhong,
      detailId: row.maCtgd,
      roomLabel: `P${row.soPhong}`,
      roomType: row.loaiPhong,
      customerName: row.tenKhach || "Khách hàng",
      phone: row.sdt || "",
      cccd: row.cccd || "",
      checkinLabel: formatDate(row.ngayNhanDuKien, "DD/MM/YYYY HH:mm"),
      checkoutLabel: formatDate(row.ngayTraDuKien, "DD/MM/YYYY HH:mm"),
      checkedInAtLabel: formatDate(row.ngayCheckIn, "DD/MM/YYYY HH:mm"),
      totalFormatted: formatMoney(row.tongTien),
      status: row.trangThaiGiaoDich,
      timeDelta,
      actionHref: action === "checkin"
        ? `/frontdesk/checkin?keyword=${encodeURIComponent(String(row.maGiaoDich))}`
        : `/frontdesk/checkout-v2?keyword=${encodeURIComponent(String(row.maGiaoDich))}&selected_room=${encodeURIComponent(String(row.maPhong))}`,
      editHref: `/frontdesk/edit-booking?keyword=${encodeURIComponent(String(row.maGiaoDich))}`
    };
  }

  private async calculateEditMoney(transactionId: number, selectedRoomId: number) {
    const [rooms, services, transaction] = await Promise.all([
      this.getTransactionRooms(transactionId),
      this.getTransactionServices(transactionId),
      this.findTransactionById(transactionId)
    ]);

    const roomTotal = rooms
      .filter((room) => ["Booked", "CheckedIn", "Stayed"].includes(room.trangThai))
      .reduce((sum, room) => {
        const nights = Math.max(1, nightsBetween(this.toInputDate(room.ngayNhanDuKien), this.toInputDate(room.ngayTraDuKien)));
        const unitPrice = Number(room.donGia || 0) > 0
          ? Number(room.donGia)
          : Math.max(0, Number(room.thanhTien || 0) / nights);
        return sum + unitPrice * nights;
      }, 0);

    const serviceTotal = services.reduce((sum, service) => sum + Number(service.thanhTien || 0), 0);
    const beforeDiscount = roomTotal + serviceTotal;
    const discount = await this.calculatePromotionDiscount(transaction?.maKhuyenMai ?? null, beforeDiscount);
    const selectedRoom = rooms.find((room) => room.maPhong === selectedRoomId);

    return {
      donGiaHienTai: Number(selectedRoom?.donGia || 0),
      tongPhong: roomTotal,
      tongDV: serviceTotal,
      tongTruocGiam: beforeDiscount,
      tienGiam: discount,
      thanhTien: Math.max(0, beforeDiscount - discount),
      donGiaHienTaiFormatted: formatMoney(Number(selectedRoom?.donGia || 0)),
      tongPhongFormatted: formatMoney(roomTotal),
      tongDVFormatted: formatMoney(serviceTotal),
      tongTruocGiamFormatted: formatMoney(beforeDiscount),
      tienGiamFormatted: formatMoney(discount),
      thanhTienFormatted: formatMoney(Math.max(0, beforeDiscount - discount))
    };
  }

  private async calculatePromotionDiscount(promotionId: number | null, totalBeforeDiscount: number, client?: { query: typeof query }) {
    if (!promotionId || totalBeforeDiscount <= 0) {
      return 0;
    }

    const promotion = await this.getPromotionForTransaction(promotionId, client);
    const value = Number(promotion.value || 0);
    if (value <= 0) {
      return 0;
    }
    if (promotion.meta?.minAmount && totalBeforeDiscount < promotion.meta.minAmount) {
      return 0;
    }
    if (promotion.meta?.blackoutDates?.includes(this.toInputDate(new Date()))) {
      return 0;
    }

    const type = String(promotion.type || "PERCENT").toUpperCase();
    const discount = type === "FIXED"
      ? value
      : (totalBeforeDiscount * value) / 100;

    return Math.min(totalBeforeDiscount, Math.max(0, discount));
  }

  private parsePromotionMeta(rawValue: string | null | undefined) {
    try {
      const parsed = JSON.parse(String(rawValue || ""));
      return {
        minAmount: Math.max(0, Number(parsed.minAmount || 0)),
        blackoutDates: Array.isArray(parsed.blackoutDates) ? parsed.blackoutDates.map((item: unknown) => String(item)) : []
      };
    } catch (_error) {
      return {
        minAmount: 0,
        blackoutDates: []
      };
    }
  }

  private async syncEditServices(
    client: any,
    transactionId: number,
    roomId: number,
    services: Record<string, string | number>,
    serviceRooms: Record<string, string | number>,
    removeServices: number[]
  ) {
    const removeIds = new Set(removeServices.map((id) => Number(id)).filter((id) => id > 0));
    const roomResult = await client.query(
      `
        SELECT maphong
        FROM chitietgiaodich
        WHERE magiaodich = $1
          AND trangthai IN ('Booked', 'CheckedIn')
      `,
      [transactionId]
    ) as { rows: Array<{ maphong: number }> };
    const validRoomIds = new Set(roomResult.rows.map((row) => Number(row.maphong)).filter((id) => id > 0));

    for (const [rawServiceId, rawQty] of Object.entries(services)) {
      const serviceId = Number(rawServiceId);
      const qty = Math.max(0, Number(rawQty || 0));
      if (!serviceId) {
        continue;
      }

      if (qty <= 0) {
        removeIds.add(serviceId);
        continue;
      }

      // Quantity > 0 always wins over a stale remove flag from older rendered forms/browser cache.
      removeIds.delete(serviceId);

      const service = await client.query(
        "SELECT giadichvu FROM dichvu WHERE madichvu = $1 LIMIT 1",
        [serviceId]
      ) as { rows: Array<{ giadichvu: number }> };
      const unitPrice = Number(service.rows[0]?.giadichvu || 0);
      if (!unitPrice) {
        continue;
      }

      const targetRoomId = Number(serviceRooms[String(serviceId)] || roomId);
      if (!validRoomIds.has(targetRoomId)) {
        throw new HttpError(422, "Phong nhan dich vu khong nam trong giao dich.");
      }

      const existing = await client.query(
        `
          SELECT mactdv
          FROM chitietdichvu
          WHERE magiaodich = $1
            AND madichvu = $2
          LIMIT 1
        `,
        [transactionId, serviceId]
      ) as { rows: Array<{ mactdv: number }> };

      if (existing.rows[0]) {
        await client.query(
          `
            UPDATE chitietdichvu
            SET soluong = $3,
                giaban = $4,
                thanhtien = $5,
                maphong = $6
            WHERE magiaodich = $1
              AND madichvu = $2
          `,
          [transactionId, serviceId, qty, unitPrice, unitPrice * qty, targetRoomId]
        );
      } else {
        await client.query(
          `
            INSERT INTO chitietdichvu
              (magiaodich, maphong, madichvu, soluong, giaban, thanhtien, ghichu)
            VALUES ($1, $2, $3, $4, $5, $6, '')
          `,
          [transactionId, targetRoomId, serviceId, qty, unitPrice, unitPrice * qty]
        );
      }
    }

    for (const serviceId of removeIds) {
      await client.query(
        `
          DELETE FROM chitietdichvu
          WHERE magiaodich = $1
            AND madichvu = $2
        `,
        [transactionId, serviceId]
      );
    }
  }

  private async recalculateTransactionWithPromotion(client: any, transactionId: number, promotionId: number | null) {
    const result = await client.query(
      `
        SELECT
          COALESCE((
            SELECT SUM(
              GREATEST(
                1,
                CEIL(EXTRACT(EPOCH FROM (ct.ngaytradukien - ct.ngaynhandukien)) / 86400)
              ) * COALESCE(NULLIF(ct.dongia, 0), p.gia, 0)
              + COALESCE(ct.tienphuthu, 0)
              + COALESCE(ct.tienboithuong, 0)
            )
            FROM chitietgiaodich ct
            INNER JOIN phong p ON p.maphong = ct.maphong
            WHERE ct.magiaodich = $1
              AND ct.trangthai IN ('Booked', 'CheckedIn')
          ), 0) AS "roomTotal",
          COALESCE((
            SELECT SUM(ctdv.soluong * COALESCE(NULLIF(ctdv.giaban, 0), dv.giadichvu, 0))
            FROM chitietdichvu ctdv
            INNER JOIN dichvu dv ON dv.madichvu = ctdv.madichvu
            WHERE ctdv.magiaodich = $1
          ), 0) AS "serviceTotal"
      `,
      [transactionId]
    ) as { rows: Array<{ roomTotal: number; serviceTotal: number }> };

    const roomTotal = Number(result.rows[0]?.roomTotal || 0);
    const serviceTotal = Number(result.rows[0]?.serviceTotal || 0);
    const beforeDiscount = roomTotal + serviceTotal;
    const discount = await this.calculatePromotionDiscount(promotionId, beforeDiscount, client);

    return {
      roomTotal,
      serviceTotal,
      beforeDiscount,
      discount,
      total: Math.max(0, beforeDiscount - discount)
    };
  }

  private async recalculateCheckoutTransactionTotal(client: any, transactionId: number, promotionId: number | null) {
    const result = await client.query(
      `
        SELECT
          COALESCE((
            SELECT SUM(
              COALESCE(ct.thanhtien, 0)
              + COALESCE(ct.tienphuthu, 0)
              + COALESCE(ct.tienboithuong, 0)
            )
            FROM chitietgiaodich ct
            WHERE ct.magiaodich = $1
              AND ct.trangthai IN ('Booked', 'CheckedIn', 'CheckedOut')
          ), 0) AS "roomTotal",
          COALESCE((
            SELECT SUM(COALESCE(ctdv.thanhtien, ctdv.soluong * COALESCE(NULLIF(ctdv.giaban, 0), dv.giadichvu, 0), 0))
            FROM chitietdichvu ctdv
            INNER JOIN dichvu dv ON dv.madichvu = ctdv.madichvu
            WHERE ctdv.magiaodich = $1
          ), 0) AS "serviceTotal"
      `,
      [transactionId]
    ) as { rows: Array<{ roomTotal: number; serviceTotal: number }> };

    const roomTotal = Number(result.rows[0]?.roomTotal || 0);
    const serviceTotal = Number(result.rows[0]?.serviceTotal || 0);
    const beforeDiscount = roomTotal + serviceTotal;
    const discount = await this.calculatePromotionDiscount(promotionId, beforeDiscount, client);

    return {
      roomTotal,
      serviceTotal,
      beforeDiscount,
      discount,
      total: Math.max(0, beforeDiscount - discount)
    };
  }

  private toInputDate(value: string | Date | null | undefined) {
    if (!value) {
      return "";
    }

    if (typeof value === "string") {
      const direct = value.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
      if (direct) {
        return direct;
      }
    }

    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "";
    }

    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);
    const byType = new Map(parts.map((part) => [part.type, part.value]));
    return `${byType.get("year")}-${byType.get("month")}-${byType.get("day")}`;
  }

  private evaluateCheckInEligibility(rooms: Array<RoomStayRow & { ngayNhanLabel?: string; soPhong?: string }>, selectedRoomIds: number[]) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const errors: string[] = [];
    const eligibleRoomIds: number[] = [];
    const wrongStatus: string[] = [];
    const tooSoon: string[] = [];
    const overdue: string[] = [];

    for (const roomId of selectedRoomIds) {
      const room = rooms.find((item) => item.maPhong === roomId);
      const label = room?.soPhong || `#${roomId}`;

      if (!room || room.trangThai !== "Booked") {
        wrongStatus.push(label);
        continue;
      }

      const dateOnly = this.toInputDate(room.ngayNhanDuKien);
      const planned = dateOnly ? new Date(`${dateOnly}T00:00:00`) : null;
      if (!planned || Number.isNaN(planned.getTime())) {
        overdue.push(label);
        continue;
      }

      const diffDays = Math.round((planned.getTime() - today.getTime()) / 86400000);
      if (diffDays > 0) {
        tooSoon.push(label);
        continue;
      }

      if (diffDays < -1) {
        overdue.push(label);
        continue;
      }

      eligibleRoomIds.push(roomId);
    }

    if (wrongStatus.length) {
      errors.push(`Cac phong khong o trang thai Booked: ${wrongStatus.join(", ")}.`);
    }

    if (tooSoon.length) {
      errors.push(`Chua den ngay nhan: ${tooSoon.join(", ")}.`);
    }

    if (overdue.length) {
      errors.push(`Cac phong da qua han check-in: ${overdue.join(", ")}.`);
    }

    return {
      errors,
      eligibleRoomIds
    };
  }

  private async findTransactionById(transactionId: number, client?: { query: typeof query }) {
    if (!transactionId || transactionId <= 0) {
      return null;
    }

    const result = await (client ?? { query }).query<TransactionLookupRow>(
      `
        SELECT
          gd.magiaodich AS "maGiaoDich",
          gd.makhachhang AS "maKhachHang",
          gd.makhuyenmai AS "maKhuyenMai",
          gd.madatcho AS "maDatCho",
          gd.trangthai AS "trangThai",
          gd.tongtien AS "tongTien",
          gd.phuongthucthanhtoan AS "phuongThucThanhToan",
          gd.ngaygiaodich AS "ngayGiaoDich",
          gd.ghichu AS "ghiChu",
          COUNT(DISTINCT ct.maphong)::int AS "roomCount",
          string_agg(DISTINCT p.sophong, ', ' ORDER BY p.sophong) AS "roomSummary",
          COALESCE(MAX(kh.tenkh), MAX(ct.tenkhach)) AS "customerName",
          COALESCE(MAX(kh.sdt), MAX(ct.sdt)) AS "customerPhone",
          COALESCE(MAX(kh.email), MAX(ct.email)) AS "customerEmail",
          COALESCE(MAX(kh.cccd), MAX(ct.cccd)) AS cccd
        FROM giaodich gd
        LEFT JOIN khachhang kh ON kh.makhachhang = gd.makhachhang
        LEFT JOIN chitietgiaodich ct ON ct.magiaodich = gd.magiaodich
        LEFT JOIN phong p ON p.maphong = ct.maphong
        WHERE gd.magiaodich = $1
        GROUP BY gd.magiaodich
      `,
      [transactionId]
    );

    return result.rows[0] ?? null;
  }

  private async getTransactionRooms(transactionId: number, client?: { query: typeof query }) {
    const result = await (client ?? { query }).query<RoomStayRow>(
      `
        SELECT
          ct.mactgd AS "maCtgd",
          ct.maphong AS "maPhong",
          ct.songuoi AS "soNguoi",
          p.makhachsan AS "maKhachSan",
          p.sophong AS "soPhong",
          p.loaiphong AS "loaiPhong",
          p.sokhachtoida AS "soKhachToiDa",
          COALESCE(NULLIF(ct.dongia, 0), p.gia, 0) AS "donGia",
          ct.trangthai AS "trangThai",
          p.tinhtrangphong AS "tinhTrangPhong",
          ct.ngaynhandukien AS "ngayNhanDuKien",
          ct.ngaytradukien AS "ngayTraDuKien",
          ct.ngaycheckin AS "ngayCheckIn",
          ct.ngaycheckout AS "ngayCheckOut",
          ct.thanhtien AS "thanhTien",
          ct.tienphuthu AS "tienPhuThu",
          ct.tienboithuong AS "tienBoiThuong",
          ct.tenkhach AS "tenKhach",
          ct.cccd,
          ct.sdt,
          ct.email,
          ks.tenkhachsan AS "hotelName",
          ks.tinhthanh AS "hotelCity"
        FROM chitietgiaodich ct
        INNER JOIN phong p ON p.maphong = ct.maphong
        INNER JOIN khachsan ks ON ks.makhachsan = p.makhachsan
        WHERE ct.magiaodich = $1
        ORDER BY p.sophong ASC
      `,
      [transactionId]
    );

    return result.rows;
  }

  private async getRoomDetail(transactionId: number, roomId: number, client?: { query: typeof query }) {
    const rooms = await this.getTransactionRooms(transactionId, client);
    return rooms.find((item) => item.maPhong === roomId) ?? null;
  }

  private async getRoomServices(transactionId: number, roomId: number, client?: { query: typeof query }) {
    const result = await (client ?? { query }).query<ServiceRow>(
      `
        SELECT
          MIN(ctdv.mactdv) AS "maCtDv",
          ctdv.madichvu AS "maDichVu",
          ctdv.maphong AS "maPhong",
          dv.tendichvu AS "tenDichVu",
          SUM(COALESCE(ctdv.soluong, 0))::int AS "soLuong",
          COALESCE(NULLIF(ctdv.giaban, 0), dv.giadichvu, 0) AS "giaBan",
          SUM(
            COALESCE(
              ctdv.thanhtien,
              COALESCE(ctdv.soluong, 0) * COALESCE(NULLIF(ctdv.giaban, 0), dv.giadichvu, 0),
              0
            )
          ) AS "thanhTien",
          CASE
            WHEN BOOL_OR(ctdv.trangthaidichvu = 'DangSuDung') THEN 'DangSuDung'
            WHEN BOOL_OR(ctdv.trangthaidichvu = 'ChuaSuDung') THEN 'ChuaSuDung'
            ELSE 'DaSuDung'
          END AS "trangThaiDichVu",
          STRING_AGG(DISTINCT NULLIF(ctdv.ghichu, ''), ' | ') AS "ghiChu"
        FROM chitietdichvu ctdv
        INNER JOIN dichvu dv ON dv.madichvu = ctdv.madichvu
        WHERE ctdv.magiaodich = $1
          AND (
            ctdv.maphong = $2
            OR (
              ctdv.maphong IS NULL
              AND 1 = (
                SELECT COUNT(*)::int
                FROM chitietgiaodich ct
                WHERE ct.magiaodich = $1
                  AND ct.trangthai IN ('Booked', 'CheckedIn', 'CheckedOut')
              )
            )
          )
        GROUP BY
          ctdv.madichvu,
          ctdv.maphong,
          dv.tendichvu,
          COALESCE(NULLIF(ctdv.giaban, 0), dv.giadichvu, 0)
        ORDER BY MIN(ctdv.mactdv) ASC
      `,
      [transactionId, roomId]
    );

    return result.rows;
  }

  private annotateServiceSource(service: ServiceRow): AnnotatedServiceRow {
    const rawNote = String(service.ghiChu || "").trim();
    const isAiPrefill = rawNote.startsWith(AI_SERVICE_NOTE_MARKER);
    const cleanNote = isAiPrefill
      ? rawNote.slice(AI_SERVICE_NOTE_MARKER.length).trim()
      : rawNote;

    return {
      ...service,
      cleanNote,
      source: isAiPrefill ? "ai_preselect" : "manual",
      sourceLabel: isAiPrefill ? "AI preselect" : "Thu cong"
    };
  }

  private damageFeeForCondition(condition: RoomCondition) {
    switch (condition) {
      case "HuHaiNhe":
        return 500000;
      case "HuHaiNang":
        return 1000000;
      default:
        return 0;
    }
  }

  private coerceRoomCondition(condition: RoomCondition | string | null | undefined, fallback: RoomCondition): RoomCondition {
    const normalized = String(condition || "").trim();
    if (["Tot", "CanVeSinh", "HuHaiNhe", "HuHaiNang", "DangBaoTri"].includes(normalized)) {
      return normalized as RoomCondition;
    }

    return fallback;
  }

  private requireRoomCondition(condition: RoomCondition | string | null | undefined): RoomCondition {
    const normalized = String(condition || "").trim();
    if (["Tot", "CanVeSinh", "HuHaiNhe", "HuHaiNang", "DangBaoTri"].includes(normalized)) {
      return normalized as RoomCondition;
    }

    throw new HttpError(422, "Tinh trang phong khi checkout khong hop le.");
  }

  private roomStatusForCondition(condition: RoomCondition | string | null | undefined) {
    switch (condition) {
      case "HuHaiNhe":
      case "HuHaiNang":
      case "DangBaoTri":
        return "BaoTri";
      default:
        return "Trong";
    }
  }

  private roomConditionLabel(condition: RoomCondition | string | null | undefined) {
    switch (String(condition || "").trim()) {
      case "Tot":
        return "Tot (khong hu hai)";
      case "HuHaiNhe":
        return "Hu hai nhe";
      case "HuHaiNang":
        return "Hu hai nang";
      case "CanVeSinh":
        return "Can ve sinh";
      case "DangBaoTri":
        return "Dang bao tri";
      default:
        return String(condition || "").trim() || "Chua cap nhat";
    }
  }

  private realtimeStatusForCondition(condition: RoomCondition | string | null | undefined) {
    switch (condition) {
      case "DangBaoTri":
      case "HuHaiNhe":
      case "HuHaiNang":
        return "Maintenance";
      case "CanVeSinh":
        return "Cleaning";
      default:
        return "Available";
    }
  }

  private normalizePaymentMethod(paymentMethod: PaymentMethod | string | null | undefined): PaymentMethod {
    switch (String(paymentMethod || "").trim().toLowerCase()) {
      case "cash":
      case "tienmat":
      case "tien_mat":
        return "TienMat";
      case "transfer":
      case "bank":
      case "banking":
      case "chuyenkhoan":
      case "chuyen_khoan":
        return "ChuyenKhoan";
      case "card":
      case "the":
        return "The";
      case "ewallet":
      case "vi":
      case "vidientu":
      case "vi_dien_tu":
        return "ViDienTu";
      default:
        return "TienMat";
    }
  }

  private buildCheckoutNote(preview: Awaited<ReturnType<FrontdeskService["getCheckoutPreview"]>>, damageNote: string) {
    const parts = [
      `Checkout phong ${preview.room.soPhong}`,
      `Phong: ${formatMoney(preview.summary.roomFee)}`,
      `DV: ${formatMoney(preview.summary.serviceFee)}`,
      `Boi thuong: ${formatMoney(preview.summary.damageFee)}`,
      `KM: -${formatMoney(preview.summary.discountFee)}`,
      `Tong hoa don checkout: ${formatMoney(preview.summary.totalBeforeDeposit)}`,
      `Coc SePay da thu: ${formatMoney(preview.summary.paidDeposit || 0)}`,
      `Coc ap dung lan nay: -${formatMoney(preview.summary.depositCredit || 0)}`,
      `Con lai phai thu: ${formatMoney(preview.summary.total)}`
    ];

    const note = damageNote.trim();
    if (note) {
      parts.push(`Ghi chu: ${note}`);
    }

    return parts.join(" | ");
  }

  private buildTransferPaymentPayload(transactionId: number, roomId: number, roomNumber: string, amount: number) {
    const roundedAmount = Math.max(0, Math.round(Number(amount || 0)));
    const content = buildSepayCheckoutContent(transactionId, roomId);
    const queryString = new URLSearchParams({
      amount: String(roundedAmount),
      addInfo: content,
      accountName: TRANSFER_ACCOUNT_NAME
    }).toString();

    return {
      provider: "SePay",
      bankCode: TRANSFER_BANK_CODE,
      bankName: TRANSFER_BANK_NAME,
      accountNo: TRANSFER_ACCOUNT_NO,
      accountName: TRANSFER_ACCOUNT_NAME,
      amount: roundedAmount,
      amountFormatted: formatMoney(roundedAmount),
      content,
      qrImageUrl: `https://img.vietqr.io/image/${TRANSFER_BANK_CODE}-${TRANSFER_ACCOUNT_NO}-compact2.png?${queryString}`,
      instructions: "Chuyen khoan dung noi dung nay. SePay xac nhan xong he thong se tu hoan tat check-out."
    };
  }

  private async buildCancelRefundPreview(snapshot: Awaited<ReturnType<FrontdeskService["getTransactionSnapshot"]>>) {
    await this.ensureRefundRequestTable();
    const sepayMeta = parseSepayMetadata(snapshot.transaction.ghiChu);
    const paidDeposit = sepayMeta?.status === "PAID"
      ? Math.max(0, Math.round(sepayMeta.paidAmount || sepayMeta.depositAmount || 0))
      : 0;
    const cancelableRoomIds = snapshot.rooms
      .filter((room) => room.trangThai === "Booked")
      .map((room) => Number(room.maPhong));
    const quote = await this.calculateCancelRefundQuote(snapshot, cancelableRoomIds, paidDeposit);
    const maxRefundable = quote.refundAmount;

    return {
      hasPaidDeposit: paidDeposit > 0,
      needsBankInfo: quote.refundAmount > 0,
      paidDeposit,
      alreadyRequested: quote.alreadyRequested,
      availableDeposit: quote.availableDeposit,
      maxRefundable,
      refundableBase: quote.refundableBase,
      retainedDeposit: quote.retainedDeposit,
      policy: {
        ...quote.policy,
        rateLabel: `${quote.policy.ratePercent}%`,
        hoursLabel: quote.policy.hoursBeforeCheckIn === null
          ? "Không xác định"
          : `${Math.max(0, Math.floor(quote.policy.hoursBeforeCheckIn))} giờ`,
        daysLabel: quote.policy.daysBeforeCheckIn === null
          ? "Không xác định"
          : `${quote.policy.daysBeforeCheckIn} ngày`
      },
      paidDepositFormatted: formatMoney(paidDeposit),
      alreadyRequestedFormatted: formatMoney(quote.alreadyRequested),
      availableDepositFormatted: formatMoney(quote.availableDeposit),
      maxRefundableFormatted: formatMoney(maxRefundable),
      refundableBaseFormatted: formatMoney(quote.refundableBase),
      retainedDepositFormatted: formatMoney(quote.retainedDeposit),
      statusText: paidDeposit > 0
        ? (quote.refundAmount > 0
          ? "Đơn đã có tiền đặt cọc — hệ thống sẽ tự tạo phiếu đề nghị hoàn cọc theo quy định."
          : "Đơn đã có tiền đặt cọc nhưng đang nằm trong khung giờ không hoàn tiền cọc tự động.")
        : "Đơn đặt phòng này chưa ghi nhận tiền đặt cọc nên không cần nhập tài khoản hoàn tiền."
    };
  }

  private async calculateCancelRefundQuote(
    snapshot: Awaited<ReturnType<FrontdeskService["getTransactionSnapshot"]>>,
    targetRoomIds: number[],
    paidDeposit: number,
    client?: any
  ): Promise<CancelRefundQuote> {
    const selected = new Set(targetRoomIds.map((roomId) => Number(roomId)));
    const bookedRooms = snapshot.rooms.filter((room) => room.trangThai === "Booked");
    const selectedRooms = bookedRooms.filter((room) => selected.has(Number(room.maPhong)));
    const bookingAmount = this.sumRoomAmounts(snapshot.rooms);
    const selectedAmount = this.sumRoomAmounts(selectedRooms);
    const selectedRatio = bookingAmount > 0
      ? Math.min(1, Math.max(0, selectedAmount / bookingAmount))
      : (snapshot.rooms.length > 0 ? Math.min(1, selectedRooms.length / snapshot.rooms.length) : 0);
    const alreadyRequested = paidDeposit > 0
      ? await this.getExistingRefundRequestAmount(client || null, snapshot.transaction.maGiaoDich)
      : 0;
    const availableDeposit = Math.max(0, paidDeposit - alreadyRequested);
    const refundableBase = Math.min(availableDeposit, Math.round(paidDeposit * selectedRatio));
    const policy = this.getCancelRefundPolicy(selectedRooms, snapshot.transaction.ngayGiaoDich);
    const refundAmount = Math.min(availableDeposit, Math.max(0, Math.round(refundableBase * policy.rate)));
    const retainedDeposit = Math.max(0, refundableBase - refundAmount);

    return {
      policy,
      paidDeposit,
      alreadyRequested,
      availableDeposit,
      refundableBase,
      retainedDeposit,
      refundAmount
    };
  }

  private sumRoomAmounts(rooms: Array<Pick<RoomStayRow, "thanhTien" | "donGia">>) {
    return rooms.reduce((sum, room) => {
      const amount = Number(room.thanhTien || 0);
      return sum + (amount > 0 ? amount : Math.max(0, Number(room.donGia || 0)));
    }, 0);
  }

  private getCancelRefundPolicy(rooms: Array<Pick<RoomStayRow, "ngayNhanDuKien">>, createdAt?: string | null): CancelRefundPolicy {
    const createdDate = createdAt ? new Date(createdAt) : null;
    if (createdDate && !Number.isNaN(createdDate.getTime())) {
      const minutesSinceBooking = (Date.now() - createdDate.getTime()) / (1000 * 60);
      if (minutesSinceBooking >= 0 && minutesSinceBooking <= CANCEL_GRACE_MINUTES) {
        return {
          key: "REFUND_100_GRACE",
          label: "Hoàn 100% trong thời gian vừa đặt",
          rate: 1,
          ratePercent: 100,
          hoursBeforeCheckIn: null,
          daysBeforeCheckIn: null,
          noRefund: false,
          note: `Booking vừa tạo trong ${CANCEL_GRACE_MINUTES} phút nên được hoàn 100% tiền cọc nếu đã thanh toán.`
        };
      }
    }

    const checkInAt = this.getEarliestPolicyCheckIn(rooms);
    if (!checkInAt) {
      return {
        key: "NO_REFUND_UNKNOWN_DATE",
        label: "Không hoàn cọc",
        rate: 0,
        ratePercent: 0,
        hoursBeforeCheckIn: null,
        daysBeforeCheckIn: null,
        noRefund: true,
        note: "Không xác định được ngày nhận phòng nên cần xử lý ngoại lệ thủ công."
      };
    }

    const diffHours = (checkInAt.getTime() - Date.now()) / (1000 * 60 * 60);
    const tier = CANCEL_POLICY_TIERS.find((item) => diffHours >= item.minHours) || CANCEL_POLICY_TIERS[CANCEL_POLICY_TIERS.length - 1];
    const hoursBeforeCheckIn = Math.max(0, Math.round(diffHours * 10) / 10);
    return {
      key: tier.key,
      label: tier.label,
      rate: tier.rate,
      ratePercent: Math.round(tier.rate * 100),
      hoursBeforeCheckIn,
      daysBeforeCheckIn: Math.max(0, Math.floor(hoursBeforeCheckIn / 24)),
      noRefund: tier.rate <= 0,
      note: tier.note
    };
  }

  private getEarliestPolicyCheckIn(rooms: Array<Pick<RoomStayRow, "ngayNhanDuKien">>) {
    const dates = rooms
      .map((room) => this.parsePolicyCheckInDate(room.ngayNhanDuKien))
      .filter((date): date is Date => Boolean(date))
      .sort((a, b) => a.getTime() - b.getTime());
    return dates[0] || null;
  }

  private parsePolicyCheckInDate(value: string | null | undefined) {
    if (!value) {
      return null;
    }
    const raw = String(value).trim();
    const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnly) {
      return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 14, 0, 0, 0);
    }
    const dateTime = raw.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (dateTime) {
      const hour = Number(dateTime[4]);
      const minute = Number(dateTime[5]);
      return new Date(Number(dateTime[1]), Number(dateTime[2]) - 1, Number(dateTime[3]), hour || 14, minute, 0, 0);
    }
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private async ensureRefundRequestTable(client?: any) {
    const db = client || { query };
    await db.query(`
      CREATE TABLE IF NOT EXISTS refund_requests (
        id SERIAL PRIMARY KEY,
        magiaodich INT NOT NULL REFERENCES giaodich(magiaodich) ON DELETE CASCADE,
        refund_code TEXT NOT NULL UNIQUE,
        scope TEXT NOT NULL DEFAULT 'all',
        room_ids TEXT NOT NULL DEFAULT '',
        customer_name TEXT,
        customer_phone TEXT,
        customer_email TEXT,
        bank_name TEXT NOT NULL,
        bank_account_no TEXT NOT NULL,
        bank_account_name TEXT NOT NULL,
        reason TEXT NOT NULL,
        note TEXT,
        deposit_paid NUMERIC(14,2) NOT NULL DEFAULT 0,
        retained_deposit NUMERIC(14,2) NOT NULL DEFAULT 0,
        already_requested NUMERIC(14,2) NOT NULL DEFAULT 0,
        refundable_base NUMERIC(14,2) NOT NULL DEFAULT 0,
        refund_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
        hours_before_checkin NUMERIC(10,2),
        cancellation_policy_key TEXT,
        cancellation_policy_label TEXT,
        cancellation_policy_note TEXT,
        amount_requested NUMERIC(14,2) NOT NULL DEFAULT 0,
        amount_paid NUMERIC(14,2) NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'ChoQuanLyDuyet',
        created_by_role TEXT NOT NULL DEFAULT 'LeTan',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        processed_at TIMESTAMPTZ NULL,
        accounting_note TEXT,
        manager_note TEXT,
        manager_reviewed_at TIMESTAMPTZ NULL,
        manager_by TEXT,
        refund_payment_content TEXT,
        refund_bank_txn_id TEXT,
        refund_payment_proof TEXT,
        refund_paid_at TIMESTAMPTZ NULL,
        refund_paid_by TEXT
      )
    `);
    await db.query("ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS refundable_base NUMERIC(14,2) NOT NULL DEFAULT 0");
    await db.query("ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS refund_rate NUMERIC(5,2) NOT NULL DEFAULT 0");
    await db.query("ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS hours_before_checkin NUMERIC(10,2)");
    await db.query("ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS cancellation_policy_key TEXT");
    await db.query("ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS cancellation_policy_label TEXT");
    await db.query("ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS cancellation_policy_note TEXT");
    await db.query("ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS manager_note TEXT");
    await db.query("ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS manager_reviewed_at TIMESTAMPTZ NULL");
    await db.query("ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS manager_by TEXT");
    await db.query("ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS refund_payment_content TEXT");
    await db.query("ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS refund_bank_txn_id TEXT");
    await db.query("ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS refund_payment_proof TEXT");
    await db.query("ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS refund_paid_at TIMESTAMPTZ NULL");
    await db.query("ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS refund_paid_by TEXT");
    await db.query("CREATE INDEX IF NOT EXISTS idx_refund_requests_magiaodich ON refund_requests(magiaodich)");
    await db.query("CREATE INDEX IF NOT EXISTS idx_refund_requests_status ON refund_requests(status)");
    await db.query("CREATE INDEX IF NOT EXISTS idx_refund_requests_bank_txn ON refund_requests(refund_bank_txn_id)");
  }

  private async getExistingRefundRequestAmount(client: any | null, transactionId: number) {
    await this.ensureRefundRequestTable(client || undefined);
    const db = client || { query };
    const result = await db.query(
      `
        SELECT COALESCE(SUM(amount_requested), 0)::numeric AS total
        FROM refund_requests
        WHERE magiaodich = $1
          AND status <> 'TuChoi'
      `,
      [transactionId]
    ) as { rows: Array<{ total: number | string }> };

    return Math.max(0, Math.round(Number(result.rows[0]?.total || 0)));
  }

  private calculateDepositCreditForCheckout(
    note: string | null | undefined,
    checkoutTotal: number,
    roomState: { bookedRooms: number; checkedInRoomsAfterThis: number }
  ) {
    const meta = parseSepayMetadata(note);
    if (!meta || meta.status !== "PAID") {
      return { credit: 0, remainingCredit: 0, paidDeposit: 0, appliedDeposit: 0 };
    }

    const paidDeposit = Math.max(0, meta.paidAmount || meta.depositAmount);
    const appliedDeposit = getSepayAppliedAmount(note);
    const remainingCredit = Math.max(0, paidDeposit - appliedDeposit);
    if (remainingCredit <= 0) {
      return { credit: 0, remainingCredit: 0, paidDeposit, appliedDeposit };
    }

    const isFinalRoomCheckout = roomState.bookedRooms === 0 && roomState.checkedInRoomsAfterThis === 0;
    const credit = isFinalRoomCheckout
      ? Math.min(remainingCredit, checkoutTotal)
      : Math.min(remainingCredit, Math.ceil(checkoutTotal * 0.5));

    return {
      credit: Math.max(0, Math.round(credit)),
      remainingCredit,
      paidDeposit,
      appliedDeposit
    };
  }

  private async recalculateTransaction(client: any, transactionId: number) {
    const result = await client.query(
      `
        SELECT
          COALESCE(
            (
              SELECT SUM(COALESCE(ct.thanhtien, 0) + COALESCE(ct.tienphuthu, 0) + COALESCE(ct.tienboithuong, 0))
              FROM chitietgiaodich ct
              WHERE ct.magiaodich = $1
            ),
            0
          ) +
          COALESCE(
            (
              SELECT SUM(COALESCE(ctdv.thanhtien, 0))
              FROM chitietdichvu ctdv
              WHERE ctdv.magiaodich = $1
            ),
            0
          ) AS total
      `,
      [transactionId]
    ) as { rows: Array<{ total: number }> };

    return {
      total: Number(result.rows[0]?.total || 0)
    };
  }

  private async insertRoomStatusLog(
    client: any,
    roomId: number,
    fromStatus: string,
    toStatus: string,
    transactionId: number,
    source: "API" | "LeTan" | "HeThong",
    note: string
  ) {
    await client.query(
      `
        INSERT INTO room_status_log (
          maphong,
          trangthaicu,
          trangthaimoi,
          nguonthaydoi,
          magiaodich,
          thoidiem,
          ghichu
        )
        VALUES ($1, $2, $3, $4, $5, NOW(), $6)
      `,
      [roomId, fromStatus, toStatus, source, transactionId, note]
    );
  }

  private generateDirectBookingCode() {
    const chunk = crypto.randomBytes(3).toString("hex").toUpperCase();
    return `DIR-${Date.now().toString().slice(-6)}-${chunk}`;
  }

  private validateDirectBookingDates(rawNgayDen: unknown, rawNgayDi: unknown) {
    const ngayDen = String(rawNgayDen || "").trim();
    const ngayDi = String(rawNgayDi || "").trim();

    if (!this.isValidInputDate(ngayDen)) {
      throw new HttpError(422, "Ngày đến không hợp lệ. Vui lòng chọn đúng ngày theo định dạng YYYY-MM-DD.");
    }
    if (!this.isValidInputDate(ngayDi)) {
      throw new HttpError(422, "Ngày đi không hợp lệ. Vui lòng chọn đúng ngày theo định dạng YYYY-MM-DD.");
    }

    const today = this.toInputDate(new Date());
    if (ngayDen < today) {
      throw new HttpError(422, "Ngày đến không được nhỏ hơn ngày hiện tại.");
    }
    if (ngayDi <= ngayDen) {
      throw new HttpError(422, "Ngày đi phải lớn hơn ngày đến.");
    }

    return { ngayDen, ngayDi };
  }

  private isValidInputDate(value: string) {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return false;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  }

  private normalizePhoneForCompare(value: string | null | undefined) {
    const digits = String(value || "").replace(/\D/g, "");
    if (!digits) return "";
    if (digits.startsWith("84") && digits.length >= 11 && digits.length <= 12) {
      return `0${digits.slice(2)}`;
    }
    if (digits.startsWith("0") && digits.length >= 9 && digits.length <= 11) {
      return digits;
    }
    return "";
  }

  private async ensureCustomerAccount(client: any, maKhachHang: number, usernameSeed: string) {
    const existing = await client.query(
      "SELECT username FROM taikhoan WHERE makhachhang = $1 ORDER BY matk ASC LIMIT 1",
      [maKhachHang]
    ) as { rows: Array<{ username: string }> };

    if (existing.rows[0]) {
      return null;
    }

    return this.createCustomerAccount(client, maKhachHang, usernameSeed);
  }

  private async createCustomerAccount(client: any, maKhachHang: number, usernameSeed: string) {
    const baseUsername = this.normalizePhoneForCompare(usernameSeed) || usernameSeed.replace(/[^a-zA-Z0-9_]/g, "_");
    let username = baseUsername;
    let suffix = 1;

    while (true) {
      const exists = await client.query(
        "SELECT 1 FROM taikhoan WHERE lower(username) = lower($1) LIMIT 1",
        [username]
      ) as { rows: Array<{ "?column?": number }> };

      if (!exists.rows[0]) {
        break;
      }

      suffix += 1;
      username = `${baseUsername}_${suffix}`;
    }

    const rawPassword = DIRECT_BOOKING_DEFAULT_CUSTOMER_PASSWORD;
    const passwordHash = await bcrypt.hash(rawPassword, 10);
    const account = await client.query(
      `
        INSERT INTO taikhoan (username, password, mavaitro, trangthai, makhachhang, motaquyen)
        VALUES ($1, $2, 7, 'HoatDong', $3, 'Tai khoan tao tu direct booking V2')
        RETURNING matk
      `,
      [username, passwordHash, maKhachHang]
    ) as { rows: Array<{ matk: number }> };

    await client.query("UPDATE khachhang SET matk = $2 WHERE makhachhang = $1", [maKhachHang, account.rows[0].matk]);
    return {
      username,
      password: rawPassword
    };
  }
}
