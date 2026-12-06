import dayjs, { type Dayjs } from "dayjs";

export type ParsedDateRange = { checkin: string; checkout: string | null };

/** Lowercase, strip Vietnamese accents so "Tháng 12" and "thang 12" match the same rules. */
export function normalizeDateText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

const SEP = String.raw`(?:\s*thang\s*|\s*\/\s*|\s*-\s*(?=\d{1,2}\s*(?:-|\/|nam)\s*\d{4}))`;
const YEAR = String.raw`(?:\s*(?:nam\s*|\/\s*|-\s*)(\d{4}))?`;
// "ngày 10 tháng 12 năm 2026", "10/12", "10/12/2026", "mùng 5 tháng 1", "10-12-2026"
const FULL_DATE = new RegExp(String.raw`(?<![\d\/])(?:ngay|mung|hom)?\s*(\d{1,2})${SEP}(\d{1,2})${YEAR}(?![\d\/])`, "g");
// "từ 10 đến 20 tháng 12", "10 - 20/12/2026" (month written once, after the second day)
const SHARED_MONTH_RANGE = new RegExp(
  String.raw`(?<!thang\s{0,3})(?<![\d\/]\s{0,3})(?<![\d\/])(\d{1,2})\s*(?:den|toi|->|-|~|va)\s*(?:het\s*)?(?:ngay\s*)?(\d{1,2})${SEP}(\d{1,2})${YEAR}(?![\d\/])`
);
// After a full check-in date: "... đến ngày 20" / "- 20" (same month as check-in)
const DAY_ONLY_CHECKOUT = /^\s*(?:,\s*)?(?:den|toi|->|-|~|va\s+tra\s+phong|tra\s+phong)\s*(?:het\s*)?(?:ngay\s*)?(\d{1,2})(?!\s*(?:\d|thang|\/|dem|nguoi|khach|pax|tr\b|trieu|k\b|nghin|ngay|gio|h\b|phut|lan|phong))/;

function buildDate(day: number, month: number, year: number): Dayjs | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = dayjs(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  if (!date.isValid() || date.date() !== day || date.month() !== month - 1) return null;
  return date;
}

/** Year is inferred so a date without a year never lands in the past. */
function resolveCheckin(day: number, month: number, year: number | null, today: Dayjs): Dayjs | null {
  if (year) return buildDate(day, month, year);
  const thisYear = buildDate(day, month, today.year());
  if (!thisYear) return buildDate(day, month, today.year() + 1);
  return thisYear.isBefore(today, "day") ? buildDate(day, month, today.year() + 1) : thisYear;
}

function resolveCheckout(day: number, month: number, year: number | null, checkin: Dayjs): Dayjs | null {
  if (year) return buildDate(day, month, year);
  const sameYear = buildDate(day, month, checkin.year());
  if (sameYear && sameYear.isAfter(checkin, "day")) return sameYear;
  return buildDate(day, month, checkin.year() + 1); // e.g. 28/12 -> 02/01
}

function format(range: { checkin: Dayjs; checkout: Dayjs | null }): ParsedDateRange {
  const checkout = range.checkout && range.checkout.isAfter(range.checkin, "day") ? range.checkout : null;
  return { checkin: range.checkin.format("YYYY-MM-DD"), checkout: checkout ? checkout.format("YYYY-MM-DD") : null };
}

/**
 * Reads explicit Vietnamese stay dates from a chat message.
 * Supports "từ ngày 10 tháng 12 đến ngày 20 tháng 12 năm 2026", "10/12 - 20/12",
 * "từ 10 đến 20 tháng 12", "ngày 10 tháng 12 đến ngày 20", "10/12/2026".
 */
export function parseVietnameseDateRange(message: string, now: Dayjs = dayjs()): ParsedDateRange | null {
  // Clean common speech-to-text self-corrections before "tháng", e.g. "ngày 10 đến ngày 12 năm 2 tháng 12 năm 2026"
  const text = normalizeDateText(message).replace(/(\d{1,2})\s+nam\s+\d{1,3}(?=\s+thang\s+\d{1,2}\b)/g, "$1");
  const today = now.startOf("day");

  const shared = text.match(SHARED_MONTH_RANGE);
  if (shared) {
    const month = Number(shared[3]);
    const year = shared[4] ? Number(shared[4]) : null;
    const checkin = resolveCheckin(Number(shared[1]), month, year, today);
    if (checkin) {
      const checkout = resolveCheckout(Number(shared[2]), month, year ?? checkin.year(), checkin);
      return format({ checkin, checkout });
    }
  }

  const dates = [...text.matchAll(FULL_DATE)];
  if (!dates.length) return null;

  const first = dates[0];
  const firstYear = first[3] ? Number(first[3]) : null;
  const secondExplicitYear = dates[1]?.[3] ? Number(dates[1][3]) : null;
  // "10 tháng 12 đến 20 tháng 12 năm 2026": the year written at the end applies to both dates.
  const checkin = resolveCheckin(Number(first[1]), Number(first[2]), firstYear ?? secondExplicitYear, today);
  if (!checkin) return null;

  if (dates[1]) {
    const second = dates[1];
    const checkout = resolveCheckout(Number(second[1]), Number(second[2]), secondExplicitYear, checkin);
    return format({ checkin, checkout });
  }

  const rest = text.slice((first.index ?? 0) + first[0].length);
  const dayOnly = rest.match(DAY_ONLY_CHECKOUT);
  if (dayOnly) {
    const day = Number(dayOnly[1]);
    const sameMonth = buildDate(day, checkin.month() + 1, checkin.year());
    const checkout = sameMonth && sameMonth.isAfter(checkin, "day")
      ? sameMonth
      : buildDate(day, checkin.add(1, "month").month() + 1, checkin.add(1, "month").year());
    return format({ checkin, checkout });
  }

  return format({ checkin, checkout: null });
}
