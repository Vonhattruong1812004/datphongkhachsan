import test from "node:test";
import assert from "node:assert/strict";
import dayjs from "dayjs";
import { calculatePromotionDiscount, isCustomerCancelableBooking } from "./booking-rules";
import { BookingService } from "./booking.service";

test("calculatePromotionDiscount tinh dung uu dai phan tram", () => {
  const discount = calculatePromotionDiscount(2_000_000, {
    id: 1,
    tenChuongTrinh: "Summer",
    ngayBatDau: "2026-05-01",
    ngayKetThuc: "2026-05-31",
    mucUuDai: 10,
    trangThai: "DangApDung",
    loaiUuDai: "PERCENT"
  }, dayjs("2026-05-15"));

  assert.equal(discount, 200_000);
});

test("calculatePromotionDiscount khong vuot qua subtotal voi uu dai tien mat", () => {
  const discount = calculatePromotionDiscount(300_000, {
    id: 2,
    tenChuongTrinh: "Voucher",
    ngayBatDau: "2026-05-01",
    ngayKetThuc: "2026-05-31",
    mucUuDai: 500_000,
    trangThai: "DangApDung",
    loaiUuDai: "FIXED"
  }, dayjs("2026-05-15"));

  assert.equal(discount, 300_000);
});

test("isCustomerCancelableBooking chi cho phep trang thai Booked hoac Moi", () => {
  assert.equal(isCustomerCancelableBooking("Booked"), true);
  assert.equal(isCustomerCancelableBooking("Moi"), true);
  assert.equal(isCustomerCancelableBooking("Stayed"), false);
  assert.equal(isCustomerCancelableBooking("Paid"), false);
});

test("prepareGuestBookingCustomer & resolveCustomer: khach chua dang nhap van dat duoc du trung SDT/CCCD va khong bao gio lo hoac ghi de PII trong CSDL", async () => {
  const svc = new BookingService() as any;
  const storedDbCustomer = {
    maKhachHang: 88,
    tenKhach: "Khách Bí Mật Trong DB",
    cccd: "079204111222",
    sdt: "0333204860",
    email: "secret.owner@gmail.com"
  };
  svc.findExistingCustomerByIdentity = async () => storedDbCustomer;

  // Case 1: Unauthenticated guest (checkbox unticked) enters an existing phone/CCCD with a different email/name
  const guestInputUnticked = {
    ten_khach: "Nguyễn Minh Khách",
    cccd: "079204111222",
    sdt: "0333204860",
    email: "khachmoi@gmail.com",
    use_existing_customer: false
  };
  const res1 = await svc.prepareGuestBookingCustomer(guestInputUnticked, 0);
  assert.equal(res1.preferredCustomerId, 0, "Khach chua dang nhap khong tick o phai dung ban ghi khach le doc lap");
  assert.equal(res1.booking.ten_khach, "Nguyễn Minh Khách", "Khong duoc lay tenKhach tu CSDL");
  assert.equal(res1.booking.email, "khachmoi@gmail.com", "Khong duoc lo email trong CSDL");

  // Case 2: Unauthenticated guest ticks `use_existing_customer = true` without logging in, even when email/name differs
  const guestInputTickedConflict = {
    ten_khach: "Nguyễn Minh Khách",
    cccd: "079204111222",
    sdt: "0333204860",
    email: "emailkhac@gmail.com",
    use_existing_customer: true
  };
  const res2 = await svc.prepareGuestBookingCustomer(guestInputTickedConflict, 0);
  assert.equal(res2.preferredCustomerId, 0, "Tick o nhung khac email/ten van cho dat binh thuong voi preferredCustomerId=0, khong nem 409");
  assert.equal(res2.booking.email, "emailkhac@gmail.com");
  assert.equal(res2.booking.ten_khach, "Nguyễn Minh Khách");

  // Case 3: Unauthenticated guest ticks `use_existing_customer = true` and ALL 4 fields match 100%
  const guestInputExact = {
    ten_khach: "Khach Bi Mat Trong DB",
    cccd: "079204111222",
    sdt: "+84333204860",
    email: "SECRET.OWNER@gmail.com",
    use_existing_customer: true
  };
  const res3 = await svc.prepareGuestBookingCustomer(guestInputExact, 0);
  assert.equal(res3.preferredCustomerId, 88);

  // Case 4: resolveCustomer with preferredCustomerId = 0 MUST ONLY INSERT a new isolated guest row, NEVER UPDATE existing khachhang!
  const executedSql: string[] = [];
  const fakeClient = {
    async query(sql: string) {
      executedSql.push(sql.trim());
      return { rows: [{ makhachhang: 999 }] };
    }
  };
  const newGuestId = await svc.resolveCustomer(fakeClient, 0, guestInputTickedConflict);
  assert.equal(newGuestId, 999);
  assert.equal(executedSql.length, 1);
  assert.match(executedSql[0], /^INSERT INTO khachhang/i);
  assert.doesNotMatch(executedSql[0], /UPDATE khachhang/i);
});
