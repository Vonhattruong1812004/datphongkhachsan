import assert from "node:assert/strict";
import test from "node:test";
import dayjs from "dayjs";
import { parseVietnameseDateRange } from "./date-range";

const today = dayjs("2026-12-04");

test("reads 'từ ngày 10 tháng 12 đến ngày 20 tháng 12 năm 2026'", () => {
  assert.deepEqual(
    parseVietnameseDateRange("tôi muốn đi đà lạt 2 người từ ngày 10 tháng 12 đến ngày 20 tháng 12 năm 2026", today),
    { checkin: "2026-12-10", checkout: "2026-12-20" }
  );
});

test("reads ranges without a year and without accents", () => {
  assert.deepEqual(parseVietnameseDateRange("tu ngay 10 thang 12 den ngay 20 thang 12", today), { checkin: "2026-12-10", checkout: "2026-12-20" });
  assert.deepEqual(parseVietnameseDateRange("đặt phòng 10/12 - 15/12 cho 2 khách", today), { checkin: "2026-12-10", checkout: "2026-12-15" });
});

test("reads a shared month and a day-only checkout", () => {
  assert.deepEqual(parseVietnameseDateRange("từ 10 đến 20 tháng 12", today), { checkin: "2026-12-10", checkout: "2026-12-20" });
  assert.deepEqual(parseVietnameseDateRange("ngày 10 tháng 12 đến ngày 14", today), { checkin: "2026-12-10", checkout: "2026-12-14" });
  assert.deepEqual(parseVietnameseDateRange("ngày 10 và 11 tháng 12", today), { checkin: "2026-12-10", checkout: "2026-12-11" });
});

test("rolls past dates and year-end stays forward", () => {
  assert.deepEqual(parseVietnameseDateRange("28/12 đến 2/1", today), { checkin: "2026-12-28", checkout: "2027-01-02" });
  assert.deepEqual(parseVietnameseDateRange("ngày 1 tháng 12", today), { checkin: "2027-12-01", checkout: null });
  assert.deepEqual(parseVietnameseDateRange("10/12/2026", today), { checkin: "2026-12-10", checkout: null });
});

test("ignores budgets, guest counts and invalid days", () => {
  assert.equal(parseVietnameseDateRange("phòng 2 người từ 1 đến 2 triệu", today), null);
  assert.equal(parseVietnameseDateRange("ngân sách 2-3 triệu một đêm", today), null);
  assert.equal(parseVietnameseDateRange("ngày 31 tháng 2", today), null);
  assert.equal(parseVietnameseDateRange("đi đà lạt tháng 12", today), null);
});

test("cleans speech-to-text partial year self-corrections before month", () => {
  assert.deepEqual(
    parseVietnameseDateRange("Tôi muốn đi Vũng Tàu từ ngày 10 đến ngày 12 năm 2 tháng 12 năm 2026 với ba người", today),
    { checkin: "2026-12-10", checkout: "2026-12-12" }
  );
});

test("reads fast Vietnamese chat typos, hyphen implied-month day ranges, dot dates, and bare day ranges", () => {
  assert.deepEqual(parseVietnameseDateRange("ngà 17-18", today), {
    checkin: "2026-12-17",
    checkout: "2026-12-18"
  });
  assert.deepEqual(parseVietnameseDateRange("ngayf 17 - 18", today), {
    checkin: "2026-12-17",
    checkout: "2026-12-18"
  });
  assert.deepEqual(parseVietnameseDateRange("ng 17–19", today), {
    checkin: "2026-12-17",
    checkout: "2026-12-19"
  });
  assert.deepEqual(parseVietnameseDateRange("17-18", today), {
    checkin: "2026-12-17",
    checkout: "2026-12-18"
  });
  assert.deepEqual(parseVietnameseDateRange("17.12 - 19.12", today), {
    checkin: "2026-12-17",
    checkout: "2026-12-19"
  });
  assert.deepEqual(
    parseVietnameseDateRange("Vũng Tàu 2 người 17-18", today, { allowContextualBareRange: true }),
    { checkin: "2026-12-17", checkout: "2026-12-18" }
  );
  assert.deepEqual(parseVietnameseDateRange("ngà 17", today), {
    checkin: "2026-12-17",
    checkout: null
  });
});
