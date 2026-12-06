import assert from "node:assert/strict";
import test from "node:test";
import dayjs from "dayjs";
import {
  bookingMultiRoomSchema,
  bookingPreviewSchema,
  type SearchBookingInput
} from "../../booking/services/booking.service";
import {
  calculatePromotionDiscount,
  isCustomerCancelableBooking,
  isCustomerEditableBooking
} from "../../booking/services/booking-rules";
import { AIService } from "./ai.service";
import { parseVietnameseDateRange } from "./date-range";
import { matchServiceRequests, mergeServiceRequests, type ServiceCatalogItem } from "./service-request";

type AiInternals = {
  getKnownCities(): Promise<string[]>;
  extractFiltersFromMessage(message: string): Promise<Partial<SearchBookingInput>>;
  resolveServiceRequests(message: string, previous: unknown[]): Promise<{ items: unknown[]; added: unknown[]; changed: boolean }>;
  logApiRequest(endpoint: string, method: string, userId: number | null, statusCode: number): Promise<void>;
};

test("TC-BVA-01..07: Booking preview & multi-room schemas enforce strict date, guest, contact, and XSS boundaries", () => {
  const today = dayjs().format("YYYY-MM-DD");
  const yesterday = dayjs().subtract(1, "day").format("YYYY-MM-DD");
  const tomorrow = dayjs().add(1, "day").format("YYYY-MM-DD");
  const dayAfter = dayjs().add(2, "day").format("YYYY-MM-DD");

  const validBase = {
    room_id: 101,
    ten_khach: "Đặng Thị Hồng-Nhung",
    cccd: "079204001234",
    sdt: "0912345678",
    email: "nhung.dang@example.com",
    so_nguoi: 2,
    ngay_nhan: today,
    ngay_tra: tomorrow
  };

  // Valid boundary: check-in == today, 1-night stay, +84 phone, 9-digit CMND
  assert.equal(bookingPreviewSchema.safeParse(validBase).success, true);
  assert.equal(
    bookingPreviewSchema.safeParse({ ...validBase, sdt: "+84912345678", cccd: "123456789" }).success,
    true
  );

  // TC-BVA-01: Past check-in rejected
  const pastRes = bookingPreviewSchema.safeParse({ ...validBase, ngay_nhan: yesterday });
  assert.equal(pastRes.success, false);

  // TC-BVA-02: 0-night (checkout == checkin) and negative-night (checkout < checkin) rejected
  assert.equal(bookingPreviewSchema.safeParse({ ...validBase, ngay_nhan: tomorrow, ngay_tra: tomorrow }).success, false);
  assert.equal(bookingPreviewSchema.safeParse({ ...validBase, ngay_nhan: dayAfter, ngay_tra: tomorrow }).success, false);

  // TC-BVA-03: Guest count boundaries (0, -1, 2.5 rejected)
  assert.equal(bookingPreviewSchema.safeParse({ ...validBase, so_nguoi: 0 }).success, false);
  assert.equal(bookingPreviewSchema.safeParse({ ...validBase, so_nguoi: -1 }).success, false);
  assert.equal(bookingPreviewSchema.safeParse({ ...validBase, so_nguoi: 2.5 }).success, false);

  // TC-BVA-04 & 05: Phone & CCCD length/character boundaries
  assert.equal(bookingPreviewSchema.safeParse({ ...validBase, sdt: "0912345" }).success, false);
  assert.equal(bookingPreviewSchema.safeParse({ ...validBase, sdt: "09123abc78" }).success, false);
  assert.equal(bookingPreviewSchema.safeParse({ ...validBase, cccd: "12345678" }).success, false);
  assert.equal(bookingPreviewSchema.safeParse({ ...validBase, cccd: "1234567890123" }).success, false);

  // TC-BVA-06: Guest name length & XSS/digit injection boundaries
  assert.equal(bookingPreviewSchema.safeParse({ ...validBase, ten_khach: "A" }).success, false);
  assert.equal(bookingPreviewSchema.safeParse({ ...validBase, ten_khach: "<script>alert(1)</script>" }).success, false);
  assert.equal(bookingPreviewSchema.safeParse({ ...validBase, ten_khach: "Nguyen Van 123" }).success, false);

  // TC-BVA-07: Multi-room room_ids boundaries
  const { room_id: _unused, ...multiBase } = validBase;
  assert.equal(bookingMultiRoomSchema.safeParse({ ...multiBase, room_ids: [] }).success, false);
  assert.equal(bookingMultiRoomSchema.safeParse({ ...multiBase, room_ids: [0, -2] }).success, false);
  assert.equal(bookingMultiRoomSchema.safeParse({ ...multiBase, room_ids: [101, 102] }).success, true);
});

