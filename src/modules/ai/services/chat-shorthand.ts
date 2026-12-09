/**
 * Normalizes fast Vietnamese chat typos, teencode/shorthand abbreviations,
 * and compact slot expressions without touching emails, room codes, or prices.
 * Uses Unicode-aware boundaries (\p{L}\p{N}) because JS \b breaks on accented Vietnamese letters.
 */

const U_START = String.raw`(?<![\p{L}\p{N}@._-])`;
const U_END = String.raw`(?![\p{L}\p{N}@._-])`;

const CITY_CODE_MAP: Record<string, string> = {
  dn: "Đà Nẵng",
  "đn": "Đà Nẵng",
  vt: "Vũng Tàu",
  dl: "Đà Lạt",
  "đl": "Đà Lạt",
  pq: "Phú Quốc",
  nt: "Nha Trang",
  sg: "Sài Gòn",
  hn: "Hà Nội",
  ct: "Cần Thơ"
};

export function expandVietnameseChatShorthand(rawMessage: string): string {
  let s = String(rawMessage || "");
  if (!s.trim()) return s;

  // Normalize Unicode dashes (en-dash, em-dash, minus) to ASCII hyphen so ranges like "17–18" parse uniformly
  s = s.replace(/[–—−]/g, "-");

  // 1. Date & time typos / shorthand ("ngà 17-18", "ngayf 17-18", "ng 17-18", "17-18 thg 12", "hnay", "ngmai", "t7-cn")
  s = s
    .replace(new RegExp(`${U_START}(?:ngà|ngaỳ|ngáy|ngầy|ngayf|ngyaf|ngayj|ngays|ngayr)${U_END}`, "giu"), "ngày")
    .replace(new RegExp(`${U_START}(?:nga|ng\\.?)(?=\\s*\\d{1,2}(?![\\p{L}\\p{N}]))`, "giu"), "ngày")
    .replace(new RegExp(`${U_START}(?:thg|thangf|thnag|thag)(?=\\s*\\d{1,2}(?![\\p{L}\\p{N}]))`, "giu"), "tháng")
    .replace(new RegExp(`${U_START}(?:mùngf|mungf|mồng)${U_END}`, "giu"), "mùng")
    .replace(new RegExp(`${U_START}(?:đêmf|demf|ddeem|ddem)${U_END}`, "giu"), "đêm")
    .replace(
      new RegExp(`(?<=(?:\\d|một|mot|hai|ba|bốn|bon|năm|nam)\\s+)(?:đếm|đem)${U_END}`, "giu"),
      "đêm"
    )
    .replace(new RegExp(`${U_START}hnay${U_END}`, "giu"), "hôm nay")
    .replace(new RegExp(`${U_START}(?:ngmai|nmai)${U_END}`, "giu"), "ngày mai")
    .replace(new RegExp(`${U_START}t([2-7])(?![\\p{L}\\p{N}])`, "giu"), "thứ $1")
    .replace(
      new RegExp(
        `(?<=(?:thứ\\s*[2-7]|đi|di|ở|o|ngày|ngay|nhận|nhan|trả|tra|cuối|từ|tu|đến|den|tới|toi)\\s*(?:-\\s*)?)cn(?![\\p{L}\\p{N}])`,
        "giu"
      ),
      "chủ nhật"
    )
    .replace(new RegExp(`${U_START}cn(?=\\s+(?:tuần|tuan|này|nay|sau|tới|toi)${U_END})`, "giu"), "chủ nhật");

  // 2. Guest / room / hotel / field Q&A shorthand ("2ng", "ks", "p khác", "cho xin đc", "giá bn", "ở đc mấy ng")
  s = s
    .replace(/(?<=\b\d{1,2})\s*ng(?![\p{L}\p{N}])(?!\s*\d)/giu, " người")
    .replace(new RegExp(`${U_START}(?:nguoif|nguowif|ngừoi|nguời|ngươi)${U_END}`, "giu"), "người")
    .replace(new RegExp(`${U_START}(?:khachf|khácg)${U_END}`, "giu"), "khách")
    .replace(new RegExp(`${U_START}(?:phòngf|phongf|ohong|phog|phòg|phg)${U_END}`, "giu"), "phòng")
    .replace(
      new RegExp(
        `${U_START}p(?=\\s+(?:khác|khac|trống|trong|đôi|doi|đơn|don|gia\\s*đình|rẻ|re|này|nay|đó|do|nào|nao)(?![\\p{L}\\p{N}]))`,
        "giu"
      ),
      "phòng"
    )
    .replace(/(?<![\p{L}\p{N}])(?:k\/s|ks|ksan|khách\s+san|khach\s+sạn)(?![\p{L}\p{N}])/giu, "khách sạn")
    .replace(/(?<![\p{L}\p{N}])(?:đ\/c|d\/c)(?![\p{L}\p{N}])/giu, "địa chỉ")
    .replace(
      new RegExp(`(?<=(?:xin|cho|xem|hỏi|hoi|báo|bao|biết|biet)\\s+)(?:đc|dc)(?![\\p{L}\\p{N}])`, "giu"),
      "địa chỉ"
    )
    .replace(
      new RegExp(`^(?:đc|dc)(?=\\s+(?:ở|o|khách\\s+sạn|phòng|của|la|là)(?![\\p{L}\\p{N}]))`, "giu"),
      "địa chỉ"
    )
    .replace(
      new RegExp(
        `(?<=(?:ở|o|chứa|chua|nhận|nhan|trả|tra|hủy|huy|đổi|doi|đặt|dat|dùng|dung|thêm|them|có|co|không|ko)\\s+)(?:đc|dc)(?![\\p{L}\\p{N}])`,
        "giu"
      ),
      "được"
    )
    .replace(new RegExp(`(?<!(?:tỉnh|thành\\s+phố)\\s+)${U_START}bn${U_END}`, "giu"), "bao nhiêu")
    .replace(new RegExp(`${U_START}(?:hok|hong|khg|khongf)${U_END}`, "giu"), "không");

  // Trailing "... k?" / "... ko?" in yes/no questions (never touch "500 k" / "300k")
  if (/(?:^|\s)(?:có|co|còn|con|được|duoc|phải|phai|mất|mat|hỗ\s*trợ|cho\s*phép)\b/iu.test(s)) {
    s = s.replace(/(?<!\d\s*)(?<=\s)(?:ko|k)(?=\s*\?+\s*$|\s*$)/giu, "không");
  }

  // 3. Fused, typo & spoken-accent Vietnamese destination names
  s = s
    .replace(
      new RegExp(
        `${U_START}(?:vtau|vungtau|vũng\\s+tau|vung\\s+tàu|vũng\\s+tào|vũng\\s+tầu|vũng\\s+tạo|vủng\\s+tàu|vủng\\s+tào|dũng\\s+tàu|dũng\\s+tào)${U_END}`,
        "giu"
      ),
      "Vũng Tàu"
    )
    .replace(
      /^\s*(?:tào|tầu)(?=\s+(?:\d|một|mot|hai|ba|bốn|bon|năm|nam|sáu|sau|người|nguoi|khách|khach|phòng|phong|từ|tu|ngày|ngay|mùng|mung|cuối|cuoi|đêm|dem|giá|gia|dưới|duoi|tầm|tam)\b)/iu,
      "Vũng Tàu"
    )
    .replace(new RegExp(`${U_START}(?:danang|đànẵng|đà\\s+năng|đà\\s+nãng|đà\\s+nẳng)${U_END}`, "giu"), "Đà Nẵng")
    .replace(new RegExp(`${U_START}(?:dalat|đàlạt|đà\\s+lat|da\\s+lạt|đà\\s+lạc)${U_END}`, "giu"), "Đà Lạt")
    .replace(new RegExp(`${U_START}(?:phuquoc|pquoc|phú\\s+quoc|phu\\s+quốc|phú\\s+quóc|phú\\s+quất)${U_END}`, "giu"), "Phú Quốc")
    .replace(new RegExp(`${U_START}(?:nhatrang|nha\\s+trag|nha\\s+chan)${U_END}`, "giu"), "Nha Trang")
    .replace(new RegExp(`${U_START}(?:hoian|họi\\s+an)${U_END}`, "giu"), "Hội An")
    .replace(new RegExp(`${U_START}halong${U_END}`, "giu"), "Hạ Long")
    .replace(new RegExp(`${U_START}(?:quynhon|qui\\s+nhơn)${U_END}`, "giu"), "Quy Nhơn")
    .replace(new RegExp(`${U_START}phanthiet${U_END}`, "giu"), "Phan Thiết")
    .replace(new RegExp(`${U_START}(?:muine|mủi\\s+né)${U_END}`, "giu"), "Mũi Né")
    .replace(new RegExp(`${U_START}cantho${U_END}`, "giu"), "Cần Thơ")
    .replace(new RegExp(`${U_START}condao${U_END}`, "giu"), "Côn Đảo")
    .replace(new RegExp(`${U_START}hotram${U_END}`, "giu"), "Hồ Tràm")
    .replace(new RegExp(`${U_START}(?:tphcm|sàigòn|saigon)${U_END}`, "giu"), "Sài Gòn")
    .replace(new RegExp(`${U_START}(?:hanoi|hànội|hà\\s+nôi)${U_END}`, "giu"), "Hà Nội");

  // 2-letter city codes strictly in location/booking context ("ở vt", "đi đn", "vt 2 người 17-18")
  s = s.replace(
    new RegExp(
      `(?<=(?:ở|o|đi|di|tại|tai|ra|vào|vao|ghé|ghe|phòng|khách\\s+sạn|resort|villa|homestay)\\s+)(đn|dn|vt|đl|dl|pq|nt|sg|hn|ct)(?![\\p{L}\\p{N}])`,
      "giu"
    ),
    (_, code: string) => CITY_CODE_MAP[code.toLowerCase()] || code
  );
  s = s.replace(
    new RegExp(
      `^\\s*(đn|dn|vt|đl|dl|pq|nt|sg|hn|ct)(?=\\s+(?:\\d|ngày|ngay|mùng|mung|cuối|cuoi|tuần|tuan|hôm|hom|mai|thứ|thu|tháng|thang|dưới|duoi|trên|tren|tầm|tam|khoảng|khoang|giá|gia|rẻ|re|view|gần|gan)(?![\\p{L}\\p{N}]))`,
      "giu"
    ),
    (full, code: string) => full.replace(code, CITY_CODE_MAP[code.toLowerCase()] || code)
  );

  return s;
}
