import dayjs, { type Dayjs } from "dayjs";
import { expandVietnameseChatShorthand } from "./chat-shorthand";

export type ParsedDateRange = { checkin: string; checkout: string | null };
export type ParseDateRangeOptions = { allowContextualBareRange?: boolean };

const SPOKEN_DATE_ONES: Record<string, number> = {
  mot: 1, nhat: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5,
  sau: 6, bay: 7, tam: 8, chin: 9
};

/** Lowercase, strip Vietnamese accents, and convert spoken date numbers ("mùng năm tháng giêng", "ngày mười lăm tháng chạp") into digits. */
export function normalizeDateText(value: string): string {
  let s = expandVietnameseChatShorthand(value)
    .replace(/[–—−]/g, "-")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();

  // Fix remaining unaccented / fast-typed date tokens ("nga 17-18", "ng 17-18", "17-18 thg 12", "denf 18")
  s = s
    .replace(/\b(?:nga|ngayf|ngyaf|ngayj|ngays|ngayr|ng\.?)(?=\s*\d{1,2}\b)/g, "ngay")
    .replace(/\b(?:thg|thangf|thnag|thag)(?=\s*\d{1,2}\b)/g, "thang")
    .replace(/\b(?:mungf|mong)(?=\s*\d{1,2}\b)/g, "mung")
    .replace(/\b(?:denf|deen)(?=\s*(?:ngay|mung|\d{1,2})\b)/g, "den")
    .replace(/\b(?:tuf|tuwf)(?=\s*(?:ngay|mung|\d{1,2})\b)/g, "tu");

  // Traditional Vietnamese month names & mid-month "rằm"
  s = s
    .replace(/\bthang\s+gieng\b/g, "thang 1")
    .replace(/\bthang\s+chap\b/g, "thang 12")
    .replace(/\bthang\s+tu\b/g, "thang 4")
    .replace(/\bram\s+thang\b/g, "ngay 15 thang");

  // Compound numbers 20..31 & 10..19
  s = s.replace(/\b(hai|ba)\s+muoi\s+(mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin)\b/g, (_, tens, ones) => {
    const base = tens === "ba" ? 30 : 20;
    return String(base + (SPOKEN_DATE_ONES[ones] || 0));
  });
  s = s.replace(/\b(hai|ba)\s+muoi\b/g, (_, tens) => (tens === "ba" ? "30" : "20"));
  s = s.replace(/\bmuoi\s+(mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin)\b/g, (_, ones) => {
    return String(10 + (SPOKEN_DATE_ONES[ones] || 0));
  });
  s = s.replace(/(?<=\b(?:ngay|mung|thang|den|toi|trong|o)\s)muoi\b/g, "10");
  s = s.replace(/\bmuoi(?=\s*(?:ngay|dem|thang)\b)/g, "10");

  // Single-digit spoken numbers strictly in date/duration context (never touch standalone "tu" = "từ")
  s = s.replace(/(?<=\b(?:ngay|mung|thang)\s)(mot|nhat|hai|ba|bon|tu|nam|sau|bay|tam|chin)\b/g, (_, w) =>
    String(SPOKEN_DATE_ONES[w] || w)
  );
  s = s.replace(/(?<=\b(?:den|toi)\s)(mot|hai|ba|bon|nam|sau|bay|tam|chin)\b(?=\s*(?:thang|\/|\d))/g, (_, w) =>
    String(SPOKEN_DATE_ONES[w] || w)
  );
  s = s.replace(/\b(mot|hai|ba|bon|nam|sau|bay|tam|chin)\b(?=\s*(?:ngay|dem)\b)/g, (_, w) =>
    String(SPOKEN_DATE_ONES[w] || w)
  );

  // "3 ngày 2 đêm" / "4 ngày 3 đêm" -> canonical stay duration is Y đêm (nights), never X ngày!
  s = s.replace(/\b(\d{1,2})\s*ngay\s*(\d{1,2})\s*dem\b/g, "$2 dem");

  return s;
}