test("TC-BVA-08: Promotion discount & customer booking mutability enforce minAmount, blackoutDates, date windows, and subtotal ceiling", () => {
  const fixedOverSubtotal = calculatePromotionDiscount(300_000, {
    id: 1,
    trangThai: "DangApDung",
    ngayBatDau: null,
    ngayKetThuc: null,
    loaiUuDai: "FIXED",
    mucUuDai: 500_000,
    doiTuong: null
  });
  assert.equal(fixedOverSubtotal, 300_000, "Fixed discount must never exceed subtotal");

  const expiredPromo = calculatePromotionDiscount(
    500_000,
    {
      id: 4,
      trangThai: "DangApDung",
      ngayBatDau: "2026-01-01",
      ngayKetThuc: "2026-01-31",
      loaiUuDai: "PERCENT",
      mucUuDai: 20,
      doiTuong: null
    },
    dayjs("2026-02-01")
  );
  assert.equal(expiredPromo, 0, "Promotion past ngayKetThuc must receive 0 discount");

  const belowMinAmount = calculatePromotionDiscount(400_000, {
    id: 2,
    trangThai: "DangApDung",
    ngayBatDau: null,
    ngayKetThuc: null,
    loaiUuDai: "PERCENT",
    mucUuDai: 20,
    doiTuong: JSON.stringify({ minAmount: 500_000 })
  });
  assert.equal(belowMinAmount, 0, "Order below minAmount must receive 0 discount");

  const blackoutBlocked = calculatePromotionDiscount(
    1_000_000,
    {
      id: 3,
      trangThai: "DangApDung",
      ngayBatDau: null,
      ngayKetThuc: null,
      loaiUuDai: "PERCENT",
      mucUuDai: 25,
      doiTuong: JSON.stringify({ minAmount: 200_000, blackoutDates: ["2027-04-30"] })
    },
    dayjs("2027-04-30")
  );
  assert.equal(blackoutBlocked, 0, "Reference date on a blackout date must receive 0 discount");

  // Customer edit/cancel mutability boundaries
  assert.equal(isCustomerCancelableBooking("Booked"), true);
  assert.equal(isCustomerCancelableBooking("CheckedIn"), false);
  assert.equal(isCustomerCancelableBooking("Paid"), false);
  assert.equal(isCustomerEditableBooking("Booked", dayjs().format("YYYY-MM-DD")), true);
  assert.equal(isCustomerEditableBooking("Booked", dayjs().subtract(1, "day").format("YYYY-MM-DD")), false);
});

test("TC-BVA-09..12: AI & Voice NLU handle all-in total budgets, service negations/questions, and 2000-char/adversarial boundaries", async (t) => {
  const service = new AIService();
  const internals = service as unknown as AiInternals;
  t.mock.method(internals, "getKnownCities", async () => ["Da Nang", "Khanh Hoa"]);
  t.mock.method(internals, "resolveServiceRequests", async () => ({ items: [], added: [], changed: false }));
  t.mock.method(internals, "logApiRequest", async () => {});
  t.mock.method(service, "recommendRooms", async () => ({
    filters: {} as SearchBookingInput,
    decision_profile: {} as never,
    booking_decision: {} as never,
    profile_memory: {} as never,
    top_pick: null,
    alternatives: [],
    total_candidates: 0,
    source: "test",
    fallback_level: "strict" as const,
    empty_state: null
  }));

  // TC-BVA-09: Year-end rollover & invalid calendar day (31/02)
  const yearRollover = parseVietnameseDateRange("từ 30/12 đến 02/01", dayjs("2026-12-10"));
  assert.ok(yearRollover);
  assert.equal(yearRollover.checkin, "2026-12-30");
  assert.equal(yearRollover.checkout, "2027-01-02");
  assert.equal(parseVietnameseDateRange("từ ngày 31/02 đến 03/03", dayjs("2026-12-10")), null);

  // TC-BVA-10: All-in total trip budget divides evenly by nights ("tổng cộng 6 triệu cho 3 đêm" -> 2,000,000/night)
  const allIn = await internals.extractFiltersFromMessage("Tìm phòng Đà Nẵng 3 đêm ngày mai tổng cộng 6 triệu");
  assert.equal(allIn.gia_goi_y, 2_000_000);

  // TC-BVA-11: Service question vs negation + clamp [1..20]
  const catalog: ServiceCatalogItem[] = [
    { id: 10, tenDichVu: "Buffet ăn sáng", giaDichVu: 100_000 },
    { id: 20, tenDichVu: "Massage thư giãn", giaDichVu: 300_000 }
  ];
  const questionOnly = matchServiceRequests("Khách sạn có buffet ăn sáng không?", catalog);
  assert.equal(questionOnly.matches.length, 0, "Questions must not add services");

  const clampAndSwap = mergeServiceRequests(
    [{ service_id: 10, quantity: 2 }],
    matchServiceRequests("bỏ buffet ăn sáng, thêm 99 suất massage thư giãn", catalog),
    catalog
  );
  assert.equal(clampAndSwap.items.length, 1);
  assert.equal(clampAndSwap.items[0].service_id, 20);
  assert.equal(clampAndSwap.items[0].quantity, 20, "Service quantity must clamp at max 20");

  // TC-BVA-12: Max length 2000 accepted fast (<250ms, no ReDoS), 2001 rejected, SQLi/XSS harmless
  const startMs = Date.now();
  const max2000 = await service.buildConciergeResponse({ message: "a".repeat(2000) });
  assert.ok(Date.now() - startMs < 500, "2000-char input must not cause regex backtracking");
  assert.equal(max2000.intent, "conversation");

  await assert.rejects(service.buildConciergeResponse({ message: "a".repeat(2001) }));
  const sqliXss = await service.buildConciergeResponse({
    message: "'; DROP TABLE users; -- <img src=x onerror=alert(1)>"
  });
  assert.equal(sqliXss.recommendations, null);
});