const DOT_DATE_SEP = String.raw`\s*\.\s*(?=\d{1,2}(?!\d)(?!\s*(?:tr\b|trieu|cu\b|k\b|nghin|ngan)))`;
const SEP = String.raw`(?:\s*thang\s*|\s*\/\s*|${DOT_DATE_SEP}|\s*-\s*(?=\d{1,2}\s*(?:-|\/|\.|nam)\s*\d{4}))`;
const YEAR = String.raw`(?:\s*(?:nam\s*|\/\s*|-\s*|\.\s*)(\d{4}))?`;
// "ngày 10 tháng 12 năm 2026", "10/12", "10.12", "10/12/2026", "mùng 5 tháng 1", "10-12-2026"
const FULL_DATE = new RegExp(String.raw`(?<![\d\/.])(?:ngay|mung|hom)?\s*(\d{1,2})${SEP}(\d{1,2})${YEAR}(?![\d\/.])`, "g");
// "từ 10 đến 20 tháng 12", "10 - 20/12/2026", "17-18.12" (month written once, after the second day)
const SHARED_MONTH_RANGE = new RegExp(
  String.raw`(?<!thang\s{0,3})(?<![\d\/.]\s{0,3})(?<![\d\/.])(\d{1,2})\s*(?:den|toi|qua|sang|->|=>|-|~|va)\s*(?:het\s*)?(?:ngay\s*)?(\d{1,2})${SEP}(\d{1,2})${YEAR}(?![\d\/.])`
);
// After a full check-in date: "... đến ngày 20" / "- 20" (same month as check-in)
const DAY_ONLY_CHECKOUT = /^\s*(?:,\s*)?(?:den|toi|qua|sang|->|=>|-|~|va\s+tra\s+phong|tra\s+phong)\s*(?:het\s*)?(?:ngay\s*)?(\d{1,2})(?!\s*(?:\d|thang|\/|\.|dem|nguoi|khach|pax|tr\b|trieu|cu\b|k\b|nghin|ngan|ngay|gio|h\b|phut|lan|phong))/;
const NON_DATE_UNIT_AHEAD = String.raw`(?!\s*(?:tr\b|trieu|cu\b|k\b|nghin|ngan|canh|xi|dong|vnd|d\b|nguoi|khach|pax|dem|phong|tuoi|sao|gio|h\b|phut|lan|suat|phan|thang|\/|\.|m2|%))`;
// "5 ngày bắt đầu từ ngày 11 [tháng 12]", "ở 4 đêm từ ngày 11"
const DURATION_THEN_START_DAY = new RegExp(
  String.raw`(?<![\d\/.])(\d{1,2})\s*(?:ngay|dem)\s*(?:bat\s*dau\s*)?(?:tu\s*|ke\s*tu\s*)?(?:ngay|mung)\s*(\d{1,2})(?:${SEP}(\d{1,2})${YEAR})?(?![\d\/.])`
);
// "bắt đầu từ ngày 11 ở 5 ngày", "từ ngày 11 trong 4 đêm"
const START_DAY_THEN_DURATION = new RegExp(
  String.raw`(?:bat\s*dau\s*)?(?:tu\s*)?(?:ngay|mung)\s*(\d{1,2})(?:${SEP}(\d{1,2})${YEAR})?\s*(?:o|luu\s*tru|trong|keo\s*dai)?\s*(\d{1,2})\s*(?:ngay|dem)(?![\d\/.])`
);
// "ngà 17-18", "ngày 17-18", "từ 11 đến 15", "đi 17-18", "ở 17-18", "đổi sang 17-18" (current or next month inferred)
const IMPLIED_MONTH_DAY_RANGE = new RegExp(
  String.raw`(?:(?:\b(?:tu|di|o|nhan(?:\s+phong)?|dat(?:\s+phong)?|doi(?:\s+sang|\s+lich|\s+ngay)?|chuyen(?:\s+sang)?|lich)\s+(?:ngay\s*|mung\s*)?)|(?:\b(?:ngay|mung)\s+))(\d{1,2})\s*(?:-|->|=>|~|den|toi|qua|sang|va)\s*(?:het\s*)?(?:ngay\s*|mung\s*)?(\d{1,2})${NON_DATE_UNIT_AHEAD}`
);
// Standalone bare day range in chat: "17-18", "17 - 18 nhé", "17 đến 18"
const STANDALONE_BARE_DAY_RANGE = new RegExp(
  String.raw`^\s*(?:chot\s+|chon\s+|lay\s+)?(\d{1,2})\s*(?:-|->|=>|~|den|toi|qua)\s*(?:ngay\s*|mung\s*)?(\d{1,2})\s*(?:nhe|nha|a|thoi|di|luon)?\s*[.!?]*\s*$`
);
// Bare day range inside an active booking/destination turn: "Vũng Tàu 2 người 17-18", "chốt 17-18 nhé"
const CONTEXT_BARE_DAY_RANGE = new RegExp(
  String.raw`(?<!(?:gia|tam|khoang|co|muc|sach|duoi|tren|phong|so|tuoi|tu\s+ngan)\s{0,4})(?<![\d\/.])\b(\d{1,2})\s*(?:-|->|=>|~|den|toi)\s*(\d{1,2})${NON_DATE_UNIT_AHEAD}`
);
// Single implied-month check-in day: "ngày 17", "ngà 17", "mùng 5", "nhận phòng ngày 17"
const IMPLIED_MONTH_SINGLE_DAY = new RegExp(
  String.raw`\b(?:ngay|mung)\s+(\d{1,2})(?!\s*(?:\d|-|->|=>|~|den|toi|qua|thang|\/|\.|nam|dem|ngay|nguoi|khach|pax|tr\b|trieu|cu\b|k\b|nghin|ngan|dong|vnd|phong|tuoi|sao|gio|h\b|phut|m2|%))`
);

function resolveImpliedMonthDay(day: number, today: Dayjs): Dayjs | null {
  if (day < 1 || day > 31) return null;
  const curMonth = buildDate(day, today.month() + 1, today.year());
  if (curMonth && !curMonth.isBefore(today, "day")) return curMonth;
  const nextRef = today.add(1, "month");
  return buildDate(day, nextRef.month() + 1, nextRef.year());
}

function buildDate(day: number, month: number, year: number): Dayjs | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = dayjs(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  if (!date.isValid() || date.date() !== day || date.month() !== month - 1) return null;
  return date;
}

/** Year is inferred so a date without a year never lands in the past; explicit past dates are rejected. */
function resolveCheckin(day: number, month: number, year: number | null, today: Dayjs): Dayjs | null {
  if (year) {
    const explicit = buildDate(day, month, year);
    return explicit && !explicit.isBefore(today, "day") ? explicit : null;
  }
  const thisYear = buildDate(day, month, today.year());
  if (!thisYear) return buildDate(day, month, today.year() + 1);
  return thisYear.isBefore(today, "day") ? buildDate(day, month, today.year() + 1) : thisYear;
}

function resolveCheckout(day: number, month: number, year: number | null, checkin: Dayjs): Dayjs | null {
  if (year) {
    const explicit = buildDate(day, month, year);
    return explicit && explicit.isAfter(checkin, "day") ? explicit : null;
  }
  const sameYear = buildDate(day, month, checkin.year());
  if (sameYear && sameYear.isAfter(checkin, "day")) return sameYear;
  const rollover = buildDate(day, month, checkin.year() + 1); // e.g. 28/12 -> 02/01
  if (rollover && rollover.diff(checkin, "day") <= 60) return rollover;
  return null;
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
function resolveImpliedDayPair(d1: number, d2: number, today: Dayjs, maxSpanDays = 45): ParsedDateRange | null {
  if (d1 < 1 || d1 > 31 || d2 < 1 || d2 > 31 || d1 === d2) return null;
  const checkin = resolveImpliedMonthDay(d1, today);
  if (!checkin) return null;
  const sameMonthCheckout = buildDate(d2, checkin.month() + 1, checkin.year());
  const nextMonthRef = checkin.add(1, "month");
  const nextMonthCandidate = buildDate(d2, nextMonthRef.month() + 1, nextMonthRef.year());
  const checkout =
    sameMonthCheckout && sameMonthCheckout.isAfter(checkin, "day")
      ? sameMonthCheckout
      : nextMonthCandidate && nextMonthCandidate.diff(checkin, "day") <= maxSpanDays
        ? nextMonthCandidate
        : null;
  return checkout ? format({ checkin, checkout }) : null;
}

export function parseVietnameseDateRange(
  message: string,
  now: Dayjs = dayjs(),
  options?: ParseDateRangeOptions
): ParsedDateRange | null {
  // Clean common speech-to-text self-corrections before "tháng", e.g. "ngày 10 đến ngày 12 năm 2 tháng 12 năm 2026"
  const text = normalizeDateText(message).replace(/(\d{1,2})\s+nam\s+\d{1,3}(?=\s+thang\s+\d{1,2}\b)/g, "$1");
  const today = now.startOf("day");

  const shared = text.match(SHARED_MONTH_RANGE);
  if (shared) {
    const month = Number(shared[3]);
    const year = shared[4] ? Number(shared[4]) : null;
    const checkin = resolveCheckin(Number(shared[1]), month, year, today);
    if (checkin) {
      const checkout = resolveCheckout(Number(shared[2]), month, year, checkin);
      if (!checkout) return null;
      return format({ checkin, checkout });
    }
  }

  const dates = [...text.matchAll(FULL_DATE)];
  if (!dates.length) {
    const durFirst = text.match(DURATION_THEN_START_DAY);
    if (durFirst) {
      const span = Math.max(1, Number(durFirst[1]));
      const day = Number(durFirst[2]);
      const explicitMonth = durFirst[3] ? Number(durFirst[3]) : null;
      const explicitYear = durFirst[4] ? Number(durFirst[4]) : null;
      const checkin = explicitMonth
        ? resolveCheckin(day, explicitMonth, explicitYear, today)
        : resolveImpliedMonthDay(day, today);
      if (checkin) return format({ checkin, checkout: checkin.add(span, "day") });
    }

    const startFirst = text.match(START_DAY_THEN_DURATION);
    if (startFirst) {
      const day = Number(startFirst[1]);
      const explicitMonth = startFirst[2] ? Number(startFirst[2]) : null;
      const explicitYear = startFirst[3] ? Number(startFirst[3]) : null;
      const span = Math.max(1, Number(startFirst[4]));
      const checkin = explicitMonth
        ? resolveCheckin(day, explicitMonth, explicitYear, today)
        : resolveImpliedMonthDay(day, today);
      if (checkin) return format({ checkin, checkout: checkin.add(span, "day") });
    }

    const impliedRange = text.match(IMPLIED_MONTH_DAY_RANGE);
    if (impliedRange) {
      const pair = resolveImpliedDayPair(Number(impliedRange[1]), Number(impliedRange[2]), today, 45);
      if (pair) return pair;
    }

    const standaloneBare = text.match(STANDALONE_BARE_DAY_RANGE);
    if (standaloneBare) {
      const pair = resolveImpliedDayPair(Number(standaloneBare[1]), Number(standaloneBare[2]), today, 30);
      if (pair) return pair;
    }

    if (options?.allowContextualBareRange) {
      const contextualBare = text.match(CONTEXT_BARE_DAY_RANGE);
      if (contextualBare) {
        const pair = resolveImpliedDayPair(Number(contextualBare[1]), Number(contextualBare[2]), today, 30);
        if (pair) return pair;
      }
    }

    const singleImpliedDay = text.match(IMPLIED_MONTH_SINGLE_DAY);
    if (singleImpliedDay) {
      const checkin = resolveImpliedMonthDay(Number(singleImpliedDay[1]), today);
      if (checkin) return format({ checkin, checkout: null });
    }

    return null;
  }

  const first = dates[0];
  const firstYear = first[3] ? Number(first[3]) : null;
  const secondExplicitYear = dates[1]?.[3] ? Number(dates[1][3]) : null;
  // "10 tháng 12 đến 20 tháng 12 năm 2026": the year written at the end applies to both dates.
  const checkin = resolveCheckin(Number(first[1]), Number(first[2]), firstYear ?? secondExplicitYear, today);
  if (!checkin) return null;

  if (dates[1]) {
    const second = dates[1];
    const checkout = resolveCheckout(Number(second[1]), Number(second[2]), secondExplicitYear, checkin);
    if (!checkout) return null;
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

  const trailingDuration = rest.match(/^\s*(?:,\s*)?(?:o|luu\s*tru|trong|keo\s*dai)?\s*(\d{1,2})\s*(?:ngay|dem)\b/);
  if (trailingDuration) {
    const span = Math.max(1, Number(trailingDuration[1]));
    return format({ checkin, checkout: checkin.add(span, "day") });
  }

  return format({ checkin, checkout: null });
}
