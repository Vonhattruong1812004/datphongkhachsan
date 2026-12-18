(function initBentoVoiceAssistantController() {
  if (window.__bentoVoiceLoaded) return;
  window.__bentoVoiceLoaded = true;

  const ACTIVE_KEY = "bento_voice_active_v1";
  const MUTE_KEY = "bento_voice_muted_v1";
  const MIN_KEY = "bento_voice_minimized_v1";
  const RATE_KEY = "bento_voice_rate_v1";
  const EDIT_TARGET_KEY = "bento_voice_edit_target_v1";
  const PREV_ROOM_KEY = "bento_voice_prev_room_v1";
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  // Pre-warm browser TTS voice list early so natural Vietnamese voice is ready on first click
  let cachedViVoice = null;
  function refreshVietnameseVoice() {
    if (!window.speechSynthesis) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    cachedViVoice =
      voices.find((v) => /^vi(-|_|$)/i.test(v.lang) && /linh|hoaimy|namminh|natural|neural|premium|enhanced|google/i.test(v.name)) ||
      voices.find((v) => /^vi(-|_|$)/i.test(v.lang)) ||
      cachedViVoice;
    return cachedViVoice;
  }
  if (window.speechSynthesis) {
    refreshVietnameseVoice();
    if (typeof window.speechSynthesis.addEventListener === "function") {
      window.speechSynthesis.addEventListener("voiceschanged", refreshVietnameseVoice);
    }
  }

  // ── Vietnamese Text, STT Homophone Repair, Number, Currency & TTS Helpers ──
  function preprocessVietnameseSpeech(raw) {
    return String(raw || "")
      .replace(/\bbúp\s*phê\b|\bbúp\s*bê\b/gi, "buffet")
      .replace(/\bmát\s*xa\b|\bmát\s*sa\b/gi, "massage")
      .replace(/\brì\s*sọt\b|\bri\s*sọt\b/gi, "resort")
      .replace(/\bhô\s*mây\b|\bhôm\s*tây\b|\bhôm\s*xây\b/gi, "homestay")
      .replace(/\bpen\s*hau\b|\bpen\s*hâu\b/gi, "penthouse")
      .replace(/\bđờ\s*lắc\b|\bđi\s*lắc\b/gi, "deluxe")
      .replace(/\bsuýt\b(?=\s*(?:biển|hồ|phòng|cao cấp|\d))|\b(?:ship|síp)\b(?=\s*\d)|\bhạng\s*súp\b/gi, "suite")
      .replace(/\bviệt\s*quy\s*rờ\b|\bviet\s*quy\s*ro\b/gi, "VietQR")
      .replace(/\bquy\s*rờ\b|\bcư\s*rờ\b/gi, "QR")
      .replace(/\bxê\s*xê\s*xê\s*đê\b/gi, "CCCD")
      .replace(/\bét\s*đê\s*tê\b/gi, "SĐT")
      .replace(/\btiếp\s+(?:tập|tụp|tộc)\b/giu, "tiếp tục")
      .replace(/\b(?:sát|xát)\s+(?:nhật|nhận)\b/giu, "xác nhận")
      .replace(/\bđặt\s+(?:ngai|ngây)\b/giu, "đặt ngay")
      .replace(/\bcăn\s+(?:cướp|cứu)\b|\bcan\s+cước\b/giu, "căn cước")
      .replace(/\b(?:vũng\s+(?:tầu|tào|tạo)|vủng\s+(?:tàu|tào)|dũng\s+(?:tàu|tào))\b/giu, "Vũng Tàu")
      .replace(
        /^\s*(?:tào|tầu)(?=\s+(?:\d|một|hai|ba|bốn|năm|sáu|người|khách|phòng|từ|ngày|mùng|cuối|đêm|giá|dưới|tầm)\b)/iu,
        "Vũng Tàu"
      )
      .replace(/\bđà\s+(?:nẳng|nãng)\b/giu, "Đà Nẵng")
      .replace(/\bđà\s+lạc\b/giu, "Đà Lạt")
      .replace(/\bphú\s+(?:quóc|quất)\b/giu, "Phú Quốc")
      .replace(/\bnha\s+chan\b/giu, "Nha Trang")
      .replace(/\bhọi\s+an\b/giu, "Hội An")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizeVi(raw) {
    return preprocessVietnameseSpeech(raw)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/gi, "d")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  const CLIENT_WB_START = String.raw`(?:^|(?<=[\s,;.!?()\-:]))`;
  const CLIENT_WB_END = String.raw`(?=$|[\s,;.!?()\-:])`;
  const CLIENT_INLINE_NEGATION_RE = new RegExp(
    String.raw`${CLIENT_WB_START}(?:không\s+phải|khong\s+phai|chứ\s+đừng\s+lấy|đừng\s+lấy|dung\s+lay)\s+([^,;.!?]{1,42}?)\s+(?:mà\s+là|ma\s+la|mà\s+lấy|ma\s+lay|mà\s+chọn|ma\s+chon|mà\s+ở|ma\s+o|mà|ma)${CLIENT_WB_END}\s*`,
    "giu"
  );
  const CLIENT_TRAILING_NOT_RE = new RegExp(
    String.raw`\s*,?\s*${CLIENT_WB_START}(?:chứ\s+không\s+phải|chu\s+khong\s+phai|không\s+phải\s+ở|khong\s+phai\s+o)\s+([^,;.!?]{1,36}?)(?=\s+(?:cho|từ|tu|vào|vao|ngày|ngay|mùng|mung|dưới|duoi|trên|tren|tầm|tam|khoảng|khoang|với|voi|kèm|kem|thêm|them)${CLIENT_WB_END}|[,;.!?]|$)`,
    "giu"
  );
  const CLIENT_PIVOT_RE = new RegExp(
    String.raw`\s*(?:[,;.-]\s*)?${CLIENT_WB_START}(?:à\s+nhầm|a\s+nham|ơ\s+nhầm|o\s+nham|à\s+quên|a\s+quen|à\s+lộn|a\s+lon|nhầm\s+rồi|nham\s+roi|nói\s+nhầm|noi\s+nham|nói\s+lộn|noi\s+lon|ý\s+mình\s+là|y\s+minh\s+la|ý\s+tôi\s+là|y\s+toi\s+la|ý\s+em\s+là|y\s+em\s+la|sửa\s+lại\s+thành|sua\s+lai\s+thanh|sửa\s+lại\s+là|sua\s+lai\s+la|thôi\s+đổi\s+sang|thoi\s+doi\s+sang|thôi\s+đổi\s+thành|thoi\s+doi\s+thanh|thôi\s+lấy|thoi\s+lay|đổi\s+ý\s+sang|doi\s+y\s+sang)${CLIENT_WB_END}\s*(?:[,;:-]\s*)?`,
    "iu"
  );

  function splitClientSelfCorrectionSegments(rawText) {
    const cleaned = String(rawText || "")
      .replace(CLIENT_INLINE_NEGATION_RE, " ")
      .replace(CLIENT_TRAILING_NOT_RE, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) return [];
    const parts = cleaned.split(CLIENT_PIVOT_RE).map((p) => p.trim()).filter(Boolean);
    return parts.length ? parts : [cleaned];
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function flashElement(el) {
    if (!el) return;
    try {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch {}
    el.classList.add("bento-voice-flash");
    window.setTimeout(() => el.classList.remove("bento-voice-flash"), 1600);
  }

  function setInputValue(input, value) {
    if (!input) return false;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    flashElement(input);
    return true;
  }

  const SPOKEN_DIGITS = {
    khong: "0", zero: "0", linh: "0", le: "0",
    mot: "1", nhat: "1",
    hai: "2", nhi: "2",
    ba: "3",
    bon: "4", tu: "4",
    nam: "5", lam: "5", nham: "5",
    sau: "6",
    bay: "7",
    tam: "8",
    chin: "9", chinh: "9"
  };

  const SPOKEN_SMALL_NUMBERS = {
    mot: 1, nhat: 1,
    hai: 2, nhi: 2,
    ba: 3,
    bon: 4, tu: 4,
    nam: 5, lam: 5,
    sau: 6,
    bay: 7,
    tam: 8,
    chin: 9,
    muoi: 10
  };

  const TENS_WORD_MAP = {
    hai: 20, ba: 30, bon: 40, tu: 40, nam: 50, sau: 60, bay: 70, tam: 80, chin: 90
  };

  function replaceSpokenNumbersInText(normStr) {
    let s = ` ${String(normStr || "")} `;
    s = s.replace(/\b(hai|ba|bon|tu|nam|sau|bay|tam|chin)\s+muoi\s+(mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin)\b/g, (_, tens, ones) => {
      const t = TENS_WORD_MAP[tens] || 20;
      const o = SPOKEN_SMALL_NUMBERS[ones] || 0;
      return String(t + o);
    });
    s = s.replace(/\b(hai|ba|bon|tu|nam|sau|bay|tam|chin)\s+muoi\b/g, (_, tens) => String(TENS_WORD_MAP[tens] || 20));
    s = s.replace(/\bmuoi\s+(mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin)\b/g, (_, ones) => {
      return String(10 + (SPOKEN_SMALL_NUMBERS[ones] || 0));
    });
    s = s.replace(/\bmuoi\b/g, "10");
    return s.trim();
  }

  function parseSpokenWordOrInt(rawToken) {
    const clean = normalizeVi(rawToken);
    if (!clean) return 0;
    if (/^\d+$/.test(clean)) return Number(clean);
    const converted = replaceSpokenNumbersInText(clean);
    if (/^\d+$/.test(converted)) return Number(converted);
    return SPOKEN_SMALL_NUMBERS[clean] || 0;
  }

  function parseSpokenDigits(segment) {
    const rawStr = String(segment || "");
    const direct12 = rawStr.match(/(?<!\d)(\d{12})(?!\d)/);
    if (direct12) return direct12[1];
    const directMobile = rawStr.replace(/[\s.-]/g, "").match(/(?<!\d)(?:\+?84|0)([235789]\d{8})(?!\d)/);
    if (directMobile) return `0${directMobile[1]}`;

    // Before stripping Vietnamese tone marks, distinguish accented "mười" (10..19) from "mươi" (20, 30..90),
    // and preserve comma/semicolon pauses as "|" so "hai mươi, bốn" stays "20 | 4" instead of merging into "24"!
    const teensMap = {
      "một": "11", "hai": "12", "ba": "13", "bốn": "14", "tư": "14",
      "năm": "15", "lăm": "15", "sáu": "16", "bảy": "17", "tám": "18", "chín": "19"
    };
    const preAccented = rawStr
      .replace(/[,;]+/g, " | ")
      .replace(/\bmười\s+(một|hai|ba|bốn|tư|năm|lăm|sáu|bảy|tám|chín)\b/giu, (_, ones) => ` ${teensMap[String(ones).toLowerCase()] || "10"} `)
      .replace(/\bmười\b/giu, " 10 ");

    let norm = normalizeVi(preAccented)
      // Strip conversational preamble before "là" when followed by leading zero/digit ("số thứ hai của anh Ba là không chín...")
      .replace(/^.*\bla\s+(?=(?:\d|khong|zero|o)\b)/, "")
      .replace(/^\+?84\b/, "0 ")
      // Handle Google STT transcribing leading or inter-digit "0" as "ô"/"o"
      .replace(/^o(?=\s+(?:\d|khong|zero|mot|hai|ba|bon|tu|nam|sau|bay|tam|chin|chinh)\b)/, "0")
      .replace(/(?<=\b(?:\d|khong|zero|linh|le|mot|nhat|hai|nhi|ba|bon|tu|nam|lam|nham|sau|bay|tam|chin|chinh)\s+)o(?=\s+(?:\d|khong|zero|linh|le|mot|nhat|hai|nhi|ba|bon|tu|nam|lam|nham|sau|bay|tam|chin|chinh)\b)/g, "0")
      .replace(/(?<=\d)o(?=\d)/g, "0")
      // Explicit prefix multipliers ("hai số 3", "cặp 3", "số kép 3") vs suffix ("3 kép", "ba đôi")
      .replace(/\b(?:hai\s+so|cap|so\s+kep|so\s+doi)\s+(\d|khong|zero|linh|le|mot|nhat|hai|nhi|ba|bon|tu|nam|lam|nham|sau|bay|tam|chin|chinh)\b/g, "$1 $1")
      .replace(/\b(\d|khong|zero|linh|le|mot|nhat|hai|nhi|ba|bon|tu|nam|lam|nham|sau|bay|tam|chin|chinh)\s+(?:kep|doi)\b/g, "$1 $1")
      .replace(/\b(?:kep|doi)\s+(\d|khong|zero|linh|le|mot|nhat|hai|nhi|ba|bon|tu|nam|lam|nham|sau|bay|tam|chin|chinh)\b/g, "$1 $1")
      .replace(/\b(?:ba\s+so)\s+(\d|khong|zero|linh|le|mot|nhat|hai|nhi|ba|bon|tu|nam|lam|nham|sau|bay|tam|chin|chinh)\b/g, "$1 $1 $1")
      .replace(/\b(?:bon\s+so|tu\s+quy)\s+(\d|khong|zero|linh|le|mot|nhat|hai|nhi|ba|bon|tu|nam|lam|nham|sau|bay|tam|chin|chinh)\b/g, "$1 $1 $1 $1");
    norm = norm
      .split("|")
      .map((clause) => replaceSpokenNumbersInText(clause.trim()))
      .join(" ");
    const tokens = norm.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
    let out = "";
    for (const token of tokens) {
      if (/^\d+$/.test(token)) {
        out += token;
      } else if (Object.prototype.hasOwnProperty.call(SPOKEN_DIGITS, token)) {
        out += SPOKEN_DIGITS[token];
      }
    }
    if (out.startsWith("84") && out.length === 11) {
      out = `0${out.slice(2)}`;
    }
    return out;
  }

  function parseSpokenBudgetVnd(rawText, normText) {
    const expanded = replaceSpokenNumbersInText(normText);
    if (/\b(?:nua)\s*(?:trieu|cu)\b/.test(expanded)) return 500000;
    const shortM = expanded.match(/\b(\d{1,2})\s*(?:tr|trieu|cu)\s*(ruoi|\d{1,3})\b/);
    if (shortM) {
      const whole = Number(shortM[1]);
      const tail = shortM[2];
      const extra = tail === "ruoi" ? 500000
        : tail.length === 1 ? Number(tail) * 100000
        : tail.length === 2 ? Number(tail) * 10000
        : Number(tail) * 1000;
      return whole * 1000000 + extra;
    }
    const unitM = String(rawText || "").match(/(\d+(?:[.,]\d+)?)\s*(tr|triệu|trieu|củ|cu|k|nghìn|nghin|ngàn|ngan|cành|canh|xị|xi)\b/i)
      || expanded.match(/\b(\d+(?:[.,]\d+)?)\s*(tr|trieu|cu|k|nghin|ngan|canh|xi)\b/);
    if (unitM) {
      const n = Number(String(unitM[1]).replace(",", "."));
      const u = normalizeVi(unitM[2]);
      if (["tr", "trieu", "cu"].includes(u)) return Math.round(n * 1000000);
      if (["k", "nghin", "ngan", "canh"].includes(u)) return Math.round(n * 1000);
      if (u === "xi") return Math.round(n * 100000);
    }
    return 0;
  }

  function toTitleCaseVi(text) {
    return String(text || "")
      .trim()
      .replace(/\s+/g, " ")
      .split(" ")
      .filter(Boolean)
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join(" ");
  }

  function parseSpokenEmail(segment) {
    let cleaned = String(segment || "").trim().toLowerCase();
    cleaned = cleaned
      .replace(/\s*(?:a\s*còng|a\s*cong|a\s*móc|a\s*moc|a\s*vòng|a\s*vong|\bat\b)\s*/gi, "@")
      .replace(/\s*(?:chấm|cham|đót|\bdot\b)\s*/gi, ".")
      .replace(/\s*(?:gạch\s*dưới|gach\s*duoi)\s*/gi, "_")
      .replace(/\s*(?:gạch\s*ngang|gach\s*ngang)\s*/gi, "-")
      .replace(/\b(?:gờ\s*mail|go\s*mail|gờ\s*meo|go\s*meo|gi\s*meo|gì\s*meo|gì\s*mail|gi\s*mail|dờ\s*meo|do\s*meo|chim\s*eo|g\s*mail|g\s*meo)\b/gi, "gmail")
      .replace(/\b(?:gia\s*hu)\b/gi, "yahoo")
      .replace(/\b(?:ao\s*lúc|ao\s*luc)\b/gi, "outlook")
      .replace(/\s+/g, "");
    cleaned = cleaned
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/gi, "d")
      .replace(/[^a-z0-9@._+-]/g, "")
      .replace(/^[.]+|[.]+$/g, "");
    if (!cleaned.includes("@") && cleaned.endsWith("gmail.com") && cleaned.length > 9) {
      cleaned = `${cleaned.slice(0, -9)}@gmail.com`;
    }
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned) ? cleaned : "";
  }

  function formatSpokenVnd(amount) {
    const num = Math.round(Number(amount || 0));
    if (!(num > 0)) return "";
    if (num >= 1000000) {
      const tr = Math.floor(num / 1000000);
      const remThousand = Math.round((num % 1000000) / 1000);
      if (remThousand === 0) return `${tr} triệu đồng`;
      if (remThousand % 100 === 0) return `${tr} triệu ${remThousand / 100} trăm nghìn đồng`;
      return `${tr} triệu ${remThousand} nghìn đồng`;
    }
    if (num >= 1000) {
      const k = Math.floor(num / 1000);
      const rem = num % 1000;
      return rem > 0 ? `${k} nghìn ${rem} đồng` : `${k} nghìn đồng`;
    }
    return `${num} đồng`;
  }

  const VI_DIGIT_WORDS = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];

  function speakDigitGroups(digitsStr, groupSizes) {
    const clean = String(digitsStr || "").replace(/\D/g, "");
    if (!clean) return "";
    const groups = [];
    let cursor = 0;
    for (const size of groupSizes) {
      if (cursor >= clean.length) break;
      groups.push(clean.slice(cursor, cursor + size));
      cursor += size;
    }
    while (cursor < clean.length) {
      groups.push(clean.slice(cursor, cursor + 3));
      cursor += 3;
    }
    return groups
      .map((grp) => grp.split("").map((ch) => VI_DIGIT_WORDS[Number(ch)] ?? ch).join(" "))
      .join(", ");
  }

  // Normalizes abbreviations, unaccented DB place names, raw room codes, currencies, and phone/CCCD digits into warm, natural spoken Vietnamese
  function humanizeForVietnameseTts(rawText) {
    let s = String(rawText || "")
      .replace(/[*#`_~•]/g, " ")
      .replace(/→/g, " đến ")
      // Restore proper Vietnamese accents on any raw ASCII city/province/street tokens so TTS never sounds flat or foreign
      .replace(/\bBa Ria\s*-\s*Vung Tau\b/gi, "Bà Rịa Vũng Tàu")
      .replace(/\bTP\.?\s*Ho Chi Minh\b|\bHo Chi Minh\b/gi, "Thành phố Hồ Chí Minh")
      .replace(/\bDa Nang\b/gi, "Đà Nẵng")
      .replace(/\bPhu Quoc\b/gi, "Phú Quốc")
      .replace(/\bKien Giang\b/gi, "Kiên Giang")
      .replace(/\bDa Lat\b/gi, "Đà Lạt")
      .replace(/\bLam Dong\b/gi, "Lâm Đồng")
      .replace(/\bKhanh Hoa\b/gi, "Khánh Hòa")
      .replace(/\bHoi An\b/gi, "Hội An")
      .replace(/\bQuang Nam\b/gi, "Quảng Nam")
      .replace(/\bQuang Ninh\b/gi, "Quảng Ninh")
      .replace(/\bHa Long\b/gi, "Hạ Long")
      .replace(/\bCan Tho\b/gi, "Cần Thơ")
      .replace(/\bHa Noi\b/gi, "Hà Nội")
      .replace(/\bHai Phong\b/gi, "Hải Phòng")
      .replace(/\bCat Ba\b/gi, "Cát Bà")
      .replace(/\bCon Dao\b/gi, "Côn Đảo")
      .replace(/\bVung Tau\b/gi, "Vũng Tàu")
      .replace(/\bHo Tram\b/gi, "Hồ Tràm")
      .replace(/\bMui Ne\b/gi, "Mũi Né")
      .replace(/\bPhan Thiet\b/gi, "Phan Thiết")
      .replace(/\bBinh Thuan\b/gi, "Bình Thuận")
      .replace(/\bQuy Nhon\b/gi, "Quy Nhơn")
      .replace(/\bBinh Dinh\b/gi, "Bình Định")
      .replace(/\bThua Thien Hue\b/gi, "Thừa Thiên Huế")
      .replace(/\bNinh Binh\b/gi, "Ninh Bình")
      .replace(/\bThuy Van\b/gi, "Thùy Vân")
      .replace(/\bNguyen Hue\b/gi, "Nguyễn Huệ")
      // Humanize internal room prefixes (e.g. "Villa BVT-V105" -> "Villa 105", "Suite BHCM-R402" -> "Suite 402") so voice never spells "Bờ Vờ Tờ gạch ngang..."
      .replace(/\b(?:BVT|BDN|BHCM|BHN|BKH|BKG|BLD|BCT|BQN|BHP|VTB|DNB|PQB|NTB|DLB)-[A-Z]?(\d{2,4})\b/gi, "$1")
      .replace(/\b(?:VTB|DNB|PQB|NTB|DLB)(\d{3,4})\b/gi, "$1")
      // Soften parenthetical tags into natural comma breath pauses instead of robotic flat reading
      .replace(/\s*\(([^)]{1,45})\)/g, ", $1,")
      // Expand every Vietnamese abbreviation & unit BEFORE TTS + echo history so loudspeaker words match 100% (never leak "CSDL" -> "cơ sở dữ liệu" phantom words!)
      .replace(/(?<![\p{L}\p{N}])CSDL(?![\p{L}\p{N}])/giu, "cơ sở dữ liệu")
      .replace(/(?<![\p{L}\p{N}])(?:SĐT|SDT)(?![\p{L}\p{N}])/giu, "số điện thoại")
      .replace(/(?<![\p{L}\p{N}])CCCD(?![\p{L}\p{N}])/giu, "căn cước công dân")
      .replace(/(?<![\p{L}\p{N}])CMND(?![\p{L}\p{N}])/giu, "chứng minh nhân dân")
      .replace(/(?<![\p{L}\p{N}])CSKH(?![\p{L}\p{N}])/giu, "chăm sóc khách hàng")
      .replace(/(?<![\p{L}\p{N}])TP\.(?=\s*[\p{L}])/giu, "Thành phố ")
      .replace(/(?<![\p{L}\p{N}])Q\.(?=\s*(?:\d|[\p{L}]))/giu, "Quận ")
      .replace(/(?<![\p{L}\p{N}])P\.(?=\s*(?:\d|[\p{L}]))/giu, "Phường ")
      .replace(/(\d+(?:[.,]\d+)?)\s*(?:m²|m2)(?![\p{L}\p{N}])/giu, "$1 mét vuông")
      .replace(/(\d+(?:[.,]\d+)?)\s*km(?![\p{L}\p{N}])/giu, "$1 ki lô mét")
      .replace(/(\d+)\s*m(?![\p{L}\p{N}])/gu, "$1 mét")
      .replace(/(\d+)\s*[’'](?=\s|$|[,.])/gu, "$1 phút")
      .replace(/([\p{L}])\/([\p{L}])/gu, "$1 hoặc $2")
      .replace(/\b24\/7\b/g, "24 trên 7")
      .replace(/\bVietQR\b/gi, "Việt Q R")
      .replace(/\bQR\b/g, "Q R")
      // Dates dd/mm/yyyy -> ngày dd tháng mm năm yyyy
      .replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, "ngày $1 tháng $2 năm $3")
      // Scores 70/99 -> 70 trên 99
      .replace(/\b(\d{1,2})\/99\b/g, "$1 trên 99")
      // Percentages 50% -> 50 phần trăm
      .replace(/(\d+)\s*%/g, "$1 phần trăm")
      // Formatted prices like "1.850.000 đ" or "7.800₫" or "28.000đ/đêm"
      .replace(/\b(\d{1,3}(?:\.\d{3})+)\s*(?:đ|₫|vnđ|vnd)(?:\s*\/\s*đêm)?/gi, (_, numStr) => {
        const numeric = Number(String(numStr).replace(/\./g, ""));
        return formatSpokenVnd(numeric) || `${numStr} đồng`;
      })
      // Booking & transfer codes (GD-1234, BENTO123456) -> clear character-by-character digits
      .replace(/\bGD-(\d{2,10})\b/gi, (_, numPart) => `G D, ${speakDigitGroups(numPart, [4, 3, 3])}`)
      .replace(/\bBENTO(\d{3,12})\b/gi, (_, numPart) => `Bento, ${speakDigitGroups(numPart, [4, 4, 4])}`)
      // 12-digit CCCD -> 3-3-3-3 natural spoken cadence
      .replace(/(?<!\d)(\d{12})(?!\d)/g, (_, d12) => speakDigitGroups(d12, [3, 3, 3, 3]))
      // 10-digit Vietnamese phone numbers -> 4-3-3 natural spoken cadence (never read as hundreds of millions!)
      .replace(/(?<!\d)(0[235789]\d{8})(?!\d)/g, (_, ph10) => speakDigitGroups(ph10, [4, 3, 3]))
      // 9-digit CMND -> 3-3-3 spoken cadence
      .replace(/(?<!\d)(\d{9})(?!\d)/g, (_, d9) => speakDigitGroups(d9, [3, 3, 3]))
      .replace(/,\s*,+/g, ",")
      .replace(/,\s*([.!?])/g, "$1")
      .replace(/;\s*/g, ". ")
      .replace(/\.\s*\./g, ".")
      .replace(/\s+/g, " ")
      .trim();
    return s;
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function toIsoDate(dateObj) {
    return `${dateObj.getFullYear()}-${pad2(dateObj.getMonth() + 1)}-${pad2(dateObj.getDate())}`;
  }

  function formatViDateLabel(isoStr) {
    const m = String(isoStr || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : String(isoStr || "");
  }

  function buildValidDate(year, month, day) {
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const d = new Date(year, month - 1, day);
    d.setHours(0, 0, 0, 0);
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
    return d;
  }

  function addDays(dateObj, days) {
    const d = new Date(dateObj.getTime());
    d.setDate(d.getDate() + days);
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function diffNights(checkinIso, checkoutIso) {
    const a = new Date(`${checkinIso}T00:00:00`);
    const b = new Date(`${checkoutIso}T00:00:00`);
    return Math.max(1, Math.round((b.getTime() - a.getTime()) / 86400000));
  }

  function detectInvalidStayDateReason(rawText, normText) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    let exp = replaceSpokenNumbersInText(normText)
      .replace(/\bthang\s+gieng\b/g, "thang 1")
      .replace(/\bthang\s+chap\b/g, "thang 12")
      .replace(/\bthang\s+tu\b/g, "thang 4");

    // 1. Explicit past relative words or past years
    if (/\b(hom qua|tuan truoc|thang truoc|nam ngoai)\b/.test(exp)) {
      return "Hệ thống chỉ nhận đặt phòng từ ngày hôm nay trở đi, không thể đặt cho ngày trong quá khứ. Bạn đọc lại ngày nhận phòng sắp tới giúp mình nhé!";
    }
    const yearMatches = [...exp.matchAll(/\b(?:nam|\/|-)\s*(20\d{2})\b/g)].map((m) => Number(m[1]));
    if (yearMatches.some((y) => y < today.getFullYear())) {
      return "Năm lưu trú bạn vừa đọc đã qua. Bạn vui lòng chọn ngày nhận và trả phòng từ hôm nay trở đi nhé!";
    }

    // 2. Impossible calendar day/month (e.g., 31/2, 30/2, 31/4, month > 12, day > 31)
    const dmPairs = [...exp.matchAll(/(?<![\d\/])(?:ngay\s+|mung\s+)?(\d{1,2})\s*(?:thang|\/)\s*(\d{1,2})(?:\s*(?:nam|\/|-)\s*(\d{4}))?(?![\d\/])/g)];
    for (const m of dmPairs) {
      const d = Number(m[1]);
      const mo = Number(m[2]);
      const yr = Number(m[3] || today.getFullYear());
      if (mo < 1 || mo > 12 || d < 1 || d > 31 || !buildValidDate(yr, mo, d)) {
        return `Ngày ${d} tháng ${mo} không tồn tại trên dương lịch. Bạn kiểm tra và đọc lại ngày nhận, ngày trả phòng hợp lệ giúp mình nhé!`;
      }
      if (m[3]) {
        const explicitD = buildValidDate(yr, mo, d);
        if (explicitD && explicitD < today) {
          return `Ngày ${d}/${mo}/${yr} đã qua nên không thể đặt phòng. Bạn chọn lại ngày từ hôm nay trở đi nhé!`;
        }
      }
    }

    // 3. Inverted or zero-night explicit ranges ("từ 20/12 đến 15/12", "từ 20 đến 15 tháng 12")
    if (dmPairs.length >= 2) {
      const d1 = dmPairs[0];
      const d2 = dmPairs[1];
      const yr1 = Number(d1[3] || d2[3] || today.getFullYear());
      const yr2 = Number(d2[3] || yr1);
      const ci = buildValidDate(yr1, Number(d1[2]), Number(d1[1]));
      const co = buildValidDate(yr2, Number(d2[2]), Number(d2[1]));
      if (ci && co && co <= ci) {
        const roll = !d2[3] ? buildValidDate(yr1 + 1, Number(d2[2]), Number(d2[1])) : null;
        if (!roll || diffNights(toIsoDate(ci), toIsoDate(roll)) > 60) {
          return "Ngày trả phòng bạn vừa đọc đang trùng hoặc sớm hơn ngày nhận phòng. Bạn đọc lại ngày nhận trước, ngày trả sau giúp mình nhé!";
        }
      }
    }

    const sharedM = exp.match(/(?<![\d\/])\b(?:tu\s+)?(?:ngay\s+|mung\s+)?(\d{1,2})\s*(?:den|toi|-|~)\s*(?:ngay\s+|mung\s+)?(\d{1,2})\s*(?:thang|\/)\s*(\d{1,2})\b/);
    if (sharedM) {
      const day1 = Number(sharedM[1]);
      const day2 = Number(sharedM[2]);
      const mon = Number(sharedM[3]);
      if (!buildValidDate(today.getFullYear(), mon, day1) || !buildValidDate(today.getFullYear(), mon, day2)) {
        return `Tháng ${mon} không có ngày bạn vừa nêu. Bạn kiểm tra và đọc lại lịch ở giúp mình nhé!`;
      }
      if (day2 <= day1) {
        return "Ngày trả phòng đang trùng hoặc sớm hơn ngày nhận phòng trong cùng tháng. Bạn đọc lại ngày nhận trước, ngày trả sau nhé!";
      }
    }
    return "";
  }

  function parseNaturalStayDates(rawText, normText, referenceCheckinIso = "") {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let refBase = today;
    if (/^\d{4}-\d{2}-\d{2}$/.test(referenceCheckinIso)) {
      const parsedRef = new Date(`${referenceCheckinIso}T00:00:00`);
      if (!Number.isNaN(parsedRef.getTime()) && parsedRef >= today) {
        refBase = parsedRef;
      }
    }

    // Never replace unaccented "tu" ("từ") as 4
    let expanded = replaceSpokenNumbersInText(normText)
      .replace(/\bthang\s+gieng\b/g, "thang 1")
      .replace(/\bthang\s+chap\b/g, "thang 12")
      .replace(/\bthang\s+tu\b/g, "thang 4")
      .replace(/\bram\s+thang\b/g, "ngay 15 thang");
    expanded = expanded.replace(
      /\b(mot|hai|ba|bon|nam|lam|sau|bay|tam|chin)\b(?=\s*(?:ngay|dem|tuan)\b)/g,
      (m) => String(SPOKEN_SMALL_NUMBERS[m] || m)
    );
    expanded = expanded.replace(
      /(?<=\b(?:ngay|mung|thang|tu|den|toi)\s)(mot|hai|ba|bon|nam|lam|sau|bay|tam|chin)\b/g,
      (m) => String(SPOKEN_SMALL_NUMBERS[m] || m)
    );
    // "3 ngày 2 đêm" / "4 ngày 3 đêm" -> canonical stay length is Y đêm (nights), never X ngày!
    expanded = expanded.replace(/\b(\d{1,2})\s*ngay\s*(\d{1,2})\s*dem\b/g, "$2 dem");

    const resolveMonthDay = (day, explicitMonth, explicitYear) => {
      if (explicitMonth) {
        if (explicitYear) {
          const explicitDate = buildValidDate(explicitYear, explicitMonth, day);
          return explicitDate && explicitDate >= today ? explicitDate : null;
        }
        const y = today.getFullYear();
        let d = buildValidDate(y, explicitMonth, day);
        if (d && d < today) d = buildValidDate(y + 1, explicitMonth, day);
        return d;
      }
      let d = buildValidDate(refBase.getFullYear(), refBase.getMonth() + 1, day);
      if (d && d >= today) return d;
      d = buildValidDate(today.getFullYear(), today.getMonth() + 1, day);
      if (d && d >= today) return d;
      const nextMonth = new Date(today.getFullYear(), today.getMonth() + 1, 1);
      return buildValidDate(nextMonth.getFullYear(), nextMonth.getMonth() + 1, day);
    };

    const isoMatches = [...String(rawText || "").matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)].map((m) => m[1]);
    if (isoMatches.length >= 2) {
      const ciIso = new Date(`${isoMatches[0]}T00:00:00`);
      const coIso = new Date(`${isoMatches[1]}T00:00:00`);
      if (ciIso >= today && coIso > ciIso) {
        return { checkin: isoMatches[0], checkout: isoMatches[1] };
      }
      return null;
    }

    // Parse two explicit dd/mm dates BEFORE sharedMonth so "20/12 đến ngày 15/12" never splits "20/12" at the slash!
    const slashDates = [...expanded.matchAll(/(?<![\d\/])(?:ngay\s+|mung\s+)?(\d{1,2})\s*(?:thang|\/)\s*(\d{1,2})(?:\s*(?:nam|\/|-)\s*(\d{4}))?(?![\d\/])/g)];
    if (slashDates.length >= 2) {
      const d1 = slashDates[0];
      const d2 = slashDates[1];
      const ci = resolveMonthDay(Number(d1[1]), Number(d1[2]), Number(d1[3] || d2[3] || 0));
      if (ci) {
        let co = buildValidDate(Number(d2[3] || ci.getFullYear()), Number(d2[2]), Number(d2[1]));
        if ((!co || co <= ci) && !d2[3]) {
          const rollover = buildValidDate(ci.getFullYear() + 1, Number(d2[2]), Number(d2[1]));
          co = rollover && diffNights(toIsoDate(ci), toIsoDate(rollover)) <= 60 ? rollover : null;
        }
        if (co && co > ci) return { checkin: toIsoDate(ci), checkout: toIsoDate(co) };
      }
      return null;
    }

    const sharedMonth = expanded.match(/(?<![\d\/])\b(?:tu\s+)?(?:ngay\s+|mung\s+)?(\d{1,2})\s*(?:den|toi|-|~)\s*(?:ngay\s+|mung\s+)?(\d{1,2})\s*(?:thang|\/)\s*(\d{1,2})(?:\s*(?:nam|\/|-)\s*(\d{4}))?\b/);
    if (sharedMonth) {
      const ci = resolveMonthDay(Number(sharedMonth[1]), Number(sharedMonth[3]), Number(sharedMonth[4] || 0));
      if (ci) {
        const co = buildValidDate(ci.getFullYear(), Number(sharedMonth[3]), Number(sharedMonth[2]));
        if (co && co > ci) return { checkin: toIsoDate(ci), checkout: toIsoDate(co) };
      }
      return null;
    }

    // Single-date edit: "đổi ngày nhận phòng sang 26 tháng 12" keeps the stay length; "ngày trả phòng 28/12" keeps check-in.
    {
      const singleDM = expanded.match(/(?<![\d\/])(?:ngay\s+|mung\s+)?(\d{1,2})\s*(?:thang|\/)\s*(\d{1,2})(?:\s*(?:nam|\/|-)\s*(\d{4}))?(?![\d\/])/)
        || expanded.match(/\b(?:ngay nhan(?:\s+phong)?|nhan phong|ngay den|den ngay|ngay tra(?:\s+phong)?|tra phong|ngay ve|ve ngay|check ?in|check ?out)\s*(?:sang|thanh|la|vao|:)?\s*(?:ngay\s+)?(\d{1,2})\b(?!\s*(?:nguoi|khach|dem|tr\b|trieu|k\b|nghin|dong|vnd))/);
      const wantsOut = /\b(ngay tra|tra phong|ngay ve|ve ngay|check ?out)\b/.test(expanded);
      const wantsInStrict = /\b(ngay nhan|nhan phong|ngay den|den ngay|check ?in)\b/.test(expanded);
      const wantsIn = wantsInStrict || (!wantsOut && /\b(ngay o|lich o|doi ngay)\b/.test(expanded));
      if (singleDM && (wantsOut || wantsIn)) {
        const hasMonth = singleDM.length > 2 && singleDM[2] !== undefined && /thang|\//.test(singleDM[0]);
        const day = Number(singleDM[1]);
        const target = resolveMonthDay(day, hasMonth ? Number(singleDM[2]) : 0, hasMonth ? Number(singleDM[3] || 0) : 0);
        const curInEl = document.querySelector('#bookingForm [name="ngay_nhan"], #multiBookingForm [name="ngay_nhan"]');
        const curOutEl = document.querySelector('#bookingForm [name="ngay_tra"], #multiBookingForm [name="ngay_tra"]');
        const curIn = curInEl?.value || referenceCheckinIso || "";
        const curOut = curOutEl?.value || "";
        if (target && /^\d{4}-\d{2}-\d{2}$/.test(curIn)) {
          if (wantsOut && !wantsInStrict) {
            if (target > new Date(`${curIn}T00:00:00`)) return { checkin: curIn, checkout: toIsoDate(target) };
            return null;
          }
          const nights = /^\d{4}-\d{2}-\d{2}$/.test(curOut) ? diffNights(curIn, curOut) : 1;
          return { checkin: toIsoDate(target), checkout: toIsoDate(addDays(target, nights)) };
        }
      }
    }

    const durThenStart = expanded.match(/\b(\d{1,2})\s*(?:ngay|dem)\s*(?:bat\s*dau\s*)?(?:tu\s*|ke\s*tu\s*)(?:(?:ngay|mung)\s*)?(\d{1,2})(?:\s*(?:thang|\/)\s*(\d{1,2}))?(?:\s*(?:nam|\/)\s*(\d{4}))?\b/);
    if (durThenStart) {
      const span = Math.max(1, Math.min(30, Number(durThenStart[1])));
      const ci = resolveMonthDay(Number(durThenStart[2]), Number(durThenStart[3] || 0), Number(durThenStart[4] || 0));
      if (ci) return { checkin: toIsoDate(ci), checkout: toIsoDate(addDays(ci, span)) };
    }

    const startThenDur = expanded.match(/\b(?:bat\s*dau\s*)?(?:tu\s*)?(?:(?:ngay|mung)\s*)?(\d{1,2})(?:\s*(?:thang|\/)\s*(\d{1,2}))(?:\s*(?:nam|\/)\s*(\d{4}))?\s*(?:o|luu\s*tru|trong|keo\s*dai)?\s*(\d{1,2})\s*(?:ngay|dem)\b/)
      || expanded.match(/\b(?:bat\s*dau\s*)?(?:tu\s*)?(?:ngay|mung)\s*(\d{1,2})(?:\s*(?:thang|\/)\s*(\d{1,2}))?(?:\s*(?:nam|\/)\s*(\d{4}))?\s*(?:o|luu\s*tru|trong|keo\s*dai)?\s*(\d{1,2})\s*(?:ngay|dem)\b/);
    if (startThenDur) {
      const span = Math.max(1, Math.min(30, Number(startThenDur[4])));
      const ci = resolveMonthDay(Number(startThenDur[1]), Number(startThenDur[2] || 0), Number(startThenDur[3] || 0));
      if (ci) return { checkin: toIsoDate(ci), checkout: toIsoDate(addDays(ci, span)) };
    }

    const impliedRange = expanded.match(/(?:(?:\btu\s+(?:ngay\s*|mung\s*)?)|(?:\b(?:ngay|mung)\s+))(\d{1,2})\s*(?:den|toi|->|~)\s*(?:het\s*)?(?:ngay\s*|mung\s*)?(\d{1,2})(?!\s*(?:tr\b|trieu|k\b|nghin|dong|vnd|d\b|nguoi|khach|pax|dem|phong|tuoi|sao|gio|phut|suat|phan))/);
    if (impliedRange) {
      const day1 = Number(impliedRange[1]);
      const day2 = Number(impliedRange[2]);
      const ci = resolveMonthDay(day1, 0, 0);
      if (ci) {
        let co = buildValidDate(ci.getFullYear(), ci.getMonth() + 1, day2);
        if (!co || co <= ci) {
          const nm = new Date(ci.getFullYear(), ci.getMonth() + 1, 1);
          co = buildValidDate(nm.getFullYear(), nm.getMonth() + 1, day2);
        }
        if (co && co > ci) return { checkin: toIsoDate(ci), checkout: toIsoDate(co) };
      }
    }

    if (/\b(toi nay|dem nay)\b/.test(expanded) || (/\b(hom nay)\b/.test(expanded) && /\b(nhan phong|dat phong|o|dem)\b/.test(expanded))) {
      const nightsMatch = expanded.match(/\b(\d{1,2})\s*(?:dem|ngay)\b/);
      const nights = nightsMatch ? Math.max(1, Number(nightsMatch[1])) : 1;
      return { checkin: toIsoDate(today), checkout: toIsoDate(addDays(today, nights)) };
    }
    if (/\b(ngay mai|toi mai|dem mai|bua mai)\b/.test(expanded)) {
      const nightsMatch = expanded.match(/\b(\d{1,2})\s*(?:dem|ngay)\b/);
      const nights = nightsMatch ? Math.max(1, Number(nightsMatch[1])) : 1;
      const ci = addDays(today, 1);
      return { checkin: toIsoDate(ci), checkout: toIsoDate(addDays(ci, nights)) };
    }
    if (/\b(ngay kia|ngay mot|bua kia)\b/.test(expanded)) {
      const nightsMatch = expanded.match(/\b(\d{1,2})\s*(?:dem|ngay)\b/);
      const nights = nightsMatch ? Math.max(1, Number(nightsMatch[1])) : 1;
      const ci = addDays(today, 2);
      return { checkin: toIsoDate(ci), checkout: toIsoDate(addDays(ci, nights)) };
    }
    const namedHolidayM = expanded.match(/\b(noel|giang sinh|tet duong lich|tet tay|valentine|le tinh nhan|quoc khanh|le 30\/4|dip 30\/4|giai phong)\b/);
    if (namedHolidayM) {
      const hMap = {
        noel: [12, 24, 2], "giang sinh": [12, 24, 2],
        "tet duong lich": [1, 1, 2], "tet tay": [1, 1, 2],
        valentine: [2, 14, 1], "le tinh nhan": [2, 14, 1],
        "quoc khanh": [9, 2, 3],
        "le 30/4": [4, 30, 3], "dip 30/4": [4, 30, 3], "giai phong": [4, 30, 3]
      };
      const [hMon, hDay, defNights] = hMap[namedHolidayM[1]] || [];
      if (hMon) {
        const ci = resolveMonthDay(hDay, hMon, 0);
        const nightsMatch = expanded.match(/\b(\d{1,2})\s*(?:dem|ngay)\b/);
        if (ci) return { checkin: toIsoDate(ci), checkout: toIsoDate(addDays(ci, nightsMatch ? Math.max(1, Number(nightsMatch[1])) : defNights)) };
      }
    }
    if (/\b(cuoi tuan sau|weekend sau)\b/.test(expanded)) {
      const daysUntilSat = ((6 - today.getDay() + 7) % 7) + 7;
      const nightsMatch = expanded.match(/\b(\d{1,2})\s*(?:dem|ngay)\b/);
      const ci = addDays(today, daysUntilSat);
      return { checkin: toIsoDate(ci), checkout: toIsoDate(addDays(ci, nightsMatch ? Math.max(1, Number(nightsMatch[1])) : 2)) };
    }
    if (/\b(cuoi tuan nay|cuoi tuan|weekend)\b/.test(expanded) && !/\bcuoi tuan truoc\b/.test(expanded)) {
      const daysUntilSat = (6 - today.getDay() + 7) % 7 || 7;
      const nightsMatch = expanded.match(/\b(\d{1,2})\s*(?:dem|ngay)\b/);
      const ci = addDays(today, daysUntilSat);
      return { checkin: toIsoDate(ci), checkout: toIsoDate(addDays(ci, nightsMatch ? Math.max(1, Number(nightsMatch[1])) : 2)) };
    }
    const weekdayMatch = expanded.match(/\b(?:tu\s+|vao\s+)?(thu\s+[234567]|chu\s+nhat)(?:\s+tuan\s+(nay|sau|toi))?\b/);
    if (weekdayMatch) {
      const wdStr = weekdayMatch[1].replace(/\s+/g, " ");
      const targetDow = wdStr === "chu nhat" ? 0 : Number(wdStr.replace("thu ", "")) - 1;
      if (targetDow >= 0 && targetDow <= 6) {
        let diff = (targetDow - today.getDay() + 7) % 7;
        if (diff === 0) diff = 7;
        if (weekdayMatch[2] === "sau" || weekdayMatch[2] === "toi") diff += 7;
        const nightsMatch = expanded.match(/\b(\d{1,2})\s*(?:dem|ngay)\b/);
        const ci = addDays(today, diff);
        return { checkin: toIsoDate(ci), checkout: toIsoDate(addDays(ci, nightsMatch ? Math.max(1, Number(nightsMatch[1])) : 2)) };
      }
    }
    const changeNights = expanded.match(/\b(?:doi sang|doi thanh|chuyen sang|o|luu tru)\s+(\d{1,2})\s*(?:dem)\b/);
    if (changeNights && referenceCheckinIso) {
      const nights = Math.max(1, Math.min(30, Number(changeNights[1])));
      const ci = new Date(`${referenceCheckinIso}T00:00:00`);
      if (!Number.isNaN(ci.getTime())) {
        return { checkin: toIsoDate(ci), checkout: toIsoDate(addDays(ci, nights)) };
      }
    }
    const addMoreNights = expanded.match(/\b(?:them|tang them|keo dai them|lui ngay tra)\s+(\d{1,2})\s*(?:dem|ngay)\b/);
    if (addMoreNights && referenceCheckinIso) {
      const curOutEl = document.querySelector('[name="ngay_tra"]');
      const baseOut = curOutEl?.value ? new Date(`${curOutEl.value}T00:00:00`) : addDays(new Date(`${referenceCheckinIso}T00:00:00`), 1);
      if (!Number.isNaN(baseOut.getTime())) {
        return { checkin: referenceCheckinIso, checkout: toIsoDate(addDays(baseOut, Math.max(1, Number(addMoreNights[1])))) };
      }
    }
    const subNights = expanded.match(/\b(?:bot|giam|rut ngan)\s+(\d{1,2})\s*(?:dem|ngay)\b/);
    if (subNights && referenceCheckinIso) {
      const ci = new Date(`${referenceCheckinIso}T00:00:00`);
      const curOutEl = document.querySelector('[name="ngay_tra"]');
      const curNights = curOutEl?.value ? diffNights(referenceCheckinIso, curOutEl.value) : 2;
      const nextNights = Math.max(1, curNights - Number(subNights[1]));
      if (!Number.isNaN(ci.getTime())) {
        return { checkin: referenceCheckinIso, checkout: toIsoDate(addDays(ci, nextNights)) };
      }
    }
    const shiftCheckin = expanded.match(/\b(lui ngay nhan|doi lich lui|lui lai|som hon)\s+(\d{1,2})\s*(?:ngay|hom)\b/);
    if (shiftCheckin && referenceCheckinIso) {
      const ci = new Date(`${referenceCheckinIso}T00:00:00`);
      const curOutEl = document.querySelector('[name="ngay_tra"]');
      const curNights = curOutEl?.value ? diffNights(referenceCheckinIso, curOutEl.value) : 1;
      const delta = shiftCheckin[1].includes("som") ? -Number(shiftCheckin[2]) : Number(shiftCheckin[2]);
      const nextCi = addDays(ci, delta);
      if (!Number.isNaN(nextCi.getTime()) && nextCi >= today) {
        return { checkin: toIsoDate(nextCi), checkout: toIsoDate(addDays(nextCi, curNights)) };
      }
    }

    return null;
  }

  // ── Page Detection & Active Room / Form Inspection ──────────────────────────
  function detectPageKind() {
    const p = window.location.pathname;
    if (p.startsWith("/booking/invoice/")) return "invoice";
    if (document.getElementById("payPending") || document.getElementById("paySuccess")) return "payment";
    if (document.getElementById("reviewBookingForm")) return "review";
    if (document.getElementById("bookingForm")) return "booking-form";
    if (document.getElementById("multiBookingForm")) return "multi-form";
    if (document.getElementById("customerBookingEditForm")) return "customer-booking-edit";
    if (document.getElementById("svcOrderForm")) return "customer-services";
    if (document.getElementById("customerProfileForm")) return "customer-profile";
    if (document.getElementById("feedbackForm")) return "feedback-form";
    if (/^\/customer\/bookings\/\d+$/.test(p)) return "customer-booking-detail";
    if (p.startsWith("/customer/bookings")) return "customer-bookings";
    if (document.getElementById("roomQuickBookForm")) return "room-detail";
    if (p.startsWith("/booking/search")) return "search";
    if (p.startsWith("/promotions")) return "promotions";
    if (document.querySelector("form.tour-form")) return "tour-detail";
    if (p.startsWith("/tours")) return "tours-list";
    if (document.querySelector("form.news-comment-form")) return "news-detail";
    if (p.startsWith("/news")) return "news-list";
    return "general";
  }

  function getStepBadgeText() {
    const kind = detectPageKind();
    if (kind === "search") return "Bước 1/5 · Tìm phòng";
    if (kind === "room-detail") return "Bước 2/5 · Chi tiết phòng";
    if (kind === "booking-form" || kind === "multi-form") return "Bước 3/5 · Thông tin khách";
    if (kind === "review") return "Bước 4/5 · Kiểm tra đơn";
    if (kind === "payment") {
      const isPaid = document.getElementById("paySuccess")?.classList.contains("is-show");
      return isPaid ? "Hoàn tất đặt phòng" : "Bước 5/5 · Đặt cọc QR";
    }
    if (kind === "invoice") return "Hoàn tất · Phiếu xác nhận";
    if (kind === "promotions") return "Ưu đãi & Mã giảm giá";
    if (kind === "tour-detail" || kind === "tours-list") return "Tour & Trải nghiệm";
    if (kind === "news-detail" || kind === "news-list") return "Cẩm nang điểm đến";
    if (kind === "customer-bookings" || kind === "customer-booking-detail") return "Quản lý đơn đặt phòng";
    if (kind === "customer-booking-edit") return "Đổi lịch & Sửa đơn";
    if (kind === "customer-services") return "Đặt thêm dịch vụ";
    if (kind === "customer-profile") return "Hồ sơ cá nhân";
    if (kind === "feedback-form") return "Đánh giá & Tư vấn CSKH";
    const hasTop = Boolean(getLatestVoicePayload()?.recommendations?.top_pick);
    return hasTop ? "Đã có phòng gợi ý" : "Tư vấn chọn phòng";
  }

  function readPrevRoomSnapshot() {
    try {
      const parsed = JSON.parse(sessionStorage.getItem(PREV_ROOM_KEY) || "null");
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    } finally {
      conciergeRequestInFlight = false;
    }
  }

  function savePrevRoomSnapshot(roomObj) {
    if (!roomObj || !Number(roomObj.gia)) return;
    try {
      sessionStorage.setItem(PREV_ROOM_KEY, JSON.stringify({
        id: Number(roomObj.id || 0),
        loaiPhong: String(roomObj.loaiPhong || ""),
        soPhong: String(roomObj.soPhong || ""),
        khachSan: String(roomObj.khachSan || ""),
        tinhThanh: String(roomObj.tinhThanh || ""),
        gia: Number(roomObj.gia || 0)
      }));
    } catch {}
  }

  function inspectCurrentRoomContext() {
    const kind = detectPageKind();
    const jsonEl = document.getElementById("bentoCurrentRoomJson");
    if (jsonEl && ["room-detail", "booking-form", "review", "payment"].includes(kind)) {
      try {
        const meta = JSON.parse(jsonEl.textContent || "null");
        if (meta && meta.id) {
          const highlights = kind === "room-detail"
            ? Array.from(document.querySelectorAll(".rd-highlight")).map((el) => el.textContent.trim()).slice(0, 6)
            : [];
          const facts = kind === "room-detail"
            ? Array.from(document.querySelectorAll(".rd-fact")).map((el) => el.textContent.replace(/\s+/g, " ").trim())
            : [];
          return {
            source: "page",
            ...meta,
            title: `${meta.loaiPhong || "Phòng"} ${meta.soPhong ? `(P.${meta.soPhong})` : ""} · ${meta.khachSan || "Khách sạn"}`.replace(/\s+/g, " ").trim(),
            priceLabel: `${Number(meta.gia || 0).toLocaleString("vi-VN")} đ/đêm`,
            description: meta.ghiChu || "",
            highlights,
            facts
          };
        }
      } catch {}
    }
    if (kind === "room-detail") {
      const heading = document.querySelector(".rd-head h1")?.textContent?.trim() || "";
      const addrTxt = document.querySelector(".rd-address span")?.textContent?.replace(/\s+/g, " ").trim() || "";
      const priceTxt = document.querySelector(".rd-book__price strong")?.textContent?.trim() || "";
      const desc = document.querySelector(".rd-desc")?.textContent?.trim() || "";
      const highlights = Array.from(document.querySelectorAll(".rd-highlight")).map((el) => el.textContent.trim()).slice(0, 4);
      const facts = Array.from(document.querySelectorAll(".rd-fact")).map((el) => el.textContent.replace(/\s+/g, " ").trim());
      const numericPrice = Number(priceTxt.replace(/[^\d]/g, "")) || 0;
      const roomIdMatch = window.location.pathname.match(/\/booking\/rooms\/(\d+)/);
      return {
        source: "page",
        id: roomIdMatch ? Number(roomIdMatch[1]) : 0,
        title: heading,
        diaChi: addrTxt,
        priceLabel: priceTxt,
        gia: numericPrice,
        description: desc,
        highlights,
        facts
      };
    }
    if (kind === "booking-form") {
      const chip = document.querySelector(".book-room .book-chip")?.textContent?.trim() || "";
      const title = document.querySelector(".book-room h2")?.textContent?.trim() || "";
      const meta = document.querySelector(".book-room .book-muted")?.textContent?.trim() || "";
      const priceTxt = document.querySelector(".book-room .book-price")?.textContent?.trim() || "";
      const numericPrice = Number(priceTxt.replace(/[^\d]/g, "")) || 0;
      const roomIdMatch = window.location.pathname.match(/\/booking\/rooms\/(\d+)/);
      const roomId = roomIdMatch ? Number(roomIdMatch[1]) : 0;
      const aiPayload = getLatestVoiceRecommendedPayload() || getLatestVoicePayload();
      const aiCandidates = [
        aiPayload?.recommendations?.top_pick,
        ...(Array.isArray(aiPayload?.recommendations?.alternatives) ? aiPayload.recommendations.alternatives : [])
      ].filter(Boolean);
      const matchedAiRoom = aiCandidates.find((r) => Number(r.id) === roomId) || null;
      return {
        source: "page",
        id: roomId,
        khachSan: chip || matchedAiRoom?.khachSanDisplay || matchedAiRoom?.khachSan || "",
        loaiLuuTruTen: matchedAiRoom?.loaiLuuTruTen || "Khách sạn",
        loaiPhong: matchedAiRoom?.loaiPhong || title.split("·")[0]?.trim() || title,
        soPhong: matchedAiRoom?.soPhong || (title.match(/([A-Z0-9]+-[A-Z0-9]+|\b\d{3,4}\b)/i)?.[1] || ""),
        diaChi: matchedAiRoom?.diaChiDisplay || matchedAiRoom?.diaChi || "",
        quanHuyen: matchedAiRoom?.quanHuyen || "",
        tinhThanh: matchedAiRoom?.tinhThanhDisplay || matchedAiRoom?.tinhThanh || "",
        dienTich: Number(matchedAiRoom?.dienTich || (meta.match(/(\d+)\s*m²/i)?.[1] || 0)),
        loaiGiuong: matchedAiRoom?.loaiGiuong || "",
        viewPhong: matchedAiRoom?.viewPhong || "",
        soKhachToiDa: Number(matchedAiRoom?.soKhachToiDa || (meta.match(/(\d+)\s*(?:khách|người)/i)?.[1] || 2)),
        title: `${title}${chip ? ` tại ${chip}` : ""}`,
        priceLabel: priceTxt,
        gia: numericPrice || Number(matchedAiRoom?.gia || 0),
        description: meta,
        ghiChu: meta,
        nearbyPlaceName: matchedAiRoom?.nearbyPlaceName || "",
        nearbyDistanceLabel: matchedAiRoom?.nearbyDistanceLabel || "",
        nearbyTravelTimeLabel: matchedAiRoom?.nearbyTravelTimeLabel || "",
        highlights: [],
        facts: []
      };
    }
    const payload = getLatestVoiceRecommendedPayload() || getLatestVoicePayload();
    const top = payload?.recommendations?.top_pick;
    if (top) {
      const hotel = String(top.khachSanDisplay || top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "");
      const city = String(top.tinhThanhDisplay || top.tinhThanh || "");
      return {
        source: "ai",
        id: top.id,
        imageUrl: top.imageUrl || "/icons/app-icon-192.png",
        loaiPhong: top.loaiPhong || "Phòng nghỉ",
        soPhong: top.soPhong || "",
        khachSan: hotel,
        loaiLuuTruTen: top.loaiLuuTruTen || "Khách sạn",
        diaChi: top.diaChiDisplay || top.diaChi || city,
        quanHuyen: top.quanHuyen || "",
        tinhThanh: city,
        dienTich: Number(top.dienTich || 0),
        vitri: top.vitri || "",
        title: `${top.loaiPhong || "Phòng"} ${top.soPhong || ""} · ${hotel}`.replace(/\s+/g, " ").trim(),
        priceLabel: `${Number(top.gia || 0).toLocaleString("vi-VN")} đ/đêm`,
        gia: Number(top.gia || 0),
        soKhachToiDa: top.soKhachToiDa || 2,
        loaiGiuong: top.loaiGiuong || "Giường tiêu chuẩn",
        viewPhong: top.viewPhong || "Thoáng mát",
        description: String(top.ghiChu || top.ghichu || "").trim(),
        ghiChu: String(top.ghiChu || top.ghichu || "").trim(),
        nearbyPlaceName: top.nearbyPlaceName || "",
        nearbyDistanceLabel: top.nearbyDistanceLabel || "",
        nearbyTravelTimeLabel: top.nearbyTravelTimeLabel || "",
        userDistanceLabel: top.userDistanceLabel || "",
        score: top.recommendation?.score || null,
        reasons: Array.isArray(top.recommendation?.reasons) ? top.recommendation.reasons : [],
        badges: Array.isArray(top.recommendation?.badges) ? top.recommendation.badges : [],
        deal: top.recommendation?.deal || null,
        alternatives: Array.isArray(payload?.recommendations?.alternatives) ? payload.recommendations.alternatives : []
      };
    }
    return null;
  }

  function getLiveEstimateTotalText() {
    const singleTotal = document.getElementById("bookEstTotal")?.textContent?.trim();
    if (singleTotal && singleTotal !== "0 đ") return singleTotal;
    const multiTotal = document.getElementById("grandTotal")?.textContent?.trim();
    if (multiTotal && multiTotal !== "0 ₫" && multiTotal !== "0 đ") return multiTotal;
    return "";
  }

  function getActiveFormMissingFields() {
    const form = document.getElementById("bookingForm") || document.getElementById("multiBookingForm") || document.getElementById("customerBookingEditForm");
    if (!form) return [];
    const missing = [];

    // On multi.ejs, check if at least 1 room checkbox is selected
    if (form.id === "multiBookingForm") {
      const roomChecks = Array.from(form.querySelectorAll("input[data-room-id]"));
      if (roomChecks.length > 0 && !roomChecks.some((c) => c.checked)) {
        missing.push({
          key: "room_ids",
          label: "ít nhất một phòng trong danh sách",
          shortLabel: "chọn phòng",
          prompt: "Bạn hãy chọn ít nhất một phòng trên danh sách (ví dụ nói Chọn phòng số 1) nhé.",
          el: roomChecks[0]
        });
      }
    }

    const checks = [
      { key: "ten_khach", label: "Họ và tên người nhận phòng", shortLabel: "họ và tên", prompt: "Mời bạn đọc Họ và tên người nhận phòng.", valid: (v) => v.trim().length >= 2 },
      { key: "sdt", label: "Số điện thoại 10 số", shortLabel: "số điện thoại", prompt: "Mời bạn đọc Số điện thoại 10 số.", valid: (v) => /^0\d{8,10}$/.test(v.trim()) },
      { key: "cccd", label: "Số căn cước công dân", shortLabel: "số căn cước", prompt: "Mời bạn đọc Số căn cước công dân.", valid: (v) => /^(?:\d{9}|\d{12})$/.test(v.trim()) },
      { key: "email", label: "Địa chỉ Email", shortLabel: "địa chỉ email", prompt: "Mời bạn đọc địa chỉ Email.", valid: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) },
      { key: "ngay_nhan", label: "Ngày nhận phòng", shortLabel: "ngày nhận phòng", prompt: "Bạn nhận phòng từ ngày mấy đến ngày mấy?", valid: (v) => Boolean(v.trim()) },
      { key: "ngay_tra", label: "Ngày trả phòng", shortLabel: "ngày trả phòng", prompt: "Bạn trả phòng ngày nào?", valid: (v) => Boolean(v.trim()) }
    ];
    for (const item of checks) {
      const el = form.querySelector(`[name="${item.key}"]`);
      if (el && !item.valid(el.value || "")) {
        missing.push({ ...item, el });
      }
    }
    return missing;
  }

  // ── Mount Trợ lý đặt phòng FAB & HUD ────────────────────────────────────────
  const fabStack = document.querySelector(".floating-assist__fab-stack");
  const hubMenuEl = document.getElementById("floatingAssistantHubMenu");
  const hubTriggerEl = document.getElementById("floatingAssistantHub");
  if (!fabStack && !document.body) return;

  const fabBtn = document.createElement("button");
  fabBtn.type = "button";
  fabBtn.id = "bentoVoiceOrb";
  fabBtn.className = "bento-voice-fab";
  fabBtn.dataset.state = "idle";
  fabBtn.setAttribute("aria-label", "Bật Trợ lý giọng nói · Trợ lý đặt phòng (Alt + S)");
  fabBtn.title = "Điều khiển bằng giọng nói · Trợ lý đặt phòng (Alt + S)";
  fabBtn.innerHTML = `
    <span class="bento-voice-fab__tag" id="bentoVoiceFabTag">Trợ lý giọng nói</span>
    <span class="bento-voice-fab__core" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none">
        <path d="M12 3.5a3.5 3.5 0 0 0-3.5 3.5v5a3.5 3.5 0 1 0 7 0V7A3.5 3.5 0 0 0 12 3.5Z" stroke="currentColor" stroke-width="2"/>
        <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5M9 20.5h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
      </svg>
    </span>
  `;

  if (hubMenuEl) {
    const aiToggle = document.getElementById("floatingAiToggle");
    if (aiToggle && aiToggle.parentElement === hubMenuEl) hubMenuEl.insertBefore(fabBtn, aiToggle);
    else hubMenuEl.prepend(fabBtn);
  } else if (fabStack) {
    const aiToggle = document.getElementById("floatingAiToggle");
    if (aiToggle && aiToggle.parentElement === fabStack) fabStack.insertBefore(fabBtn, aiToggle);
    else fabStack.appendChild(fabBtn);
  }
  const fabTagEl = fabBtn.querySelector("#bentoVoiceFabTag");

  const hud = document.createElement("section");
  hud.id = "bentoVoiceHud";
  hud.className = "bento-voice-hud";
  hud.dataset.state = "idle";
  hud.hidden = true;
  hud.setAttribute("role", "region");
  hud.setAttribute("aria-label", "Điều khiển giọng nói Trợ lý đặt phòng");
  hud.innerHTML = `
    <div class="bento-voice-hud__main">
      <button type="button" class="bento-voice-orb" id="bentoVoiceHudOrb" title="Bấm để nói hoặc tạm dừng (Phím Space)" aria-label="Bấm để nói hoặc tạm dừng">
        <span class="bento-voice-bars" aria-hidden="true">
          <span></span><span></span><span></span><span></span>
        </span>
      </button>
      <div class="bento-voice-hud__content" id="bentoVoiceContentArea" title="Bấm để dừng giọng đọc và nói ngay">
        <div class="bento-voice-hud__meta">
          <span id="bentoVoiceStatus">TRỢ LÝ ĐẶT PHÒNG · ĐANG LẮNG NGHE</span>
          <span class="bento-voice-step-pill" id="bentoVoiceStepPill"></span>
        </div>
        <div class="bento-voice-user-row" id="bentoVoiceUserRow">
          <span class="bento-voice-role-badge bento-voice-role-badge--user">Bạn nói</span>
          <span class="bento-voice-user-text is-placeholder" id="bentoVoiceUserText">Đang chờ bạn nói…</span>
        </div>
        <div class="bento-voice-bot-row" id="bentoVoiceBotRow">
          <span class="bento-voice-role-badge bento-voice-role-badge--bot">Trợ lý</span>
          <p class="bento-voice-hud__text" id="bentoVoiceText">Hãy nói yêu cầu tìm phòng hoặc khẩu lệnh thao tác…</p>
        </div>
        <p class="bento-voice-hud__sub" id="bentoVoiceSub" hidden></p>
      </div>
      <div class="bento-voice-hud__tools">
        <button type="button" class="bento-voice-focus-btn bento-voice-focus-btn--pause" id="bentoVoicePauseBtn" title="Tạm dừng hoặc bấm để nói (Phím Space)" aria-label="Tạm dừng hoặc bấm để nói">
          <svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>
          <span>Tạm dừng</span>
        </button>
        <button type="button" class="bento-voice-focus-btn bento-voice-focus-btn--send" id="bentoVoiceSendNowBtn" hidden title="Xác nhận gửi câu vừa nói ngay mà không cần đợi hết 5 giây" aria-label="Xác nhận gửi câu nói ngay">
          <svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
          <span>Gửi ngay</span>
        </button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceHistoryBtn" title="Lịch sử hội thoại Trợ lý giọng nói (Nói: Mở lịch sử)" aria-label="Lịch sử hội thoại giọng nói"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg></button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceReplayBtn" title="Nghe lại câu hướng dẫn vừa rồi (Nói: Nhắc lại)" aria-label="Nghe lại câu vừa rồi"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg></button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceCmdToggleBtn" title="Gõ nhanh câu lệnh cho Trợ lý giọng nói" aria-label="Gõ câu lệnh nhanh"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M8 13h.01M12 13h.01M16 13h.01M7 16h10"/></svg></button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceMuteBtn" title="Bật/tắt giọng đọc phản hồi" aria-label="Bật hoặc tắt giọng đọc"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg></button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceMinBtn" title="Thu gọn / Mở rộng thanh Trợ lý giọng nói" aria-label="Thu gọn hoặc mở rộng"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceCloseBtn" title="Đóng Trợ lý giọng nói (Nói: Đóng / Stop / Dừng)" aria-label="Đóng Trợ lý giọng nói"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
      </div>
    </div>
    <div class="bento-voice-history" id="bentoVoiceHistoryPanel" hidden>
      <div class="bento-voice-history__head">
        <span class="bento-voice-history__title">Lịch sử Trợ lý giọng nói</span>
        <div class="bento-voice-history__actions">
          <button type="button" class="bento-voice-history__btn" id="bentoVoiceNewSessionBtn">+ Phiên mới</button>
        </div>
      </div>
      <div class="bento-voice-history__list" id="bentoVoiceHistoryList"></div>
    </div>
    <div class="bento-voice-livelog" id="bentoVoiceLiveLog" hidden></div>
    <form class="bento-voice-quickform" id="bentoVoiceQuickForm" hidden data-no-loading>
      <input type="text" class="bento-voice-quickinput" id="bentoVoiceQuickInput" placeholder="Gõ câu lệnh như nói giọng (VD: Điền tên Nguyễn Văn An sđt 0912345678, thêm 2 ăn sáng rồi tiếp tục)…" autocomplete="off" />
      <button type="submit" class="bento-voice-quicksend">Thực hiện →</button>
    </form>
    <div class="bento-voice-room-card" id="bentoVoiceRoomCard" hidden></div>
    <div class="bento-voice-hints" id="bentoVoiceHints"></div>
  `;
  document.body.appendChild(hud);

  const hudOrb = document.getElementById("bentoVoiceHudOrb");
  const pauseBtn = document.getElementById("bentoVoicePauseBtn");
  const sendNowBtn = document.getElementById("bentoVoiceSendNowBtn");
  const contentArea = document.getElementById("bentoVoiceContentArea");
  const statusEl = document.getElementById("bentoVoiceStatus");
  const stepPillEl = document.getElementById("bentoVoiceStepPill");
  const userTextEl = document.getElementById("bentoVoiceUserText");
  const textEl = document.getElementById("bentoVoiceText");
  const subEl = document.getElementById("bentoVoiceSub");
  const liveLogEl = document.getElementById("bentoVoiceLiveLog");
  const historyBtn = document.getElementById("bentoVoiceHistoryBtn");
  const historyPanel = document.getElementById("bentoVoiceHistoryPanel");
  const historyListEl = document.getElementById("bentoVoiceHistoryList");
  const newSessionBtn = document.getElementById("bentoVoiceNewSessionBtn");
  const roomCardEl = document.getElementById("bentoVoiceRoomCard");
  const replayBtn = document.getElementById("bentoVoiceReplayBtn");
  const cmdToggleBtn = document.getElementById("bentoVoiceCmdToggleBtn");
  const quickFormEl = document.getElementById("bentoVoiceQuickForm");
  const quickInputEl = document.getElementById("bentoVoiceQuickInput");
  const muteBtn = document.getElementById("bentoVoiceMuteBtn");
  const minBtn = document.getElementById("bentoVoiceMinBtn");
  const closeBtn = document.getElementById("bentoVoiceCloseBtn");
  const hintsEl = document.getElementById("bentoVoiceHints");

  // ── Dedicated Voice Assistant Conversation & History Store (100% separate from Trợ lý chat!) ─
  const VOICE_AUTH_ID = Number(window.__bentoAuthAccountId || 0);
  const IS_VOICE_LOGGED_IN = VOICE_AUTH_ID > 0;
  const VOICE_SESSIONS_KEY = IS_VOICE_LOGGED_IN ? `bento_voice_sessions_u${VOICE_AUTH_ID}_v1` : "";
  const VOICE_ACTIVE_SID_KEY = IS_VOICE_LOGGED_IN ? `bento_voice_active_sid_u${VOICE_AUTH_ID}_v1` : "";
  const GUEST_VOICE_SESSION_KEY = "bento_guest_voice_session_v1";
  const VOICE_TRIP_LINK_KEYS = ["ngay_nhan", "ngay_tra", "so_khach", "dia_diem", "hotel_city", "gia_goi_y"];

  function readGuestVoiceSessionItems() {
    try {
      const raw = JSON.parse(sessionStorage.getItem(GUEST_VOICE_SESSION_KEY) || "[]");
      return Array.isArray(raw) ? raw.slice(-20) : [];
    } catch {
      return [];
    }
  }

  function saveGuestVoiceSessionItems(items) {
    try {
      if (!items || !items.length) {
        sessionStorage.removeItem(GUEST_VOICE_SESSION_KEY);
      } else {
        sessionStorage.setItem(GUEST_VOICE_SESSION_KEY, JSON.stringify(items.slice(-20)));
      }
    } catch {}
  }

  let guestVoiceItems = IS_VOICE_LOGGED_IN ? [] : readGuestVoiceSessionItems();
  let voiceAccountSessions = [];
  let activeVoiceSessionId = "";
  let voiceAmbientSuppressed = false;
  let currentVoiceGps = undefined;
  let pendingLocalUserTurn = "";

  function generateVoiceSessionId() {
    return `voice_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function deriveVoiceSessionTitle(items, fallback = "Phiên trò chuyện giọng nói") {
    const firstUser = (Array.isArray(items) ? items : []).find(
      (m) => m && m.role === "user" && typeof m.text === "string" && m.text.trim()
    );
    if (firstUser) {
      const clean = firstUser.text.trim().replace(/\s+/g, " ");
      return clean.length > 56 ? `${clean.slice(0, 53)}…` : clean;
    }
    return fallback;
  }

  function readLocalVoiceSessions() {
    if (!IS_VOICE_LOGGED_IN || !VOICE_SESSIONS_KEY) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(VOICE_SESSIONS_KEY) || "[]");
      if (!Array.isArray(raw)) return [];
      return raw
        .filter((s) => s && typeof s.sessionId === "string" && s.sessionId.startsWith("voice_") && Array.isArray(s.messages))
        .map((s) => ({
          sessionId: s.sessionId,
          title: String(s.title || deriveVoiceSessionTitle(s.messages)),
          messages: s.messages.slice(-20),
          updatedAt: s.updatedAt || new Date().toISOString()
        }))
        .slice(0, 20);
    } catch {
      return [];
    }
  }

  function saveLocalVoiceSessions() {
    if (!IS_VOICE_LOGGED_IN || !VOICE_SESSIONS_KEY) return;
    try {
      localStorage.setItem(VOICE_SESSIONS_KEY, JSON.stringify(voiceAccountSessions.slice(0, 20)));
      if (activeVoiceSessionId && VOICE_ACTIVE_SID_KEY) {
        localStorage.setItem(VOICE_ACTIVE_SID_KEY, activeVoiceSessionId);
      }
    } catch {}
  }

  async function fetchVoiceCsrfHeaders() {
    let csrf = document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") || "";
    if (!csrf) {
      const r = await fetch("/api/csrf-token", { method: "GET", credentials: "same-origin" }).catch(() => null);
      const j = r && r.ok ? await r.json().catch(() => null) : null;
      if (j?.csrfToken) {
        csrf = String(j.csrfToken);
        document.querySelector('meta[name="csrf-token"]')?.setAttribute("content", csrf);
      }
    }
    const headers = { "Content-Type": "application/json" };
    if (csrf) headers["x-csrf-token"] = csrf;
    return headers;
  }

  async function syncVoiceSessionToServer(sessionObj) {
    if (!IS_VOICE_LOGGED_IN || !sessionObj?.sessionId) return;
    const persisted = (Array.isArray(sessionObj.messages) ? sessionObj.messages : []).filter((m) => m && !m.loading);
    if (!persisted.length) return;
    try {
      let headers = await fetchVoiceCsrfHeaders();
      let res = await fetch("/api/ai/history", {
        method: "POST",
        headers,
        credentials: "same-origin",
        body: JSON.stringify({
          sessionId: sessionObj.sessionId,
          title: sessionObj.title,
          messages: persisted
        })
      });
      if (res.status === 403) {
        document.querySelector('meta[name="csrf-token"]')?.setAttribute("content", "");
        headers = await fetchVoiceCsrfHeaders();
        await fetch("/api/ai/history", {
          method: "POST",
          headers,
          credentials: "same-origin",
          body: JSON.stringify({
            sessionId: sessionObj.sessionId,
            title: sessionObj.title,
            messages: persisted
          })
        });
      }
    } catch {}
  }

  async function hydrateVoiceHistoryFromServer() {
    if (!IS_VOICE_LOGGED_IN) return;
    try {
      const res = await fetch("/api/ai/history", { method: "GET", credentials: "same-origin", cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json();
      if (!json?.ok || !json?.authenticated || !Array.isArray(json.sessions)) return;
      const srvVoice = json.sessions
        .filter((s) => s && typeof s.sessionId === "string" && s.sessionId.startsWith("voice_") && Array.isArray(s.messages) && s.messages.length > 0)
        .map((s) => ({
          sessionId: s.sessionId,
          title: String(s.title || deriveVoiceSessionTitle(s.messages)),
          messages: s.messages.slice(-20),
          updatedAt: s.updatedAt || new Date().toISOString()
        }));
      if (!srvVoice.length && voiceAccountSessions.length > 0) {
        for (const loc of voiceAccountSessions.slice(0, 5)) void syncVoiceSessionToServer(loc);
        return;
      }
      const byId = new Map();
      for (const s of srvVoice) byId.set(s.sessionId, s);
      for (const l of voiceAccountSessions) {
        const ex = byId.get(l.sessionId);
        if (!ex || (l.messages?.length || 0) > (ex.messages?.length || 0)) byId.set(l.sessionId, l);
      }
      voiceAccountSessions = Array.from(byId.values())
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
        .slice(0, 20);
      let savedSid = "";
      try { savedSid = localStorage.getItem(VOICE_ACTIVE_SID_KEY) || ""; } catch {}
      if (savedSid !== "__NEW__" && (!activeVoiceSessionId || !voiceAccountSessions.some((s) => s.sessionId === activeVoiceSessionId))) {
        activeVoiceSessionId = voiceAccountSessions[0]?.sessionId || generateVoiceSessionId();
      }
      saveLocalVoiceSessions();
      renderVoiceHistoryUi();
      renderHints();
    } catch {}
  }

  function readVoiceHistory() {
    if (!IS_VOICE_LOGGED_IN) return [...guestVoiceItems];
    const found = voiceAccountSessions.find((s) => s.sessionId === activeVoiceSessionId);
    return found && Array.isArray(found.messages) ? [...found.messages] : [];
  }

  function writeVoiceHistory(items) {
    const sliced = (Array.isArray(items) ? items : []).slice(-20);
    if (!IS_VOICE_LOGGED_IN) {
      guestVoiceItems = sliced;
      saveGuestVoiceSessionItems(sliced);
      renderVoiceHistoryUi();
      return;
    }
    if (!activeVoiceSessionId) activeVoiceSessionId = generateVoiceSessionId();
    const idx = voiceAccountSessions.findIndex((s) => s.sessionId === activeVoiceSessionId);
    if (!sliced.length) {
      if (idx >= 0) voiceAccountSessions.splice(idx, 1);
      saveLocalVoiceSessions();
      renderVoiceHistoryUi();
      return;
    }
    const updated = {
      sessionId: activeVoiceSessionId,
      title: deriveVoiceSessionTitle(sliced, idx >= 0 ? voiceAccountSessions[idx].title : "Phiên trò chuyện giọng nói"),
      messages: sliced,
      updatedAt: new Date().toISOString()
    };
    if (idx >= 0) voiceAccountSessions.splice(idx, 1);
    voiceAccountSessions.unshift(updated);
    voiceAccountSessions = voiceAccountSessions.slice(0, 20);
    saveLocalVoiceSessions();
    renderVoiceHistoryUi();
    void syncVoiceSessionToServer(updated);
  }

  function logUserVoiceTurn(text, seq) {
    // Record EVERY recognized utterance the moment it is understood — including local commands such as
    // "đổi số điện thoại" / "tiếp tục" that never reach the concierge API (they used to vanish from the history).
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) return;
    const items = readVoiceHistory();
    items.push({ role: "user", text: clean });
    loggedUserTurnSeq = seq;
    writeVoiceHistory(items);
  }

  function renderVoiceHistoryUi() {
    const items = readVoiceHistory();
    if (historyBtn) {
      const spokenTurns = items.filter((m) => m && m.role === "user").length;
      historyBtn.dataset.count = spokenTurns > 0 ? String(Math.min(spokenTurns, 99)) : "";
      historyBtn.title = spokenTurns > 0
        ? `Lịch sử hội thoại Trợ lý giọng nói — đã ghi ${spokenTurns} lượt bạn nói (Nói: Mở lịch sử)`
        : "Lịch sử hội thoại Trợ lý giọng nói (Nói: Mở lịch sử)";
    }
    if (liveLogEl) {
      if (!items.length) {
        liveLogEl.hidden = true;
        liveLogEl.innerHTML = "";
      } else {
        const recent = items.slice(-4);
        liveLogEl.innerHTML = recent
          .map((m) => {
            if (m.role === "user") {
              return `<p class="bento-voice-livelog__item bento-voice-livelog__item--user"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 14.5a3.5 3.5 0 0 0 3.5-3.5V6a3.5 3.5 0 1 0-7 0v5a3.5 3.5 0 0 0 3.5 3.5Z"/><path d="M5 10.5a7 7 0 0 0 14 0M12 17.5V21M9 21h6"/></svg> Bạn: ${escapeHtml(m.text || "")}</p>`;
            }
            const ansTxt =
              m.spokenSummary ||
              m.payload?.answer?.body ||
              m.payload?.answer?.title ||
              m.text ||
              "Đã cập nhật gợi ý phòng.";
            return `<p class="bento-voice-livelog__item"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg> Trợ lý: ${escapeHtml(String(ansTxt).slice(0, 180))}</p>`;
          })
          .join("");
        liveLogEl.hidden = false;
        liveLogEl.scrollTop = liveLogEl.scrollHeight;
      }
    }

    if (historyListEl) {
      if (!IS_VOICE_LOGGED_IN) {
        if (!items.length) {
          historyListEl.innerHTML = `<p style="margin:0;font-size:12px;color:#94a3b8;">Chưa có câu hỏi nào trong phiên giọng nói này. (Chưa đăng nhập: hội thoại được giữ xuyên suốt trong phiên mở tab hiện tại và tự xóa khi đóng tab).</p>`;
        } else {
          historyListEl.innerHTML = items
            .map((m) => {
              const iconSvg = m.role === "user"
                ? '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 14.5a3.5 3.5 0 0 0 3.5-3.5V6a3.5 3.5 0 1 0-7 0v5a3.5 3.5 0 0 0 3.5 3.5Z"/><path d="M5 10.5a7 7 0 0 0 14 0M12 17.5V21M9 21h6"/></svg>'
                : '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>';
              const label = m.role === "user" ? `Bạn: ${m.text || ""}` : `Trợ lý: ${m.spokenSummary || m.payload?.answer?.body || m.text || ""}`;
              return `<div class="bento-voice-history__row"><span style="font-size:12px;color:#e2e8f0;">${iconSvg} ${escapeHtml(label)}</span></div>`;
            })
            .join("");
        }
      } else {
        const nonEmpty = voiceAccountSessions.filter((s) => Array.isArray(s.messages) && s.messages.length > 0);
        if (!nonEmpty.length) {
          historyListEl.innerHTML = `<p style="margin:0;font-size:12px;color:#94a3b8;">Chưa có lịch sử giọng nói nào được lưu trong tài khoản.</p>`;
        } else {
          historyListEl.innerHTML = nonEmpty
            .map((s) => {
              const isCur = s.sessionId === activeVoiceSessionId;
              const dt = s.updatedAt ? new Date(s.updatedAt) : null;
              const tStr = dt && !Number.isNaN(dt.getTime())
                ? dt.toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })
                : "";
              const turns = s.messages.filter((m) => m.role === "user").length;
              return `<div class="bento-voice-history__row ${isCur ? "is-current" : ""}">
                <button type="button" class="bento-voice-history__select" data-voice-select-sid="${escapeHtml(s.sessionId)}">
                  <strong><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 14.5a3.5 3.5 0 0 0 3.5-3.5V6a3.5 3.5 0 1 0-7 0v5a3.5 3.5 0 0 0 3.5 3.5Z"/><path d="M5 10.5a7 7 0 0 0 14 0M12 17.5V21M9 21h6"/></svg> ${escapeHtml(s.title || "Phiên giọng nói")}</strong>
                  <span>${escapeHtml(tStr)} · ${turns} lượt nói</span>
                </button>
                <button type="button" class="bento-voice-history__del" data-voice-delete-sid="${escapeHtml(s.sessionId)}" title="Xóa phiên giọng nói này" aria-label="Xóa phiên giọng nói">✕</button>
              </div>`;
            })
            .join("");
        }
      }
    }
  }

  function resetVoiceSession() {
    voiceAmbientSuppressed = true;
    if (IS_VOICE_LOGGED_IN) {
      activeVoiceSessionId = generateVoiceSessionId();
      try {
        if (VOICE_ACTIVE_SID_KEY) localStorage.setItem(VOICE_ACTIVE_SID_KEY, "__NEW__");
      } catch {}
    } else {
      guestVoiceItems = [];
      saveGuestVoiceSessionItems([]);
    }
    renderVoiceHistoryUi();
    renderHints();
  }

  function getLatestVoicePayload() {
    const items = readVoiceHistory();
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (items[i]?.role === "assistant" && items[i]?.payload) return items[i].payload;
    }
    return null;
  }

  function getLatestVoiceRecommendedPayload() {
    const items = readVoiceHistory();
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const p = items[i]?.payload;
      if (items[i]?.role === "assistant" && p) {
        if (p.dialogue_context?.topic === "other" && !p.dialogue_context?.last_room_id && Object.keys(p.extracted_filters || {}).length === 0) {
          return null;
        }
        if (p.recommendations?.top_pick?.id) return p;
      }
    }
    return null;
  }

  function getLatestVoiceServiceRequests() {
    const items = readVoiceHistory();
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const list = items[i]?.payload?.service_requests;
      if (Array.isArray(list)) {
        return list
          .map((it) => ({ service_id: Number(it.service_id), quantity: Number(it.quantity) || 1 }))
          .filter((it) => it.service_id > 0)
          .slice(0, 20);
      }
    }
    return [];
  }

  function readVoiceAmbientFilters() {
    if (voiceAmbientSuppressed || !window.location.pathname.startsWith("/booking")) return undefined;
    const params = new URLSearchParams(window.location.search || "");
    const formGuestEl = document.querySelector('#bookingForm [name="so_nguoi"], #multiBookingForm [name="so_nguoi"], #rdGuests, #search_so_khach');
    const formCheckinEl = document.querySelector('#bookingForm [name="ngay_nhan"], #multiBookingForm [name="ngay_nhan"], #rdCheckin, #search_ngay_nhan');
    const formCheckoutEl = document.querySelector('#bookingForm [name="ngay_tra"], #multiBookingForm [name="ngay_tra"], #rdCheckout, #search_ngay_tra');
    const ambient = {
      hotel_city: params.get("hotel_city") || "",
      dia_diem: params.get("dia_diem") || "",
      loai_phong: params.get("loai_phong") || "",
      loai_giuong: params.get("loai_giuong") || "",
      view_phong: params.get("view_phong") || "",
      loai_luu_tru: params.get("loai_luu_tru") || "",
      ngay_nhan: formCheckinEl?.value || params.get("ngay_nhan") || "",
      ngay_tra: formCheckoutEl?.value || params.get("ngay_tra") || "",
      so_khach: Number(formGuestEl?.value || params.get("so_khach") || params.get("so_nguoi") || 0) || 0,
      gia_goi_y: Number(params.get("gia_goi_y") || 0) || 0,
      gia_tu: Number(params.get("gia_tu") || 0) || 0,
      gia_den: Number(params.get("gia_den") || 0) || 0
    };
    return Object.values(ambient).some(Boolean) ? ambient : undefined;
  }

  function getVoiceConversationFilters() {
    const items = readVoiceHistory();
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const p = items[i]?.payload;
      const f = p?.extracted_filters || p?.recommendations?.filters;
      if (f && typeof f === "object") return f;
    }
    return readVoiceAmbientFilters();
  }

  function getVoiceDialogueContext() {
    const items = readVoiceHistory();
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const p = items[i]?.payload;
      if (!p) continue;
      if (p.dialogue_context) return p.dialogue_context;
      if (p.intent === "conversation") continue;
      const isRoom = ["booking", "general"].includes(p.intent) && p.recommendations?.top_pick;
      return {
        topic: isRoom ? "booking" : "clarification",
        last_room_id: p.recommendations?.top_pick ? Number(p.recommendations.top_pick.id) : null,
        excluded_room_ids: []
      };
    }
    const roomPathM = !voiceAmbientSuppressed ? window.location.pathname.match(/^\/booking\/rooms\/(\d+)/) : null;
    if (roomPathM) return { topic: "booking", last_room_id: Number(roomPathM[1]), excluded_room_ids: [] };
    const ambient = readVoiceAmbientFilters();
    if (ambient && (ambient.hotel_city || ambient.dia_diem || ambient.ngay_nhan)) {
      return { topic: "booking", last_room_id: null, excluded_room_ids: [] };
    }
    return undefined;
  }

  function buildVoiceTripHref(href, filters, promoId) {
    if (!href || typeof href !== "string" || !href.startsWith("/booking/")) return href || "#";
    try {
      const url = new URL(href, window.location.origin);
      const src = filters && typeof filters === "object" ? filters : {};
      VOICE_TRIP_LINK_KEYS.forEach((key) => {
        if (url.searchParams.has(key)) return;
        let val = src[key];
        if (val === undefined || val === null || val === "") return;
        if (key === "ngay_nhan" || key === "ngay_tra") {
          val = String(val).slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return;
        }
        if ((key === "so_khach" || key === "gia_goi_y") && !(Number(val) > 0)) return;
        url.searchParams.set(key, String(val));
      });
      if (Number(promoId) > 0 && !url.searchParams.has("ma_km")) {
        url.searchParams.set("ma_km", String(Number(promoId)));
      }
      const svcs = getLatestVoiceServiceRequests()
        .map((it) => `${Number(it.service_id)}:${Math.max(1, Math.min(20, Number(it.quantity) || 1))}`)
        .join(",");
      if (svcs && url.pathname.startsWith("/booking/rooms/") && !url.searchParams.has("dich_vu")) {
        url.searchParams.set("dich_vu", svcs);
      }
      return url.pathname + url.search;
    } catch {
      return href;
    }
  }

  function getVoicePrimaryBookHref() {
    const recP = getLatestVoiceRecommendedPayload();
    const latP = getLatestVoicePayload();
    const top = recP?.recommendations?.top_pick;
    if (!top?.id) return "";
    const f = latP?.extracted_filters || recP.extracted_filters || recP.recommendations?.filters || {};
    const promoId = Number(top.recommendation?.deal?.promotionId || 0) || null;
    return buildVoiceTripHref(`/booking/rooms/${Number(top.id)}`, f, promoId);
  }

  function getVoiceDetailHref() {
    const recP = getLatestVoiceRecommendedPayload();
    const latP = getLatestVoicePayload();
    const top = recP?.recommendations?.top_pick;
    if (!top?.id) return "";
    const f = latP?.extracted_filters || recP.extracted_filters || recP.recommendations?.filters || {};
    const promoId = Number(top.recommendation?.deal?.promotionId || 0) || null;
    return buildVoiceTripHref(`/booking/rooms/${Number(top.id)}/detail`, f, promoId);
  }

  function getVoiceAlternatives() {
    const recP = getLatestVoiceRecommendedPayload();
    return Array.isArray(recP?.recommendations?.alternatives) ? recP.recommendations.alternatives : [];
  }

  function promoteVoiceAlternative(altIndex = 0) {
    const items = readVoiceHistory();
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const p = items[i]?.payload;
      const alts = p?.recommendations?.alternatives;
      if (items[i]?.role === "assistant" && Array.isArray(alts) && alts[altIndex]) {
        const prevTop = p.recommendations.top_pick;
        const nextTop = alts[altIndex];
        const nextAlts = alts.filter((_, idx) => idx !== altIndex);
        if (prevTop) nextAlts.unshift(prevTop);
        p.recommendations.top_pick = nextTop;
        p.recommendations.alternatives = nextAlts;
        if (p.dialogue_context) p.dialogue_context.last_room_id = Number(nextTop.id);
        writeVoiceHistory(items);
        return nextTop;
      }
    }
    return null;
  }

  function getVoiceGroupBookingHref() {
    return getLatestVoicePayload()?.group_booking?.href || "/booking/multi";
  }

  async function askVoiceConcierge(message, opts = {}) {
    pendingLocalUserTurn = "";
    const trimmed = String(message || "").trim();
    if (!trimmed) return null;
    window.bentoGuestContact?.capture?.(trimmed);

    const prevFilters = getVoiceConversationFilters();
    const prevContext = getVoiceDialogueContext();
    const prevServices = getLatestVoiceServiceRequests();

    const itemsBefore = readVoiceHistory();
    // The user's real utterance is already recorded at the start of the turn (logUserVoiceTurn); internal helper prompts
    // ("Gợi ý phòng nổi bật…") were never said by the user and must not pollute their history.
    if (!opts.internal && loggedUserTurnSeq !== commandTurnSeq) {
      itemsBefore.push({ role: "user", text: trimmed });
    }
    writeVoiceHistory(itemsBefore);

    let locationIssue = "";
    const normMsg = normalizeVi(trimmed);
    if (/\b(gan day|quanh day|gan toi|gan cho toi|gan vi tri|gan minh|quanh toi|near me|nearby)\b/.test(normMsg)) {
      currentVoiceGps = undefined;
      if (navigator.geolocation) {
        try {
          currentVoiceGps = await new Promise((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(
              (pos) => resolve({
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
                accuracy: pos.coords.accuracy,
                capturedAt: pos.timestamp
              }),
              reject,
              { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
            );
          });
          if (currentVoiceGps.accuracy > 5000) {
            locationIssue = "Vị trí chưa đủ chính xác. Bạn đọc tên khu vực để mình tìm nhé.";
          }
        } catch {
          locationIssue = "Chưa lấy được vị trí hiện tại. Bạn đọc tên thành phố hoặc điểm đến giúp mình nhé.";
        }
      }
    }

    conciergeRequestInFlight = true;
    // A hung concierge request used to leave the assistant in "thinking" (mic closed) forever: bound it.
    const conciergeCtl = new AbortController();
    const conciergeTimer = window.setTimeout(() => {
      sendVoiceDiag("concierge_timeout");
      conciergeCtl.abort();
    }, 25000);
    try {
      const location = currentVoiceGps && Date.now() - currentVoiceGps.capturedAt <= 300000 ? currentVoiceGps : undefined;
      const reqBody = JSON.stringify({
        message: trimmed,
        filters: prevFilters,
        location,
        dialogue_context: prevContext,
        services: prevServices
      });
      let headers = await fetchVoiceCsrfHeaders();
      let res = await fetch("/api/ai/concierge", {
        method: "POST",
        headers,
        credentials: "same-origin",
        body: reqBody,
        signal: conciergeCtl.signal
      });
      if (res.status === 403) {
        document.querySelector('meta[name="csrf-token"]')?.setAttribute("content", "");
        headers = await fetchVoiceCsrfHeaders();
        res = await fetch("/api/ai/concierge", {
          method: "POST",
          headers,
          credentials: "same-origin",
          body: reqBody,
          signal: conciergeCtl.signal
        });
      }
      if (!res.ok) return null;
      const json = await res.json();
      if (!json?.ok || !json?.data) return null;

      // Sync extracted filters onto visible search/booking forms on the current page without opening Chat Drawer!
      try {
        const ef = json.data.extracted_filters || {};
        if (Number(ef.so_khach) > 0) {
          const gf = document.querySelector('#bookingForm [name="so_nguoi"], #multiBookingForm [name="so_nguoi"], #rdGuests, #search_so_khach, #homeTravelSearchForm [name="so_khach"]');
          if (gf) {
            const maxG = Number(gf.getAttribute("max") || 99);
            setInputValue(gf, String(Math.min(maxG, Math.max(1, Number(ef.so_khach)))));
          }
        }
        const liveSearchForm = document.getElementById("homeTravelSearchForm") || document.getElementById("bookingSearchForm");
        if (liveSearchForm) {
          const syncVoiceSelectOrInput = (el, val) => {
            if (!el || val === undefined || val === null || val === "") return false;
            const sVal = String(val).trim();
            if (!sVal) return false;
            if (el.tagName === "SELECT") {
              const tNorm = normalizeVi(sVal);
              const opt = Array.from(el.options).find((o) => o.value && (normalizeVi(o.value) === tNorm || normalizeVi(o.textContent).includes(tNorm)));
              if (!opt || el.value === opt.value) return false;
              return setInputValue(el, opt.value);
            }
            if (el.value === sVal) return false;
            return setInputValue(el, sVal);
          };
          if (ef.dia_diem) syncVoiceSelectOrInput(liveSearchForm.querySelector('[name="dia_diem"]'), String(ef.dia_diem));
          if (ef.hotel_city) syncVoiceSelectOrInput(liveSearchForm.querySelector('[name="hotel_city"]'), String(ef.hotel_city));
          if (ef.ngay_nhan) syncVoiceSelectOrInput(liveSearchForm.querySelector('[name="ngay_nhan"]'), String(ef.ngay_nhan).slice(0, 10));
          if (ef.ngay_tra) syncVoiceSelectOrInput(liveSearchForm.querySelector('[name="ngay_tra"]'), String(ef.ngay_tra).slice(0, 10));
          if (Number(ef.gia_goi_y || ef.gia_den || 0) > 0) {
            syncVoiceSelectOrInput(liveSearchForm.querySelector('[name="gia_goi_y"]'), String(Number(ef.gia_goi_y || ef.gia_den)));
          }
          const advChanged = [
            syncVoiceSelectOrInput(liveSearchForm.querySelector('[name="loai_luu_tru"]'), ef.loai_luu_tru),
            syncVoiceSelectOrInput(liveSearchForm.querySelector('[name="loai_phong"]'), ef.loai_phong),
            syncVoiceSelectOrInput(liveSearchForm.querySelector('[name="view_phong"]'), ef.view_phong),
            syncVoiceSelectOrInput(liveSearchForm.querySelector('[name="loai_giuong"]'), ef.loai_giuong)
          ].some(Boolean);
          if (advChanged) {
            const detailsEl = liveSearchForm.querySelector("details.travel-extra-filters, details.guest-extra-filters");
            if (detailsEl) detailsEl.open = true;
          }
        }
      } catch {}

      const finalPayload = { ...json.data, location_issue: locationIssue };
      const afterItems = readVoiceHistory();
      afterItems.push({
        role: "assistant",
        payload: finalPayload,
        spokenSummary: finalPayload.answer?.body || finalPayload.answer?.title || ""
      });
      writeVoiceHistory(afterItems);
      return finalPayload;
    } catch {
      return null;
    } finally {
      window.clearTimeout(conciergeTimer);
      conciergeRequestInFlight = false;
    }
  }

  if (IS_VOICE_LOGGED_IN) {
    voiceAccountSessions = readLocalVoiceSessions();
    let savedSid = "";
    try { savedSid = localStorage.getItem(VOICE_ACTIVE_SID_KEY) || ""; } catch {}
    if (savedSid === "__NEW__") activeVoiceSessionId = generateVoiceSessionId();
    else if (savedSid && voiceAccountSessions.some((s) => s.sessionId === savedSid)) activeVoiceSessionId = savedSid;
    else if (voiceAccountSessions.length > 0) activeVoiceSessionId = voiceAccountSessions[0].sessionId;
    else activeVoiceSessionId = generateVoiceSessionId();
    saveLocalVoiceSessions();
    void hydrateVoiceHistoryFromServer();
  }
  renderVoiceHistoryUi();

  // ── Runtime State & Dialogue Memory ─────────────────────────────────────────
  let isActive = sessionStorage.getItem(ACTIVE_KEY) === "1";
  let isMuted = localStorage.getItem(MUTE_KEY) === "1";
  let isMinimized = localStorage.getItem(MIN_KEY) === "1";
  const savedRate = Number(localStorage.getItem(RATE_KEY));
  let voiceRate = Number.isFinite(savedRate) && savedRate >= 0.75 && savedRate <= 1.35 ? savedRate : 1.03;
  let lastSpokenPayload = { raw: "", display: "" };
  let state = "idle"; // idle | listening | thinking | speaking | paused
  let recognition = null;
  let bargeInRecognition = null;
  let audioContext = null;
  let mediaStream = null;
  let micAnalyser = null;
  let micDataArray = null;
  let micSourceNode = null;
  let micProcessorNode = null;
  let micSilentGainNode = null;
  let hwMicOpenPromise = null;
  let hwLiveRms = 0;
  let hwAmbientFloor = 0.012;
  let hwPreRollChunks = [];
  let hwPreRollSamples = 0;
  let hwSpeechChunks = [];
  let hwSpeechSamples = 0;
  let hwVadActive = false;
  let hwConsecutiveVoiceBlocks = 0;
  let hwSpeechStartedAt = 0;
  let hwLastVoiceEnergyAt = 0;
  let hwSpeechPeakRms = 0;
  let hwSttInFlight = false;
  let hwInterimInFlight = false;
  let hwLastInterimAt = 0;
  let hwLastInterimSamples = 0;
  let hwLivePreviewText = "";
  let hwStablePreviewNorm = "";
  let hwStablePreviewHits = 0;
  let hwAudioFramesLogged = false;
  let hwUiTickTimer = 0;
  let hwIdleStartedAt = 0;
  let hwNeuralFallbackForced = false;
  // ── Local Whisper health & adaptive engine selection (a slow/unavailable engine must NEVER leave the mic deaf) ──
  const HW_STT_FINAL_TIMEOUT_MS = 12000;
  const HW_STT_INTERIM_TIMEOUT_MS = 5000;
  const HW_STT_SLOW_MS = 6500;
  const HW_STT_FALLBACK_COOLDOWN_MS = 90000;
  const HW_STT_HEALTH_POLL_MS = 15000;
  const HW_MIC_OPEN_TIMEOUT_MS = 15000;
  let hwSttAbort = null;
  let hwSttTurnId = 0;
  let hwSttFailStreak = 0;
  let hwSttSlowStreak = 0;
  let hwSttEwmaMs = 0;
  let hwProbeMs = 0;
  let localSttUnhealthyUntil = 0;
  let browserAsrBadUntil = 0;
  let hwLastAudioFrameAt = 0;
  let hwMicWatchdogTimer = 0;
  let hwHealthPollTimer = 0;
  let hwHealthPollInFlight = false;
  let loggedUserTurnSeq = -1;
  let lastFinalUserSpeech = "";
  const LAST_USER_SPEECH_KEY = "bento_voice_last_user_v1";
  try {
    lastFinalUserSpeech = sessionStorage.getItem(LAST_USER_SPEECH_KEY) || "";
  } catch {}
  const HW_SILENCE_FINALIZE_MS = 920;
  const HW_PRE_ROLL_MAX_SAMPLES = 12000;
  const HW_MAX_SPEECH_SAMPLES = 448000;
  let meterFrame = 0;
  let restartTimer = 0;
  let utteranceSettleTimer = 0;
  let maxListenTimer = 0;
  let speakPollTimer = 0;
  let speakHardCapTimer = 0;
  let breathPauseTimer = 0;
  let speakSeq = 0;
  let commandTurnSeq = 0;
  let activeUtterance = null;
  const USER_SILENCE_CONFIRM_MS = 1650;
  let neuralAudioEl = null;
  const neuralBlobUrlCache = new Map();
  let silenceCountdownInterval = 0;
  let currentSpeakStartedAt = 0;
  let bargeInListenTimer = 0;
  let bargeWatchdogTimer = 0;
  let listenWatchdogTimer = 0;
  let micBlockedUntilGesture = false;
  let pageHasUserGesture = Boolean(navigator.userActivation?.hasBeenActive);
  let speechRecUnlockedOnPage = false;
  let startAckTimer = 0;
  let liveSoundDetected = false;
  let transientMicErrorRetries = 0;
  let conciergeRequestInFlight = false;
  let lastSpokenRaw = "";
  let ambientRmsFloor = 0.03;
  let sustainedVoiceFrames = 0;
  let lastSpokenNorm = "";
  let recentSpokenNorms = [];
  let lastSpeakEndedAt = 0;
  let lastAutoListenAt = 0;
  let userFocusedMicManually = false;
  let idleNoSpeechCount = 0;
  let idleCheckInDoneForTurn = false;
  let extraHoldPatienceUntil = 0;
  let lastManualActivityAt = Date.now();
  let lastTypingAt = 0;
  let manualTypingTimer = 0;
  let partialDigitsBuffer = "";
  let partialDigitsAt = 0;
  let pendingSpeechChunks = [];
  let currentLiveChunk = "";
  let lastSpeechEventAt = 0;
  let activeRequiredSilenceMs = USER_SILENCE_CONFIRM_MS;
  const INTERIM_STREAM_SAFETY_MS = 12000;
  let hasUnfinalizedInterimSpeech = false;
  let isFlushingFinalTurn = false;
  let flushFallbackTimer = 0;
  let navigating = false;

  let expectedSlot = null;
  let pendingConfirmation = null;

  function syncMuteUi() {
    if (!muteBtn) return;
    muteBtn.innerHTML = isMuted
      ? '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>'
      : '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
    muteBtn.classList.toggle("is-muted", isMuted);
    muteBtn.title = isMuted ? "Đang tắt giọng đọc · Bấm để bật" : "Đang bật giọng đọc · Bấm để tắt";
  }

  function syncMinimizedUi() {
    hud.classList.toggle("is-minimized", isMinimized);
    if (minBtn) {
      minBtn.innerHTML = isMinimized
        ? '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>'
        : '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"/></svg>';
      minBtn.title = isMinimized ? "Mở rộng thanh Trợ lý đặt phòng" : "Thu gọn thanh Trợ lý đặt phòng";
    }
  }
  syncMuteUi();
  syncMinimizedUi();

  function setMinimized(val) {
    isMinimized = Boolean(val);
    if (isMinimized) sessionStorage.setItem(MIN_KEY, "1");
    else sessionStorage.removeItem(MIN_KEY);
    syncMinimizedUi();
  }

  function renderMiniRoomCard() {
    if (!roomCardEl) return;
    const kind = detectPageKind();
    // Show inline room preview card when user is browsing on general/home or search and AI has a recommended room
    if (kind !== "general" && kind !== "search") {
      roomCardEl.hidden = true;
      return;
    }
    const payload = getLatestVoiceRecommendedPayload() || getLatestVoicePayload();
    const top = payload?.recommendations?.top_pick;
    if (!top || !top.id) {
      roomCardEl.hidden = true;
      return;
    }
    const bookHref = getVoicePrimaryBookHref() || `/booking/rooms/${top.id}`;
    const detailHref = getVoiceDetailHref() || `/booking/rooms/${top.id}/detail`;
    const hotel = String(top.khachSanDisplay || top.khachSan || "Khách sạn").replace(/^Bento Demo\s+/i, "");
    const city = (top.tinhThanhDisplay || top.tinhThanh) ? ` · ${top.tinhThanhDisplay || top.tinhThanh}` : "";
    const addr = top.diaChiDisplay || top.diaChi || "";
    const price = `${Number(top.gia || 0).toLocaleString("vi-VN")} đ/đêm`;
    const score = top.recommendation?.score ? `<span>★ ${top.recommendation.score}/99</span>` : "";
    const imgSrc = top.imageUrl || "/icons/app-icon-192.png";

    roomCardEl.innerHTML = `
      <img class="bento-voice-room-card__img" src="${escapeHtml(imgSrc)}" alt="" />
      <div class="bento-voice-room-card__info">
        <div class="bento-voice-room-card__title">${escapeHtml(`Phòng ${top.soPhong || ""} (${top.loaiPhong || "Phòng"}) · ${hotel}`)}</div>
        ${addr ? `<div class="bento-voice-room-card__meta" style="font-size:11.5px;opacity:0.9;"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg> ${escapeHtml(addr)}</div>` : ""}
        <div class="bento-voice-room-card__meta">
          <span class="bento-voice-room-card__price">${escapeHtml(price)}</span>
          ${score}
          <span><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg> Tối đa ${Number(top.soKhachToiDa || 2)} khách${escapeHtml(city)}</span>
        </div>
      </div>
      <div class="bento-voice-room-card__actions">
        <a class="bento-voice-room-btn" href="${escapeHtml(detailHref)}">Chi tiết</a>
        <a class="bento-voice-room-btn bento-voice-room-btn--primary" href="${escapeHtml(bookHref)}">Đặt ngay →</a>
      </div>
    `;
    roomCardEl.hidden = false;
  }

  function hasActiveVoiceDraft() {
    return (
      state === "listening" &&
      (getFullAccumulatedSpeech().length >= 2 || (hwVadActive && hwSpeechSamples >= 2400))
    );
  }

  function syncFocusActionButton() {
    if (!pauseBtn) return;
    const hasSpokenDraft = hasActiveVoiceDraft();
    if (sendNowBtn) {
      sendNowBtn.hidden = !hasSpokenDraft;
    }
    if (state === "speaking") {
      pauseBtn.className = "bento-voice-focus-btn bento-voice-focus-btn--interrupt";
      pauseBtn.innerHTML =
        '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg><span>Tạm dừng · Để nói</span>';
      pauseBtn.title = "Tạm dừng giọng đọc để AI tập trung nghe câu nói của bạn (Phím Space)";
      pauseBtn.setAttribute("aria-label", "Tạm dừng giọng đọc để nói");
      if (hudOrb) hudOrb.title = "Bấm để dừng giọng đọc và nói ngay (Phím Space)";
    } else if (state === "listening") {
      pauseBtn.className = "bento-voice-focus-btn bento-voice-focus-btn--pause";
      pauseBtn.innerHTML =
        '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg><span>Tạm dừng</span>';
      pauseBtn.title = "Tạm dừng Micro (chỉ mở lại khi bạn bấm Bấm để nói)";
      pauseBtn.setAttribute("aria-label", "Tạm dừng Micro");
      if (hudOrb) {
        hudOrb.title = hasSpokenDraft
          ? "Bấm quả cầu để gửi câu vừa nói ngay"
          : "Đang tập trung nghe bạn · Bấm để tạm dừng Micro";
      }
    } else {
      pauseBtn.className = "bento-voice-focus-btn bento-voice-focus-btn--speak";
      pauseBtn.innerHTML =
        '<svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5a3.5 3.5 0 0 0-3.5 3.5v5a3.5 3.5 0 1 0 7 0V7A3.5 3.5 0 0 0 12 3.5Z"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5M9 20.5h6"/></svg><span>Bấm để nói</span>';
      pauseBtn.title = "Bấm để mở Micro cho AI tập trung nghe câu nói của bạn (Phím Space)";
      pauseBtn.setAttribute("aria-label", "Bấm để nói");
      if (hudOrb) hudOrb.title = "Bấm để mở Micro và bắt đầu nói (Phím Space)";
    }
  }

  function setState(nextState, statusLabel) {
    state = nextState;
    hud.dataset.state = nextState;
    fabBtn.dataset.state = isActive ? nextState : "idle";
    if (hubTriggerEl) {
      hubTriggerEl.dataset.voiceState = isActive ? nextState : "idle";
    }
    if (fabTagEl) {
      fabTagEl.textContent = isActive ? "Tắt giọng nói" : "Trợ lý giọng nói";
    }
    if (statusLabel && statusEl) statusEl.textContent = statusLabel;
    if (stepPillEl) {
      const badge = getStepBadgeText();
      stepPillEl.textContent = badge;
      stepPillEl.hidden = !badge;
    }
    syncFocusActionButton();
  }

  function getContextHints() {
    if (pendingConfirmation) {
      return [
        { text: "Đồng ý xác nhận", cmd: "Đồng ý", cls: "bento-voice-hint--confirm" },
        { text: "Không, giữ nguyên", cmd: "Không", cls: "bento-voice-hint--cancel" }
      ];
    }
    const kind = detectPageKind();
    if (kind === "booking-form" || kind === "multi-form") {
      const missing = getActiveFormMissingFields();
      if (missing.length > 0) {
        return [
          { text: "Điền thông tin mẫu" },
          { text: "Có dịch vụ gì?" },
          { text: "Từ ngày 11 đến ngày 15" },
          { text: "Hướng dẫn các trường cần điền" }
        ];
      }
      return [
        { text: "Tiếp tục xem tổng tiền" },
        { text: "Đọc lại thông tin đã điền" },
        { text: "Có dịch vụ gì?" },
        { text: "Áp ưu đãi tốt nhất" }
      ];
    }
    if (kind === "customer-booking-edit") {
      return [
        { text: "Đọc lại thông tin đã điền" },
        { text: "Thêm 1 đêm" },
        { text: "Lưu cập nhật đơn đặt phòng", cmd: "Tiếp tục lưu cập nhật" },
        { text: "Quay lại chi tiết đơn", cmd: "Quay lại" }
      ];
    }
    if (kind === "customer-services") {
      return [
        { text: "Có dịch vụ gì?" },
        { text: "Đặt 2 suất ăn sáng", cmd: "Chọn 2 suất ăn sáng" },
        { text: "Xác nhận đặt dịch vụ" },
        { text: "Xem đơn đã đặt" }
      ];
    }
    if (kind === "customer-bookings" || kind === "customer-booking-detail") {
      return [
        { text: "Đọc danh sách đơn của tôi" },
        { text: "Mở chi tiết đơn số 1" },
        { text: "Đặt thêm dịch vụ" },
        { text: "Gửi đánh giá khách sạn" }
      ];
    }
    if (kind === "customer-profile") {
      return [
        { text: "Đọc hồ sơ của tôi" },
        { text: "Xem đơn đã đặt" },
        { text: "Lưu hồ sơ" }
      ];
    }
    if (kind === "feedback-form") {
      return [
        { text: "Chấm 5 sao chất lượng phòng" },
        { text: "Gửi đánh giá ngay" },
        { text: "Xem đơn đã đặt" }
      ];
    }
    if (kind === "review") {
      return [
        { text: "Lấy mã QR đặt cọc" },
        { text: "Đọc lại tổng tiền" },
        { text: "Đổi số điện thoại" },
        { text: "Đổi sang phòng khác" }
      ];
    }
    if (kind === "payment") {
      const isPaid = document.getElementById("paySuccess")?.classList.contains("is-show");
      const isExpired = document.getElementById("payQrWrap")?.classList.contains("is-expired");
      if (isPaid) return [{ text: "Xem hóa đơn" }, { text: "Xem đơn đã đặt" }, { text: "Về trang chủ" }];
      if (isExpired) return [{ text: "Tạo mã QR mới" }, { text: "Đổi số điện thoại" }, { text: "Hủy đặt phòng" }];
      return [
        { text: "Đọc thông tin chuyển khoản" },
        { text: "Đổi số điện thoại" },
        { text: "Sao chép nội dung" },
        { text: "Hủy đặt phòng" }
      ];
    }
    if (kind === "invoice") {
      return [
        { text: "Đọc tóm tắt hóa đơn" },
        { text: "In hoặc lưu PDF", cmd: "In hóa đơn" },
        { text: "Đặt thêm dịch vụ" },
        { text: "Xem đơn đã đặt" }
      ];
    }
    if (kind === "room-detail") {
      return [
        { text: "Giới thiệu chi tiết phòng" },
        { text: "Ở 3 đêm hết bao nhiêu?" },
        { text: "Chọn đặt phòng này" },
        { text: "Tìm phòng giá thấp hơn" }
      ];
    }
    if (kind === "search") {
      return [
        { text: "Đọc các phòng trên trang" },
        { text: "So sánh phòng 1 và phòng 2" },
        { text: "Sắp xếp giá thấp đến cao" },
        { text: "Đặt phòng số 1" }
      ];
    }
    if (kind === "promotions") {
      return [
        { text: "Đọc các ưu đãi đang mở" },
        { text: "Lọc giảm theo phần trăm" },
        { text: "Áp dụng ưu đãi số 1" }
      ];
    }
    if (kind === "tour-detail") {
      return [
        { text: "Giới thiệu tour này" },
        { text: "Điền thông tin mẫu đặt tour" },
        { text: "Gửi đăng ký đi tour" }
      ];
    }
    if (kind === "tours-list") {
      return [
        { text: "Đọc danh sách tour" },
        { text: "Mở tour số 1" },
        { text: "Tìm phòng gần điểm tour", cmd: "Mở trang tìm phòng" }
      ];
    }
    if (kind === "news-detail") {
      return [
        { text: "Tóm tắt bài viết này" },
        { text: "Thả tim bài viết" },
        { text: "Tìm phòng gần điểm này" }
      ];
    }
    const latest = getLatestVoiceRecommendedPayload() || getLatestVoicePayload();
    if (latest?.recommendations?.top_pick) {
      const hasAlts = Array.isArray(latest.recommendations.alternatives) && latest.recommendations.alternatives.length > 0;
      return [
        { text: "Cho tôi địa chỉ" },
        { text: "Giới thiệu chi tiết phòng" },
        { text: "Vì sao đề xuất phòng này?" },
        ...(hasAlts ? [{ text: "So sánh với phương án khác" }] : []),
        { text: "Tìm phòng giá thấp hơn" },
        { text: "Đặt ngay phòng này" }
      ];
    }
    return [
      { text: "Tôi muốn đặt phòng" },
      { text: "Tìm phòng 2 người ở Đà Nẵng hướng biển" },
      { text: "Tìm villa gia đình ở Vũng Tàu cuối tuần này" },
      { text: "Xem khuyến mãi" }
    ];
  }

  function renderHints() {
    renderMiniRoomCard();
    if (stepPillEl) stepPillEl.textContent = getStepBadgeText();
    if (!hintsEl) return;
    const hints = getContextHints();
    hintsEl.innerHTML = hints
      .map((item) => {
        const label = typeof item === "string" ? item : item.text;
        const cmd = typeof item === "string" ? item : (item.cmd || item.text);
        const extraCls = typeof item === "object" && item.cls ? ` ${item.cls}` : "";
        return `<button type="button" class="bento-voice-hint${extraCls}" data-voice-hint="${escapeHtml(cmd)}"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 14.5a3.5 3.5 0 0 0 3.5-3.5V6a3.5 3.5 0 1 0-7 0v5a3.5 3.5 0 0 0 3.5 3.5Z"/><path d="M5 10.5a7 7 0 0 0 14 0M12 17.5V21M9 21h6"/></svg> <span>${escapeHtml(label)}</span></button>`;
      })
      .join("");
  }

  function setUserVoiceTranscript(text, mode = "waiting") {
    if (!userTextEl) return;
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    userTextEl.classList.remove("is-live", "is-final", "is-placeholder");
    if (mode === "live" && clean) {
      userTextEl.textContent = clean;
      userTextEl.classList.add("is-live");
      return;
    }
    if (mode === "final" && clean) {
      lastFinalUserSpeech = clean;
      try {
        sessionStorage.setItem(LAST_USER_SPEECH_KEY, clean);
      } catch {}
      userTextEl.textContent = `“${clean}”`;
      userTextEl.classList.add("is-final");
      return;
    }
    if (mode === "paused") {
      if (lastFinalUserSpeech) {
        userTextEl.textContent = `“${lastFinalUserSpeech}” (Micro đang tạm dừng)`;
        userTextEl.classList.add("is-placeholder");
      } else {
        userTextEl.textContent = "Micro đang tạm dừng — Bấm “Bấm để nói” khi muốn nói";
        userTextEl.classList.add("is-placeholder");
      }
      return;
    }
    if (lastFinalUserSpeech) {
      userTextEl.textContent = `“${lastFinalUserSpeech}”`;
      userTextEl.classList.add("is-final");
    } else {
      userTextEl.textContent = clean || "Đang nghe giọng của bạn — mời bạn nói…";
      userTextEl.classList.add("is-placeholder");
    }
  }

  function showTranscript(mainText, subText = "", forceSub = false) {
    if (textEl && mainText) textEl.textContent = mainText;
    if (subEl) {
      const showSub = Boolean(forceSub && subText);
      subEl.textContent = showSub ? subText : "";
      subEl.hidden = !showSub;
    }
  }

  function requestUserConfirmation({ question, display, onConfirm, onCancel }) {
    if (isMinimized) setMinimized(false);
    pendingConfirmation = { onConfirm, onCancel };
    renderHints();
    speak(question, {
      displayText: display || question,
      subText: "Hãy nói “Đồng ý / OK” để xác nhận, hoặc nói “Không / Giữ nguyên” để hủy thao tác."
    });
  }

  // ── Audio Meter & Echo-Protected Full-Duplex Barge-In Engine ────────────────
  function resetHardwareVadBuffer() {
    hwPreRollChunks = [];
    hwPreRollSamples = 0;
    hwSpeechChunks = [];
    hwSpeechSamples = 0;
    hwVadActive = false;
    hwConsecutiveVoiceBlocks = 0;
    hwSpeechStartedAt = 0;
    hwLastVoiceEnergyAt = 0;
    hwSpeechPeakRms = 0;
    hwLastInterimAt = 0;
    hwLastInterimSamples = 0;
    hwLivePreviewText = "";
    hwStablePreviewNorm = "";
    hwStablePreviewHits = 0;
    if (hwUiTickTimer) {
      window.clearInterval(hwUiTickTimer);
      hwUiTickTimer = 0;
    }
    syncFocusActionButton();
  }

  function releaseHardwareMicNodes() {
    resetHardwareVadBuffer();
    hwMicOpenPromise = null;
    hwLiveRms = 0;
    hwLastAudioFrameAt = 0;
    try {
      if (micProcessorNode) {
        micProcessorNode.onaudioprocess = null;
        micProcessorNode.disconnect();
      }
    } catch {}
    try {
      if (micSourceNode) micSourceNode.disconnect();
    } catch {}
    try {
      if (micAnalyser) micAnalyser.disconnect();
    } catch {}
    try {
      if (micSilentGainNode) micSilentGainNode.disconnect();
    } catch {}
    micProcessorNode = null;
    micSourceNode = null;
    micAnalyser = null;
    micDataArray = null;
    micSilentGainNode = null;
    if (mediaStream) {
      try {
        mediaStream.getTracks().forEach((t) => t.stop());
      } catch {}
      mediaStream = null;
    }
    if (audioContext) {
      try {
        audioContext.close().catch(() => {});
      } catch {}
      audioContext = null;
    }
  }

  function stopAudioMeter(releaseStream = false) {
    if (meterFrame) window.cancelAnimationFrame(meterFrame);
    meterFrame = 0;
    sustainedVoiceFrames = 0;
    hud.style.setProperty("--bento-voice-level", "0");
    if (releaseStream) {
      releaseHardwareMicNodes();
    }
  }

  function stopBargeInWatcher() {
    window.clearTimeout(bargeInListenTimer);
    window.clearInterval(bargeWatchdogTimer);
    bargeInListenTimer = 0;
    bargeWatchdogTimer = 0;
    if (bargeInRecognition) {
      try {
        bargeInRecognition.onstart = null;
        bargeInRecognition.onresult = null;
        bargeInRecognition.onerror = null;
        bargeInRecognition.onend = null;
        bargeInRecognition.abort();
      } catch {}
      bargeInRecognition = null;
    }
  }

  function isOneEditOrPrefixMatch(a, b) {
    if (a === b) return true;
    if (a.length < 3 || b.length < 3) return false;
    if (Math.abs(a.length - b.length) > 1) return false;
    let edits = 0;
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        i += 1;
        j += 1;
      } else {
        edits += 1;
        if (edits > 1) return false;
        if (a.length > b.length) i += 1;
        else if (b.length > a.length) j += 1;
        else { i += 1; j += 1; }
      }
    }
    if (i < a.length || j < b.length) edits += 1;
    return edits <= 1;
  }

  const HUMAN_BARGE_IN_STOP_RE =
    /\b(dung lai|dung doc|dung noi|thoi dung|ngung doc|ngung noi|khoan da|khoan khoan|im lang|trat tu|alo tro ly|tro ly oi|nghe ne|nghe minh noi|nghe toi noi|cho chut|tu tu da)\b/;

  const HUMAN_BARGE_IN_ANCHOR_GLOBAL_RE =
    /(?:(?:tôi|mình|em|anh|chị)\s+(?:muốn|cần|định|tính|hỏi|chọn|lấy|đặt|đổi|đi|ở)|cho\s+(?:tôi|mình|em|anh|chị|xin|xem|biết|hỏi)|giúp\s+(?:tôi|mình)|tìm\s+(?:phòng|khách\s*sạn|resort|villa|homestay|chỗ\s*nghỉ|giúp|ở|tại|gần)|(?<!trợ\s+lý\s+)đặt\s+(?:phòng|ngay|luôn|chỗ|giúp)|chốt\s+(?:phòng|luôn|đơn)|chọn\s+(?:phòng|phương\s*án|lựa\s*chọn|cái\s*số|dịch\s*vụ|ưu\s*đãi)|lấy\s+(?:phòng|phương\s*án|lựa\s*chọn|cái\s*số|mã\s*qr|lại\s*phòng)|đổi\s+(?:phòng|khách\s*sạn|địa\s*điểm|sang|thành|lại|ngày|lịch|số|tên|email|cccd|giường|view)|phòng\s+khác|(?:giá\s+)?(?:rẻ\s+hơn|thấp\s+hơn|mềm\s+hơn|tiết\s+kiệm\s+hơn|cao\s+cấp\s+hơn|xịn\s+hơn|đắt\s+hơn|rộng\s+hơn|gần\s+hơn)|chỉnh\s+(?:lại|số|ngày|tên|thông\s*tin|giá)|sửa\s+(?:lại|thông\s*tin|số|tên|ngày|email|cccd|đơn)|cập\s+nhật|thêm\s+(?:\d+|một|hai|ba|bốn|năm|sáu|dịch\s*vụ|ăn\s*sáng|buffet|đêm|ngày|người|khách)|bỏ\s+(?:dịch\s*vụ|ăn\s*sáng|hết|toàn\s*bộ|ra)|xóa\s+(?:dịch\s*vụ|ô|thông\s*tin|lịch\s*sử)|không\s+(?:lấy|dùng|cần|đặt)|điền\s+(?:thông\s*tin|mẫu|nhanh|giúp|tên|họ\s*tên|số|sđt|cccd|email)|(?:họ\s*tên|tên\s*(?:tôi|mình|khách)|số\s*điện\s*thoại|sđt|căn\s*cước|cccd|cmnd|email)\s+là|địa\s*chỉ(?:\s+ở\s+đâu|\s+khách\s+sạn|\s+phòng)?|(?:nằm\s+)?ở\s+(?:đâu|chỗ\s*nào|đường\s*nào|khách\s*sạn\s*nào|cái\s*khách\s*sạn\s*nào)|thuộc\s+khách\s+sạn\s+nào|khách\s+sạn\s+nào|diện\s*tích(?:\s+bao\s+nhiêu)?|bao\s+nhiêu\s+(?:mét\s*vuông|m2|tiền|một\s*đêm|đêm|người|khách)|loại\s+giường|giường\s+gì|hướng\s+nhìn|view\s+(?:gì|nào|biển)|tối\s+đa\s+(?:mấy|bao\s+nhiêu)|ở\s+được\s+(?:mấy|bao\s+nhiêu)|giá\s+(?:bao\s+nhiêu|sao|thế\s+nào|phòng)|hết\s+bao\s+nhiêu|cọc\s+bao\s+nhiêu|có\s+(?:dịch\s*vụ|những\s*dịch\s*vụ|ăn\s*sáng|hồ\s*bơi|wifi|bãi\s*đậu\s*xe)|dịch\s*vụ\s+bổ\s+sung|(?:tại\s+sao|vì\s+sao)\s+(?:đề\s*xuất|chọn|gợi\s*ý)|so\s+sánh|giới\s+thiệu\s+chi\s+tiết|nói\s+rõ\s+hơn|(?:phương\s*án|lựa\s*chọn|cái)\s+(?:số\s+|thứ\s+)?(?:\d+|một|hai|ba|bốn)|xem\s+(?:chi\s*tiết|hóa\s*đơn|phòng\s*trống|khuyến\s*mãi|tour|đơn)|tiếp\s+tục|quay\s+lại|về\s+trang\s+chủ|hủy\s+(?:đặt\s*phòng|đơn)|đồng\s+ý|(?<!gợi\s+ý\s+phòng\s+)(?:(?:đi|ở|tại|sang|ra|vào)\s+)?(?:đà\s*nẵng|vũng\s*tàu|phú\s*quốc|đà\s*lạt|nha\s*trang|hội\s*an|hạ\s*long|cần\s*thơ|hà\s*nội|sài\s*gòn|hồ\s*chí\s*minh|quy\s*nhơn|huế|phan\s*thiết|mũi\s*né|sa\s*pa|côn\s*đảo|hồ\s*tràm|cát\s*bà|mỹ\s*khê|bãi\s*sau|bãi\s*trước|ninh\s*kiều|nguyễn\s*huệ)|(?:gia\s*đình\s+)?(?:\d+|một|hai|ba|bốn|năm|sáu|bảy|tám)\s+(?:người|khách|đêm|phòng)|cuối\s+tuần(?:\s+này|\s+sau)?|ngày\s+mai|từ\s+ngày\s+\d+|(?:dưới|tầm|khoảng)\s+\d+\s*(?:nghìn|ngàn|triệu|củ|k))/giu;

  function expandPhoneticEchoPool(normStr) {
    if (!normStr) return "";
    const vSingular = normStr
      .replace(/\bvillas\b/g, "villa")
      .replace(/\bresorts\b/g, "resort")
      .replace(/\bhotels\b/g, "hotel");
    const numToWord = {
      "0": "khong", "1": "mot", "2": "hai", "3": "ba", "4": "bon",
      "5": "nam", "6": "sau", "7": "bay", "8": "tam", "9": "chin",
      "10": "muoi", "15": "muoi lam", "20": "hai muoi", "25": "hai lam",
      "30": "ba muoi", "40": "bon muoi", "50": "nam muoi", "60": "sau muoi",
      "70": "bay muoi", "80": "tam muoi", "90": "chin muoi", "100": "mot tram",
      "101": "mot khong mot", "102": "mot khong hai", "103": "mot khong ba",
      "105": "mot khong nam", "201": "hai khong mot", "202": "hai khong hai",
      "205": "hai khong nam", "301": "ba khong mot", "302": "ba khong hai"
    };
    const vSpokenNums = vSingular.replace(/\b(\d+)\b/g, (m) => numToWord[m] || m);
    const vDigitNums = vSingular
      .replace(/\bba muoi\b/g, "30")
      .replace(/\bhai muoi\b/g, "20")
      .replace(/\bbon muoi\b/g, "40")
      .replace(/\bnam muoi\b/g, "50")
      .replace(/\bmuoi\b/g, "10")
      .replace(/\bmot\b/g, "1")
      .replace(/\bhai\b/g, "2")
      .replace(/\bba\b/g, "3")
      .replace(/\bbon\b/g, "4")
      .replace(/\bnam\b/g, "5")
      .replace(/\bsau\b/g, "6")
      .replace(/\bbay\b/g, "7")
      .replace(/\btam\b/g, "8")
      .replace(/\bchin\b/g, "9");
    const applyBrandHomophones = (s) =>
      s
        .replace(/\bda\b/g, "dao")
        .replace(/\bmercure\b/g, "messenger")
        .replace(/\bmalibu\b/g, "ma li bu")
        .replace(/\bpullman\b/g, "pun man")
        .replace(/\bnovotel\b/g, "no vo ten")
        .replace(/\bsheraton\b/g, "se ra ton")
        .replace(/\bfusion\b/g, "phu son")
        .replace(/\bmelia\b/g, "me li a")
        .replace(/\bimperial\b/g, "im pe ri an")
        .replace(/\bvinpearl\b/g, "vin pon")
        .replace(/\bintercontinental\b/g, "in to con")
        .replace(/\bhomestay\b/g, "hom tay")
        .replace(/\bresort\b/g, "ri sot")
        .replace(/\bdeluxe\b/g, "di lac")
        .replace(/\bsuite\b/g, "suyt");
    const vHomo1 = applyBrandHomophones(vSingular);
    const vHomo2 = applyBrandHomophones(vSpokenNums);
    const vHomo3 = applyBrandHomophones(vDigitNums);
    const extraTokens = normStr
      .replace(/\bvilla\b/g, "vi la bi la")
      .replace(/\bsuite\b/g, "suyt ship sup")
      .replace(/\bdeluxe\b/g, "do lac di lac")
      .replace(/\bresort\b/g, "ri sot")
      .replace(/\bhomestay\b/g, "hom tay ho may")
      .replace(/\bbvt\b/g, "bo voi")
      .replace(/\bmercure\b/g, "messenger mo cua me cua");
    return [normStr, vSingular, vSpokenNums, vDigitNums, vHomo1, vHomo2, vHomo3, extraTokens].join("  ");
  }

  const ECHO_WORD_TO_DIGIT = {
    khong: "0", linh: "0", le: "0",
    mot: "1", hai: "2", ba: "3", bon: "4", tu: "4",
    nam: "5", lam: "5", sau: "6", bay: "7", tam: "8", chin: "9"
  };

  const ECHO_HOMOPHONE_CANON = {
    dao: "da", villas: "villa", resorts: "resort", hotels: "hotel",
    messenger: "mercure"
  };

  const HARD_HUMAN_STOP_RAW_RE = /^(dừng|ngừng|khoan|đóng|tắt|thoát|stop|close|exit|bye|alo)$/i;

  function toCanonicalEchoTokens(rawWords) {
    const out = [];
    for (let idx = 0; idx < rawWords.length; idx += 1) {
      const rawClean = String(rawWords[idx] || "").toLowerCase().replace(/[.,!?;:"“”()]/g, "");
      const w = normalizeVi(rawClean).replace(/[^a-z0-9]/g, "");
      if (!w) continue;
      const nextW = idx + 1 < rawWords.length ? normalizeVi(rawWords[idx + 1]).replace(/[^a-z0-9]/g, "") : "";
      if (ECHO_WORD_TO_DIGIT[w] !== undefined && nextW === "muoi") {
        out.push({ tok: ECHO_WORD_TO_DIGIT[w], raw: rawClean, rawIdx: idx });
        out.push({ tok: "0", raw: "muoi", rawIdx: idx + 1 });
        idx += 1;
        continue;
      }
      if (/^\d+$/.test(w)) {
        for (const ch of w) out.push({ tok: ch, raw: rawClean, rawIdx: idx });
        continue;
      }
      const prevW = idx > 0 ? normalizeVi(rawWords[idx - 1]).replace(/[^a-z0-9]/g, "") : "";
      const isDigitContext =
        (w !== "khong" && w !== "tu" && ECHO_WORD_TO_DIGIT[w] !== undefined) ||
        ((w === "khong" || w === "tu") &&
          (ECHO_WORD_TO_DIGIT[prevW] !== undefined ||
            ECHO_WORD_TO_DIGIT[nextW] !== undefined ||
            /^\d+$/.test(prevW) ||
            /^\d+$/.test(nextW)));
      if (isDigitContext && ECHO_WORD_TO_DIGIT[w] !== undefined) {
        out.push({ tok: ECHO_WORD_TO_DIGIT[w], raw: rawClean, rawIdx: idx });
        continue;
      }
      out.push({ tok: ECHO_HOMOPHONE_CANON[w] || w, raw: rawClean, rawIdx: idx });
    }
    return out;
  }

  function isLongEchoOneEdit(a, b) {
    if (a === b) return true;
    if (a.length < 6 || b.length < 6 || Math.abs(a.length - b.length) > 1) return false;
    let edits = 0;
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        i += 1;
        j += 1;
      } else {
        edits += 1;
        if (edits > 1) return false;
        if (a.length > b.length) i += 1;
        else if (b.length > a.length) j += 1;
        else {
          i += 1;
          j += 1;
        }
      }
    }
    if (i < a.length || j < b.length) edits += 1;
    return edits <= 1;
  }

  function echoItemEq(hItem, sItem) {
    if (!hItem || !sItem || sItem.tok === "__SEP__") return false;
    const hHasAccent = /[^\x00-\x7f]/.test(hItem.raw);
    const sHasAccent = /[^\x00-\x7f]/.test(sItem.raw);
    if (hHasAccent && sHasAccent && hItem.tok === sItem.tok && hItem.raw !== sItem.raw) {
      const pair = `${hItem.raw}|${sItem.raw}`;
      if (!/^(dạo\|dạ|dạ\|dạo|tải\|tại|tại\|tải|à\|ạ|ạ\|à)$/.test(pair)) {
        return false;
      }
    }
    return hItem.tok === sItem.tok || isLongEchoOneEdit(hItem.tok, sItem.tok);
  }

  function bestOrderedEchoWindowMatch(hItems, sItems) {
    const m = hItems.length;
    if (!m || !sItems.length) return { matched: 0, ratio: 0, lastMatchedHIdx: -1 };
    let best = 0;
    let bestLastH = -1;
    const maxWin = m + Math.max(4, Math.ceil(m * 0.45));
    for (let start = 0; start < sItems.length; start += 1) {
      if (!echoItemEq(hItems[0], sItems[start]) && (m < 3 || !echoItemEq(hItems[1], sItems[start]))) continue;
      const endLimit = Math.min(sItems.length, start + maxWin);
      let sPtr = start;
      let matched = 0;
      let lastH = -1;
      for (let hi = 0; hi < m && sPtr < endLimit; hi += 1) {
        for (let look = sPtr; look < Math.min(endLimit, sPtr + 4); look += 1) {
          if (sItems[look].tok === "__SEP__") {
            look = endLimit;
            break;
          }
          if (echoItemEq(hItems[hi], sItems[look])) {
            matched += 1;
            lastH = hi;
            sPtr = look + 1;
            break;
          }
        }
      }
      if (matched > best || (matched === best && lastH > bestLastH)) {
        best = matched;
        bestLastH = lastH;
      }
      if (best === m) break;
    }
    return { matched: best, ratio: best / m, lastMatchedHIdx: bestLastH };
  }

  function buildActiveSpokenEchoPool(maxAgeMs = 15000) {
    const now = Date.now();
    const activeSpokenSegments = [];
    const activeRawSentences = [];
    if (lastSpokenNorm) activeSpokenSegments.push(expandPhoneticEchoPool(lastSpokenNorm));
    if (lastSpokenRaw) activeRawSentences.push(lastSpokenRaw);
    for (let i = recentSpokenNorms.length - 1; i >= 0; i -= 1) {
      const item = recentSpokenNorms[i];
      const belongsToRecentUtterance =
        (item.seq === speakSeq || item.seq === speakSeq - 1) && now - lastSpeakEndedAt <= 6500;
      if (state === "speaking" || belongsToRecentUtterance || now - item.at <= maxAgeMs) {
        activeSpokenSegments.push(expandPhoneticEchoPool(item.text));
        activeRawSentences.push(item.rawText || item.text);
      }
    }
    const sItems = [];
    activeRawSentences.forEach((sr) => {
      toCanonicalEchoTokens(String(sr || "").split(/\s+/)).forEach((it) => sItems.push(it));
      sItems.push({ tok: "__SEP__", raw: "__SEP__", rawIdx: -1 });
    });
    const activeSpokenJoined = activeSpokenSegments.join("  ");
    const paddedSpoken = activeSpokenJoined ? ` ${activeSpokenJoined.replace(/\s+/g, " ")} ` : "";
    const hasSpokenPhrase = (phrase) => Boolean(phrase && paddedSpoken && paddedSpoken.includes(` ${phrase} `));
    const poolWords = [];
    activeSpokenJoined.split(/\s+/).forEach((w) => {
      const cleanW = w.replace(/[^a-z0-9]/g, "");
      if (cleanW.length >= 2) poolWords.push(cleanW);
    });
    const exactPool = new Set(poolWords);
    const matchesSpokenWord = (w) => {
      if (exactPool.has(w)) return true;
      if (w.length >= 6) {
        for (let k = 0; k < poolWords.length; k += 1) {
          if (isLongEchoOneEdit(w, poolWords[k])) return true;
        }
      }
      return false;
    };
    return { activeSpokenJoined, paddedSpoken, hasSpokenPhrase, exactPool, matchesSpokenWord, sItems };
  }

  function stripOrderedSpeakerEcho(rawText, echoPool = null) {
    const pool = echoPool || buildActiveSpokenEchoPool(15000);
    let curWords = String(rawText || "").trim().split(/\s+/).filter(Boolean);
    const initialLen = curWords.length;
    if (!initialLen || !pool.sItems?.length) {
      return { strippedRaw: curWords.join(" "), wasEchoStripped: false };
    }
    const sItems = pool.sItems;
    const isUnalignedHumanHead = (wordsSlice) => {
      if (!wordsSlice.length) return false;
      const w0Clean = wordsSlice[0].replace(/[.,!?;:]/g, "");
      if (HARD_HUMAN_STOP_RAW_RE.test(w0Clean)) return true;
      const headNorm = normalizeVi(wordsSlice.join(" "));
      if (
        !/^(?:(?:toi|minh|anh|chi|em)\s+(?:muon|can|dinh|tinh|hoi|chon|lay|dat|doi|di|o)|cho\s+(?:toi|minh|anh|chi|em|xin|xem|hoi|biet)|giup\s+(?:toi|minh)|dat\s+(?:ngay|luon|phong)|chot\s+(?:phong|luon)|phong\s+khac|re\s+hon|mem\s+hon|sai\s+roi|khong\s+phai|khoan\s+da|dung\s+lai|dung\s+doc)\b/.test(
          headNorm
        )
      ) {
        return false;
      }
      const twoItems = toCanonicalEchoTokens(wordsSlice.slice(0, 2));
      if (twoItems.length >= 2) {
        for (let i = 0; i < sItems.length - 1; i += 1) {
          if (echoItemEq(twoItems[0], sItems[i]) && echoItemEq(twoItems[1], sItems[i + 1])) return false;
        }
      }
      return true;
    };

    for (let clausePass = 0; clausePass < 3 && curWords.length > 0; clausePass += 1) {
      if (clausePass > 0 && isUnalignedHumanHead(curWords)) break;
      const hItems = toCanonicalEchoTokens(curWords);
      if (!hItems.length) return { strippedRaw: "", wasEchoStripped: true };
      const lastWordRaw = curWords[curWords.length - 1].replace(/[.,!?;:]/g, "");
      const hasHardStopTail = HARD_HUMAN_STOP_RAW_RE.test(lastWordRaw);

      const full = bestOrderedEchoWindowMatch(hItems, sItems);
      const unmatchedTailTokens = hItems.length - 1 - full.lastMatchedHIdx;
      if (!hasHardStopTail && unmatchedTailTokens === 0) {
        if (hItems.length >= 3 && full.ratio >= 0.74) {
          return { strippedRaw: "", wasEchoStripped: true };
        }
        if (hItems.length === 2 && full.matched === 2) {
          for (let i = 0; i < sItems.length - 1; i += 1) {
            if (echoItemEq(hItems[0], sItems[i]) && echoItemEq(hItems[1], sItems[i + 1])) {
              return { strippedRaw: "", wasEchoStripped: true };
            }
          }
        }
      }

      let bestRwCut = 0;
      let prevMatched = 0;
      for (let rwEnd = 2; rwEnd <= curWords.length; rwEnd += 1) {
        if (isUnalignedHumanHead(curWords.slice(rwEnd - 1))) break;
        const prefixItems = toCanonicalEchoTokens(curWords.slice(0, rwEnd));
        const res = bestOrderedEchoWindowMatch(prefixItems, sItems);
        const prefixTailUnmatched = prefixItems.length - 1 - res.lastMatchedHIdx;
        if (res.ratio >= 0.72 && res.matched > prevMatched && prefixTailUnmatched === 0) {
          if (res.matched >= 3) bestRwCut = rwEnd;
          prevMatched = res.matched;
        } else if (bestRwCut > 0 && res.matched === prevMatched) {
          const nextItems = rwEnd + 1 <= curWords.length ? toCanonicalEchoTokens(curWords.slice(0, rwEnd + 1)) : [];
          const nextRes = nextItems.length
            ? bestOrderedEchoWindowMatch(nextItems, sItems)
            : { matched: prevMatched, ratio: 0, lastMatchedHIdx: -1 };
          if (nextRes.matched === prevMatched || nextRes.ratio < 0.72) {
            if (rwEnd < curWords.length && HARD_HUMAN_STOP_RAW_RE.test(curWords[rwEnd].replace(/[.,!?;:]/g, ""))) {
              bestRwCut = rwEnd;
            }
            break;
          }
        }
      }
      if (bestRwCut === 0) break;
      curWords = curWords.slice(bestRwCut);
    }

    while (curWords.length > 0 && /^(a|o|nhe|nhi|ha)$/.test(normalizeVi(curWords[0])) && pool.exactPool.has(normalizeVi(curWords[0]))) {
      curWords.shift();
    }
    const outStr = curWords.join(" ").trim();
    if (curWords.length < initialLen) {
      return { strippedRaw: outStr, wasEchoStripped: true };
    }
    return stripWindowedSpeakerEcho(rawText, pool);
  }

  function stripWindowedSpeakerEcho(rawText, echoPool = null) {
    const rawWords = String(rawText || "").trim().split(/\s+/).filter(Boolean);
    const k = rawWords.length;
    if (!k) return { strippedRaw: "", wasEchoStripped: false };
    const pool = echoPool || buildActiveSpokenEchoPool(15000);
    if (!pool.activeSpokenJoined) {
      return { strippedRaw: rawWords.join(" "), wasEchoStripped: false };
    }
    const normWords = rawWords.map((w) => normalizeVi(w).replace(/[^a-z0-9]/g, ""));
    const isEcho = new Array(k).fill(false);

    // Pass 1: mark every consecutive 3-word trigram present in the assistant's active spoken pool
    for (let i = 0; i <= k - 3; i += 1) {
      if (normWords[i] && normWords[i + 1] && normWords[i + 2]) {
        const tri = `${normWords[i]} ${normWords[i + 1]} ${normWords[i + 2]}`;
        if (tri.length >= 6 && pool.hasSpokenPhrase(tri)) {
          isEcho[i] = true;
          isEcho[i + 1] = true;
          isEcho[i + 2] = true;
        }
      }
    }
    if (!isEcho.some(Boolean)) {
      return { strippedRaw: rawWords.join(" "), wasEchoStripped: false };
    }

    const isHumanCommandStartAt = (idx) => {
      const tailWordsHere = normWords.slice(idx).filter(Boolean);
      if (!tailWordsHere.length) return false;
      const firstTwo = tailWordsHere.slice(0, 2).join(" ");
      if (firstTwo && pool.hasSpokenPhrase(firstTwo)) return false;
      const tailSlice = tailWordsHere.join(" ");
      return /^(?:(?:toi|minh|anh|chi|em)\s+(?:muon|can|dinh|tinh|hoi|chon|lay|dat|doi|di|o)|cho\s+(?:toi|minh|anh|chi|em|xin|xem|hoi|biet)|giup\s+(?:toi|minh)|dat\s+(?:ngay|luon|phong)|chot\s+(?:phong|luon)|phong\s+khac|re\s+hon|mem\s+hon|dong\b|dung\b|stop\b|thoat\b|khoan\b|alo\b)/.test(tailSlice);
    };

    // Pass 2: extend echo spans by adjacent 2-word bigrams and bridge 1-2 STT typo words inside echo blocks
    for (let pass = 0; pass < 2; pass += 1) {
      if (!isEcho[0] && k >= 4 && isEcho[1] && isEcho[2] && isEcho[3] && !isHumanCommandStartAt(0)) {
        isEcho[0] = true;
      }
      if (!isEcho[0] && !isEcho[1] && k >= 5 && isEcho[2] && isEcho[3] && isEcho[4] && !isHumanCommandStartAt(0) && !isHumanCommandStartAt(1)) {
        isEcho[0] = true;
        isEcho[1] = true;
      }
      for (let i = 1; i < k; i += 1) {
        if (!isEcho[i] && isEcho[i - 1] && normWords[i - 1] && normWords[i] && !isHumanCommandStartAt(i)) {
          if (pool.hasSpokenPhrase(`${normWords[i - 1]} ${normWords[i]}`)) {
            isEcho[i] = true;
          }
        }
      }
      for (let i = k - 2; i >= 0; i -= 1) {
        if (!isEcho[i] && isEcho[i + 1] && normWords[i] && normWords[i + 1] && !isHumanCommandStartAt(i)) {
          if (pool.hasSpokenPhrase(`${normWords[i]} ${normWords[i + 1]}`)) {
            isEcho[i] = true;
          }
        }
      }
      for (let i = 1; i < k - 1; i += 1) {
        if (!isEcho[i] && isEcho[i - 1] && isEcho[i + 1] && !isHumanCommandStartAt(i)) {
          isEcho[i] = true;
        } else if (
          !isEcho[i] &&
          i + 2 < k &&
          isEcho[i - 1] &&
          !isEcho[i + 1] &&
          isEcho[i + 2] &&
          !isHumanCommandStartAt(i) &&
          !isHumanCommandStartAt(i + 1)
        ) {
          isEcho[i] = true;
          isEcho[i + 1] = true;
        }
      }
    }

    // Strip only the contiguous leading loudspeaker echo prefix so genuine user speech at the tail is preserved 100%
    if (!isEcho[0]) {
      return { strippedRaw: rawWords.join(" "), wasEchoStripped: false };
    }
    let cut = 0;
    while (cut < k && isEcho[cut]) cut += 1;
    while (cut < k && /^(a|o|nhe|nhi|ha)$/.test(normWords[cut]) && pool.exactPool.has(normWords[cut])) {
      cut += 1;
    }
    return {
      strippedRaw: rawWords.slice(cut).join(" ").trim(),
      wasEchoStripped: cut > 0
    };
  }

  const NOISE_FILLERS_SET = new Set([
    "a", "o", "u", "e", "i", "uh", "um", "uhm", "om", "am", "hm", "hmm", "ha", "ho", "hi", "he", "er", "ah", "oh", "de", "la"
  ]);

  // Multi-word unambiguous close phrases + English close keywords (safe even in ASCII)
  const VOICE_CLOSE_MULTI_OR_EN_RE =
    /^(dong lai|dong tro ly|dong khung|tat di|tat luon|tat tro ly|tat tro ly dat phong|tat tro ly bento|tat giong noi|tat mic|tat micro|ngung lai|ngung giong noi|dung lai|dung tro ly|tam dung|thoi dung|thoi tat|thoat ra|thoat giong noi|ket thuc giong noi|tam biet|stop|close|exit|bye)(\s+(di|nhe|nha|luon|tro ly|giong noi|micro|mic))?$/;

  // Single-word Vietnamese close verbs MUST preserve Vietnamese diacritics so "đồng" (currency), "Đông"/"Dũng" (names), "đúng", "tất", "nghỉ", "thôi" NEVER close the assistant!
  const VOICE_CLOSE_ACCENTED_VI_SINGLE_RE =
    /^(đóng|tắt|dừng|ngừng|ngưng|thoát)(\s+(đi|nhé|nha|luôn|trợ\s*lý|giọng\s*nói|micro|mic))?$/iu;

  function isVoiceStopCloseCommand(rawText, normText = "") {
    const rawClean = String(rawText || "")
      .trim()
      .replace(/^[“"'(]+|[”"').,!?;:]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!rawClean) return false;
    const norm = normText || normalizeVi(rawClean);
    if (!norm) return false;
    if (VOICE_CLOSE_MULTI_OR_EN_RE.test(norm)) return true;
    if (VOICE_CLOSE_ACCENTED_VI_SINGLE_RE.test(rawClean)) return true;
    return false;
  }

  const DIRECT_USER_BARGE_COMMAND_RE =
    /^(?:(?:u|uh|um|ok|oke|vang|da|thoi|vay|cho\s+(?:toi|minh|anh|chi|em)|(?:toi|minh|anh|chi|em)(?:\s+muon|\s+can)?)\s+)*(?:dat\s+ngay(?:\s+di|\s+luon|\s+nhe|\s+nha|\s+phong\s+nay|\s+dat\s+ngay)*|dat\s+luon(?:\s+di|\s+nhe|\s+dat\s+luon)*|dat\s+phong\s+nay|chot\s+phong(?:\s+nay|\s+luon)?|chot\s+luon|giu\s+cho(?:\s+phong\s+nay|\s+luon)?|lay\s+phong\s+nay|chon\s+phong\s+nay|phong\s+khac(?:\s+di)?|doi\s+phong(?:\s+khac)?|re\s+hon|mem\s+hon|gia\s+re\s+hon|gia\s+thap\s+hon|cao\s+cap\s+hon|xin\s+hon|tiep\s+tuc|quay\s+lai|ve\s+trang\s+chu|xem\s+chi\s+tiet|xem\s+hoa\s+don|dong\s+y|xac\s+nhan|huy\s+don|huy\s+dat\s+phong)$/;

  function extractVerifiedHandsFreeBargeIn(rawTranscript, normTranscript, isFinalResult = true) {
    if (!normTranscript) return null;
    const echoPool = buildActiveSpokenEchoPool(15000);
    const { strippedRaw, wasEchoStripped } = stripOrderedSpeakerEcho(rawTranscript, echoPool);
    if (!strippedRaw) return null;

    const rawWords = strippedRaw.trim().split(/\s+/).filter(Boolean);
    const tailRaw = rawWords.slice(-16).join(" ");
    const tailNorm = normalizeVi(tailRaw);
    if (!tailNorm) return null;

    const lastWordRawClean = (rawWords[rawWords.length - 1] || "").replace(/[.,!?;:]/g, "");
    const lastTwoNorm = normalizeVi(rawWords.slice(-2).join(" "));
    const lastOneNorm = normalizeVi(rawWords.slice(-1).join(" "));

    // 1a. Explicit voice close / stop commands ("đóng", "stop", "dừng", "tắt", "thoát"...)
    // Never match unaccented "dong" ("đồng") / "tat" ("tất") / "dung" ("đúng"/"Dũng") / "nghi" ("nghỉ")!
    const isMultiOrEnClose =
      VOICE_CLOSE_MULTI_OR_EN_RE.test(tailNorm) ||
      (/^(stop|close|exit|bye)$/.test(lastOneNorm) && !echoPool.hasSpokenPhrase(lastOneNorm)) ||
      (/^(dong lai|dong tro ly|dung lai|ngung lai|tat di|tat luon|tam biet|thoi tat|thoi dung)$/.test(lastTwoNorm) &&
        !echoPool.hasSpokenPhrase(lastTwoNorm));
    const isAccentedSingleClose =
      isVoiceStopCloseCommand(tailRaw, tailNorm) ||
      /^(dừng|ngừng|ngưng|đóng|tắt|thoát)$/iu.test(lastWordRawClean);
    if (isMultiOrEnClose || isAccentedSingleClose) {
      if (!isFinalResult && !isMultiOrEnClose) {
        // On unfinished interim 1-word syllable (e.g. user starting "tắt dịch vụ..."), stop TTS audio without killing HUD mid-sentence!
        return { kind: "stop_only", cleanText: "" };
      }
      return { kind: "close_assistant", cleanText: "" };
    }

    // 1b. Explicit interrupt-reading / wake cues ANYWHERE in stripped tail ("khoan", "dừng đọc", "chờ chút", "đợi xíu", "alo"...) -> stop reading & listen!
    if (
      /\b(khoan|khoan da|alo|em oi|ban oi|tro ly oi|dung doc|ngung doc|dung noi|ngung noi|im lang|trat tu|cho chut|cho xiu|doi chut|doi xiu|tu tu|nghe ne|nghe minh noi|nghe toi noi)\b/.test(
        tailNorm
      ) ||
      HUMAN_BARGE_IN_STOP_RE.test(tailNorm)
    ) {
      return { kind: "stop_only", cleanText: "" };
    }

    // Reject pure unstripped fragment that aligns or is verbatim inside the currently playing TTS chunk
    if (!wasEchoStripped && echoPool.hasSpokenPhrase(tailNorm)) {
      return null;
    }
    const tailCanon = toCanonicalEchoTokens(rawWords);
    const tailAlign = tailCanon.length ? bestOrderedEchoWindowMatch(tailCanon, echoPool.sItems || []) : { matched: 0, ratio: 0, lastMatchedHIdx: -1 };
    if (tailCanon.length >= 3 && tailAlign.ratio >= 0.74 && tailCanon.length - 1 - tailAlign.lastMatchedHIdx === 0) {
      return null;
    }

    // 1c. Explicit direct user action command ("đặt ngay", "phòng khác", "rẻ hơn", "chốt phòng", "tiếp tục"...)
    if (DIRECT_USER_BARGE_COMMAND_RE.test(tailNorm) && (wasEchoStripped || !echoPool.hasSpokenPhrase(tailNorm))) {
      return { kind: "command", cleanText: tailRaw };
    }

    const { activeSpokenJoined, hasSpokenPhrase, matchesSpokenWord } = echoPool;
    const tailTokens = tailNorm.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
    const meaningfulTail = tailTokens.filter((w) => !NOISE_FILLERS_SET.has(w) && (/[a-z]{2,}/.test(w) || /^\d+$/.test(w)));
    if (!meaningfulTail.length) return null;

    // 2a. On booking / multi form: immediate interrupt when user dictates 3+ non-echo digits (phone/CCCD), email cues, or field labels
    const curPageKind = detectPageKind();
    if (curPageKind === "booking-form" || curPageKind === "multi-form") {
      const spokenDigits = parseSpokenDigits(tailRaw);
      const hasEmailCue = /@|\b(a cong|a moc|a vong|gmail|go meo|go mail|gi meo|chim eo|yahoo|outlook|hotmail|cham com)\b/.test(tailNorm);
      const hasFormLabelCue = /\b(ho ten|ten toi|ten minh|minh ten|so dien thoai|dien thoai|can cuoc|cccd|cmnd|email)\b/.test(tailNorm) && !hasSpokenPhrase(tailNorm);
      if ((spokenDigits.length >= 3 && tailAlign.ratio < 0.6) || hasEmailCue || hasFormLabelCue) {
        return { kind: "command", cleanText: tailRaw };
      }
    }

    // 2b. Fast 0ms interrupt when user begins speaking with an unambiguous 1st-person / direct action word not in current TTS!
    if (meaningfulTail.length === 1) {
      const singleWord = meaningfulTail[0];
      if (!matchesSpokenWord(singleWord) && /^(toi|anh|chi|em|minh|chot|xoa|huy|sai|khong|dat|doi|tiep)$/.test(singleWord)) {
        return { kind: "command", cleanText: tailRaw };
      }
      return null;
    }

    // 3. Scan candidate human command/question anchors in the echo-stripped tail window (no rigid 0.45 ratio blocking reused greeting words!)
    HUMAN_BARGE_IN_ANCHOR_GLOBAL_RE.lastIndex = 0;
    const matches = [...tailRaw.matchAll(HUMAN_BARGE_IN_ANCHOR_GLOBAL_RE)];
    for (const m of matches) {
      if (typeof m.index !== "number") continue;
      const prefixNorm = normalizeVi(tailRaw.slice(0, m.index));
      const beforeWord = prefixNorm.split(/\s+/).filter(Boolean).slice(-1)[0] || "";
      const anchorHeadNorm = normalizeVi(m[0]);
      if (beforeWord && anchorHeadNorm && hasSpokenPhrase(`${beforeWord} ${anchorHeadNorm}`)) {
        continue;
      }
      const isBareSlotAnchor = /^(?:(?:di|o|tai|sang|ra|vao)\s+)?(?:da nang|vung tau|phu quoc|da lat|nha trang|hoi an|ha long|can tho|ha noi|sai gon|ho chi minh|quy nhon|hue|phan thiet|mui ne|sa pa|con dao|ho tram|cat ba|my khe|bai sau|bai truoc|ninh kieu|nguyen hue|(?:gia dinh\s+)?(?:\d+|mot|hai|ba|bon|nam|sau|bay|tam)\s+(?:nguoi|khach|dem|phong)|cuoi tuan|ngay mai|tu ngay|duoi|tam|khoang)\b/.test(anchorHeadNorm);
      if (isBareSlotAnchor && /\b(minh goi y|goi y phong|goi y villa|goi y phu hop|de xuat|ban dang xem|dia chi cua)\b/.test(prefixNorm)) {
        continue;
      }
      const candidateRaw = tailRaw.slice(m.index).trim();
      const candidateNorm = normalizeVi(candidateRaw);
      if (!candidateNorm || ASSISTANT_SELF_PHRASE_PATTERNS.some((re) => re.test(candidateNorm))) {
        continue;
      }
      if (hasSpokenPhrase(candidateNorm) || activeSpokenJoined.includes(candidateNorm)) {
        continue;
      }
      if (DIRECT_USER_BARGE_COMMAND_RE.test(candidateNorm)) {
        return { kind: "command", cleanText: candidateRaw };
      }
      const candCanon = toCanonicalEchoTokens(candidateRaw.split(/\s+/));
      const candAlign = candCanon.length ? bestOrderedEchoWindowMatch(candCanon, echoPool.sItems || []) : { matched: 0, ratio: 0, lastMatchedHIdx: -1 };
      if (candCanon.length >= 2 && candAlign.ratio < 0.72) {
        const candWords = candidateNorm
          .replace(/[^a-z0-9\s]/g, " ")
          .split(/\s+/)
          .filter((w) => !NOISE_FILLERS_SET.has(w) && (/[a-z]{2,}/.test(w) || /^\d+$/.test(w)));
        const novelCandWords = candWords.filter((w) => !matchesSpokenWord(w));
        if (candWords.length >= 2 && (novelCandWords.length >= 1 || candAlign.ratio < 0.55)) {
          return { kind: "command", cleanText: candidateRaw };
        }
      }
    }

    // 4. Universal Echo-Subtraction Detector for free-form Vietnamese speech (2+ non-echo words like "Võ Nhật", "sai rồi", "chưa đúng" stops TTS immediately!)
    if (
      !ASSISTANT_SELF_PHRASE_PATTERNS.some((re) => re.test(tailNorm)) &&
      !hasSpokenPhrase(tailNorm) &&
      !activeSpokenJoined.includes(tailNorm) &&
      tailAlign.ratio < 0.6
    ) {
      const novelTailWords = meaningfulTail.filter((w) => !matchesSpokenWord(w));
      if (
        meaningfulTail.length >= 2 &&
        (novelTailWords.length >= 2 ||
          (novelTailWords.length >= 1 && tailAlign.ratio < 0.5) ||
          (meaningfulTail.length >= 3 && tailAlign.ratio < 0.45))
      ) {
        return { kind: "command", cleanText: tailRaw };
      }
    }

    return null;
  }

  function pickBestRecognitionTranscript(resultItem) {
    if (!resultItem) return "";
    const altCount = Number(resultItem.length || 0);
    if (altCount <= 1) {
      return String(resultItem[0]?.transcript || "").trim();
    }
    const alts = [];
    for (let k = 0; k < altCount; k += 1) {
      const t = String(resultItem[k]?.transcript || "").trim();
      if (t) {
        alts.push({
          text: t,
          conf: Number(resultItem[k]?.confidence || 0),
          idx: k
        });
      }
    }
    if (!alts.length) return "";
    if (alts.length === 1) return alts[0].text;

    const kind = detectPageKind();
    const onForm = kind === "booking-form" || kind === "multi-form";
    if (onForm || expectedSlot === "sdt" || expectedSlot === "cccd") {
      let bestDigitAlt = alts[0];
      let bestDigitLen = parseSpokenDigits(alts[0].text).length;
      for (let k = 1; k < alts.length; k += 1) {
        const dLen = parseSpokenDigits(alts[k].text).length;
        const isExactIdLen = dLen === 10 || dLen === 12 || dLen === 9;
        const prevExact = bestDigitLen === 10 || bestDigitLen === 12 || bestDigitLen === 9;
        if ((isExactIdLen && !prevExact) || (dLen >= 4 && dLen > bestDigitLen + 1)) {
          bestDigitAlt = alts[k];
          bestDigitLen = dLen;
        }
      }
      if (bestDigitAlt !== alts[0]) return bestDigitAlt.text;
    }
    if (onForm || expectedSlot === "email") {
      const emailCueRe = /@|a\s*còng|a\s*cong|a\s*móc|gmail|gờ\s*meo|go\s*meo|gờ\s*mail|chấm\s*com/i;
      if (!emailCueRe.test(alts[0].text)) {
        const betterEmail = alts.find((a) => emailCueRe.test(a.text));
        if (betterEmail) return betterEmail.text;
      }
    }
    const primaryWords = normalizeVi(alts[0].text).split(/\s+/).filter(Boolean);
    if (primaryWords.length <= 1 && (alts[0].conf > 0 && alts[0].conf < 0.45)) {
      const richer = alts.find((a) => normalizeVi(a.text).split(/\s+/).filter(Boolean).length >= 2);
      if (richer) return richer.text;
    }
    return alts[0].text;
  }

  function stripSpeakerEchoPrefix(rawText) {
    const trimmed = String(rawText || "").replace(/\s+/g, " ").trim();
    if (!trimmed) return "";
    const norm = normalizeVi(trimmed);
    if (!norm) return "";
    // Because SpeechRecognition stays strictly OFF while TTS is speaking, only guard the immediate 300ms hardware tail after manual stop!
    // Never strip real user words during focused listening.
    const activelySpeaking = state === "speaking";
    const inImmediateCutoffTail = !activelySpeaking && Date.now() - lastSpeakEndedAt <= 300;
    if (activelySpeaking || inImmediateCutoffTail) {
      const pool = activelySpeaking ? null : buildActiveSpokenEchoPool(1500);
      const { strippedRaw, wasEchoStripped } = stripOrderedSpeakerEcho(trimmed, pool);
      if (wasEchoStripped) {
        if (!strippedRaw) return "";
        const strippedNorm = normalizeVi(strippedRaw);
        return isLikelySpeakerEcho(strippedNorm, activelySpeaking) ? "" : strippedRaw;
      }
    }
    if (ASSISTANT_SELF_PHRASE_PATTERNS.some((re) => re.test(norm))) {
      const extracted = extractVerifiedHandsFreeBargeIn(trimmed, norm);
      return extracted?.cleanText ? extracted.cleanText.trim() : "";
    }
    if (isLikelySpeakerEcho(norm, activelySpeaking)) {
      return "";
    }
    return trimmed;
  }

  function stopSilenceCountdownTicker() {
    if (silenceCountdownInterval) {
      window.clearInterval(silenceCountdownInterval);
      silenceCountdownInterval = 0;
    }
  }

  function startSilenceCountdownTicker() {
    stopSilenceCountdownTicker();
  }

  function sendVoiceDiag(evt, detail = "") {
    if (isTestSpeechMockActive()) return;
    try {
      const qs = new URLSearchParams({
        e: String(evt || ""),
        s: String(state || ""),
        d: String(detail || "").slice(0, 120)
      });
      void fetch(`/api/ai/voice-diag?${qs.toString()}`, { method: "GET", credentials: "same-origin", keepalive: true }).catch(() => {});
    } catch {}
  }

  function handleFatalMicError(errorCode) {
    if (errorCode !== "not-allowed" && errorCode !== "service-not-allowed" && errorCode !== "audio-capture") {
      return false;
    }
    sendVoiceDiag("fatal_mic_error", errorCode);
    micBlockedUntilGesture = true;
    cancelAllSpeech();
    stopRecognition();
    stopAudioMeter();
    if ((errorCode === "not-allowed" || errorCode === "service-not-allowed") && !pageHasUserGesture) {
      setState("paused", "TRỢ LÝ ĐẶT PHÒNG · BẤM “BẤM ĐỂ NÓI” ĐỂ MỞ MICRO");
      showTranscript(
        "Trang vừa tải lại — Micro cần 1 cú bấm để kích hoạt.",
        "Hãy bấm nút “Bấm để nói” (hoặc nhấn phím Space) để AI tập trung nghe câu nói của bạn ngay."
      );
      return true;
    }
    if (errorCode === "not-allowed" || errorCode === "service-not-allowed") {
      setState("paused", "CẦN KÍCH HOẠT HOẶC CẤP QUYỀN MICRO");
      showTranscript(
        "Chưa mở được Micro tự động — Bạn hãy bấm nút “Bấm để nói” nhé.",
        "Nếu vẫn bị chặn, bấm biểu tượng cài đặt cạnh thanh địa chỉ Chrome → Cho phép Micro (và bật Chrome trong macOS Privacy & Security → Microphone)."
      );
    } else if (errorCode === "audio-capture") {
      setState("paused", "KHÔNG THU ĐƯỢC TÍN HIỆU TỪ MICRO CỦA MÁY");
      showTranscript(
        "Không mở được thiết bị Micro đầu vào.",
        "Kiểm tra thiết bị Sound Input trên máy Mac rồi bấm “Bấm để nói” để thử lại."
      );
    } else if (errorCode === "network") {
      setState("paused", "DỊCH VỤ NHẬN GIỌNG NÓI TẠM GIÁN ĐOẠN");
      showTranscript(
        "Kết nối nhận diện giọng nói Web Speech vừa bị ngắt.",
        "Bấm “Bấm để nói” để kết nối lại Micro trên Google Chrome hoặc Microsoft Edge."
      );
    }
    return true;
  }

  function isTestSpeechMockActive() {
    return Boolean(
      window.__testVoiceHarness ||
      (window.speechSynthesis && !String(window.speechSynthesis.speak || "").includes("[native code]"))
    );
  }

  function startBargeInWatcher(expectedToken) {
    window.clearTimeout(bargeInListenTimer);
    bargeInListenTimer = 0;
    if (bargeInRecognition) {
      try {
        bargeInRecognition.onstart = null;
        bargeInRecognition.onresult = null;
        bargeInRecognition.onerror = null;
        bargeInRecognition.onend = null;
        bargeInRecognition.abort();
      } catch {}
      bargeInRecognition = null;
    }
    if (!SpeechRecognition || !isActive || navigating || state !== "speaking" || expectedToken !== speakSeq) return;
    const bRec = new SpeechRecognition();
    bRec.__isBargeInWatcher = true;
    bRec.__pureEchoFinalCount = 0;
    bRec.__echoWordLoad = 0;
    bargeInRecognition = bRec;
    bRec.lang = "vi-VN";
    bRec.continuous = true;
    bRec.interimResults = true;
    bRec.maxAlternatives = 3;

    if (!bargeWatchdogTimer && !isTestSpeechMockActive()) {
      bargeWatchdogTimer = window.setInterval(() => {
        if (!isActive || navigating || state !== "speaking" || expectedToken !== speakSeq) {
          window.clearInterval(bargeWatchdogTimer);
          bargeWatchdogTimer = 0;
          return;
        }
        if (!bargeInRecognition && !bargeInListenTimer) {
          startBargeInWatcher(expectedToken);
        }
      }, 850);
    }

    bRec.onresult = (event) => {
      if (bargeInRecognition !== bRec || expectedToken !== speakSeq || state !== "speaking" || !isActive || navigating) {
        return;
      }
      const results = Array.from(event.results || []);
      let startIdx = Number(bRec.__pureEchoFinalCount || 0);
      if (startIdx >= results.length) {
        startIdx = 0;
        bRec.__pureEchoFinalCount = 0;
      }
      while (startIdx < results.length - 1 && results[startIdx]?.isFinal) {
        const segTxt = pickBestRecognitionTranscript(results[startIdx]);
        if (segTxt && extractVerifiedHandsFreeBargeIn(segTxt, normalizeVi(segTxt))) {
          break;
        }
        startIdx += 1;
        bRec.__pureEchoFinalCount = startIdx;
      }
      const activeResults = results.slice(startIdx);
      const allActiveFinal = activeResults.every((r) => Boolean(r?.isFinal));
      const chunkText = activeResults.map((r) => pickBestRecognitionTranscript(r)).join(" ").replace(/\s+/g, " ").trim();
      if (!chunkText) return;
      bRec.__echoWordLoad = chunkText.split(/\s+/).length;
      const normChunk = normalizeVi(chunkText);
      const verified = extractVerifiedHandsFreeBargeIn(chunkText, normChunk, allActiveFinal);
      if (!verified) return;

      if (verified.kind === "close_assistant") {
        deactivateAssistant(false);
        return;
      }

      // Genuine human voice interruption confirmed -> stop TTS and abort dirty barge-in recognizer buffer immediately!
      cancelAllSpeech();
      stopBargeInWatcher();
      idleNoSpeechCount = 0;
      idleCheckInDoneForTurn = false;
      setState("listening", "TRỢ LÝ ĐẶT PHÒNG · ĐANG NGHE BẠN");
      const freshListenDelayMs = isTestSpeechMockActive() ? 60 : 220;

      if (verified.kind === "stop_only" || !verified.cleanText) {
        clearPendingSpeechBuffer();
        showTranscript("Dạ mình đã dừng đọc, mời bạn nói nhé…", "Micro đang mở sẵn — sau khi bạn ngừng nói 5 giây mình mới xác nhận yêu cầu.");
        window.clearTimeout(restartTimer);
        restartTimer = window.setTimeout(() => {
          restartTimer = 0;
          if (isActive && !navigating) startListening();
        }, freshListenDelayMs);
        return;
      }

      showTranscript(`“${verified.cleanText}”`);
      pendingSpeechChunks = [verified.cleanText];
      currentLiveChunk = "";
      lastSpeechEventAt = Date.now();
      activeRequiredSilenceMs = computeNaturalPauseDelayMs(verified.cleanText, normalizeVi(verified.cleanText), true);
      window.clearTimeout(utteranceSettleTimer);
      utteranceSettleTimer = window.setTimeout(finalizeAccumulatedUtterance, activeRequiredSilenceMs);
      startSilenceCountdownTicker();
      window.clearTimeout(restartTimer);
      restartTimer = window.setTimeout(() => {
        restartTimer = 0;
        if (isActive && !navigating && pendingSpeechChunks.length > 0) {
          startListening({ preservePending: true });
        }
      }, freshListenDelayMs);
    };

    bRec.onerror = (event) => {
      if (bargeInRecognition !== bRec) return;
      handleFatalMicError(event.error);
    };
    bRec.onend = () => {
      if (bargeInRecognition !== bRec) return;
      bargeInRecognition = null;
      if (isActive && !navigating && state === "speaking" && expectedToken === speakSeq) {
        bargeInListenTimer = window.setTimeout(() => startBargeInWatcher(expectedToken), 160);
      }
    };

    try {
      bRec.start();
    } catch {
      bargeInRecognition = null;
      if (isActive && !navigating && state === "speaking" && expectedToken === speakSeq) {
        bargeInListenTimer = window.setTimeout(() => startBargeInWatcher(expectedToken), 260);
      }
    }
  }

  function triggerHandsFreeBargeIn(existingTranscript = "") {
    if (!isActive || navigating || state !== "speaking") return;
    stopBargeInWatcher();
    cancelAllSpeech();
    idleNoSpeechCount = 0;
    idleCheckInDoneForTurn = false;
    setState("listening", "TRỢ LÝ ĐẶT PHÒNG · ĐANG NGHE BẠN");
    if (existingTranscript) {
      showTranscript(`“${existingTranscript}”`, "Đã dừng đọc để lắng nghe trọn câu nói của bạn…");
    } else {
      showTranscript("Mình đã dừng đọc, mời bạn nói tiếp…", "Bạn cứ nói tự nhiên, mình đang nghe đây.");
    }
    if (!recognition) {
      window.clearTimeout(restartTimer);
      restartTimer = window.setTimeout(() => {
        restartTimer = 0;
        if (isActive && !navigating) startListening();
      }, 220);
    }
  }

  function isGenuineHumanSpeechBargeIn(rawTranscript, normTranscript, results = []) {
    if (!normTranscript || isLikelySpeakerEcho(normTranscript, true)) return false;
    const cleanTokens = normTranscript
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    if (!cleanTokens.length) return false;
    // Ignore isolated cough/breath/sigh filler syllables ("ờ", "à", "ư", "ơ", "hả", "hmm")
    const noiseFillers = new Set(["a", "o", "u", "e", "i", "uh", "um", "hm", "hmm", "ha", "ho", "hi", "he", "er", "ah", "oh"]);
    const meaningful = cleanTokens.filter((w) => !noiseFillers.has(w) && (/[a-z]{2,}/.test(w) || /^\d+$/.test(w)));
    if (!meaningful.length) return false;
    // Immediate interrupt on 2+ real words OR explicit single-word Vietnamese voice command
    if (meaningful.length >= 2) return true;
    const first = meaningful[0];
    if (/^(dung|thoi|khoan|im|ngung|huy|tiep|quay|alo|xoa|bo|chinh|sua|doi|them|tim|dat|chon|khong|dong|co)$/.test(first)) {
      return true;
    }
    const anyFinal = Array.isArray(results) && results.some((r) => r?.isFinal);
    const topConf = Number(results?.[results.length - 1]?.[0]?.confidence || 0);
    if (anyFinal && first.length >= 3 && (topConf === 0 || topConf >= 0.5)) {
      return true;
    }
    return false;
  }

  const IS_LOCAL_METAL_HOST = /^(127\.0\.0\.1|localhost)$/i.test(window.location.hostname);

  function useHardwareNeuralStt() {
    // On local macOS (127.0.0.1 / localhost), always use Direct Hardware Microphone + Dual-Tier Apple Metal GPU Whisper (/api/ai/stt).
    // On deployed Render Free (512MB RAM, 0.1 vCPU, no GPU), use zero-CPU streaming SpeechRecognition first and fall back to /api/ai/stt only when needed!
    if (isTestSpeechMockActive()) return false;
    const hasHw = Boolean(
      navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === "function" &&
        (window.AudioContext || window.webkitAudioContext)
    );
    if (!hasHw) return false;
    if (IS_LOCAL_METAL_HOST) {
      // Adaptive: while local Whisper is cold / slow / unavailable (swap storm, busy GPU, worker restarting) use the
      // browser's streaming recognizer instead of leaving the user talking to a deaf mic. Health polling flips it back.
      const nowTs = Date.now();
      if (SpeechRecognition && nowTs < localSttUnhealthyUntil && nowTs >= browserAsrBadUntil) return false;
      return true;
    }
    return Boolean(!SpeechRecognition || hwNeuralFallbackForced);
  }

  function enterBrowserAsrFallback(reason) {
    const nowTs = Date.now();
    if (!SpeechRecognition || !IS_LOCAL_METAL_HOST || nowTs < browserAsrBadUntil) return false;
    if (nowTs >= localSttUnhealthyUntil) {
      sendVoiceDiag("hw_fallback_browser_asr", String(reason || ""));
    }
    localSttUnhealthyUntil = Math.max(localSttUnhealthyUntil, nowTs + HW_STT_FALLBACK_COOLDOWN_MS);
    startLocalSttHealthPoll();
    return true;
  }

  async function pollLocalSttHealth() {
    if (hwHealthPollInFlight || !isActive || !IS_LOCAL_METAL_HOST) return;
    hwHealthPollInFlight = true;
    try {
      const ctl = new AbortController();
      const timer = window.setTimeout(() => ctl.abort(), 4000);
      let health = null;
      try {
        const res = await fetch("/api/ai/stt/health", { method: "GET", credentials: "same-origin", cache: "no-store", signal: ctl.signal });
        health = res.ok ? await res.json().catch(() => null) : null;
      } catch {
        health = null;
      } finally {
        window.clearTimeout(timer);
      }
      if (!health || !isActive) return;
      const nowTs = Date.now();
      const probeFresh = typeof health.probeAgeMs === "number" && health.probeAgeMs < 180000;
      hwProbeMs = probeFresh ? Number(health.probeMs) || 0 : 0;
      // Only a worker that is NOT READY (still loading / crashed) switches engines. A worker that is merely slow (swap storm)
      // still answers correctly, whereas the browser recognizer was observed returning only "no-speech" on this machine,
      // so we keep Whisper, wait for it longer, and tell the user why it is slow.
      if (!health.ready) {
        enterBrowserAsrFallback("warming");
        if (nowTs < localSttUnhealthyUntil) localSttUnhealthyUntil = Math.max(localSttUnhealthyUntil, nowTs + 30000);
      } else if (localSttUnhealthyUntil > nowTs) {
        localSttUnhealthyUntil = 0;
        hwSttFailStreak = 0;
        hwSttSlowStreak = 0;
        sendVoiceDiag("hw_whisper_recovered", `${health.probeMs}ms`);
      }
    } finally {
      hwHealthPollInFlight = false;
    }
  }

  function startLocalSttHealthPoll() {
    if (hwHealthPollTimer || !IS_LOCAL_METAL_HOST) return;
    hwHealthPollTimer = window.setInterval(() => {
      if (!isActive) {
        window.clearInterval(hwHealthPollTimer);
        hwHealthPollTimer = 0;
        return;
      }
      void pollLocalSttHealth();
    }, HW_STT_HEALTH_POLL_MS);
  }

  async function isMicPermissionGranted() {
    // Only when the user already granted the mic can a slow getUserMedia be treated as "stalled" (otherwise it may simply be
    // waiting on the permission prompt, which must never time out).
    try {
      if (!navigator.permissions || typeof navigator.permissions.query !== "function") return false;
      const status = await navigator.permissions.query({ name: "microphone" });
      return status.state === "granted";
    } catch {
      return false;
    }
  }

  function cancelHardwareSttInFlight() {
    if (!hwSttInFlight && !hwSttAbort) return;
    hwSttTurnId += 1; // invalidates the pending turn so its late result is dropped
    try {
      hwSttAbort?.abort();
    } catch {}
    hwSttAbort = null;
    hwSttInFlight = false;
  }

  function ensureHwMicWatchdog() {
    if (hwMicWatchdogTimer) return;
    hwMicWatchdogTimer = window.setInterval(() => {
      if (!isActive || navigating || state === "paused" || state === "idle" || !useHardwareNeuralStt()) {
        window.clearInterval(hwMicWatchdogTimer);
        hwMicWatchdogTimer = 0;
        return;
      }
      if (document.hidden || (!mediaStream && !hwMicOpenPromise)) return;
      const track = mediaStream?.getAudioTracks?.()[0];
      const ctxState = audioContext?.state || "closed";
      if (ctxState === "suspended") {
        audioContext.resume().catch(() => {});
      }
      const trackDead = !track || track.readyState !== "live";
      const stalled = ctxState === "running" && hwLastAudioFrameAt > 0 && Date.now() - hwLastAudioFrameAt > 3500;
      if ((trackDead || ctxState === "closed" || stalled) && state === "listening" && !hwSttInFlight && !hwMicOpenPromise) {
        sendVoiceDiag("hw_mic_watchdog_reopen", trackDead ? "track-ended" : stalled ? "frames-stalled" : "ctx-closed");
        releaseHardwareMicNodes();
        void startHardwareListening({});
      }
    }, 2000);
  }

  function downsampleBlockTo16k(input, srcRate) {
    if (!input || !input.length) return new Float32Array(0);
    if (srcRate === 16000) return new Float32Array(input);
    const ratio = srcRate / 16000;
    const outLen = Math.max(1, Math.floor(input.length / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i += 1) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j += 1) sum += input[j];
      out[i] = sum / (end - start);
    }
    return out;
  }

  function encodeFloat32ToWav16k(samples) {
    const numSamples = samples.length;
    const buf = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buf);
    const writeAscii = (off, str) => {
      for (let i = 0; i < str.length; i += 1) view.setUint8(off + i, str.charCodeAt(i));
    };
    writeAscii(0, "RIFF");
    view.setUint32(4, 36 + numSamples * 2, true);
    writeAscii(8, "WAVE");
    writeAscii(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, 16000, true);
    view.setUint32(28, 16000 * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeAscii(36, "data");
    view.setUint32(40, numSamples * 2, true);
    let offset = 44;
    for (let i = 0; i < numSamples; i += 1) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
    return buf;
  }

  function getAdaptiveFinalSttTimeoutMs() {
    // A starved-but-working Whisper needs far more than 12s; wait ~2.5x what it has recently needed (cap 45s).
    const est = Math.max(hwProbeMs * 2.2, hwSttEwmaMs * 2.5);
    return Math.round(Math.min(45000, Math.max(HW_STT_FINAL_TIMEOUT_MS, est)));
  }

  async function postWavToNeuralStt(wavBuffer, isInterim = false, opts = {}) {
    // Always resolves (never rejects, never hangs): { ok, text, engine, status, retryable, timedOut, aborted }.
    const out = { ok: false, text: "", engine: "", status: 0, retryable: false, timedOut: false, aborted: false };
    const ctl = opts.controller || new AbortController();
    const timeoutMs = isInterim ? HW_STT_INTERIM_TIMEOUT_MS : getAdaptiveFinalSttTimeoutMs();
    const timer = window.setTimeout(() => {
      out.timedOut = true;
      try {
        ctl.abort();
      } catch {}
    }, timeoutMs);
    try {
      let csrf = document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") || "";
      if (!csrf) {
        const h = await fetchVoiceCsrfHeaders();
        csrf = h["x-csrf-token"] || "";
      }
      const endpoint = isInterim ? "/api/ai/stt?interim=1" : "/api/ai/stt";
      const doPost = (tok) =>
        fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "audio/wav",
            ...(tok ? { "x-csrf-token": tok } : {})
          },
          credentials: "same-origin",
          body: wavBuffer,
          signal: ctl.signal
        });
      let res = await doPost(csrf);
      if (res.status === 403) {
        document.querySelector('meta[name="csrf-token"]')?.setAttribute("content", "");
        const h = await fetchVoiceCsrfHeaders();
        res = await doPost(h["x-csrf-token"] || "");
      }
      out.status = res.status;
      const json = await res.json().catch(() => null);
      out.engine = String(json?.engine || "");
      out.retryable = Boolean(json?.retryable) || res.status === 503;
      if (res.ok && json) {
        out.ok = true;
        out.text = String(json.text || "").trim();
      }
    } catch {
      if (ctl.signal.aborted && !out.timedOut) out.aborted = true;
    } finally {
      window.clearTimeout(timer);
    }
    return out;
  }

  async function runHardwareInterimPreview() {
    if (hwInterimInFlight || hwSttInFlight || !hwVadActive || hwSpeechSamples < 21600) return;
    if (hwSpeechSamples - hwLastInterimSamples < 7200) return;
    // A slow GPU must spend its time on the final turn, never on live previews.
    if (hwSttEwmaMs > 2500 || hwSttFailStreak > 0 || Date.now() < localSttUnhealthyUntil) return;
    const snapChunks = hwSpeechChunks.slice();
    const snapLen = Math.min(HW_MAX_SPEECH_SAMPLES, hwSpeechSamples);
    const snapStartedAt = hwSpeechStartedAt;
    hwInterimInFlight = true;
    hwLastInterimAt = Date.now();
    hwLastInterimSamples = snapLen;
    try {
      const merged = new Float32Array(snapLen);
      let cursor = 0;
      for (let i = 0; i < snapChunks.length && cursor < snapLen; i += 1) {
        const c = snapChunks[i];
        const take = Math.min(c.length, snapLen - cursor);
        merged.set(take === c.length ? c : c.subarray(0, take), cursor);
        cursor += take;
      }
      const previewOut = await postWavToNeuralStt(encodeFloat32ToWav16k(merged), true);
      const cleanPreview = String(previewOut.text || "").replace(/\s+/g, " ").trim();
      if (cleanPreview.length >= 2 && hwVadActive && !hwSttInFlight && hwSpeechStartedAt === snapStartedAt) {
        hwLivePreviewText = cleanPreview;
        setUserVoiceTranscript(cleanPreview, "live");
        const normPrev = normalizeVi(cleanPreview);
        if (normPrev && normPrev === hwStablePreviewNorm) {
          hwStablePreviewHits += 1;
        } else {
          hwStablePreviewNorm = normPrev;
          hwStablePreviewHits = 1;
        }
        // Interim Stability Finalizer: if 2 consecutive live previews produce the identical transcript while live RMS has dropped back to room background, finalize immediately!
        if (hwStablePreviewHits >= 2 && hwLiveRms < Math.max(0.026, hwSpeechPeakRms * 0.52)) {
          void submitHardwareSpeechTurn(false);
        }
      }
    } catch {
    } finally {
      hwInterimInFlight = false;
    }
  }

  function resumeListeningAfterMissedTurn(out) {
    if (!isActive || navigating || state === "paused" || state === "speaking") return;
    // Server-side VAD says the clip was only room noise -> stay quiet. Anything else: NEVER fail silently,
    // tell the user we did not get it so they are not left talking to a mic that seems dead.
    const noiseOnly = Boolean(out && out.ok && out.engine === "vad-silent");
    setState("listening", "● ĐANG NGHE BẠN");
    if (noiseOnly) {
      setUserVoiceTranscript("", "waiting");
    } else {
      const usingBrowserAsr = !useHardwareNeuralStt();
      const msg = out && out.ok
        ? "Mình chưa nghe rõ — bạn nói lại giúp mình nhé."
        : usingBrowserAsr
          ? "Bộ nhận giọng cục bộ đang chậm — mình chuyển sang chế độ nghe của trình duyệt, bạn nói lại nhé."
          : "Bộ nhận giọng đang bận — bạn nói lại giúp mình nhé.";
      setUserVoiceTranscript(msg, "live");
      window.setTimeout(() => {
        if (state === "listening" && !hwVadActive && userTextEl && userTextEl.textContent === msg) {
          setUserVoiceTranscript("", "waiting");
        }
      }, 3800);
    }
    attachAudioMeter();
    if (!useHardwareNeuralStt()) {
      startListening();
    } else {
      startHardwareUiTicker();
    }
  }

  async function submitHardwareSpeechTurn(forceNow = false) {
    if (hwSttInFlight || !hwVadActive || hwSpeechSamples < 1800) {
      if (forceNow && !hwSttInFlight) {
        resetHardwareVadBuffer();
      }
      return;
    }
    const previewCarry = hwLivePreviewText;
    const chunksCopy = hwSpeechChunks;
    const totalLen = Math.min(HW_MAX_SPEECH_SAMPLES, hwSpeechSamples);
    resetHardwareVadBuffer();
    if (!isActive || navigating) return;

    const merged = new Float32Array(totalLen);
    let cursor = 0;
    for (let i = 0; i < chunksCopy.length && cursor < totalLen; i += 1) {
      const c = chunksCopy[i];
      const take = Math.min(c.length, totalLen - cursor);
      merged.set(take === c.length ? c : c.subarray(0, take), cursor);
      cursor += take;
    }

    hwSttInFlight = true;
    const myTurnId = (hwSttTurnId += 1);
    const abortCtl = new AbortController();
    hwSttAbort = abortCtl;
    const turnStartedAt = Date.now();
    sendVoiceDiag("hw_stt_submit", `${(totalLen / 16000).toFixed(2)}s`);
    setState("thinking", "TRỢ LÝ ĐẶT PHÒNG · ĐANG XỬ LÝ…");
    setUserVoiceTranscript(previewCarry || "Đang nhận diện câu nói…", "live");

    let out = { ok: false, text: "", engine: "", status: 0, retryable: false, timedOut: false, aborted: false };
    const slowHintTimer = window.setInterval(() => {
      if (myTurnId !== hwSttTurnId || !hwSttInFlight) {
        window.clearInterval(slowHintTimer);
        return;
      }
      const waited = Math.round((Date.now() - turnStartedAt) / 1000);
      if (waited >= 4) {
        setUserVoiceTranscript(`${previewCarry || "Đang nhận diện câu nói"} · máy đang chậm, chờ ${waited}s (bấm để nói lại nếu muốn)…`, "live");
      }
    }, 1000);
    try {
      const wavBuf = encodeFloat32ToWav16k(merged);
      out = await postWavToNeuralStt(wavBuf, false, { controller: abortCtl });
      // Fast 503 ("warming"/"busy") loses nothing: retry once with the very same audio instead of dropping the sentence.
      if (!out.ok && out.retryable && !out.timedOut && myTurnId === hwSttTurnId && isActive && !navigating) {
        setUserVoiceTranscript(previewCarry || "Bộ nhận giọng đang khởi động — mình thử lại ngay…", "live");
        await new Promise((resolve) => window.setTimeout(resolve, 900));
        if (myTurnId === hwSttTurnId && isActive && !navigating) {
          const retryCtl = new AbortController();
          hwSttAbort = retryCtl;
          out = await postWavToNeuralStt(wavBuf, false, { controller: retryCtl });
        }
      }
    } catch (err) {
      sendVoiceDiag("hw_stt_error", err?.message || "err");
    } finally {
      window.clearInterval(slowHintTimer);
      if (myTurnId === hwSttTurnId) {
        hwSttInFlight = false;
        hwSttAbort = null;
      }
    }

    // The user pressed the mic / Space or closed the assistant while we were waiting: drop this stale result.
    if (myTurnId !== hwSttTurnId || out.aborted) return;
    if (!isActive || navigating || state === "paused") return;

    const elapsedMs = Date.now() - turnStartedAt;
    let clean = String(out.text || "").replace(/\s+/g, " ").trim();
    if (out.ok) {
      hwSttFailStreak = 0;
      hwSttEwmaMs = hwSttEwmaMs > 0 ? Math.round(hwSttEwmaMs * 0.6 + elapsedMs * 0.4) : elapsedMs;
      hwSttSlowStreak = elapsedMs > HW_STT_SLOW_MS ? hwSttSlowStreak + 1 : 0;
    } else {
      hwSttFailStreak += 1;
      sendVoiceDiag(out.timedOut ? "hw_stt_timeout" : "hw_stt_fail", `${out.status}/${out.engine || "-"}/${elapsedMs}ms`);
      // The live preview already heard most of the sentence: use it rather than losing the whole turn.
      if (!clean && previewCarry && previewCarry.length >= 6) {
        clean = previewCarry;
        sendVoiceDiag("hw_stt_preview_rescue", clean.slice(0, 60));
      }
    }
    if (hwSttFailStreak >= 2 || (!out.ok && out.timedOut)) {
      enterBrowserAsrFallback(out.ok ? "slow" : out.timedOut ? "timeout" : "unavailable");
    }

    const normClean = normalizeVi(clean);
    sendVoiceDiag("hw_stt_result", `${elapsedMs}ms ${clean.slice(0, 70)}`);

    if (clean.length < 2 || isLikelySpeakerEcho(normClean, false)) {
      hwIdleStartedAt = Date.now();
      resumeListeningAfterMissedTurn(out);
      return;
    }

    idleNoSpeechCount = 0;
    idleCheckInDoneForTurn = false;
    setUserVoiceTranscript(clean, "final");
    if (isVoiceStopCloseCommand(clean, normClean)) {
      deactivateAssistant(false);
      return;
    }
    try {
      await handleVoiceCommand(clean);
    } catch (err) {
      sendVoiceDiag("cmd_error", err?.message || "err");
      if (isActive && !navigating && state !== "paused" && state !== "speaking") {
        setState("listening", "● ĐANG NGHE BẠN");
        setUserVoiceTranscript("", "waiting");
        attachAudioMeter();
        startListening();
      }
    }
  }


  function startHardwareUiTicker() {
    if (hwUiTickTimer) return;
    hwUiTickTimer = window.setInterval(() => {
      if (!isActive || state !== "listening" || hwSttInFlight || navigating) {
        window.clearInterval(hwUiTickTimer);
        hwUiTickTimer = 0;
        return;
      }
      const now = Date.now();
      if (!hwVadActive) {
        // Proactive idle check-in after 55s of complete silence
        if (hwIdleStartedAt > 0 && now - hwIdleStartedAt >= 55000 && !idleCheckInDoneForTurn) {
          idleCheckInDoneForTurn = true;
          hwIdleStartedAt = now;
          const prompt = buildIdleCheckInPrompt();
          speak(prompt.spoken, { displayText: prompt.display, isIdleCheckIn: true });
        }
        return;
      }
      const silenceElapsed = now - hwLastVoiceEnergyAt;
      const spokenSec = ((now - hwSpeechStartedAt) / 1000).toFixed(1);
      if (silenceElapsed >= HW_SILENCE_FINALIZE_MS || hwSpeechSamples >= HW_MAX_SPEECH_SAMPLES) {
        void submitHardwareSpeechTurn(false);
        return;
      }
      // Stream live interim GPU previews only for multi-clause utterances (>=1.35s) on local Metal GPU host
      if (IS_LOCAL_METAL_HOST && !hwInterimInFlight && now - hwLastInterimAt >= 1150 && hwSpeechSamples >= 21600) {
        void runHardwareInterimPreview();
      }
      if (hwLivePreviewText) {
        setUserVoiceTranscript(hwLivePreviewText, "live");
      } else {
        setUserVoiceTranscript(`Đang thu giọng bạn (${spokenSec}s)…`, "live");
      }
      syncFocusActionButton();
    }, 180);
  }

  async function startHardwareListening(listenOpts = {}) {
    if (!isActive || navigating || state === "speaking") return;
    if (listenOpts.fromUserGesture) {
      pageHasUserGesture = true;
      micBlockedUntilGesture = false;
    } else if (micBlockedUntilGesture) {
      return;
    }

    window.bentoAiConcierge?.stopDrawerMic?.();
    stopRecognition();
    resetHardwareVadBuffer();
    hwIdleStartedAt = Date.now();

    const streamStillLive =
      mediaStream &&
      audioContext &&
      micProcessorNode &&
      mediaStream.getAudioTracks().some((t) => t.readyState === "live");

    if (!streamStillLive) {
      if (!hwMicOpenPromise) {
        setState("listening", "TRỢ LÝ ĐẶT PHÒNG · ĐANG KẾT NỐI MICRO PHẦN CỨNG…");
        hwMicOpenPromise = (async () => {
          releaseHardwareMicNodes();
          // If mic permission is already granted, getUserMedia normally resolves in <1s. When it hangs (device busy,
          // CoreAudio stalled by a swap storm, Bluetooth profile switch) the old code waited forever and the HUD stayed on
          // "ĐANG KẾT NỐI MICRO" with a dead mic. Bound the wait, then fall back instead of hanging.
          const permGranted = await isMicPermissionGranted();
          // macOS "voice processing" (echo cancel / noise suppression) can take 10s+ to start on a loaded Mac, while the raw
          // device opens in 1-3s (the browser recognizer got audio that fast). If the processed capture is slow, race a raw
          // capture and use whichever arrives first; if neither does within the limit, give up instead of hanging forever.
          const stream = await new Promise((resolve, reject) => {
            let finished = false;
            let rawStarted = false;
            let failures = 0;
            let firstErr = null;
            let rawTimer = 0;
            let giveUpTimer = 0;
            const finish = () => {
              finished = true;
              window.clearTimeout(rawTimer);
              window.clearTimeout(giveUpTimer);
            };
            const accept = (st) => {
              if (finished) {
                // A late stream after we already chose another one / gave up: never leak it (mic indicator would stay on).
                try { st.getTracks().forEach((t) => t.stop()); } catch {}
                return;
              }
              finish();
              resolve(st);
            };
            const fail = (err) => {
              if (finished) return;
              firstErr = firstErr || err;
              failures += 1;
              if (!rawStarted || failures >= 2) {
                finish();
                reject(firstErr);
              }
            };
            navigator.mediaDevices
              .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
              .then(accept, fail);
            if (permGranted) {
              rawTimer = window.setTimeout(() => {
                if (finished) return;
                rawStarted = true;
                sendVoiceDiag("hw_mic_raw_race");
                navigator.mediaDevices
                  .getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 } })
                  .then(accept, fail);
              }, 3500);
              giveUpTimer = window.setTimeout(() => {
                if (finished) return;
                finish();
                reject(Object.assign(new Error("mic-open-timeout"), { name: "MicOpenTimeout" }));
              }, Number(window.__bentoMicOpenTimeoutMs) || HW_MIC_OPEN_TIMEOUT_MS);
            }
          });

          if (!isActive || state === "paused") {
            stream.getTracks().forEach((t) => t.stop());
            return false;
          }
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          const ctx = new AudioCtx();
          if (ctx.state === "suspended") {
            await ctx.resume().catch(() => {});
          }
          const source = ctx.createMediaStreamSource(stream);
          // 2-stage Vocal Conditioner: 115Hz High-Pass strips low-freq fan/AC/desk rumble + 1850Hz Presence Boost sharpens Vietnamese speech!
          const highPass = ctx.createBiquadFilter();
          highPass.type = "highpass";
          highPass.frequency.value = 115;
          highPass.Q.value = 0.707;
          const vocalBoost = ctx.createBiquadFilter();
          vocalBoost.type = "peaking";
          vocalBoost.frequency.value = 1850;
          vocalBoost.Q.value = 1.0;
          vocalBoost.gain.value = 3.5;

          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.6;
          const dataArr = new Float32Array(analyser.fftSize);
          const processor = ctx.createScriptProcessor(2048, 1, 1);
          const silentGain = ctx.createGain();
          silentGain.gain.value = 0;

          source.connect(highPass);
          highPass.connect(vocalBoost);
          vocalBoost.connect(analyser);
          analyser.connect(processor);
          processor.connect(silentGain);
          silentGain.connect(ctx.destination);

          mediaStream = stream;
          audioContext = ctx;
          micSourceNode = source;
          micAnalyser = analyser;
          micDataArray = dataArr;
          micProcessorNode = processor;
          micSilentGainNode = silentGain;
          hwAmbientFloor = 0.012;
          hwLastAudioFrameAt = Date.now();

          processor.onaudioprocess = (audioEvt) => {
            hwLastAudioFrameAt = Date.now();
            if (!hwAudioFramesLogged) {
              hwAudioFramesLogged = true;
              sendVoiceDiag("hw_pcm_flowing", `rate=${ctx.sampleRate}`);
            }
            if (!isActive || navigating || state !== "listening" || hwSttInFlight) {
              hwLiveRms = 0;
              return;
            }
            // Ignore the first 260ms after loudspeaker TTS stops naturally so zero speaker reverb enters VAD (0ms when user clicked Tạm dừng · Để nói because lastSpeakEndedAt=0!)
            if (lastSpeakEndedAt > 0 && Date.now() - lastSpeakEndedAt < 260) {
              return;
            }
            const inputChan = audioEvt.inputBuffer.getChannelData(0);
            let sumSq = 0;
            let peak = 0;
            for (let i = 0; i < inputChan.length; i += 1) {
              const v = inputChan[i];
              sumSq += v * v;
              const a = Math.abs(v);
              if (a > peak) peak = a;
            }
            const rms = Math.sqrt(sumSq / Math.max(1, inputChan.length));
            hwLiveRms = rms;
            liveSoundDetected = rms >= Math.max(0.013, hwAmbientFloor * 1.58);

            const chunk16k = downsampleBlockTo16k(inputChan, ctx.sampleRate);
            const startThresh = Math.max(0.013, hwAmbientFloor * 1.58);
            const contThresh = Math.max(0.011, hwAmbientFloor * 1.32);

            if (!hwVadActive) {
              if (rms < startThresh) {
                hwConsecutiveVoiceBlocks = 0;
                // Track ONLY clear background. The old rule (0.92/0.08 up to 0.075) let soft speech and fan/typing noise
                // ratchet the floor upward until normal speech stayed below the trigger -> the mic went "deaf".
                // Now: adapt only on near-floor frames, small upper cap, so quiet speakers are always heard.
                if (rms <= hwAmbientFloor * 1.3 + 0.002) {
                  hwAmbientFloor = Math.max(0.0085, Math.min(0.028, hwAmbientFloor * 0.97 + rms * 0.03));
                }
                hwPreRollChunks.push(chunk16k);
                hwPreRollSamples += chunk16k.length;
                while (hwPreRollSamples > HW_PRE_ROLL_MAX_SAMPLES && hwPreRollChunks.length > 1) {
                  const dropped = hwPreRollChunks.shift();
                  hwPreRollSamples -= dropped ? dropped.length : 0;
                }
                return;
              }
              hwConsecutiveVoiceBlocks += 1;
              hwPreRollChunks.push(chunk16k);
              hwPreRollSamples += chunk16k.length;
              // High-sensitivity vocal trigger (2048-frame = 42ms blocks -> triggers within ~42-85ms of speaking!)
              if (
                hwConsecutiveVoiceBlocks >= 2 ||
                rms >= startThresh * 1.25 ||
                peak >= Math.max(0.048, hwAmbientFloor * 2.65)
              ) {
                hwVadActive = true;
                hwSpeechStartedAt = Date.now();
                hwLastVoiceEnergyAt = Date.now();
                hwSpeechPeakRms = rms;
                hwSpeechChunks = [...hwPreRollChunks];
                hwSpeechSamples = hwPreRollSamples;
                hwPreRollChunks = [];
                hwPreRollSamples = 0;
                sendVoiceDiag("hw_vad_speech_start", `rms=${rms.toFixed(4)},fl=${hwAmbientFloor.toFixed(4)}`);
                syncFocusActionButton();
                startHardwareUiTicker();
              }
              return;
            }

            // Active speech recording: track relative peak RMS so dropping back to room hum (<34% of vocal peak) immediately starts the 920ms silence timer!
            hwSpeechChunks.push(chunk16k);
            hwSpeechSamples += chunk16k.length;
            if (rms > hwSpeechPeakRms) {
              hwSpeechPeakRms = rms;
            }
            const dynamicContThresh = Math.max(contThresh, Math.min(0.042, hwSpeechPeakRms * 0.34));
            if (rms >= dynamicContThresh || peak >= Math.max(0.045, hwSpeechPeakRms * 0.46)) {
              hwLastVoiceEnergyAt = Date.now();
            }
          };
          sendVoiceDiag("hw_mic_opened", `rate=${ctx.sampleRate}`);
          return true;
        })().finally(() => {
          hwMicOpenPromise = null;
        });
      }

      try {
        const ok = await hwMicOpenPromise;
        if (!ok || !isActive || navigating || state === "paused" || state === "speaking") return;
      } catch (err) {
        if (err?.name === "MicOpenTimeout") {
          sendVoiceDiag("hw_mic_open_timeout");
          releaseHardwareMicNodes();
          if (isActive && !navigating && state !== "paused" && state !== "speaking") {
            if (enterBrowserAsrFallback("mic-open-timeout")) {
              setUserVoiceTranscript("Micro phần cứng đang phản hồi chậm — chuyển sang chế độ nghe của trình duyệt…", "live");
              startListening();
            } else {
              setState("listening", "TRỢ LÝ ĐẶT PHÒNG · ĐANG THỬ MỞ LẠI MICRO…");
              window.clearTimeout(restartTimer);
              restartTimer = window.setTimeout(() => {
                restartTimer = 0;
                if (isActive && !navigating && state !== "paused" && state !== "speaking") void startHardwareListening({});
              }, 2500);
            }
          }
          return;
        }
        const code = err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError" ? "not-allowed" : "audio-capture";
        handleFatalMicError(code);
        return;
      }
    } else if (audioContext?.state === "suspended") {
      await audioContext.resume().catch(() => {});
    }

    if (!isActive || navigating || state === "paused" || state === "speaking") return;
    if (audioContext && audioContext.state !== "running") {
      sendVoiceDiag("hw_ctx_suspended", audioContext.state);
      setState("paused", "BẤM “BẤM ĐỂ NÓI” ĐỂ MỞ MICRO");
      setUserVoiceTranscript("Bấm “Bấm để nói” (hoặc phím Space) để bật Micro nói tiếp", "paused");
      return;
    }
    setState("listening", "● ĐANG NGHE BẠN");
    setUserVoiceTranscript("", "waiting");
    attachAudioMeter();
    startHardwareUiTicker();
    ensureHwMicWatchdog();
  }

  function attachAudioMeter() {
    if (meterFrame) return;
    const tick = (ts) => {
      if (!isActive || (state !== "listening" && state !== "speaking")) {
        meterFrame = 0;
        hud.style.setProperty("--bento-voice-level", "0");
        return;
      }
      if (state === "listening" && micAnalyser && micDataArray) {
        try {
          micAnalyser.getFloatTimeDomainData(micDataArray);
          let sumSq = 0;
          for (let i = 0; i < micDataArray.length; i += 1) {
            sumSq += micDataArray[i] * micDataArray[i];
          }
          const rms = Math.sqrt(sumSq / micDataArray.length);
          const realLevel = Math.min(1, Math.max(0.06, rms * 9.2));
          hud.style.setProperty("--bento-voice-level", realLevel.toFixed(2));
          meterFrame = window.requestAnimationFrame(tick);
          return;
        } catch {}
      }
      const activeSpeech = liveSoundDetected || pendingSpeechChunks.length > 0 || Boolean(currentLiveChunk) || state === "speaking";
      const uiLevel = activeSpeech
        ? 0.42 + 0.36 * Math.abs(Math.sin(ts / 135))
        : 0.12 + 0.08 * Math.abs(Math.sin(ts / 310));
      hud.style.setProperty("--bento-voice-level", uiLevel.toFixed(2));
      meterFrame = window.requestAnimationFrame(tick);
    };
    meterFrame = window.requestAnimationFrame(tick);
  }

  function clearPendingSpeechBuffer() {
    window.clearTimeout(utteranceSettleTimer);
    utteranceSettleTimer = 0;
    window.clearTimeout(flushFallbackTimer);
    flushFallbackTimer = 0;
    isFlushingFinalTurn = false;
    hasUnfinalizedInterimSpeech = false;
    stopSilenceCountdownTicker();
    pendingSpeechChunks = [];
    currentLiveChunk = "";
    lastSpeechEventAt = 0;
    resetHardwareVadBuffer();
    syncFocusActionButton();
  }

  function stopRecognition(opts = {}) {
    window.clearTimeout(restartTimer);
    restartTimer = 0;
    window.clearTimeout(maxListenTimer);
    maxListenTimer = 0;
    window.clearTimeout(startAckTimer);
    startAckTimer = 0;
    liveSoundDetected = false;
    if (!opts.preservePending) {
      clearPendingSpeechBuffer();
    }
    if (recognition) {
      try {
        recognition.onend = null;
        recognition.onerror = null;
        recognition.onresult = null;
        recognition.onspeechstart = null;
        recognition.abort();
      } catch {}
      recognition = null;
    }
  }

  function cancelAllSpeech(opts = {}) {
    speakSeq += 1;
    activeUtterance = null;
    if (!opts.keepBargeRecognizer) {
      stopBargeInWatcher();
    }
    window.clearInterval(speakPollTimer);
    window.clearTimeout(speakHardCapTimer);
    window.clearTimeout(bargeInListenTimer);
    window.clearTimeout(breathPauseTimer);
    speakPollTimer = 0;
    speakHardCapTimer = 0;
    bargeInListenTimer = 0;
    breathPauseTimer = 0;
    sustainedVoiceFrames = 0;
    if (neuralAudioEl) {
      const prevEl = neuralAudioEl;
      neuralAudioEl = null;
      try {
        prevEl.onended = null;
        prevEl.onerror = null;
        prevEl.onloadedmetadata = null;
        prevEl.pause();
      } catch {}
    }
    try {
      window.speechSynthesis?.cancel();
    } catch {}
    lastSpeakEndedAt = Date.now();
  }

  function pauseVoiceListening(customStatusLabel = "") {
    if (!isActive || navigating) return;
    sendVoiceDiag("pause_listening");
    cancelHardwareSttInFlight();
    userFocusedMicManually = false;
    clearListenWatchdog();
    cancelAllSpeech();
    stopBargeInWatcher();
    stopRecognition();
    stopAudioMeter(true);
    setState("paused", customStatusLabel || "ĐANG TẠM DỪNG MICRO");
    setUserVoiceTranscript("", "paused");
  }

  function resumeFocusedListening() {
    if (!isActive || navigating) return;
    sendVoiceDiag("resume_focused_listening");
    cancelHardwareSttInFlight();
    pageHasUserGesture = true;
    micBlockedUntilGesture = false;
    transientMicErrorRetries = 0;
    userFocusedMicManually = true;
    const hadPlayingAudio = Boolean(neuralAudioEl || (window.speechSynthesis && window.speechSynthesis.speaking));
    cancelAllSpeech();
    stopBargeInWatcher();
    // Clear speaker timestamp so 0% of user's immediate speech is treated as speaker echo!
    lastSpeakEndedAt = 0;
    idleNoSpeechCount = 0;
    idleCheckInDoneForTurn = false;
    setState("listening", "● ĐANG NGHE BẠN");
    setUserVoiceTranscript("Đang nghe giọng của bạn — mời bạn nói…", "waiting");
    window.clearTimeout(restartTimer);
    if (hadPlayingAudio && !isTestSpeechMockActive() && !useHardwareNeuralStt()) {
      restartTimer = window.setTimeout(() => {
        restartTimer = 0;
        if (isActive && state === "listening" && !navigating) {
          startListening({ fromUserGesture: true });
        }
      }, 280);
    } else {
      startListening({ fromUserGesture: true });
    }
  }

  function interruptSpeakingAndListen() {
    if (!isActive || navigating) return;
    sendVoiceDiag("interrupt_speaking_and_listen");
    cancelHardwareSttInFlight();
    pageHasUserGesture = true;
    micBlockedUntilGesture = false;
    transientMicErrorRetries = 0;
    userFocusedMicManually = true;
    const hadPlayingAudio = Boolean(neuralAudioEl || (window.speechSynthesis && window.speechSynthesis.speaking));
    cancelAllSpeech();
    stopBargeInWatcher();
    // Transition state out of "speaking" BEFORE startListening()!
    lastSpeakEndedAt = 0;
    idleNoSpeechCount = 0;
    idleCheckInDoneForTurn = false;
    setState("listening", "● ĐANG NGHE BẠN");
    setUserVoiceTranscript("Đang nghe giọng của bạn — mời bạn nói…", "waiting");
    window.clearTimeout(restartTimer);
    if (hadPlayingAudio && !isTestSpeechMockActive() && !useHardwareNeuralStt()) {
      // Let macOS CoreAudio finish closing speaker output (280ms) for browser SpeechRecognition; hardware getUserMedia opens in 0ms with zero first-word clipping!
      restartTimer = window.setTimeout(() => {
        restartTimer = 0;
        if (isActive && state === "listening" && !navigating) {
          startListening({ fromUserGesture: true });
        }
      }, 280);
    } else {
      startListening({ fromUserGesture: true });
    }
  }

  function handlePrimaryVoiceFocusAction(source = "pauseBtn") {
    if (!isActive) {
      unlockNeuralAudioOnGesture();
      activateAssistant(false);
      return;
    }
    if (isMinimized) {
      setMinimized(false);
    }
    if (state === "speaking" || state === "thinking") {
      interruptSpeakingAndListen();
      return;
    }
    if (state === "listening") {
      if (source === "sendBtn" || (source === "orb" && hasActiveVoiceDraft())) {
        if (useHardwareNeuralStt() && hwVadActive) {
          void submitHardwareSpeechTurn(true);
        } else {
          finalizeAccumulatedUtterance(true);
        }
        return;
      }
      // Guard: If TTS JUST ended < 1.6s ago and auto-transitioned to listening right as the user clicked "Tạm dừng · Để nói",
      // keep the mic focused for them instead of accidentally turning the mic off!
      if (!userFocusedMicManually && lastAutoListenAt > 0 && Date.now() - lastAutoListenAt < 1600 && !hasActiveVoiceDraft()) {
        userFocusedMicManually = true;
        startListening({ fromUserGesture: true });
        return;
      }
      pauseVoiceListening();
      return;
    }
    resumeFocusedListening();
  }

  function splitSpeechChunks(fullText) {
    const clean = humanizeForVietnameseTts(fullText);
    if (!clean) return [];
    // Split into natural 45-115 char prosodic breath phrases so Neural TTS pauses gently between ideas
    const rawSentences = clean.split(/(?<!\d)(?<=[.!?])\s+(?!\d)/).filter(Boolean);
    const chunks = [];
    for (const rawSent of rawSentences) {
      const sent = rawSent.trim();
      if (!sent) continue;
      if (sent.length <= 125) {
        chunks.push(sent);
      } else {
        // Break extra-long sentences at natural Vietnamese clause connectors so the voice breathes
        const subClauses = sent.split(/(?<=,)\s+(?=(?:và|hoặc|hay|nhưng|đồng thời|ngoài ra|nếu|khi|sau đó)\b)/i);
        let cur = "";
        for (const cl of subClauses) {
          const piece = cl.trim();
          if (!piece) continue;
          if (!cur) cur = piece;
          else if ((cur + " " + piece).length <= 120) cur += " " + piece;
          else {
            chunks.push(cur);
            cur = piece;
          }
        }
        if (cur) chunks.push(cur);
      }
    }
    return chunks;
  }

  const ASSISTANT_SELF_PHRASE_PATTERNS = [
    /\bminh la tro ly\b/,
    /\bda chao ban minh la tro ly\b/,
    /\bhom nay ban muon (?:tim phong|di nghi duong)\b/,
    /\bban muon tim phong (?:nghi duong )?o dau\b/,
    /\bban muon di nghi duong o dau\b/,
    /\bvi la bo voi\b/,
    /\btro ly ben toi\b/,
    /\bchao ban minh la tro ly dat phong\b/,
    /\btro ly dat phong dong hanh\b/,
    /\bchua ro ban muon hoi dieu gi\b/,
    /\bban can tim phong goi y diem den\b/,
    /\bminh doi dia diem nhe\b/,
    /^(?:minh\s+)?doi dia diem nhe$/,
    /\bban muon tim khu khac trong cung thanh pho\b/,
    /\bban co the noi them khong\b/,
    /\bchao mung ban den buoc\b/,
    /\bsau khi doc xong minh se tu mo micro\b/,
    /\bminh da ghi nhan\b.*\bban muon tim phong o\b/,
    /\bminh da cap nhat chuyen di cho\b/
  ];

  function recordSpokenHistory(normStr, rawStr = "") {
    if (!normStr) return;
    lastSpokenNorm = normStr;
    lastSpokenRaw = rawStr || normStr;
    recentSpokenNorms.push({ text: normStr, rawText: rawStr || normStr, at: Date.now(), seq: speakSeq });
    if (recentSpokenNorms.length > 12) {
      recentSpokenNorms = recentSpokenNorms.slice(-12);
    }
  }

  function hasConsecutiveTrigramOverlap(heardWords, spokenStr) {
    if (heardWords.length < 3 || !spokenStr) return false;
    for (let i = 0; i <= heardWords.length - 3; i += 1) {
      const trigram = `${heardWords[i]} ${heardWords[i + 1]} ${heardWords[i + 2]}`;
      if (trigram.length >= 8 && spokenStr.includes(trigram)) return true;
    }
    return false;
  }

  function isLikelySpeakerEcho(normTranscript, whileSpeaking = false) {
    if (!normTranscript) return false;
    const now = Date.now();
    // Never trust a stuck Chromium speechSynthesis.speaking flag once state !== "speaking"
    const synthActive = Boolean(whileSpeaking || state === "speaking");
    const sinceSpeakEnd = now - Math.max(lastSpeakEndedAt, currentSpeakStartedAt);

    // Verbatim assistant self-phrases picked up from laptop speakers must ALWAYS be rejected
    if (ASSISTANT_SELF_PHRASE_PATTERNS.some((re) => re.test(normTranscript))) {
      return true;
    }

    // Because SpeechRecognition now stays strictly OFF during TTS + 1000ms post-speech decay,
    // once TTS is not speaking (!synthActive) and > 450ms have elapsed, never block real user replies
    // that naturally reuse words from the assistant's question (e.g. "Tôi muốn tìm phòng ở Vũng Tàu")!
    if (!synthActive && sinceSpeakEnd > 450) return false;

    const candidates = [];
    if (lastSpokenNorm) candidates.push(lastSpokenNorm);
    for (let i = recentSpokenNorms.length - 1; i >= 0; i -= 1) {
      if (synthActive || now - recentSpokenNorms[i].at <= 5000) {
        candidates.push(recentSpokenNorms[i].text);
      }
    }
    if (!candidates.length) return false;

    const heardWords = normTranscript.split(" ").filter((w) => w.length >= 2);
    for (const spoken of candidates) {
      if (!spoken) continue;
      if (normTranscript.length >= 12 && heardWords.length >= 4 && spoken.includes(normTranscript)) return true;
      const spokenSet = new Set(spoken.split(" ").filter((w) => w.length >= 2));
      if (heardWords.length >= 5 && spokenSet.size > 0) {
        const matched = heardWords.filter((w) => spokenSet.has(w)).length;
        if (matched / heardWords.length >= 0.88) return true;
      }
    }
    return false;
  }

  function scheduleListenAfterSpeech(token) {
    window.clearTimeout(restartTimer);
    try {
      if (window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
        window.speechSynthesis.cancel();
      }
    } catch {}
    lastSpeakEndedAt = Date.now();
    // Fast 240ms post-TTS turn-taking on hardware Neural STT (420ms on browser SpeechRecognition, 25ms in mock tests)
    const delayMs = isTestSpeechMockActive() ? 25 : useHardwareNeuralStt() ? 240 : 420;
    restartTimer = window.setTimeout(() => {
      restartTimer = 0;
      if (token !== speakSeq || !isActive || navigating || state === "paused") return;
      try {
        if (window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
          window.speechSynthesis.cancel();
        }
      } catch {}
      idleNoSpeechCount = 0;
      userFocusedMicManually = false;
      lastAutoListenAt = Date.now();
      startListening();
    }, delayMs);
  }

  const neuralInflightCache = new Map();

  async function fetchNeuralTtsBlobUrl(chunkText) {
    if (neuralBlobUrlCache.has(chunkText)) {
      return neuralBlobUrlCache.get(chunkText);
    }
    if (neuralInflightCache.has(chunkText)) {
      return neuralInflightCache.get(chunkText);
    }
    const job = (async () => {
      let lastErr = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (attempt > 0) {
          await new Promise((r) => window.setTimeout(r, attempt * 220));
        }
        try {
          const res = await fetch(`/api/ai/tts?q=${encodeURIComponent(chunkText)}`, {
            method: "GET",
            credentials: "same-origin"
          });
          if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);
          const blob = await res.blob();
          if (!blob || blob.size < 200) throw new Error("Empty TTS blob");
          const objUrl = URL.createObjectURL(blob);
          if (neuralBlobUrlCache.size >= 110) {
            const firstKey = neuralBlobUrlCache.keys().next().value;
            if (firstKey) {
              const oldUrl = neuralBlobUrlCache.get(firstKey);
              neuralBlobUrlCache.delete(firstKey);
              if (oldUrl) {
                try { URL.revokeObjectURL(oldUrl); } catch {}
              }
            }
          }
          neuralBlobUrlCache.set(chunkText, objUrl);
          return objUrl;
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr || new Error("Neural TTS fetch failed after retries");
    })();

    neuralInflightCache.set(chunkText, job);
    try {
      return await job;
    } finally {
      neuralInflightCache.delete(chunkText);
    }
  }

  let neuralAudioUnlocked = false;
  function unlockNeuralAudioOnGesture() {
    if (neuralAudioUnlocked || isTestSpeechMockActive() || typeof window.Audio !== "function") return;
    neuralAudioUnlocked = true;
    try {
      // Use a dedicated throwaway Audio instance so unlocking NEVER collides with neuralAudioEl playback!
      const unlockEl = new window.Audio(
        "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA"
      );
      unlockEl.volume = 0.001;
      const p = unlockEl.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          try { unlockEl.pause(); } catch {}
        }).catch(() => {});
      }
    } catch {}
  }

  // Record user gesture cleanly WITHOUT spinning up/aborting a dummy SpeechRecognition (which collides with Chrome's single-session SpeechRecognitionDispatcher!)
  function primeSpeechRecognitionOnUserGesture() {
    pageHasUserGesture = true;
    micBlockedUntilGesture = false;
  }

  // Unlock HTML5 Audio on general page clicks, EXCEPT when clicking microphone controls (so dummy audio playback never contends with CoreAudio mic input!)
  ["pointerdown", "keydown", "touchstart"].forEach((evtName) => {
    document.addEventListener(
      evtName,
      (evt) => {
        pageHasUserGesture = true;
        micBlockedUntilGesture = false;
        if (isActive && audioContext && audioContext.state === "suspended") {
          audioContext.resume().then(() => {
            if (isActive && state === "paused" && !navigating) {
              void startHardwareListening({ fromUserGesture: true });
            }
          }).catch(() => {});
        }
        const t = evt?.target;
        if (t && typeof t.closest === "function" && t.closest("#bentoVoicePauseBtn, #bentoVoiceHudOrb, #bentoVoiceSendNowBtn, #bentoVoiceContentArea, #floatingAiVoice")) {
          return;
        }
        unlockNeuralAudioOnGesture();
      },
      { capture: true, passive: true }
    );
  });

  function setVoiceRate(nextRate) {
    voiceRate = Math.max(0.75, Math.min(1.35, Number(nextRate) || 1.03));
    try {
      localStorage.setItem(RATE_KEY, voiceRate.toFixed(2));
    } catch {}
    return voiceRate;
  }

  function replayLastSpeech() {
    if (!lastSpokenPayload.raw) {
      speak("Hiện chưa có câu hướng dẫn trước đó để nhắc lại. Bạn hãy nói nhu cầu tìm phòng hoặc câu hỏi nhé!", { skipHistory: true });
      return true;
    }
    speak(lastSpokenPayload.raw, {
      displayText: lastSpokenPayload.display || lastSpokenPayload.raw,
      skipHistory: true
    });
    return true;
  }

  function speak(text, options = {}) {
    const rawClean = String(text || "").replace(/[*#`_~•]/g, " ").replace(/\s+/g, " ").trim();
    const displayClean = String(options.displayText || rawClean).replace(/\.\s*\./g, ".").replace(/\s+/g, " ").trim();
    if (rawClean && !options.skipHistory && !options.isIdleCheckIn) {
      lastSpokenPayload = { raw: rawClean, display: displayClean || rawClean };
      if (pendingLocalUserTurn) {
        const userQ = pendingLocalUserTurn;
        pendingLocalUserTurn = "";
        const curItems = readVoiceHistory();
        if (loggedUserTurnSeq !== commandTurnSeq) curItems.push({ role: "user", text: userQ });
        curItems.push({ role: "assistant", text: rawClean, spokenSummary: displayClean || rawClean });
        writeVoiceHistory(curItems);
      }
    }

    cancelAllSpeech();
    const token = speakSeq;
    if (!options.isIdleCheckIn) {
      idleCheckInDoneForTurn = false;
    }

    const afterSpeak = () => {
      if (token !== speakSeq) return;
      lastSpeakEndedAt = Date.now();
      if (typeof options.onDone === "function") {
        stopBargeInWatcher();
        options.onDone();
      } else if (isActive && !navigating && options.autoListen !== false) {
        // Always abort barge-in recognizer so buffered loudspeaker audio never carries over into user speech!
        stopBargeInWatcher();
        if (recognition) {
          stopRecognition();
        }
        setState("thinking", "TRỢ LÝ ĐẶT PHÒNG · ĐANG MỞ MICRO…");
        scheduleListenAfterSpeech(token);
      } else {
        stopBargeInWatcher();
      }
    };

    showTranscript(
      displayClean || rawClean,
      options.subText || "Đang phản hồi — Khi muốn nói ngay, bạn bấm “Tạm dừng · Để nói” (hoặc phím Space) để AI dừng đọc và tập trung nghe bạn."
    );
    if (!rawClean || isMuted || (!window.speechSynthesis && !window.Audio)) {
      afterSpeak();
      return;
    }

    stopBargeInWatcher();
    stopRecognition();
    window.bentoAiConcierge?.stopDrawerMic?.();
    if (options.autoListen === false) {
      stopAudioMeter(false);
    } else {
      attachAudioMeter();
    }

    const chunks = splitSpeechChunks(rawClean);
    if (!chunks.length) {
      afterSpeak();
      return;
    }

    const joinedChunksRaw = chunks.join(" ");
    recordSpokenHistory(normalizeVi(joinedChunksRaw), joinedChunksRaw);
    recordSpokenHistory(normalizeVi(chunks[0]), chunks[0]);
    currentSpeakStartedAt = Date.now();
    sustainedVoiceFrames = 0;
    // Half-Duplex Echo-Free Architecture: Keep SpeechRecognition 100% OFF while TTS loudspeaker plays!
    // Zero speaker audio ever enters STT ("0% tự đọc tự trả lời"). User presses "Tạm dừng · Để nói" (or Space) anytime to interrupt,
    // or speaks naturally as soon as TTS finishes and opens the microphone cleanly.
    setState("speaking", "TRỢ LÝ ĐẶT PHÒNG · ĐANG PHẢN HỒI (BẤM TẠM DỪNG ĐỂ NÓI)");

    let settled = false;
    const finishAll = (forceCancel = false) => {
      if (settled || token !== speakSeq) return;
      settled = true;
      activeUtterance = null;
      window.clearInterval(speakPollTimer);
      window.clearTimeout(speakHardCapTimer);
      window.clearTimeout(breathPauseTimer);
      speakPollTimer = 0;
      speakHardCapTimer = 0;
      breathPauseTimer = 0;
      if (forceCancel) {
        if (neuralAudioEl) {
          const prevEl = neuralAudioEl;
          neuralAudioEl = null;
          try {
            prevEl.onended = null;
            prevEl.onerror = null;
            prevEl.onloadedmetadata = null;
            prevEl.pause();
          } catch {}
        }
        try { window.speechSynthesis?.cancel(); } catch {}
      }
      afterSpeak();
    };

    const maxDurationMs = Math.min(34000, Math.max(9000, rawClean.length * 120));
    speakHardCapTimer = window.setTimeout(() => finishAll(true), maxDurationMs);

    const runBrowserSpeechFallback = (startIndex = 0) => {
      if (!window.speechSynthesis) {
        finishAll(false);
        return;
      }
      try { window.speechSynthesis.resume?.(); } catch {}
      const viVoice = refreshVietnameseVoice();
      let chunkIdx = startIndex;

      const speakNextBrowserChunk = () => {
        if (settled || token !== speakSeq) return;
        if (chunkIdx >= chunks.length) {
          finishAll(false);
          return;
        }
        const chunkText = chunks[chunkIdx++];
        recordSpokenHistory(normalizeVi(chunkText), chunkText);
        const utterance = new SpeechSynthesisUtterance(chunkText);
        activeUtterance = utterance;
        utterance.lang = "vi-VN";
        utterance.rate = voiceRate;
        utterance.pitch = 1.02;
        if (viVoice) utterance.voice = viVoice;
        utterance.onend = () => {
          if (token !== speakSeq || settled) return;
          if (chunkIdx < chunks.length && !isTestSpeechMockActive()) {
            breathPauseTimer = window.setTimeout(speakNextBrowserChunk, 180);
          } else {
            speakNextBrowserChunk();
          }
        };
        utterance.onerror = () => finishAll(true);
        try {
          window.speechSynthesis.speak(utterance);
        } catch {
          finishAll(true);
        }
      };

      let silentTicks = 0;
      const startedAt = Date.now();
      speakPollTimer = window.setInterval(() => {
        if (token !== speakSeq || settled) {
          window.clearInterval(speakPollTimer);
          return;
        }
        if (Date.now() - startedAt < 650) return;
        const busy = Boolean(window.speechSynthesis.speaking || window.speechSynthesis.pending);
        if (!busy) {
          silentTicks += 1;
          if (chunkIdx >= chunks.length && silentTicks >= 2) {
            finishAll(false);
          } else if (chunkIdx < chunks.length && silentTicks >= 3) {
            silentTicks = 0;
            speakNextBrowserChunk();
          }
        } else {
          silentTicks = 0;
        }
      }, 220);

      speakNextBrowserChunk();
    };

    // Always use the expressive Neural Vietnamese MP3 pipeline on real browsers (never fall back to robotic browser speechSynthesis!)
    if (!isTestSpeechMockActive() && typeof window.Audio === "function") {
      const prefetchPromises = chunks.map((c, idx) => (idx <= 1 ? fetchNeuralTtsBlobUrl(c).catch(() => null) : null));
      let neuralIdx = 0;

      const advanceAfterChunk = (chunkText) => {
        if (settled || token !== speakSeq) return;
        if (neuralIdx >= chunks.length) {
          finishAll(false);
        } else {
          const naturalBreathMs = /[?!]$/.test(chunkText) ? 140 : 110;
          breathPauseTimer = window.setTimeout(() => {
            void playNextNeuralChunk();
          }, naturalBreathMs);
        }
      };

      const playBlobWithRetry = async (blobUrl, chunkText, attempt = 0) => {
        if (settled || token !== speakSeq) return;
        if (neuralAudioEl) {
          const oldEl = neuralAudioEl;
          neuralAudioEl = null;
          try {
            oldEl.onended = null;
            oldEl.onerror = null;
            oldEl.pause();
          } catch {}
        }
        const audio = new window.Audio();
        neuralAudioEl = audio;
        audio.preload = "auto";
        const effectiveRate = Math.max(0.88, Math.min(1.35, Number((voiceRate * 1.09).toFixed(2))));
        audio.muted = false;
        audio.volume = 0.68;
        if ("preservesPitch" in audio) audio.preservesPitch = true;
        if ("webkitPreservesPitch" in audio) audio.webkitPreservesPitch = true;
        audio.defaultPlaybackRate = effectiveRate;
        audio.onloadedmetadata = () => {
          if (neuralAudioEl !== audio) return;
          audio.defaultPlaybackRate = effectiveRate;
          audio.playbackRate = effectiveRate;
        };
        audio.onended = () => {
          if (neuralAudioEl !== audio || settled || token !== speakSeq) return;
          neuralAudioEl = null;
          advanceAfterChunk(chunkText);
        };
        audio.onerror = () => {
          if (neuralAudioEl !== audio || settled || token !== speakSeq) return;
          neuralAudioEl = null;
          if (attempt < 1) {
            breathPauseTimer = window.setTimeout(() => {
              void playBlobWithRetry(blobUrl, chunkText, attempt + 1);
            }, 90);
          } else {
            advanceAfterChunk(chunkText);
          }
        };
        audio.src = blobUrl;
        audio.playbackRate = effectiveRate;
        try {
          await audio.play();
          if (neuralAudioEl === audio) {
            audio.playbackRate = effectiveRate;
          }
        } catch (err) {
          if (settled || token !== speakSeq || neuralAudioEl !== audio) return;
          neuralAudioEl = null;
          const errName = String(err?.name || "");
          if (errName === "NotAllowedError") {
            // Autoplay blocked on freshly reloaded tab before any user click:
            // Do NOT call `rec.start()` without a user gesture (which triggers Chrome `not-allowed`!) —
            // enter clean ready-to-speak state so 1 click on "Bấm để nói" (or Space) opens mic synchronously!
            if (!pageHasUserGesture && !isTestSpeechMockActive()) {
              settled = true;
              window.clearInterval(speakPollTimer);
              window.clearTimeout(speakHardCapTimer);
              window.clearTimeout(breathPauseTimer);
              speakPollTimer = 0;
              speakHardCapTimer = 0;
              breathPauseTimer = 0;
              setState("paused", "TRỢ LÝ ĐẶT PHÒNG · BẤM “BẤM ĐỂ NÓI” ĐỂ BẮT ĐẦU");
              showTranscript(
                displayClean || rawClean,
                "Hãy bấm nút “Bấm để nói” (hoặc nhấn phím Space) để mở Micro và bắt đầu nói yêu cầu của bạn."
              );
              return;
            }
            finishAll(false);
            return;
          }
          if (attempt < 1) {
            breathPauseTimer = window.setTimeout(() => {
              void playBlobWithRetry(blobUrl, chunkText, attempt + 1);
            }, 90);
          } else {
            advanceAfterChunk(chunkText);
          }
        }
      };

      const playNextNeuralChunk = async () => {
        if (settled || token !== speakSeq) return;
        if (neuralIdx >= chunks.length) {
          finishAll(false);
          return;
        }
        const myIdx = neuralIdx++;
        const chunkText = chunks[myIdx];
        recordSpokenHistory(normalizeVi(chunkText), chunkText);
        // Prefetch the next breath group in parallel while current sentence plays
        if (myIdx + 1 < chunks.length && !prefetchPromises[myIdx + 1]) {
          prefetchPromises[myIdx + 1] = fetchNeuralTtsBlobUrl(chunks[myIdx + 1]).catch(() => null);
        }
        const blobUrl = await (prefetchPromises[myIdx] || fetchNeuralTtsBlobUrl(chunkText).catch(() => null));
        if (settled || token !== speakSeq) return;
        if (!blobUrl) {
          // Skip failed chunk cleanly onto next Neural chunk or open mic — never drop to robotic speechSynthesis!
          advanceAfterChunk(chunkText);
          return;
        }
        await playBlobWithRetry(blobUrl, chunkText, 0);
      };

      void playNextNeuralChunk();
      return;
    }

    runBrowserSpeechFallback(0);
  }

  function navigateWithVoice(href, announcement) {
    if (!href) return;
    navigating = true;
    sessionStorage.setItem(ACTIVE_KEY, "1");
    sessionStorage.removeItem("abc_ai_widget_open_v1");
    sessionStorage.removeItem("abc_ai_widget_open_guest_v1");
    window.bentoAiConcierge?.close?.();
    stopRecognition();
    stopAudioMeter(true);
    let didGo = false;
    const go = () => {
      if (didGo) return;
      didGo = true;
      window.location.href = href;
    };
    if (announcement) {
      showTranscript(announcement, "Đang chuyển sang bước đặt phòng ngay…");
      speak(announcement, { autoListen: false, onDone: go });
      window.setTimeout(go, 1150);
    } else {
      go();
    }
  }

  function submitFormWithVoice(form, submitBtn, announcement, speakOpts = {}) {
    const targetBtn = submitBtn || form?.querySelector('button[type="submit"]');
    if (!form && !targetBtn) return;
    flashElement(targetBtn || form);
    navigating = true;
    sessionStorage.setItem(ACTIVE_KEY, "1");
    stopRecognition();
    stopAudioMeter(true);
    let didSubmit = false;
    const doSubmit = () => {
      if (didSubmit) return;
      didSubmit = true;
      if (targetBtn) targetBtn.click();
      else if (form) form.requestSubmit();
    };
    if (announcement) {
      showTranscript(speakOpts.displayText || announcement, "Đang chuyển sang bước kế tiếp ngay…");
      speak(announcement, { ...speakOpts, autoListen: false, onDone: doSubmit });
      window.setTimeout(doSubmit, 1150);
    } else {
      doSubmit();
    }
  }

  // ── Service Catalog Discovery & Quantity Voice Matching (form.ejs + multi.ejs) ─
  function getDomServicesList() {
    const rows = Array.from(document.querySelectorAll("[data-service-row]"));
    return rows.map((row, idx) => {
      const id = Number(row.dataset.serviceId || 0);
      const name = String(
        row.dataset.serviceName ||
        row.querySelector(".book-service-name strong, .service-name strong")?.textContent ||
        ""
      ).trim();
      const price = Number(row.dataset.servicePrice || 0);
      const priceText = row.querySelector(".book-service-name span, .service-name span")?.textContent?.trim() || `${price.toLocaleString("vi-VN")} đ`;
      const qtyInput = row.querySelector("[data-service-qty], .js-service-qty");
      const roomSelect = row.querySelector(".js-service-room");
      return { index: idx + 1, id, name, normName: normalizeVi(name), price, priceText, row, qtyInput, roomSelect };
    });
  }

  async function handleAskAvailableServices() {
    const domServices = getDomServicesList();
    if (domServices.length > 0) {
      const detailsBox = domServices[0].row.closest("details");
      if (detailsBox) {
        detailsBox.open = true;
        flashElement(detailsBox);
      }
      expectedSlot = "service";
      const topItems = domServices.slice(0, 6);
      const shortNames = topItems.slice(0, 4).map((s) => s.name).join(", ");
      speak(
        `Hiện có ${shortNames}. Bạn muốn thêm dịch vụ nào?`,
        {
          displayText: `Dịch vụ hiện có: ${topItems.map((s) => `${s.index}) ${s.name} (${s.priceText})`).join(" · ")}. Nói tên dịch vụ kèm số suất để mình tự điền!`
        }
      );
      return true;
    }

    let payload = getLatestVoicePayload();
    let suggestions = payload?.recommendations?.booking_decision?.serviceSuggestions || [];
    if (!suggestions.length) {
      payload = await askVoiceConcierge("Khách sạn có những dịch vụ bổ sung nào?", { internal: true });
      suggestions = payload?.recommendations?.booking_decision?.serviceSuggestions || [];
    }
    expectedSlot = "service";
    if (suggestions.length > 0) {
      const shortNames = suggestions.slice(0, 4).map((s) => s.name).join(", ");
      speak(
        `Hiện có ${shortNames}. Bạn muốn thêm dịch vụ nào?`,
        {
          displayText: `Dịch vụ gợi ý: ${suggestions.slice(0, 5).map((s) => `${s.name} (${s.priceFormatted || formatSpokenVnd(s.price)})`).join(" · ")}.`
        }
      );
      return true;
    }

    speak("Có ăn sáng buffet, xe sân bay, BBQ và spa. Bạn muốn chọn dịch vụ nào?");
    return true;
  }

  function applyServiceRowQuantity(target, qty) {
    if (!target?.qtyInput) return;
    const detailsBox = target.row.closest("details");
    if (detailsBox) detailsBox.open = true;
    if (qty > 0 && target.roomSelect && !target.roomSelect.value && target.roomSelect.options.length > 1) {
      target.roomSelect.value = target.roomSelect.options[1].value;
      target.roomSelect.dispatchEvent(new Event("change", { bubbles: true }));
    }
    setInputValue(target.qtyInput, String(qty));
  }

  function extractSpokenGuestAdjustment(expandedText, currentGuests = 0) {
    const numTok = String.raw`(\d{1,2}|mot|hai|ba|bon|nam|lam|sau|bay|tam|chin|muoi)`;
    const famComboM = expandedText.match(
      new RegExp(String.raw`\b(?:${numTok}\s*nguoi\s+lon|(?:(?:2|hai)\s+)?vo\s+chong(?:\s+minh)?)\s*(?:va|voi|cung|kem|,|\+)?\s*${numTok}\s*(?:tre\s+em|tre\s+nho|em\s+be|be|con)\b`)
    );
    if (famComboM) {
      const adults = famComboM[1] ? parseSpokenWordOrInt(famComboM[1]) : 2;
      const kids = parseSpokenWordOrInt(famComboM[2]);
      if (adults + kids > 0) return adults + kids;
    }

    const addDeltaM = expandedText.match(new RegExp(String.raw`\b(?:them|tang\s+them)\s+${numTok}\s*(?:nguoi|khach)\b`));
    if (addDeltaM) {
      const d = parseSpokenWordOrInt(addDeltaM[1]);
      if (d > 0) return Math.max(1, (Number(currentGuests) || 1) + d);
    }

    const subDeltaM = expandedText.match(new RegExp(String.raw`\b(?:bot|giam\s+bot)\s+${numTok}\s*(?:nguoi|khach)\b`));
    if (subDeltaM) {
      const d = parseSpokenWordOrInt(subDeltaM[1]);
      if (d > 0) return Math.max(1, (Number(currentGuests) || 2) - d);
    }

    // Noun-first: "chỉnh lại số người ở lên ba", "chỉnh lại số người ở thành 3", "số khách xuống hai", "số người là 4"
    const nounFirstM = expandedText.match(
      new RegExp(
        String.raw`\b(?:so\s*(?:luong\s*)?(?:nguoi|khach)(?:\s*(?:o|di|luu\s*tru))?|luong\s*khach)\s*(?:cho\s*minh|giup\s*minh|cho\s*toi|giup\s*toi)?\s*(?:chinh(?:\s*lai)?|sua(?:\s*lai)?|doi(?:\s*lai)?|tang|nang|giam|ha|cap\s*nhat)?\s*(?:len|xuong|thanh|sang|con|la)?\s*${numTok}(?!\s*(?:trieu|tr\b|cu\b|k\b|nghin|ngan|dem|ngay|phong|sao|thang|%))\b`
      )
    );
    if (nounFirstM) {
      const parsed = parseSpokenWordOrInt(nounFirstM[1]);
      if (parsed > 0) return Math.max(1, parsed);
    }

    // Verb-first with trailing unit: "chỉnh lên ba người", "đổi thành 4 khách", "ở ba người"
    const verbFirstM = expandedText.match(
      new RegExp(
        String.raw`\b(?:chinh(?:\s*lai)?|sua(?:\s*lai)?|doi(?:\s*lai)?|cap\s*nhat|tang|nang|giam|ha|di|o|cho)\s*(?:cho\s*minh|giup\s*minh|cho\s*toi|giup\s*toi)?\s*(?:len|xuong|thanh|sang|con|la)?\s*${numTok}\s*(?:nguoi(?:\s*o)?|khach|pax)\b`
      )
    );
    if (verbFirstM) {
      const parsed = parseSpokenWordOrInt(verbFirstM[1]);
      if (parsed > 0) return Math.max(1, parsed);
    }

    return 0;
  }

  function tryMatchAndApplyDomServices(rawText, normText, silentMode = false) {
    const domServices = getDomServicesList();
    if (!domServices.length) return silentMode ? [] : false;

    const expanded = replaceSpokenNumbersInText(normText);
    if (
      String(rawText || "").trim().endsWith("?") ||
      /\b(co nhung dich vu|co dich vu gi|co dich vu nao|dich vu bo sung nao|nhung dich vu nao|danh sach dich vu)\b/.test(expanded)
    ) {
      return silentMode ? [] : false;
    }
    const isExplicitRemoveAll = /\b((?<!di\s)bo(?!\s+sung\b)|xoa|huy|khong\s*(?:lay|dung|can|them))\s+(?:het|tat\s+ca|toan\s+bo)\s+(?:cac\s+|phan\s+)?(?:dich\s+vu|dv)\b/.test(expanded);
    const isGenericRemoveService =
      isExplicitRemoveAll ||
      /\b((?<!di\s)bo(?!\s+sung\b)|xoa|huy|tat|khong\s*(?:lay|dung|can|them|dat|muon)|khoi\s*(?:lay|dung|can|them))\s+(?:cac\s+|phan\s+|muc\s+)?(?:dich\s+vu|dv)(?:\s+(?:bo\s+sung|di\s+kem|them|ra|di|nay|do|nua))?\b/.test(expanded) ||
      /\b(?:dich\s+vu|dv)(?:\s+(?:bo\s+sung|di\s+kem|them))?\s+(?:(?<!di\s)bo(?!\s+sung\b)|xoa|huy)(?:\s+(?:ra|di|het))?\b/.test(expanded);
    if (isExplicitRemoveAll) {
      domServices.forEach((s) => {
        if (s.qtyInput && Number(s.qtyInput.value) > 0) applyServiceRowQuantity(s, 0);
      });
      if (silentMode) return ["bỏ toàn bộ dịch vụ bổ sung"];
      const totalTxt = getLiveEstimateTotalText();
      speak(`Đã bỏ dịch vụ bổ sung${totalTxt ? `, tổng ${totalTxt}` : ""}.`, {
        displayText: `✓ Đã bỏ toàn bộ dịch vụ bổ sung${totalTxt ? ` · Tổng tạm tính: ${totalTxt}` : ""}.`
      });
      return true;
    }

    const applied = [];
    const touchedIds = new Set();

    const isClauseNegated = (idx) => {
      const before = expanded.slice(Math.max(0, idx - 26), idx);
      return /\b(bo|xoa|khong lay|khong can|huy)\s*(?:dich vu\s*)?$/.test(before);
    };
    const globalRemoveOnly = /\b^(bo|xoa|khong lay|khong can|huy)\b/.test(expanded) && !/\b(them|lay|chon|dat)\b/.test(expanded);

    const ordinalMatches = [
      ...expanded.matchAll(
        /\b(?:(?:dich vu|muc|chon|lay|them|bo|xoa)\s+)?(?:so|thu)\s*(\d{1,2})(?:\s+(?:voi\s+|so luong\s+|len\s+|thanh\s+|x\s*)?(\d{1,2}|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin)\s*(?:suat|xuat|phan|chiec|lan|cai|nguoi|goi|chuyen)?)?\b/g
      )
    ].filter((m) => /\b(dich vu|muc|suat|xuat|phan|goi|chuyen)\b/.test(m[0]) || expectedSlot === "service");
    for (const m of ordinalMatches) {
      const idx = Number(m[1]);
      const target = domServices.find((s) => s.index === idx);
      if (target && target.qtyInput && !touchedIds.has(target.id || target.index)) {
        const removeThis = globalRemoveOnly || isClauseNegated(m.index || 0);
        const qtyRaw = m[2] ? parseSpokenWordOrInt(m[2]) : 1;
        const finalQty = removeThis ? 0 : Math.max(1, Math.min(20, qtyRaw || 1));
        applyServiceRowQuantity(target, finalQty);
        touchedIds.add(target.id || target.index);
        applied.push(removeThis ? `bỏ ${target.name}` : `${finalQty} suất ${target.name}`);
      }
    }

    const conceptSynonyms = [
      { test: /\b(bua sang noi|an sang noi|an sang ho boi|floating breakfast)\b/, match: /bua sang noi/ },
      { test: /\b(an sang|bua sang|buffet)\b/, match: /buffet|an sang|bua sang/ },
      { test: /\b(hai san|bbq|tiec nuong|nuong)\b/, match: /hai san|bbq|nuong/ },
      { test: /\b(tai phong|phuc vu an uong|do an|room service)\b/, match: /tai phong|an uong|thuc an/ },
      { test: /\b(thuc an nhanh|do an nhanh|an vat|mi ly|fast food)\b/, match: /thuc an nhanh/ },
      { test: /\b(xe dap)\b/, match: /xe dap/ },
      { test: /\b(xe may|tay ga)\b/, match: /xe may/ },
      { test: /\b(giuong phu|extra bed|them giuong)\b/, match: /giuong phu|extra/ },
      { test: /\b(nhan phong som|tra phong muon|check in som|check out muon)\b/, match: /nhan phong som|tra phong muon/ },
      { test: /\b(dua don|san bay|airport|xe don)\b/, match: /dua don|san bay/ },
      { test: /\b(giat|giac|ui do|ui quan ao|giat ui|giac ui|giat la|giac la|laundry)\b/, match: /giat/ },
      { test: /\b(don phong|ve sinh phong|don dep|housekeeping)\b/, match: /don phong/ },
      { test: /\b(khan tam|bo sung khan|them khan)\b/, match: /khan/ },
      { test: /\b(nuoc uong|nuoc suoi|nuoc dong chai|chai nuoc)\b/, match: /nuoc uong/ },
      { test: /\b(hanh ly|gui do|giu do|ky gui)\b/, match: /hanh ly/ },
      { test: /\b(thay chan|chan ga|thay drap)\b/, match: /chan/ },
      { test: /\b(massage|mat xa|mat sa|maxa|massa|xoa bop)\b/, match: /massage/ },
      { test: /\b(spa|xong hoi)\b/, match: /spa/ },
      { test: /\b(tra chieu|afternoon tea)\b/, match: /tra chieu/ },
      { test: /\b(trang tri|honeymoon|trang mat|hoa tuoi|sinh nhat)\b/, match: /trang tri/ }
    ];

    const extractQtyAroundPhrase = (phraseIdx, phraseLen, removeThis) => {
      if (removeThis) return 0;
      const before = expanded.slice(Math.max(0, phraseIdx - 24), phraseIdx);
      const after = expanded.slice(phraseIdx + phraseLen, phraseIdx + phraseLen + 26);
      const afterM = after.match(/^\s*(?:x\s*|so luong\s*|voi\s*|len\s*|thanh\s*)?(\d{1,2}|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin)\s*(?:suat|xuat|phan|chiec|lan|cai|nguoi|goi|bo|chai|ly|chuyen)?\b/);
      if (afterM) return Math.max(1, Math.min(20, parseSpokenWordOrInt(afterM[1]) || 1));
      const beforeM = before.match(/(\d{1,2}|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin)\s*(?:suat|xuat|phan|chiec|lan|cai|nguoi|goi|bo|chai|ly|chuyen)?\s*(?:dich vu\s*)?$/);
      if (beforeM) return Math.max(1, Math.min(20, parseSpokenWordOrInt(beforeM[1]) || 1));
      return 1;
    };

    const acceptedExactNorms = [];
    for (const svc of [...domServices].sort((a, b) => b.normName.length - a.normName.length)) {
      if (svc.normName.length < 4 || touchedIds.has(svc.id || svc.index)) continue;
      if (acceptedExactNorms.some((prev) => prev.includes(svc.normName))) continue;
      const pos = expanded.indexOf(svc.normName);
      if (pos >= 0 && svc.qtyInput) {
        acceptedExactNorms.push(svc.normName);
        const removeThis = globalRemoveOnly || isClauseNegated(pos);
        const qty = extractQtyAroundPhrase(pos, svc.normName.length, removeThis);
        applyServiceRowQuantity(svc, qty);
        touchedIds.add(svc.id || svc.index);
        applied.push(removeThis ? `bỏ ${svc.name}` : `${qty} suất ${svc.name}`);
      }
    }

    for (const syn of conceptSynonyms) {
      const m = expanded.match(syn.test);
      if (!m) continue;
      const alreadyMatchedConcept = domServices.some((s) => syn.match.test(s.normName) && touchedIds.has(s.id || s.index));
      if (alreadyMatchedConcept) continue;
      const target = domServices.find((s) => syn.match.test(s.normName) && !touchedIds.has(s.id || s.index));
      if (target && target.qtyInput) {
        const pos = m.index || 0;
        const removeThis = globalRemoveOnly || isClauseNegated(pos);
        const qty = extractQtyAroundPhrase(pos, m[0].length, removeThis);
        applyServiceRowQuantity(target, qty);
        touchedIds.add(target.id || target.index);
        applied.push(removeThis ? `bỏ ${target.name}` : `${qty} suất ${target.name}`);
      }
    }

    if (applied.length === 0 && isGenericRemoveService) {
      domServices.forEach((s) => {
        if (s.qtyInput && Number(s.qtyInput.value) > 0) applyServiceRowQuantity(s, 0);
      });
      if (silentMode) return ["bỏ dịch vụ bổ sung"];
      window.setTimeout(() => {
        const totalTxt = getLiveEstimateTotalText();
        speak(
          `Đã bỏ dịch vụ bổ sung${totalTxt ? `, tổng ${totalTxt}` : ""}.`,
          { displayText: `✓ Đã bỏ dịch vụ bổ sung${totalTxt ? ` · Tổng tạm tính: ${totalTxt}` : ""}.` }
        );
      }, 60);
      return true;
    }

    if (silentMode) return applied;

    if (applied.length > 0) {
      expectedSlot = null;
      window.setTimeout(() => {
        const totalTxt = getLiveEstimateTotalText();
        const missing = getActiveFormMissingFields();
        const nextHint = missing.length
          ? `Mời đọc tiếp ${missing[0].shortLabel}.`
          : "Nói Tiếp tục nhé.";
        speak(
          `Đã chọn ${applied.join(", ")}. ${nextHint}`,
          {
            displayText: `✓ Đã chọn: ${applied.join(", ")}${totalTxt ? ` · Tổng tạm tính: ${totalTxt}` : ""}.`
          }
        );
      }, 80);
      return true;
    }

    return false;
  }

  // ── Mid-Payment / Mid-Review Edit Jump Helper (Single & Multi Room!) ────────
  function jumpBackToEditField(fieldKey, fieldLabel, rawText, normText) {
    window.bentoGuestContact?.capture?.(rawText);

    if (fieldKey === "sdt") {
      const digits = parseSpokenDigits(rawText);
      const phoneCandidate = digits.match(/0\d{9}/)?.[0] || "";
      if (phoneCandidate) window.bentoGuestContact?.save?.({ sdt: phoneCandidate });
    } else if (fieldKey === "cccd") {
      const digits = parseSpokenDigits(rawText);
      const cccdCandidate = digits.match(/\d{12}|\d{9}/)?.[0] || "";
      if (cccdCandidate) window.bentoGuestContact?.save?.({ cccd: cccdCandidate });
    } else if (fieldKey === "email") {
      const em = parseSpokenEmail(rawText);
      if (em) window.bentoGuestContact?.save?.({ email: em });
    } else if (fieldKey === "ten_khach") {
      const inlineNameM = rawText.match(/(?:thành|sang|là)\s+([A-Za-zÀ-ỹ]+(?:\s+[A-Za-zÀ-ỹ]+){1,4})\s*[.!?]*$/iu);
      if (inlineNameM?.[1] && !/\b(lại|mới|khác)\b/iu.test(inlineNameM[1])) {
        window.bentoGuestContact?.save?.({ ten_khach: toTitleCaseVi(inlineNameM[1]) });
      }
    }

    const editLinkEl =
      document.querySelector('[data-step-back="3"]') ||
      document.querySelector('.pay-actions a[href^="/booking/rooms/"]:not([href*="/detail"])') ||
      document.querySelector('.pay-actions a[href^="/booking/multi"]') ||
      document.querySelector('.review-actions a[href^="/booking/rooms/"]:not([href*="/detail"])');

    const baseHref = editLinkEl?.getAttribute("href") || "/booking/multi";
    const url = new URL(baseHref, window.location.origin);

    const savedContact = window.bentoGuestContact?.read?.() || {};
    ["ten_khach", "sdt", "cccd", "email"].forEach((k) => {
      if (savedContact[k]) url.searchParams.set(k, savedContact[k]);
    });

    if (fieldKey === "ngay_nhan") {
      const curIn = url.searchParams.get("ngay_nhan") || "";
      const parsedDates = parseNaturalStayDates(rawText, normText, curIn);
      if (parsedDates) {
        url.searchParams.set("ngay_nhan", parsedDates.checkin);
        url.searchParams.set("ngay_tra", parsedDates.checkout);
      }
    } else if (fieldKey === "so_nguoi") {
      const curG = Number(url.searchParams.get("so_nguoi") || url.searchParams.get("so_khach") || 2);
      const nextG = extractSpokenGuestAdjustment(replaceSpokenNumbersInText(normText), curG);
      if (nextG > 0) {
        url.searchParams.set("so_nguoi", String(nextG));
        url.searchParams.set("so_khach", String(nextG));
      }
    } else if (fieldKey === "service" && /\b(bo|xoa|huy|khong\s*(?:lay|dung|can|them))\b/.test(normText)) {
      url.searchParams.delete("dich_vu");
      url.searchParams.delete("services_json");
    }

    try {
      sessionStorage.setItem(EDIT_TARGET_KEY, fieldKey);
    } catch {}

    flashElement(editLinkEl);
    navigateWithVoice(
      url.pathname + url.search,
      `Đang mở biểu mẫu sửa ${fieldLabel}.`
    );
  }

  // ── Unified Multi-Slot & Compound Voice Execution (#bookingForm + #multiBookingForm + #customerBookingEditForm) ─
  function tryHandleBookingFormVoice(rawText, normText) {
    normText = String(normText || "")
      .replace(/^[“"'(,\s]+|[.,!?;:…\s”"')]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const form = document.getElementById("bookingForm") || document.getElementById("multiBookingForm") || document.getElementById("customerBookingEditForm");
    if (!form) return false;
    const isEditBookingForm = form.id === "customerBookingEditForm";

    const fName = form.querySelector('[name="ten_khach"]');
    const fCccd = form.querySelector('[name="cccd"]');
    const fPhone = form.querySelector('[name="sdt"]');
    const fEmail = form.querySelector('[name="email"]');
    const fGuests = form.querySelector('[name="so_nguoi"]');
    const fCheckin = form.querySelector('[name="ngay_nhan"]');
    const fCheckout = form.querySelector('[name="ngay_tra"]');
    const fPromo = form.querySelector('[name="ma_km"]');
    const fExistingCustomer = form.querySelector('[name="use_existing_customer"]');

    if (fExistingCustomer && /\b(da tung dat|tung dat phong|khach cu|lay thong tin cu)\b/.test(normText)) {
      fExistingCustomer.checked = true;
      fExistingCustomer.dispatchEvent(new Event("change", { bubbles: true }));
      flashElement(fExistingCustomer);
      speak("Đã bật đặt nhanh không cần đăng nhập.", {
        displayText: "✓ Đã bật chế độ đặt nhanh không cần đăng nhập · Bảo mật tuyệt đối hồ sơ cũ."
      });
      return true;
    }

    // 0a. Courtesy "Wait a moment"
    if (/^(cho minh|doi minh|cho chut|doi chut|doi xiu|cho xiu|tu tu|de minh tim|de toi tim)(\s+(nhe|nha|chut|xiu|cccd|so dien thoai))?$/.test(normText)) {
      extraHoldPatienceUntil = Date.now() + 45000;
      idleCheckInDoneForTurn = false;
      speak(
        "Vâng, mình đợi bạn nhé.",
        { displayText: "Đang chờ bạn chuẩn bị thông tin · Bạn cứ nói hoặc gõ khi sẵn sàng." }
      );
      return true;
    }

    // 0b. Read back all currently filled information on the form!
    if (/\b(doc lai thong tin|kiem tra thong tin da dien|da dien gi|doc lai don|xem lai thong tin|con thieu gi|con thieu o nao)\b/.test(normText)) {
      const summaryParts = [];
      if (fName?.value.trim()) summaryParts.push(`Tên ${fName.value.trim()}`);
      if (fPhone?.value.trim()) summaryParts.push(`SĐT ${fPhone.value.trim()}`);
      if (fCccd?.value.trim()) summaryParts.push(`CCCD ${fCccd.value.trim()}`);
      if (fEmail?.value.trim()) summaryParts.push(`Email ${fEmail.value.trim()}`);
      if (fGuests?.value) summaryParts.push(`${fGuests.value} khách`);
      const totalTxt = getLiveEstimateTotalText();
      if (totalTxt) summaryParts.push(`Tổng ${totalTxt}`);
      const missing = getActiveFormMissingFields();
      const tail = missing.length
        ? `Còn thiếu ${missing.map((m) => m.shortLabel).join(", ")}.`
        : isEditBookingForm
          ? "Nói Lưu cập nhật nhé."
          : "Nói Tiếp tục nhé.";
      speak(`${summaryParts.length ? summaryParts.slice(0, 3).join(", ") + ". " : "Chưa có thông tin. "}${tail}`, {
        displayText: `${summaryParts.length ? summaryParts.join(" · ") + ". " : "Biểu mẫu trống. "}${tail}`
      });
      return true;
    }

    // 0c. Promotion selection OR inquiry right on the form
    if (fPromo && /\b(khong dung|bo|huy)\s+(?:ma\s+)?(?:khuyen mai|giam gia|uu dai)\b/.test(normText)) {
      setInputValue(fPromo, "");
      speak("Đã chuyển mục khuyến mãi về mặc định.", { displayText: "✓ Đã bỏ chọn mã giảm giá cụ thể." });
      return true;
    }
    if (fPromo && /\b(ap|chon|dung)\s+(?:ma\s+|chuong trinh\s+)?(?:khuyen mai|giam gia|uu dai)(?:\s+(tot nhat|nhieu nhat|tu dong|so\s+\d+))?\b/.test(normText)) {
      const exp = replaceSpokenNumbersInText(normText);
      const idxM = exp.match(/so\s+(\d+)/);
      if (idxM && fPromo.options[Number(idxM[1])]) {
        setInputValue(fPromo, fPromo.options[Number(idxM[1])].value);
        speak(`Đã chọn ưu đãi ${fPromo.options[Number(idxM[1])].textContent.trim()}.`);
      } else {
        let bestVal = "";
        if (fPromo.options[0]?.value === "" && /tu dong/i.test(fPromo.options[0]?.textContent || "")) {
          bestVal = "";
        } else if (fPromo.options.length > 1) {
          bestVal = fPromo.options[1].value;
        }
        setInputValue(fPromo, bestVal);
        const promoHint = document.getElementById("promoAutoHint")?.textContent?.trim();
        speak(promoHint || "Đã bật chế độ tự động áp dụng mức ưu đãi giảm giá cao nhất cho đơn của bạn!");
      }
      return true;
    }
    if (/\b(co khuyen mai gi|co ma giam gia nao|hoi khuyen mai|hoi uu dai|khuyen mai|ma giam gia|uu dai)\b/.test(normText) && !/\b(xem trang|mo trang)\b/.test(normText)) {
      const promoHint = document.getElementById("promoAutoHint")?.textContent?.trim();
      const chosenOpt = fPromo?.selectedOptions?.[0]?.textContent?.trim();
      speak(promoHint ? `Thông tin ưu đãi trên đơn của bạn: ${promoHint}` : `Chế độ ưu đãi hiện tại: ${chosenOpt || "Tự động chọn tốt nhất"}.`);
      return true;
    }

    // 0d. Ask for explanation of form fields / buttons
    if (/\b(can dien gi|dien nhung gi|truong gi|huong dan buoc nay|lam gi o buoc nay|nhan nut gi|bam nut nao)\b/.test(normText)) {
      const missing = getActiveFormMissingFields();
      const missingText = missing.length
        ? `Còn thiếu ${missing.map((m) => m.shortLabel).join(", ")}.`
        : "Đã điền đủ, nói Tiếp tục nhé.";
      speak(
        `Bạn cứ đọc họ tên, số điện thoại, căn cước và email. ${missingText}`,
        {
          displayText: `Đọc liền Họ tên, Số điện thoại, Căn cước, Email — mình tự tách và điền luôn. ${missingText}`
        }
      );
      if (missing[0]?.el) {
        expectedSlot = missing[0].key;
        flashElement(missing[0].el);
        missing[0].el.focus();
      }
      return true;
    }

    // 1. Quick Demo Auto-Fill Command (supports chained "điền mẫu rồi tiếp tục luôn"!)
    const isPolicyOrQuestion =
      /\?$/.test(String(rawText || "").trim()) ||
      /\b(bao nhieu|may phan tram|may gio|nhu the nao|the nao|la sao|la gi|la ai|ten gi|dang dien|da dien|o dau|chinh sach|hoan coc|hoan tien|mat coc|co phai|co can)\b/.test(normText);
    const isNegatedFormSubmit =
      /\bđừng\b/iu.test(String(rawText || "")) ||
      /\b(khong|ko|chua|huy|doi\s+phong|phong\s+khac|tim\s+phong\s+khac|dung\s+(?:dat|chot|tiep|gui|luu|xac\s+nhan))\b/.test(normText);
    const wantsChainedSubmit =
      !isPolicyOrQuestion &&
      !isNegatedFormSubmit &&
      (/\b(tiep\s*(?:tuc|tap|theo)|xem\s*tong\s*tien|tinh\s*tong\s*tien|kiem\s*tra\s*don|hoan\s*tat|hoan\s*thanh|xong\s*roi|lay\s*ma\s*qr|tao\s*ma\s*qr|dat\s*coc|qua\s*buoc\s*tiep|sang\s*buoc\s*(?:tiep|ke)|chuyen\s*buoc|xac\s*nhan(?:\s*thong\s*tin|\s*dat|\s*don)?|luu\s*cap\s*nhat|luu\s*don|dat\s*ngay|dat\s*luon|ngay\s*lap\s*tuc|dat\s*phong(?:\s*nay|\s*do|\s*ngay|\s*luon)?|dat\s*(?:giup|ho|cho)\s*(?:toi|minh|anh|chi|em)|cho\s*(?:toi|minh|anh|chi|em)\s*dat|(?:toi|minh|anh|chi|em)\s*muon\s*dat|chot(?:\s*don|\s*phong|\s*luon|\s*ngay|\s*di|\s*nhe)?|dong\s*y(?:\s*dat)?)\b/.test(
        normText
      ) ||
        /^(?:(?:u|uh|ok|oke|oki|vang|da|dung\s+roi)\s+)*(?:tiep|dat|book|chot|xac\s*nhan|dong\s*y|ok|oke|oki|duoc|xong)(?:\s+(?:di|luon|ngay|nhe|nha|a|roi))*$/.test(normText));

    if (/\b(dien thong tin mau|dien mau|dien nhanh|tu dien thong tin|dung thong tin mau|dien giup toi|dien ho toi)\b/.test(normText)) {
      const suffix6 = String(Math.floor(100000 + (Date.now() % 899999)));
      if (form.id === "multiBookingForm") {
        const roomChecks = Array.from(form.querySelectorAll("input[data-room-id]"));
        if (roomChecks[0] && !roomChecks.some((c) => c.checked)) {
          roomChecks[0].checked = true;
          roomChecks[0].dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
      if (fName && !fName.value.trim()) setInputValue(fName, "Võ Nhật Trường");
      if (fPhone && !fPhone.value.trim()) setInputValue(fPhone, `0968${suffix6}`);
      if (fCccd && !fCccd.value.trim()) setInputValue(fCccd, `079204${suffix6}`);
      if (fEmail && !fEmail.value.trim()) setInputValue(fEmail, `khachdemo.${suffix6}@gmail.com`);
      if (fGuests && (!fGuests.value || Number(fGuests.value) < 1)) setInputValue(fGuests, "2");
      window.bentoGuestContact?.save?.({
        ten_khach: fName?.value || "",
        sdt: fPhone?.value || "",
        cccd: fCccd?.value || "",
        email: fEmail?.value || ""
      });
      expectedSlot = null;
      partialDigitsBuffer = "";
      if (wantsChainedSubmit && getActiveFormMissingFields().length === 0) {
        const submitBtn = form.querySelector('button[type="submit"]');
        submitFormWithVoice(form, submitBtn, "Đã điền mẫu, chuyển sang kiểm tra tổng tiền.");
        return true;
      }
      speak(
        "Đã điền đủ thông tin mẫu. Nói Tiếp tục để kiểm tra tiền nhé.",
        {
          displayText: "Đã điền đầy đủ thông tin người nhận phòng mẫu. Nói “Có dịch vụ gì?” hoặc nói “Tiếp tục” để sang bước kiểm tra đơn."
        }
      );
      return true;
    }

    // ── COMPOUND MULTI-SLOT EXTRACTION PASS (WITH MID-SENTENCE SELF-CORRECTION) ─
    const labelMap = new Map();
    const serviceLabelSet = new Set();
    let capacityWarning = "";
    let lastTouchedSlot = "";

    // B. Field Clearing & Bare Edit-Field Slot Focus ("Đổi số điện thoại.", "thay đổi căn cước.", "đổi tên lại.", "đổi thông tin.")
    const bareEditSlotM = normText.match(
      /^(?:(?:da|vang|oi|alo|ban\s+oi|em\s+oi)\s+)*(?:(?:cho\s+(?:toi|minh|anh|chi|em)|(?:toi|minh|anh|chi|em)\s+(?:muon|can|dinh)|giup\s+(?:toi|minh))\s+)?(?:thay\s+doi|chinh\s+sua|doi|thay|sua|chinh|cap\s+nhat|nhap|dien|doc)(?:\s+lai)?\s+(?:(?:cho|giup|ho)\s+(?:toi|minh|anh|chi|em)\s+)?(?:cai\s+|o\s+|muc\s+|phan\s+)?(?:thong\s+tin\s+)?(ho\s*(?:va\s*)?ten|ten(?:\s+nguoi\s+nhan(?:\s+phong)?|\s+nguoi\s+o|\s+khach(?:\s+hang)?)?|(?:so\s+)?dien\s+thoai(?:\s+lien\s+he)?|(?:so\s+)?sdt|(?:so\s+)?di\s+dong|so\s+lien\s+he|so\s+lien\s+lac|(?:so\s+)?can\s+cuoc(?:\s+cong\s+dan)?|(?:so\s+)?cccd|(?:so\s+)?cmnd|(?:so\s+)?chung\s+minh(?:\s+nhan\s+dan|\s+thu)?|giay\s+to|(?:dia\s+chi\s+)?(?:email|e\s*mail|mail|thu\s+dien\s+tu|hop\s+thu|gmail)|ngay\s+(?:o|luu\s+tru|nhan(?:\s+phong)?|tra(?:\s+phong)?|den|ve|di)|lich(?:\s+o|\s+trinh|\s+nhan\s+phong)?|thoi\s+gian(?:\s+o|\s+luu\s+tru)?|so\s+(?:luong\s+)?(?:nguoi(?:\s+o)?|khach(?:\s+o)?)|dich\s+vu(?:\s+bo\s+sung|\s+di\s+kem|\s+them)?|thong\s+tin(?:\s+(?:dat\s+phong|nhan\s+phong|khach(?:\s+hang)?|nguoi\s+nhan|nguoi\s+o|ca\s+nhan|don))?|bieu\s+mau|don(?:\s+dat\s+phong)?)(?:\s+(?:lai|khac|moi|cua\s+(?:toi|minh)|tren\s+don|nhe|nha|di|a|voi|giup\s+(?:toi|minh)|cho\s+(?:toi|minh)))*$/
    );
    if (bareEditSlotM) {
      const targetTok = bareEditSlotM[1];
      if (/^(?:thong\s+tin|bieu\s+mau|don)/.test(targetTok)) {
        expectedSlot = null;
        if (fName) {
          flashElement(fName);
          fName.focus?.();
        }
        speak("Bạn muốn đổi mục nào: họ tên, số điện thoại, căn cước hay email?", {
          displayText: "Chế độ đổi thông tin · Hãy nói mục cần đổi (“Đổi số điện thoại”, “Đổi họ tên”, “Đổi căn cước”, “Đổi email”, “Đổi ngày ở”) hoặc đọc thẳng thông tin mới."
        });
        return true;
      }
      if (/ten/.test(targetTok) && fName) {
        expectedSlot = "ten_khach";
        flashElement(fName);
        fName.focus?.();
        speak("Mời bạn đọc Họ và tên mới.", {
          displayText: `Đang chờ Họ và tên mới${fName.value.trim() ? ` (hiện tại: ${fName.value.trim()})` : ""} · Mời bạn đọc tên mới.`
        });
        return true;
      }
      if (/dien\s+thoai|sdt|di\s+dong|lien\s+he|lien\s+lac/.test(targetTok) && fPhone) {
        expectedSlot = "sdt";
        partialDigitsBuffer = "";
        flashElement(fPhone);
        fPhone.focus?.();
        speak("Mời bạn đọc 10 số điện thoại mới.", {
          displayText: `Đang chờ Số điện thoại mới${fPhone.value.trim() ? ` (hiện tại: ${fPhone.value.trim()})` : ""} · Mời bạn đọc 10 số.`
        });
        return true;
      }
      if (/can\s+cuoc|cccd|cmnd|chung\s+minh|giay\s+to/.test(targetTok) && fCccd) {
        expectedSlot = "cccd";
        partialDigitsBuffer = "";
        flashElement(fCccd);
        fCccd.focus?.();
        speak("Mời bạn đọc số căn cước mới.", {
          displayText: `Đang chờ Căn cước mới${fCccd.value.trim() ? ` (hiện tại: ${fCccd.value.trim()})` : ""} · Mời bạn đọc 12 số căn cước.`
        });
        return true;
      }
      if (/email|mail|thu\s+dien\s+tu|hop\s+thu/.test(targetTok) && fEmail) {
        expectedSlot = "email";
        flashElement(fEmail);
        fEmail.focus?.();
        speak("Mời bạn đọc địa chỉ Email mới.", {
          displayText: `Đang chờ Email mới${fEmail.value.trim() ? ` (hiện tại: ${fEmail.value.trim()})` : ""} · Mời bạn đọc Email.`
        });
        return true;
      }
      if (/ngay|lich|thoi\s+gian/.test(targetTok) && fCheckin) {
        expectedSlot = "ngay_nhan";
        flashElement(fCheckin);
        fCheckin.focus?.();
        speak("Mời bạn nói ngày nhận và trả phòng mới.", {
          displayText: "Đang chờ ngày nhận và trả phòng mới (VD: “Từ ngày 20 đến ngày 23”)."
        });
        return true;
      }
      if (/nguoi|khach/.test(targetTok) && fGuests) {
        expectedSlot = "so_nguoi";
        flashElement(fGuests);
        fGuests.focus?.();
        speak("Mời bạn nói số người ở mới.", {
          displayText: `Đang chờ số người ở mới${fGuests.value ? ` (hiện tại: ${fGuests.value} khách)` : ""}.`
        });
        return true;
      }
      if (/dich\s+vu/.test(targetTok)) {
        const detailsBox = form.querySelector("details.book-service-box, details");
        if (detailsBox) {
          detailsBox.open = true;
          flashElement(detailsBox);
        }
        expectedSlot = "service";
        speak("Mời bạn nói dịch vụ muốn thêm hoặc bỏ.", {
          displayText: "Đang chỉnh dịch vụ bổ sung · Nói “Có dịch vụ gì?” hoặc tên dịch vụ kèm số suất."
        });
        return true;
      }
    }

    if (/\b(xoa|lam trong)\s+(?:o\s+|so\s+)?(ho ten|ten nguoi nhan|ten)\b/.test(normText) && fName) {
      setInputValue(fName, "");
      expectedSlot = "ten_khach";
      speak("Đã xóa Họ tên, mời đọc mới.");
      return true;
    }
    if (/\b(xoa|lam trong)\s+(?:o\s+|so\s+)?(so dien thoai|sdt|dien thoai)\b/.test(normText) && fPhone) {
      setInputValue(fPhone, "");
      expectedSlot = "sdt";
      speak("Đã xóa Số điện thoại, mời đọc mới.");
      return true;
    }
    if (/\b(xoa|lam trong)\s+(?:o\s+|so\s+)?(can cuoc|cccd|cmnd|chung minh)\b/.test(normText) && fCccd) {
      setInputValue(fCccd, "");
      expectedSlot = "cccd";
      speak("Đã xóa Căn cước, mời đọc mới.");
      return true;
    }
    if (/\b(xoa|lam trong)\s+(?:o\s+|dia chi\s+)?(email|mail)\b/.test(normText) && fEmail) {
      setInputValue(fEmail, "");
      expectedSlot = "email";
      speak("Đã xóa Email, mời đọc mới.");
      return true;
    }

    const correctionSegments = splitClientSelfCorrectionSegments(rawText);
    for (let segIdx = 0; segIdx < correctionSegments.length; segIdx += 1) {
      const segRaw = correctionSegments[segIdx];
      const segNorm = normalizeVi(segRaw)
        .replace(/^[“"'(,\s]+|[.,!?;:…\s”"')]+$/g, "")
        .replace(/\s+/g, " ")
        .trim();
      const segExpanded = replaceSpokenNumbersInText(segNorm);
      const isRepairFollowup = segIdx > 0;
      const prevSegSlot = lastTouchedSlot;
      let segFilledCount = 0;

      // A. Multi-room checkbox selection on multi.ejs
      if (form.id === "multiBookingForm") {
        const roomChecks = Array.from(form.querySelectorAll("input[data-room-id]"));
        if (roomChecks.length > 0) {
          if (/\b(bo chon het|bo chon tat ca|xoa chon)\s+phong\b/.test(segExpanded)) {
            roomChecks.forEach((c) => {
              c.checked = false;
              c.dispatchEvent(new Event("change", { bubbles: true }));
            });
            labelMap.set("rooms", "bỏ chọn tất cả phòng");
            segFilledCount += 1;
          } else {
            const firstNMatch = segExpanded.match(/\bchon\s+(\d{1,2})\s+phong\s+dau\b/);
            if (firstNMatch) {
              const count = Math.min(roomChecks.length, Math.max(1, Number(firstNMatch[1])));
              roomChecks.slice(0, count).forEach((c) => {
                c.checked = true;
                c.dispatchEvent(new Event("change", { bubbles: true }));
                flashElement(c.closest(".room-card") || c);
              });
              labelMap.set("rooms", `chọn ${count} phòng đầu tiên`);
              segFilledCount += 1;
            }
            const multiRoomNums = [...segExpanded.matchAll(/\b(bo chon|chon|them)\s+phong\s+(?:so\s+|thu\s+)?(\d{1,2})(?:\s*(?:va|,)\s*(?:phong\s+(?:so\s+|thu\s+)?)?(\d{1,2}))?/g)];
            const roomTexts = [];
            for (const m of multiRoomNums) {
              const uncheck = m[1].includes("bo");
              const indices = [Number(m[2]), m[3] ? Number(m[3]) : 0].filter((n) => n > 0);
              for (const rawIdx of indices) {
                const targetCheck = roomChecks[rawIdx - 1];
                if (targetCheck) {
                  targetCheck.checked = !uncheck;
                  targetCheck.dispatchEvent(new Event("change", { bubbles: true }));
                  flashElement(targetCheck.closest(".room-card") || targetCheck);
                  roomTexts.push(`${uncheck ? "bỏ chọn" : "chọn"} ${targetCheck.dataset.roomName || `phòng số ${rawIdx}`}`);
                  segFilledCount += 1;
                }
              }
            }
            if (roomTexts.length) labelMap.set("rooms", roomTexts.join(", "));
          }
        }
      }

      // C. Stay Dates (with explicit invalid/inverted/past date detection!)
      const parsedDates = parseNaturalStayDates(segRaw, segNorm, fCheckin?.value || "");
      if (parsedDates && fCheckin && fCheckout) {
        setInputValue(fCheckin, parsedDates.checkin);
        setInputValue(fCheckout, parsedDates.checkout);
        const nights = diffNights(parsedDates.checkin, parsedDates.checkout);
        labelMap.set("dates", `lịch ở ${formatViDateLabel(parsedDates.checkin)} → ${formatViDateLabel(parsedDates.checkout)} (${nights} đêm)`);
        lastTouchedSlot = "dates";
        segFilledCount += 1;
      } else if (segIdx === correctionSegments.length - 1) {
        const invalidDateReason = detectInvalidStayDateReason(segRaw, segNorm);
        if (invalidDateReason) {
          if (fCheckin) flashElement(fCheckin);
          speak(invalidDateReason);
          return true;
        }
      }

      // D. Services
      if (!/\b(co dich vu gi|nhung dich vu nao|danh sach dich vu)\b/.test(segNorm)) {
        const svcApplied = tryMatchAndApplyDomServices(segRaw, segNorm, true);
        if (Array.isArray(svcApplied) && svcApplied.length > 0) {
          if (isRepairFollowup) serviceLabelSet.clear();
          svcApplied.forEach((lbl) => serviceLabelSet.add(lbl));
          lastTouchedSlot = "service";
          segFilledCount += 1;
        }
      }

      // E. Email
      const emailMatch = segRaw.match(/(?:email|e-mail|thư\s*điện\s*tử|mail)\s*(?:của\s*(?:tôi|mình)\s*)?(?:mới\s*|lại\s*)?(?:thành|sang|là|:)?\s*(.+?)(?=\s*(?:,|;|\bsố\s*điện\s*thoại\b|\bsđt\b|\bsdt\b|\bcăn\s*cước\b|\bcccd\b|\bhọ\s*tên\b|\bthêm\b|\bở\s*từ\b|\btừ\s*ngày\b|\btiếp\s*tục\b|\bxong\b|$))/i);
      const bareEmailCueRe = /@|a\s*còng|a\s*cong|a\s*móc|a\s*moc|a\s*vòng|a\s*vong|(?:gmail|gờ\s*meo|go\s*meo|gi\s*meo|gờ\s*mail|go\s*mail|chim\s*eo)\s*(?:chấm|cham|đót|dot|\.)\s*com/i;
      const bareEmailCandidate = !emailMatch && bareEmailCueRe.test(segRaw)
        ? parseSpokenEmail(segRaw.split(/[,;]/).find((part) => bareEmailCueRe.test(part) || /gmail|gờ\s*meo|go\s*meo|@|a\s*còng/i.test(part)) || segRaw)
        : "";
      const finalEmail = emailMatch?.[1] ? parseSpokenEmail(emailMatch[1]) : bareEmailCandidate;
      if (finalEmail && fEmail) {
        setInputValue(fEmail, finalEmail);
        window.bentoGuestContact?.save?.({ email: finalEmail });
        labelMap.set("email", `email ${finalEmail}`);
        lastTouchedSlot = "email";
        segFilledCount += 1;
      }

      // F. CCCD & Phone (allow Chrome STT breathing commas between digit groups while stopping at field/clause boundaries)
      const cccdMatch = segRaw.match(/(?:căn\s*cước(?:\s*công\s*dân)?|cccd|cmnd|chứng\s*minh(?:\s*nhân\s*dân)?)\s*(?:của\s*(?:tôi|mình)\s*)?(?:mới\s*|lại\s*)?(?:số\s*|thành\s*|sang\s*|là\s*|:)?\s*([0-9a-zA-ZÀ-ỹ\s,.-]{8,95}?)(?=\s*(?:[,;](?!\s*(?:\d|không|một|hai|ba|bốn|tư|năm|lăm|nhăm|sáu|bảy|tám|chín|chính|mười|mươi|linh|lẻ|số|kép|đôi|cặp)(?=$|[\s,;.]))|\bsố\s*điện\s*thoại\b|\bđiện\s*thoại\b|\bsđt\b|\bsdt\b|\bemail\b|\bmail\b|\bhọ\s*tên\b|\bsố\s*người\b|\bthêm\b|\btừ\s*ngày\b|\btiếp\s*tục\b|$))/iu);
      if (cccdMatch && cccdMatch[1] && fCccd) {
        const digits = parseSpokenDigits(cccdMatch[1]);
        if (digits.length === 9 || digits.length === 12) {
          setInputValue(fCccd, digits);
          window.bentoGuestContact?.save?.({ cccd: digits });
          partialDigitsBuffer = "";
          labelMap.set("cccd", `căn cước ${digits}`);
          lastTouchedSlot = "cccd";
          segFilledCount += 1;
        }
      }

      const phoneMatch = segRaw.match(/(?:số\s*điện\s*thoại|điện\s*thoại|sđt|sdt|di\s*động|liên\s*hệ)\s*(?:của\s*(?:tôi|mình)\s*)?(?:mới\s*|lại\s*)?(?:thành\s*|sang\s*|là\s*|số\s*|:)?\s*([0-9a-zA-ZÀ-ỹ\s+,.-]{8,85}?)(?=\s*(?:[,;](?!\s*(?:\d|không|một|hai|ba|bốn|tư|năm|lăm|nhăm|sáu|bảy|tám|chín|chính|mười|mươi|linh|lẻ|số|kép|đôi|cặp)(?=$|[\s,;.]))|\bcăn\s*cước\b|\bcccd\b|\bcmnd\b|\bemail\b|\bmail\b|\bhọ\s*tên\b|\bsố\s*người\b|\bthêm\b|\btừ\s*ngày\b|\btiếp\s*tục\b|$))/iu);
      if (phoneMatch && phoneMatch[1] && fPhone) {
        const digits = parseSpokenDigits(phoneMatch[1]);
        if (/^0\d{8,10}$/.test(digits)) {
          setInputValue(fPhone, digits);
          window.bentoGuestContact?.save?.({ sdt: digits });
          partialDigitsBuffer = "";
          labelMap.set("sdt", `số điện thoại ${digits}`);
          lastTouchedSlot = "sdt";
          segFilledCount += 1;
        }
      }

      let bare12Matched = false;
      if (!cccdMatch && fCccd) {
        const bare12 = segRaw.match(/\b(\d{12})\b/);
        if (bare12) {
          bare12Matched = true;
          setInputValue(fCccd, bare12[1]);
          window.bentoGuestContact?.save?.({ cccd: bare12[1] });
          labelMap.set("cccd", `căn cước ${bare12[1]}`);
          lastTouchedSlot = "cccd";
          segFilledCount += 1;
        }
      }
      if (!phoneMatch && fPhone && expectedSlot !== "cccd" && !bare12Matched) {
        const withoutCccd = fCccd?.value ? segRaw.replace(fCccd.value, " ") : segRaw;
        const bare10 = withoutCccd.match(/\b(0[35789]\d{8})\b/);
        if (bare10) {
          setInputValue(fPhone, bare10[1]);
          window.bentoGuestContact?.save?.({ sdt: bare10[1] });
          labelMap.set("sdt", `số điện thoại ${bare10[1]}`);
          lastTouchedSlot = "sdt";
          segFilledCount += 1;
        }
      }

      if (!cccdMatch && !phoneMatch && segFilledCount === 0) {
        const rawDigits = parseSpokenDigits(segRaw);
        const combinedDigits = (!isRepairFollowup && Date.now() - partialDigitsAt < 18000 && partialDigitsBuffer)
          ? `${partialDigitsBuffer}${rawDigits}`
          : rawDigits;
        const wordCount = segNorm.split(/\s+/).length;

        if (wordCount <= 18 && rawDigits.length >= 3) {
          const preferCccd = expectedSlot === "cccd" || (isRepairFollowup && prevSegSlot === "cccd");
          if (combinedDigits.length === 12 && fCccd) {
            setInputValue(fCccd, combinedDigits);
            window.bentoGuestContact?.save?.({ cccd: combinedDigits });
            partialDigitsBuffer = "";
            labelMap.set("cccd", `căn cước ${combinedDigits}`);
            lastTouchedSlot = "cccd";
            segFilledCount += 1;
          } else if (/^0\d{9}$/.test(combinedDigits) && !preferCccd && fPhone) {
            setInputValue(fPhone, combinedDigits);
            window.bentoGuestContact?.save?.({ sdt: combinedDigits });
            partialDigitsBuffer = "";
            labelMap.set("sdt", `số điện thoại ${combinedDigits}`);
            lastTouchedSlot = "sdt";
            segFilledCount += 1;
          } else if (rawDigits.length === 12 && fCccd) {
            setInputValue(fCccd, rawDigits);
            window.bentoGuestContact?.save?.({ cccd: rawDigits });
            partialDigitsBuffer = "";
            labelMap.set("cccd", `căn cước ${rawDigits}`);
            lastTouchedSlot = "cccd";
            segFilledCount += 1;
          } else if (/^0\d{9}$/.test(rawDigits) && !preferCccd && fPhone) {
            setInputValue(fPhone, rawDigits);
            window.bentoGuestContact?.save?.({ sdt: rawDigits });
            partialDigitsBuffer = "";
            labelMap.set("sdt", `số điện thoại ${rawDigits}`);
            lastTouchedSlot = "sdt";
            segFilledCount += 1;
          } else if (rawDigits.length === 9 && fCccd && preferCccd) {
            setInputValue(fCccd, rawDigits);
            window.bentoGuestContact?.save?.({ cccd: rawDigits });
            partialDigitsBuffer = "";
            labelMap.set("cccd", `CMND ${rawDigits}`);
            lastTouchedSlot = "cccd";
            segFilledCount += 1;
          } else if (correctionSegments.length === 1 && rawDigits.length >= 3 && rawDigits.length <= 11 && !/[a-z]{4}/.test(segNorm.replace(/\b(khong|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin|linh|le|so|dien|thoai|cccd|can|cuoc|cap|kep)\b/g, ""))) {
            partialDigitsBuffer = combinedDigits.length <= 12 ? combinedDigits : rawDigits;
            partialDigitsAt = Date.now();
            const targetLabel = expectedSlot === "cccd" ? "12 số căn cước" : "10 số điện thoại";
            speak(
              `Mới có ${partialDigitsBuffer.length} số, mời đọc tiếp cho đủ ${targetLabel}.`,
              { displayText: `Đang ghép dãy số: ${partialDigitsBuffer}… (Cần đủ ${targetLabel})` }
            );
            return true;
          }
        }
      }

      // G. Guest Name (labeled, repair-followup leading name, OR strictly validated Vietnamese surname full name)
      const reservedPhrases = /\b(tim phong|dat phong|dat ngay|tiep tuc|quay lai|dich vu|gia thap|thap hon|cao hon|chi tiet|gioi thieu|huy dat|huy don|khong muon|dong y|xac nhan|trang chu|khuyen mai|thay doi|chinh sua|doi sang|doi phong|doi ten|sua ten|nhap lai|sua thong tin|dien thong tin|dien mau|lay ma|tong tien|da nang|vung tau|phu quoc|da lat|nha trang|hoi an|ha long|ha noi|sai gon|khach san|resort|luu cap nhat|nhan phong|tra phong|may gio|chinh sach|hoan coc|so nguoi|so khach|luong khach|nguoi o|chinh lai|sua lai)\b/;
      const nonNameTokensRe = /\b(them|bot|tang|giam|nguoi|khach|dem|ngay|thang|tuan|dich|vu|suat|khong|ko|chua|sao|gi|nao|may|dau|bao|nhieu|vay|nhi|alo|hello|xin|chao|cam|oi|nhe|nha|vang|ok|oke|oki|khoan|doi|nghe|ro|thay|biet|co|cua|voi|di|den|ve|tai|can|muon|tim|dat|chon|lay|xem|mo|dong|tat|bat|xoa|sua|chinh|nhap|huy|giu|doc|noi|nhac|hoi|giup|phong|giuong|bien|boi|trua|toi|dem|ngay|thang|tuan|gio|phut|tien|gia|coc|wifi|voucher|buoi|san|moi|khac)\b/;
      const viSurnameStartRe = /^(nguyen|tran|le|pham|hoang|huynh|phan|vu|vo|dang|bui|do|ho|ngo|duong|ly|dinh|doan|truong|luong|trinh|mai|dao|cao|ta|to|thai|chau|ha|kieu|lam|phung|quach|tu|vuong|tang|luu|nghiem|mac|diep|dam|la|ton|trieu|chu|au|bach|khong|banh|cat|chung|cu|danh|giang|giap|han|hua|khuat|kim|lac|lai|lieu|lo|luc|ma|manh|ninh|nong|ong|phi|pho|phu|quan|quang|sam|su|thach|than|thieu|thoi|tieu|tong|trang|uong|van|vi|vien)\b/;

      const nameMatch = segRaw.match(
        /(?:(?:thay\s*đổi|chỉnh\s*sửa|đổi|thay|sửa|chỉnh|cập\s*nhật|nhập)\s*(?:lại\s*)?(?:họ\s*(?:và\s*)?)?tên\s*(?:mới\s*|lại\s*)?(?:thành|sang|là|:)|họ\s*(?:và\s*)?tên\s*(?:là|:)?|mình\s*tên\s*(?:là)?|\btên(?:\s+(?:người\s*nhận|khách|tôi|mình))?\s*(?:là|:))\s*([A-Za-zÀ-ỹ][^\d,@;]{1,45}?)(?=\s*(?:,|;|\bsố\s*điện\s*thoại\b|\bsđt\b|\bsdt\b|\bđiện\s*thoại\b|\bcăn\s*cước\b|\bcccd\b|\bcmnd\b|\bchứng\s*minh\b|\bemail\b|\bmail\b|\bthư\s*điện\s*tử\b|\bsố\s*người\b|\bở\s*từ\b|\btừ\s*ngày\b|\bthêm\b|\btiếp\s*tục\b|\bđặt\s*ngay\b|$))/i
      );
      const leadingCompoundNameM = (!nameMatch && !fName?.value.trim())
        ? segRaw.match(/^([A-Za-zÀ-ỹ]+(?:\s+[A-Za-zÀ-ỹ]+){1,4})\s*(?:,|;)\s*(?=(?:số\s*điện\s*thoại|điện\s*thoại|sđt|sdt|căn\s*cước|cccd|cmnd|chứng\s*minh|email|mail)\b)/i)
        : null;
      const repairLeadingNameM = (!nameMatch && !leadingCompoundNameM && isRepairFollowup && prevSegSlot === "ten_khach")
        ? segRaw.match(/^([A-Za-zÀ-ỹ]+(?:\s+[A-Za-zÀ-ỹ]+){1,4})(?=\s*(?:,|;|\bsố\s*điện\s*thoại\b|\bsđt\b|\bsdt\b|\bcăn\s*cước\b|\bcccd\b|\bemail\b|$))/i)
        : null;
      if ((nameMatch?.[1] || leadingCompoundNameM?.[1] || repairLeadingNameM?.[1]) && fName) {
        const rawCandidate = (nameMatch?.[1] || leadingCompoundNameM?.[1] || repairLeadingNameM?.[1] || "")
          .replace(/^(?:lại|mới)\s+(?:là|thành|sang)\s+/giu, "")
          .replace(/(?:^|\s)(?:la|là|cua\s+toi|của\s+tôi|thanh|thành|sang|nhé|nha|đi|ạ)(?=\s|$)/giu, " ")
          .replace(/\s+/g, " ")
          .trim();
        const candNorm = normalizeVi(rawCandidate);
        const isBareCommandAdverb = /^(lai|moi|khac|nay|do|xong|roi|nua|luon|ngay|giup|cho|toi|minh)$/.test(candNorm);
        const isQuestionClause =
          isBareCommandAdverb ||
          /\?/.test(rawCandidate) ||
          /\b(la gi|la ai|ten gi|dang dien|da dien|dien chua|co chua|bao nhieu|so may|o dau|the nao|nhu the nao|gi|chua)\b/.test(candNorm);
        const blockedForUnlabeled = Boolean(leadingCompoundNameM?.[1]) && nonNameTokensRe.test(candNorm);
        const candidateName = toTitleCaseVi(rawCandidate);
        if (candidateName.length >= 2 && !isQuestionClause && !blockedForUnlabeled && !reservedPhrases.test(candNorm)) {
          setInputValue(fName, candidateName);
          window.bentoGuestContact?.save?.({ ten_khach: candidateName });
          labelMap.set("ten_khach", `họ tên ${candidateName}`);
          lastTouchedSlot = "ten_khach";
          segFilledCount += 1;
        }
      } else if (
        segFilledCount === 0 &&
        !wantsChainedSubmit &&
        !isPolicyOrQuestion &&
        fName &&
        (expectedSlot === "ten_khach" || !fName.value.trim() || (isRepairFollowup && prevSegSlot === "ten_khach"))
      ) {
        const words = String(segRaw || "").trim().replace(/[.!?,]/g, "").split(/\s+/).filter(Boolean);
        const allLetters = words.length >= 2 && words.length <= 5 && words.every((w) => /^[A-Za-zÀ-ỹ]+$/.test(w));
        const looksLikeGenuinePersonName =
          allLetters &&
          !reservedPhrases.test(segNorm) &&
          !nonNameTokensRe.test(segNorm) &&
          (viSurnameStartRe.test(segNorm) || expectedSlot === "ten_khach" || (isRepairFollowup && prevSegSlot === "ten_khach"));
        if (looksLikeGenuinePersonName) {
          const candidateName = toTitleCaseVi(words.join(" "));
          setInputValue(fName, candidateName);
          window.bentoGuestContact?.save?.({ ten_khach: candidateName });
          labelMap.set("ten_khach", `họ tên ${candidateName}`);
          lastTouchedSlot = "ten_khach";
          segFilledCount += 1;
        }
      }

      // H. Guest Count on Form (supports "chỉnh lại số người ở lên ba / thành 3", composite family, delta +/- & max-capacity guard!)
      const curFormGuests = Number(fGuests?.value || 0);
      let requestedGuests = extractSpokenGuestAdjustment(segExpanded, curFormGuests);
      if (!requestedGuests && isRepairFollowup && prevSegSlot === "so_nguoi") {
        const repGM = segExpanded.match(/\b(\d{1,2}|mot|hai|ba|bon|nam|lam|sau|bay|tam|chin|muoi)\s*(?:nguoi|khach)?\b/);
        if (repGM) requestedGuests = Math.max(1, parseSpokenWordOrInt(repGM[1]));
      }
      if (!requestedGuests && expectedSlot === "so_nguoi") {
        const bareG = segExpanded.match(/^\s*(?:la\s+|con\s+|chi\s+|khoang\s+)?(\d{1,2}|mot|hai|ba|bon|nam|lam|sau|bay|tam|chin|muoi)\s*(?:nguoi|khach|vi|pax)?\s*(?:thoi|nhe|nha|a)?\s*$/);
        if (bareG) requestedGuests = Math.max(1, parseSpokenWordOrInt(bareG[1]));
      }
      if (!requestedGuests) {
        if (/\b(di\s+1\s+minh|o\s+1\s+minh|cong\s+tac\s+1\s+minh)\b/.test(segExpanded)) {
          requestedGuests = 1;
        } else if (/\b(dan|dua|cung)\s+(?:bo me|ba ma|ong ba)\b/.test(segExpanded)) {
          requestedGuests = 3;
        } else if (/\b(2\s+vo\s+chong|vo\s+chong\s+minh|cap\s+doi|nguoi\s+yeu|ban\s+gai|ban\s+trai|ba\s+xa|ong\s+xa|cho\s+bo\s+me|cho\s+ong\s+ba)\b/.test(segExpanded)) {
          requestedGuests = 2;
        }
      }
      if (requestedGuests > 0 && fGuests) {
        const maxG = Number(fGuests.getAttribute("max") || 20);
        lastTouchedSlot = "so_nguoi";
        if (requestedGuests > maxG) {
          setInputValue(fGuests, String(maxG));
          capacityWarning = ` Phòng tối đa ${maxG} khách.`;
          labelMap.set("so_nguoi", `${maxG} người (tối đa của phòng)`);
        } else {
          setInputValue(fGuests, String(requestedGuests));
          capacityWarning = "";
          labelMap.set("so_nguoi", `${requestedGuests} người ở`);
        }
      }
    }

    if (serviceLabelSet.size > 0) {
      labelMap.set("services", [...serviceLabelSet].join(", "));
    }
    const filledLabels = [...labelMap.values()];
    const spokenFieldNames = [...labelMap.keys()].map((k) => {
      if (k === "sdt") return "số điện thoại";
      if (k === "cccd") return "số căn cước";
      if (k === "email") return "địa chỉ hộp thư";
      if (k === "ten_khach") return labelMap.get(k);
      return labelMap.get(k);
    });

    // Summary & Optional Chained Submit!
    if (filledLabels.length > 0) {
      window.setTimeout(() => {
        const totalTxt = getLiveEstimateTotalText();
        const missing = getActiveFormMissingFields();
        if (wantsChainedSubmit && missing.length === 0) {
          const submitBtn = form.querySelector('button[type="submit"]');
          submitFormWithVoice(
            form,
            submitBtn,
            `Đã điền ${spokenFieldNames.join(", ")}. Chuyển sang bước kế tiếp.`,
            { displayText: `✓ Đã cập nhật: ${filledLabels.join(", ")}${totalTxt ? ` (${totalTxt})` : ""}. Đang chuyển bước…` }
          );
          return;
        }

        if (missing.length > 0) {
          expectedSlot = missing[0].key;
          flashElement(missing[0].el);
          missing[0].el.focus?.();
          speak(
            `Đã điền ${spokenFieldNames.join(", ")}.${capacityWarning} ${missing[0].prompt}`,
            {
              displayText: `✓ Đã cập nhật: ${filledLabels.join(", ")}${totalTxt ? ` (${totalTxt})` : ""} · Còn cần: ${missing.map((m) => m.shortLabel).join(", ")}.`
            }
          );
        } else {
          expectedSlot = null;
          const submitBtn = form.querySelector('button[type="submit"]');
          flashElement(submitBtn);
          const nextActionLabel = isEditBookingForm ? "Lưu cập nhật" : "Tiếp tục";
          speak(
            `Đã điền ${spokenFieldNames.join(", ")}.${capacityWarning} Nói ${nextActionLabel} để qua bước tiếp nhé.`,
            {
              displayText: `✓ Hoàn tất biểu mẫu (${filledLabels.join(", ")}${totalTxt ? ` · ${totalTxt}` : ""}). Nói “${nextActionLabel}” để tiếp tục.`
            }
          );
        }
      }, 80);
      return true;
    }

    // 6. Standalone Submit Form ("Tiếp tục", "Xem tổng tiền", "Lưu cập nhật")
    if (wantsChainedSubmit) {
      const missing = getActiveFormMissingFields();
      if (missing.length > 0) {
        const firstMiss = missing[0];
        expectedSlot = firstMiss.key;
        flashElement(firstMiss.el);
        firstMiss.el.focus?.();
        speak(`Còn thiếu ${firstMiss.shortLabel}, mời bạn đọc tiếp nhé.`);
        return true;
      }

      const submitBtn = form.querySelector('button[type="submit"]');
      submitFormWithVoice(
        form,
        submitBtn,
        isEditBookingForm
          ? "Đang lưu cập nhật đơn."
          : "Đang chuyển sang kiểm tra tổng tiền."
      );
      return true;
    }

    return false;
  }

  // ── Hybrid Manual Typing Watcher on Booking Form ────────────────────────────
  function bindManualTypingCoexistence() {
    const recordActivity = (isTyping = false) => {
      lastManualActivityAt = Date.now();
      idleNoSpeechCount = 0;
      if (isTyping) lastTypingAt = Date.now();
    };

    document.addEventListener("pointerdown", () => recordActivity(false), { passive: true });
    document.addEventListener("keydown", (e) => {
      const tag = (e.target?.tagName || "").toLowerCase();
      recordActivity(tag === "input" || tag === "textarea" || tag === "select");
    }, { passive: true });

    const form = document.getElementById("bookingForm") || document.getElementById("multiBookingForm");
    if (!form) return;

    const watchedNames = ["ten_khach", "sdt", "cccd", "email", "ngay_nhan", "ngay_tra", "so_nguoi"];
    watchedNames.forEach((name) => {
      const el = form.querySelector(`[name="${name}"]`);
      if (!el) return;
      el.addEventListener("input", () => {
        recordActivity(true);
        window.clearTimeout(manualTypingTimer);
        manualTypingTimer = window.setTimeout(() => {
          if (!isActive || navigating || state === "speaking") return;
          renderHints();
          const missing = getActiveFormMissingFields();
          if (missing.length === 0 && expectedSlot !== null) {
            expectedSlot = null;
            speak("Đã đủ thông tin. Nói Tiếp tục để kiểm tra tiền nhé.", {
              displayText: "✓ Biểu mẫu đã đủ thông tin · Nói “Có dịch vụ gì?” hoặc “Tiếp tục”."
            });
          } else if (missing.length > 0 && expectedSlot === name && missing[0].key !== name) {
            expectedSlot = missing[0].key;
            showTranscript(
              `✓ Đã ghi nhận bạn vừa nhập xong. Tiếp theo cần: ${missing[0].shortLabel}.`,
              "Bạn có thể tự gõ tiếp hoặc đọc lên cho Trợ lý đặt phòng điền."
            );
          }
        }, 1900);
      });
    });
  }
  bindManualTypingCoexistence();

  // ── Contextual AI Response Synthesizer ──────────────────────────────────────
  function buildIntelligentAiSpeech(payload, userRaw, userNorm, prevRoom) {
    if (!payload) {
      return {
        spoken: "Mình chưa nhận được phản hồi từ máy chủ, bạn vui lòng nói lại yêu cầu giúp mình nhé.",
        display: "Chưa nhận được phản hồi từ hệ thống, mời bạn thử nói lại."
      };
    }

    const top = payload.recommendations?.top_pick || null;
    const decision = payload.recommendations?.booking_decision || null;
    const services = Array.isArray(payload.service_requests) ? payload.service_requests : [];
    const addedServices = Array.isArray(payload.service_requests_added) ? payload.service_requests_added : [];
    const isAskingCheaper = /\b(thap hon|re hon|mem hon|tiet kiem hon|it tien hon|giam gia|gia thap|gia re)\b/.test(userNorm);
    const isAskingHigher = /\b(cao cap hon|xin hon|dat hon|vip hon|tot hon|rong hon)\b/.test(userNorm);
    const isVagueBookingOnly = /^(toi |minh |em |anh |chi )?(muon |can |cho )?(dat phong|tim phong|book phong|dat cho|tim khach san)( thoi| giup toi| giup minh| nhe| nha| di| voi)?$/.test(userNorm);

    if (top && prevRoom && Number(prevRoom.id) && Number(prevRoom.id) !== Number(top.id)) {
      savePrevRoomSnapshot(prevRoom);
    } else if (top && !prevRoom) {
      savePrevRoomSnapshot(top);
    }

    if (addedServices.length > 0 && top) {
      const addedText = addedServices.map((s) => `${s.quantity} suất ${s.name}`).join(", ");
      const hotel = String(top.khachSanDisplay || top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "");
      return {
        spoken: `Đã thêm ${addedText}. Nói Đặt ngay để điền thông tin nhé.`,
        display: `✓ Đã gắn dịch vụ: ${addedText} · Phòng đề xuất: ${top.loaiPhong || ""} ${top.soPhong || ""} (${hotel}). Nói “Đặt ngay” để sang điền thông tin.`
      };
    }

    if (top && (payload.intent === "booking" || payload.intent === "general")) {
      const hotel = String(top.khachSanDisplay || top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "");
      const city = String(top.tinhThanhDisplay || top.tinhThanh || "").trim();
      const normHotel = normalizeVi(hotel);
      const cityParts = city
        .replace(/^TP\.?\s*|^Thành phố\s*|^Tỉnh\s*/i, "")
        .split(/[-–,/]/)
        .map((p) => normalizeVi(p))
        .filter((p) => p.length >= 4);
      const cityAlreadyInHotel = cityParts.some((part) => normHotel.includes(part));
      const spokenAreaTail = city && !cityAlreadyInHotel ? ` ở ${city}` : "";
      const roomName = `${top.loaiPhong || "Phòng"} ${top.soPhong || ""}`.trim();
      const newPrice = Number(top.gia || 0);
      const spokenPrice = formatSpokenVnd(newPrice);
      const fullPrice = `${newPrice.toLocaleString("vi-VN")} đ/đêm`;
      const score = top.recommendation?.score ? `${top.recommendation.score}/99` : "";
      const reasons = Array.isArray(top.recommendation?.reasons) ? top.recommendation.reasons.filter(Boolean) : [];
      const primaryReason = String(reasons[0] || `phù hợp thoải mái cho ${top.soKhachToiDa || 2} khách và đang còn phòng trống`).replace(/[.]+$/, "");

      if (isAskingCheaper) {
        const oldPrice = Number(prevRoom?.gia || 0);
        const diff = oldPrice > newPrice ? oldPrice - newPrice : 0;
        if (diff > 0) {
          return {
            spoken: `Có ${roomName} tại ${hotel}, chỉ ${spokenPrice} một đêm. Bạn đặt căn này nhé?`,
            display: `Tiết kiệm hơn ${diff.toLocaleString("vi-VN")} đ/đêm → ${roomName} · ${hotel} · ${fullPrice}${score ? ` (${score})` : ""}. Lý do: ${primaryReason}.`
          };
        }
        return {
          spoken: `${roomName} giá ${spokenPrice} đã rẻ nhất khu này. Bạn đặt luôn chứ?`,
          display: `Phương án tối ưu giá hiện tại: ${roomName} · ${hotel} · ${fullPrice}. Nói “Đặt ngay” hoặc “Đổi địa điểm”.`
        };
      }

      if (isAskingHigher && prevRoom && newPrice > Number(prevRoom.gia || 0)) {
        return {
          spoken: `Có hạng sang ${roomName} tại ${hotel}, ${spokenPrice} một đêm. Bạn đặt căn này nhé?`,
          display: `Nâng cấp hạng phòng: ${roomName} · ${hotel} · ${fullPrice}${score ? ` (${score})` : ""}.`
        };
      }

      const filters = payload.extracted_filters || {};
      const hasSpecificArea = Boolean(filters.hotel_city || filters.dia_diem);
      if (isVagueBookingOnly && !hasSpecificArea) {
        return {
          spoken: `Gợi ý ${roomName} tại ${hotel}, ${spokenPrice} một đêm. Bạn muốn đi đâu và mấy người?`,
          display: `Gợi ý mở đầu: ${roomName} · ${hotel} · ${fullPrice}. Hãy nói Điểm đến, Số người, Ngày ở hoặc “Giới thiệu chi tiết phòng”.`
        };
      }

      const missingSignals = Array.isArray(decision?.requiredNextInputs) ? decision.requiredNextInputs : [];
      const altCount = Array.isArray(payload.recommendations?.alternatives) ? payload.recommendations.alternatives.length : 0;

      // Nothing matched every requirement: say so plainly, then still offer the nearest real room (never an empty promise).
      const relaxedNote =
        payload.recommendations?.fallback_level === "relaxed" ? String(payload.recommendations?.relaxed_note || "").trim() : "";
      if (relaxedNote) {
        return {
          spoken: `Chưa có phòng đúng hết yêu cầu. Gần nhất là ${roomName} tại ${hotel}${spokenAreaTail}, ${spokenPrice} một đêm, nhưng ${relaxedNote}. Bạn đặt phòng này hay đổi yêu cầu?`,
          display: `Chưa có phòng khớp hoàn toàn — gần nhất: ${roomName} · ${hotel} · ${fullPrice}. Chưa khớp: ${relaxedNote}. Nói “Đặt ngay” hoặc đổi ngân sách / số khách.`
        };
      }

      return {
        spoken: `Gợi ý ${roomName} tại ${hotel}${spokenAreaTail}, ${spokenPrice} một đêm. Bạn đặt ngay hay đổi phòng khác?`,
        display: `Đề xuất: ${roomName} · ${hotel} · ${fullPrice}${score ? ` (${score})` : ""}${altCount ? ` · +${altCount} lựa chọn khác` : ""}${services.length ? ` · +${services.length} dịch vụ` : ""}${missingSignals.length ? ` · Có thể bổ sung: ${missingSignals.join(", ")}` : ""}.`
      };
    }

    const title = String(payload.answer?.title || "").replace(/[.!?]+$/, "");
    const body = String(payload.answer?.body || payload.faq?.answer || "").replace(/[.!?]+$/, "");
    const bullets = Array.isArray(payload.answer?.bullets)
      ? payload.answer.bullets.slice(0, 2).map((b) => String(b || "").replace(/[.!?]+$/, "").trim()).filter(Boolean)
      : [];
    const primaryLine = body || title;
    const firstSentence = primaryLine.split(/(?<=[.!?])\s+/)[0] || primaryLine;
    const shortSpoken = (firstSentence.length > 135 ? `${firstSentence.slice(0, 132)}...` : firstSentence).replace(/[.!?]*$/, ".");
    return {
      spoken: shortSpoken,
      display: [title, body, bullets[0] || ""].filter(Boolean).join(" — ").slice(0, 260) || shortSpoken
    };
  }

  // ── Granular Single & Multi-Field Extractor (Room, Hotel, Form & Payment Fields) ─
  function tryAnswerGranularFieldQuestion(rawText, normText, pageKind, tailPrompt = "") {
    // Never intercept modification, search, navigation, or form-filling commands!
    // Avoid bare 1-word ASCII prefixes like `dien`, `bo`, `chinh`, `dat` that collide with Vietnamese nouns (`diện tích`, `điện thoại`, `bờ biển`, `chính sách`).
    if (
      /\b(tim phong|tim khach san|dat phong|dat ngay|chot phong|chon phong|doi phong|doi khach san|doi dia diem|doi sang|doi thanh|doi so|doi ten|doi ngay|chinh lai|sua lai|sua thong tin|nhap lai|cap nhat|loc phong|loc theo|them dich vu|bo dich vu|xoa o|xoa thong tin|dien thong tin|dien mau|dien nhanh|dien giup|dien ho|tiep tuc|lay ma qr|re hon|thap hon|cao cap hon|rong hon|phong khac)\b/.test(
        normText
      ) ||
      /^(tìm|đặt|chọn|lấy|đổi|chỉnh|sửa|lọc|thêm|bỏ|xóa|điền|nhập)\b/iu.test(String(rawText || "").trim()) ||
      /^(?:tim\s+(?:phong|khach san|resort|villa|homestay|cho nghi|giup|cho|o|tai|gan)|dat\s+(?:phong|ngay|luon|cho|coc|giup|them)|chon\s+(?:phong|phuong an|dich vu|ngay|loai|giuong|uu dai)|lay\s+(?:phong|phuong an|ma|dich vu)|doi\s+(?:phong|khach san|dia diem|sang|thanh|ngay|lich|so|ten|email|cccd|giuong|view)|chinh\s+(?:lai|so|ngay|ten|thong tin|gia)|sua\s+(?:lai|thong tin|so|ten|ngay|email|cccd|don)|loc\s+(?:phong|theo|gia|view|giuong|loai)|them\s+(?:dich vu|\d+|dem|ngay|nguoi|khach|phong|giuong)|bo\s+(?:dich vu|chon|ma|uu dai|khuyen mai)|xoa\s+(?:o|dich vu|thong tin|ho ten|ten|so|sdt|cccd|email|lich su)|dien\s+(?:thong tin|mau|nhanh|giup|ho|vao|ten|ho ten|so|sdt|cccd|email)|nhap\s+(?:lai|thong tin|ten|so|sdt|cccd|email))\b/.test(
        normText
      )
    ) {
      return false;
    }

    const roomCtx = inspectCurrentRoomContext();
    const form = document.getElementById("bookingForm") || document.getElementById("multiBookingForm") || document.getElementById("customerBookingEditForm");
    const answers = [];

    const hasQuestionSignal =
      String(rawText || "").includes("?") ||
      /\b(o dau|cho nao|duong nao|so may|bao nhieu|may|la gi|la ai|ten gi|gi|nao|the nao|nhu the nao|khong|ko|chua|bao xa|bao lau|dang dien|da dien)\b/.test(normText) ||
      /\b(cho\s+(?:toi|minh|em|anh|chi|xin|xem|biet)|xin\s+(?:dia chi|so|thong tin|gia|dien tich)|xem\s+(?:dia chi|dien tich|thong tin|loai giuong|suc chua|view|tien nghi|gia phong)|doc\s+(?:lai\s+)?(?:dia chi|gia|thong tin|tien nghi|so)|bao\s+(?:gia|dia chi)|hoi\s+(?:dia chi|gia|dien tich)|khong\s+biet|dau\s+co\s+cho)\b/.test(normText) ||
      /^(?:cho\s+(?:toi|minh|em|xin|xem|biet)\s+|xin\s+|xem\s+|doc\s+)?(dia chi|dien tich|loai giuong|kieu giuong|huong nhin|view phong|suc chua|gia phong|so phong|ma phong|hang phong|ten khach san|loai cho nghi|so tai khoan|ngan hang nhan|noi dung chuyen khoan)(\s+(?:phong|phong nay|khach san|khach san nay|di|nhe|nha|voi))*$/.test(normText);

    if (!hasQuestionSignal) return false;

    // A. Individual Filled Guest Form / Order / Payment Transfer Fields
    if (form || roomCtx?.booking) {
      const curName = form?.querySelector('[name="ten_khach"]')?.value?.trim() || roomCtx?.booking?.ten_khach || "";
      const curPhone = form?.querySelector('[name="sdt"]')?.value?.trim() || roomCtx?.booking?.sdt || "";
      const curCccd = form?.querySelector('[name="cccd"]')?.value?.trim() || roomCtx?.booking?.cccd || "";
      const curEmail = form?.querySelector('[name="email"]')?.value?.trim() || roomCtx?.booking?.email || "";
      const curGuests = form?.querySelector('[name="so_nguoi"]')?.value?.trim() || (roomCtx?.booking?.so_nguoi ? String(roomCtx.booking.so_nguoi) : "");
      const curCi = form?.querySelector('[name="ngay_nhan"]')?.value?.trim() || roomCtx?.booking?.ngay_nhan || "";
      const curCo = form?.querySelector('[name="ngay_tra"]')?.value?.trim() || roomCtx?.booking?.ngay_tra || "";

      if (/\b(ho ten|ten nguoi nhan|ten khach)\s+(?:dang dien|da dien|la gi|la ai)\b/.test(normText)) {
        answers.push(curName ? `Họ tên người nhận phòng đang điền là ${curName}.` : "Ô Họ và tên hiện đang để trống.");
      }
      if (/\b(so dien thoai|sdt)\s+(?:dang dien|da dien|la so may|la gi)\b/.test(normText)) {
        answers.push(curPhone ? `Số điện thoại trên đơn đang là ${curPhone}.` : "Ô Số điện thoại hiện chưa được điền.");
      }
      if (/\b(can cuoc|cccd|cmnd)\s+(?:dang dien|da dien|la so may|la gi)\b/.test(normText)) {
        answers.push(curCccd ? `Số căn cước trên đơn đang là ${curCccd}.` : "Ô Căn cước công dân hiện chưa được điền.");
      }
      if (/\b(email|mail)\s+(?:dang dien|da dien|la gi)\b/.test(normText)) {
        answers.push(curEmail ? `Địa chỉ Email nhận phiếu đang là ${curEmail}.` : "Ô Email hiện chưa được điền.");
      }
      if (/\b(ngay nhan phong|ngay den)\s+(?:dang dien|da chon|la ngay may|la ngay nao|la bao nhieu)\b/.test(normText)) {
        answers.push(curCi ? `Ngày nhận phòng trên đơn là ${formatViDateLabel(curCi)}.` : "Bạn chưa chọn ngày nhận phòng.");
      }
      if (/\b(ngay tra phong|ngay ve)\s+(?:dang dien|da chon|la ngay may|la ngay nao|la bao nhieu)\b/.test(normText)) {
        answers.push(curCo ? `Ngày trả phòng trên đơn là ${formatViDateLabel(curCo)}.` : "Bạn chưa chọn ngày trả phòng.");
      }
      if (/\b(dang dat may dem|o may dem|bao nhieu dem)\b/.test(normText) && curCi && curCo) {
        answers.push(`Kỳ lưu trú đang chọn là ${diffNights(curCi, curCo)} đêm, từ ${formatViDateLabel(curCi)} đến ${formatViDateLabel(curCo)}.`);
      }
      if (/\b(so nguoi dang dien|dang dat cho may nguoi|dang de may nguoi)\b/.test(normText) && curGuests) {
        answers.push(`Số lượng khách trên đơn hiện là ${curGuests} người.`);
      }
      if (/\b(dang chon dich vu nao|da chon dich vu gi|dich vu da chon)\b/.test(normText)) {
        const activeSvcs = getDomServicesList().filter((s) => Number(s.qtyInput?.value || 0) > 0);
        answers.push(
          activeSvcs.length
            ? `Bạn đang chọn: ${activeSvcs.map((s) => `${s.qtyInput.value} suất ${s.name}`).join(", ")}.`
            : "Hiện đơn chưa chọn dịch vụ bổ sung nào."
        );
      }
    }

    if (pageKind === "payment" && roomCtx?.transfer) {
      const tr = roomCtx.transfer;
      if (/\b(ngan hang nao|ngan hang gi|ten ngan hang|ngan hang nhan)\b/.test(normText) && tr.bankName) {
        answers.push(`Ngân hàng nhận chuyển khoản là ${tr.bankName}.`);
      }
      if (/\b(so tai khoan|stk)\b/.test(normText) && tr.accountNo) {
        answers.push(`Số tài khoản nhận đặt cọc là ${speakDigitGroups(tr.accountNo, [4, 4, 4])} (hiển thị: ${tr.accountNo}).`);
      }
      if (/\b(chu tai khoan|ten tai khoan|nguoi thu huong)\b/.test(normText) && tr.accountName) {
        answers.push(`Chủ tài khoản thụ hưởng là ${tr.accountName}.`);
      }
      if (/\b(noi dung chuyen khoan)\b/.test(normText) && tr.content) {
        answers.push(`Nội dung chuyển khoản chính xác là ${tr.content}.`);
      }
      if (/\b(con bao nhieu phut|con may phut|thoi gian giu phong|con bao lau)\b/.test(normText)) {
        const cd = document.getElementById("countdown")?.textContent?.trim() || "10 phút";
        answers.push(`Thời gian giữ phòng của mã QR còn lại là ${cd}.`);
      }
      if (/\b(con lai bao nhieu|tra sau bao nhieu|thanh toan khi tra phong)\b/.test(normText) && roomCtx.summary?.remainingFormatted) {
        answers.push(`Số tiền 50% còn lại thanh toán khi trả phòng là ${roomCtx.summary.remainingFormatted}.`);
      }
    }

    // B. Granular Room & Hotel Property Fields (works on both open room pages AND AI-recommended rooms on any page)
    if (roomCtx && (roomCtx.source === "page" || roomCtx.source === "ai")) {
      const hotel = roomCtx.khachSan || "khách sạn";
      const roomName = `${roomCtx.loaiPhong || "Phòng"}${roomCtx.soPhong ? ` mã ${roomCtx.soPhong}` : ""}`.trim();
      const addr = roomCtx.diaChi || [roomCtx.quanHuyen, roomCtx.tinhThanh].filter(Boolean).join(", ");

      if (
        /\b(dia chi|so nha|duong nao|pho nao|phuong nao|quan nao|toa lac|nam o dau|dau co cho dia chi)\b/.test(normText) ||
        /\b(khach san|resort|homestay|villa|cho nghi|phong)(?:\s+nay)?\s+(?:nam\s+)?o\s+(?:dau|cho nao)\b/.test(normText) ||
        /^(?:dia chi\s+)?o\s+dau(?:\s+vay|\s+the|\s+a|\s+nhi)?$/.test(normText)
      ) {
        const nearTail = roomCtx.nearbyPlaceName && roomCtx.nearbyDistanceLabel
          ? `, cách ${roomCtx.nearbyPlaceName} khoảng ${roomCtx.nearbyDistanceLabel}`
          : "";
        answers.push(addr ? `Địa chỉ của ${hotel} là: ${addr}${nearTail}.` : `${hotel} tọa lạc tại khu vực ${roomCtx.tinhThanh || "trung tâm"}.`);
      }
      if (/\b(ten khach san|khach san ten gi|ten resort|ten homestay|ten cho nghi|thuoc khach san nao|nam o cai khach san nao|nam o khach san nao|o cai khach san nao|o khach san nao|cua khach san nao|khach san nao)\b/.test(normText)) {
        const addrHint = addr ? ` tại địa chỉ ${addr}` : "";
        answers.push(`Phòng bạn đang xem thuộc ${hotel}${roomCtx.loaiLuuTruTen ? ` (${roomCtx.loaiLuuTruTen})` : ""}${addrHint}.`);
      }
      if (/\b(loai cho nghi|loai hinh luu tru|la khach san hay|la resort hay)\b/.test(normText)) {
        answers.push(`${hotel} thuộc loại hình ${roomCtx.loaiLuuTruTen || "Khách sạn"}.`);
      }
      if (/\b(so phong|ma phong|phong so may)\b/.test(normText)) {
        answers.push(`Mã số phòng là ${roomCtx.soPhong || `#${roomCtx.id}`} (${roomCtx.loaiPhong || "Phòng nghỉ"}).`);
      }
      if (/\b(hang phong|loai phong|phong hang gi|phong loai gi)\b/.test(normText)) {
        answers.push(`Đây là hạng ${roomCtx.loaiPhong || "Phòng tiêu chuẩn"}${roomCtx.soPhong ? `, mã phòng ${roomCtx.soPhong}` : ""}.`);
      }
      if (/\b(dien tich|bao nhieu met vuong|met vuong|m2|rong bao nhieu)\b/.test(normText)) {
        answers.push(
          Number(roomCtx.dienTich) > 0
            ? `${roomName} có diện tích ${Number(roomCtx.dienTich)} mét vuông.`
            : `${roomName} có không gian lưu trú rộng rãi, thoáng sáng.`
        );
      }
      if (/\b(tang may|o tang nao|vi tri phong)\b/.test(normText)) {
        const pos = roomCtx.vitri && roomCtx.vitri !== roomCtx.diaChi ? roomCtx.vitri : `khu lưu trú chính tại ${addr || hotel}`;
        answers.push(`Vị trí của ${roomName}: ${pos}.`);
      }
      if (/\b(loai giuong|kieu giuong|giuong gi|may giuong|giuong the nao|giuong sao|giuong don hay|giuong doi hay)\b/.test(normText)) {
        answers.push(`${roomName} được trang bị ${roomCtx.loaiGiuong || "giường tiêu chuẩn sạch êm"}.`);
      }
      if (/\b(huong nhin|tam nhin|view gi|view nao|view sao|view the nao|view huong nao|nhin ra dau|co view bien khong)\b/.test(normText)) {
        answers.push(`${roomName} có tầm nhìn ${(roomCtx.viewPhong || "thoáng mát").toLowerCase()}.`);
      }
      if (/\b(toi da may nguoi|toi da bao nhieu|o duoc may nguoi|may nguoi o duoc|o duoc bao nhieu|suc chua|so nguoi toi da)\b/.test(normText)) {
        answers.push(`${roomName} ở được tối đa ${roomCtx.soKhachToiDa || 2} khách.`);
      }
      if (/\b(gia phong|don gia|gia bao nhieu|gia sao|gia the nao|bao nhieu tien|bao nhieu mot dem|mot dem bao nhieu)\b/.test(normText) && !/\b(gia tour|gia dich vu)\b/.test(normText)) {
        const dealTail = roomCtx.deal?.hasPromotion
          ? `, áp ưu đãi ${roomCtx.deal.label} giảm ${roomCtx.deal.savingLabel} còn khoảng ${roomCtx.deal.finalTotalFormatted} một đêm`
          : "";
        answers.push(`Giá niêm yết của ${roomName} là ${formatSpokenVnd(roomCtx.gia) || roomCtx.priceLabel} một đêm${dealTail}.`);
      }
      if (/\b(cach bao xa|bao xa|bao nhieu km|di mat bao lau|gan diem nao|khoang cach)\b/.test(normText)) {
        if (roomCtx.userDistanceLabel) {
          answers.push(`${hotel} cách vị trí của bạn khoảng ${roomCtx.userDistanceLabel}.`);
        } else if (roomCtx.nearbyPlaceName && roomCtx.nearbyDistanceLabel) {
          answers.push(`${hotel} cách ${roomCtx.nearbyPlaceName} khoảng ${roomCtx.nearbyDistanceLabel}${roomCtx.nearbyTravelTimeLabel ? `, đi tầm ${roomCtx.nearbyTravelTimeLabel}` : ""}.`);
        } else if (addr) {
          answers.push(`${hotel} nằm tại ${addr}.`);
        }
      }
      if (
        /\b(tien nghi|trang bi gi|co wifi|co mang|co dieu hoa|co may lanh|co tivi|co tv|co nuoc nong|co ho boi|co be boi|co bai dau xe|dau xe o to|gui xe|co thang may|co ban cong)\b/.test(
          normText
        )
      ) {
        const noteFold = normalizeVi(`${roomCtx.ghiChu || ""} ${(roomCtx.highlights || []).join(" ")} ${roomCtx.loaiLuuTruTen || ""}`);
        const specificChecks = [];
        if (/\b(wifi|mang)\b/.test(normText)) specificChecks.push("có Wi-Fi tốc độ cao miễn phí");
        if (/\b(dieu hoa|may lanh)\b/.test(normText)) specificChecks.push("có điều hòa 2 chiều");
        if (/\b(tivi|tv)\b/.test(normText)) specificChecks.push("có Smart TV màn hình phẳng");
        if (/\b(nuoc nong|phong tam)\b/.test(normText)) specificChecks.push("có phòng tắm riêng nước nóng 24 trên 7");
        if (/\b(ho boi|be boi)\b/.test(normText)) {
          specificChecks.push(
            /\b(ho boi|be boi|resort|villa|biet thu|khu nghi duong)\b/.test(noteFold)
              ? "khu lưu trú có hồ bơi và đầy đủ tiện nghi nghỉ dưỡng, Wi-Fi tốc độ cao"
              : "phòng trang bị đầy đủ tiện nghi lưu trú trong phòng và Wi-Fi tốc độ cao (nếu cần hồ bơi riêng bạn có thể chọn Resort hoặc Villa)"
          );
        }
        if (/\b(bai dau xe|dau xe|gui xe|o to)\b/.test(normText)) specificChecks.push("hỗ trợ khu vực gửi xe và bãi đỗ ô tô tại khuôn viên lễ tân");
        if (/\b(thang may)\b/.test(normText)) specificChecks.push("hỗ trợ di chuyển thuận tiện và lễ tân trực 24 trên 7");
        answers.push(
          specificChecks.length
            ? `${roomName} tại ${hotel}: ${specificChecks.join(", ")}.`
            : `${roomName} trang bị đầy đủ tiện nghi: điều hòa 2 chiều, Wi-Fi tốc độ cao miễn phí, Smart TV, phòng tắm riêng nước nóng 24 trên 7 và trà nước mỗi ngày.`
        );
      }
      if (/\b(so tong dai|hotline|so dien thoai ho tro|so zalo|email ho tro)\b/.test(normText)) {
        answers.push("Tổng đài hỗ trợ 24 trên 7 là 1900 1234 567, Zalo trực tiếp 0333 204 860, Email reservation@bentobooking.vn.");
      }
    }

    if (answers.length > 0) {
      const combined = answers.join(" ");
      speak(`${combined}${tailPrompt}`, {
        displayText: combined
      });
      return true;
    }
    return false;
  }

  // ── Room Detail & Recommendation Reason Narrators ───────────────────────────
  async function handleIntroduceRoomDetail() {
    let ctx = inspectCurrentRoomContext();
    if (!ctx) {
      await askVoiceConcierge("Gợi ý phòng nổi bật cho tôi", { internal: true });
      ctx = inspectCurrentRoomContext();
    }
    if (!ctx) {
      speak("Chưa chọn phòng. Bạn muốn tìm phòng ở đâu và mấy người?");
      return;
    }

    if (ctx.source === "ai") {
      speak(
        `${ctx.loaiPhong} ${ctx.soPhong} tại ${ctx.khachSan}, ${formatSpokenVnd(ctx.gia)} một đêm, tối đa ${ctx.soKhachToiDa} khách. Bạn đặt ngay chứ?`,
        {
          displayText: `Chi tiết ${ctx.title} · Giá ${ctx.priceLabel} · Tối đa ${ctx.soKhachToiDa} khách · ${ctx.loaiGiuong} · View ${ctx.viewPhong}.`
        }
      );
      return;
    }

    speak(
      `${ctx.title}, giá ${formatSpokenVnd(ctx.gia) || ctx.priceLabel} một đêm. Bạn muốn đặt phòng này không?`,
      {
        displayText: `Giới thiệu: ${ctx.title} · ${ctx.priceLabel}. ${ctx.description ? ctx.description.slice(0, 140) : ""}`
      }
    );
  }

  function handleExplainRecommendationReason() {
    const payload = getLatestVoiceRecommendedPayload() || getLatestVoicePayload();
    const top = payload?.recommendations?.top_pick;
    if (!top) {
      const ctx = inspectCurrentRoomContext();
      if (ctx) {
        speak(
          `${ctx.title} giá ${formatSpokenVnd(ctx.gia) || ctx.priceLabel}, đang còn trống. Bạn đặt luôn nhé?`
        );
        return;
      }
      speak("Chưa có phòng đề xuất. Bạn muốn đi đâu và mấy người?");
      return;
    }

    const hotel = String(top.khachSanDisplay || top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "");
    const reasons = Array.isArray(top.recommendation?.reasons) ? top.recommendation.reasons.filter(Boolean) : [];
    const badges = Array.isArray(top.recommendation?.badges) ? top.recommendation.badges.filter(Boolean) : [];
    const score = top.recommendation?.score || 85;
    const topReason = reasons[0]
      ? String(reasons[0]).replace(/[.]+$/, "")
      : `vừa ${top.soKhachToiDa || 2} khách, giá tốt ${formatSpokenVnd(top.gia)}`;

    speak(
      `Phòng đạt ${score} điểm vì ${topReason}. Bạn đặt ngay nhé?`,
      {
        displayText: `Lý do đề xuất ${top.loaiPhong || ""} ${top.soPhong || ""} tại ${hotel} (${score}/99): ${reasons.slice(0, 3).join(" · ") || badges.join(" · ") || "Khớp tiêu chí lưu trú & sẵn sàng nhận phòng"}.`
      }
    );
  }

  // ── Live Stay Cost Estimator & Alternative Room Comparator ──────────────────
  function handleEstimateStayCost(normText) {
    const ctx = inspectCurrentRoomContext();
    if (!ctx || !Number(ctx.gia)) return false;
    const expanded = replaceSpokenNumbersInText(normText);
    const nightsMatch = expanded.match(/\b(\d{1,2})\s*(?:dem|ngay)\b/);
    const curIn = document.querySelector('input[name="ngay_nhan"]')?.value || "";
    const curOut = document.querySelector('input[name="ngay_tra"]')?.value || "";
    const nights = nightsMatch
      ? Math.max(1, Math.min(30, Number(nightsMatch[1])))
      : (curIn && curOut ? diffNights(curIn, curOut) : 1);
    const gross = Number(ctx.gia) * nights;
    const deposit = Math.round(gross * 0.5);
    speak(
      `Ở ${nights} đêm tạm tính ${formatSpokenVnd(gross)}, cọc ${formatSpokenVnd(deposit)}. Bạn đặt luôn nhé?`,
      {
        displayText: `Tạm tính ${nights} đêm (${ctx.title}): ${gross.toLocaleString("vi-VN")} đ · Đặt cọc 50%: ${deposit.toLocaleString("vi-VN")} đ.`
      }
    );
    return true;
  }

  function handleCompareOrListAlternatives(normText) {
    // 1. Compare visible cards on /booking/search if on search page
    if (detectPageKind() === "search") {
      const cards = Array.from(document.querySelectorAll(".room-grid-fresh article, .room-card"));
      if (cards.length >= 2) {
        const exp = replaceSpokenNumbersInText(normText);
        const pairM = exp.match(/phong\s*(?:so\s*)?(\d{1,2})\s*(?:va|voi)\s*(?:phong\s*(?:so\s*)?)?(\d{1,2})/);
        const i1 = pairM ? Math.max(0, Number(pairM[1]) - 1) : 0;
        const i2 = pairM ? Math.max(0, Number(pairM[2]) - 1) : 1;
        const c1 = cards[i1];
        const c2 = cards[i2];
        if (c1 && c2) {
          const readCard = (c, idx) => {
            const title = c.querySelector("h3, h2")?.textContent?.replace(/\s+/g, " ").trim() || `Phòng số ${idx + 1}`;
            const priceTxt = (c.textContent.match(/(\d{1,3}(?:\.\d{3})+)\s*(?:đ|₫)/i) || [])[0] || "";
            const numPrice = Number(priceTxt.replace(/[^\d]/g, "")) || 0;
            return { title, priceTxt, numPrice };
          };
          const r1 = readCard(c1, i1);
          const r2 = readCard(c2, i2);
          flashElement(c1);
          speak(
            `Số ${i1 + 1} giá ${formatSpokenVnd(r1.numPrice) || r1.priceTxt}, số ${i2 + 1} giá ${formatSpokenVnd(r2.numPrice) || r2.priceTxt}. Bạn đặt số mấy?`,
            {
              displayText: `So sánh: #${i1 + 1} ${r1.title} (${r1.priceTxt}) vs #${i2 + 1} ${r2.title} (${r2.priceTxt}).`
            }
          );
          return true;
        }
      }
    }

    // 2. Compare AI top_pick vs alternatives
    const payload = getLatestVoiceRecommendedPayload() || getLatestVoicePayload();
    const top = payload?.recommendations?.top_pick;
    const alts = getVoiceAlternatives();
    if (!top || !alts.length) return false;

    const altShort = alts.slice(0, 2).map((a, idx) => `số ${idx + 2} ${a.loaiPhong || "Phòng"} ${formatSpokenVnd(a.gia)}`).join(", ");

    speak(
      `Ngoài ra còn ${altShort}. Bạn chọn phương án mấy?`,
      {
        displayText: `Phương án khác: ${alts.slice(0, 3).map((a, i) => `#${i + 2} ${a.loaiPhong} ${a.soPhong} (${Number(a.gia || 0).toLocaleString("vi-VN")} đ)`).join(" · ")}.`
      }
    );
    return true;
  }

  // ── Multi-Page Specialized Voice Controllers (Search, Invoice, Promo, Tour, News, Customer Portal) ─
  function handleMultiPageSpecializedVoice(pageKind, rawText, normText) {
    const expanded = replaceSpokenNumbersInText(normText);

    // A. INVOICE PAGE (/booking/invoice/:id)
    if (pageKind === "invoice") {
      if (/\b(in hoa don|luu pdf|tai pdf|xuat pdf|in phieu)\b/.test(normText)) {
        speak("Đang mở hộp thoại in và lưu phiếu PDF cho bạn.", {
          autoListen: false,
          onDone: () => window.print()
        });
        return true;
      }
      if (/\b(dat them dich vu|goi them dich vu|them an sang|them xe don)\b/.test(normText)) {
        const svcLink = document.querySelector('a[href^="/customer/services"]');
        if (svcLink) {
          navigateWithVoice(svcLink.getAttribute("href"), "Đang chuyển sang trang đặt thêm dịch vụ bổ sung cho đơn của bạn.");
          return true;
        }
      }
      if (/\b(doc|tom tat|chi tiet|kiem tra|bao nhieu tien|con lai)\b/.test(normText)) {
        const code = document.querySelector(".invoice-code-box strong")?.textContent?.trim() || "";
        const total = document.querySelector(".invoice-ledger__row--total strong")?.textContent?.trim() || "";
        const paid = document.querySelector(".invoice-ledger__row--paid strong")?.textContent?.trim() || "";
        const remain = document.querySelector(".invoice-ledger__row--remain strong")?.textContent?.trim() || "";
        const roomTitle = document.querySelector(".invoice-room h3")?.textContent?.replace(/\s+/g, " ").trim() || "";
        speak(
          `Tóm tắt phiếu xác nhận mã ${code}: ${roomTitle ? `Phòng ${roomTitle}, ` : ""}tổng giá trị đơn là ${total}, đã thanh toán đặt cọc ${paid}, số tiền còn lại khi trả phòng là ${remain}. Bạn có thể nói In hóa đơn, Đặt thêm dịch vụ, hoặc Xem đơn đã đặt nhé!`
        );
        return true;
      }
    }

    // B. SEARCH PAGE (/booking/search)
    if (pageKind === "search") {
      if (/\b(xoa bo loc|xoa loc|bo loc|hien tat ca phong)\b/.test(normText)) {
        navigateWithVoice("/booking/search", "Đã xóa toàn bộ bộ lọc để hiển thị lại danh sách phòng trống.");
        return true;
      }
      const sortForm = document.getElementById("bookingSearchForm");
      const sortSel = sortForm?.querySelector('select[name="sort_by"]');
      if (sortForm && sortSel && /\b(sap xep|xep theo|uu tien)\b/.test(normText)) {
        let nextSort = "";
        let sortDesc = "";
        if (/\b(gia thap|re nhat|re truoc|tang dan)\b/.test(normText)) {
          nextSort = "price_asc";
          sortDesc = "giá từ thấp đến cao";
        } else if (/\b(gia cao|dat nhat|cao truoc|giam dan)\b/.test(normText)) {
          nextSort = "price_desc";
          sortDesc = "giá từ cao xuống thấp";
        } else if (/\b(du cho|suc chua|so nguoi)\b/.test(normText)) {
          nextSort = "capacity_fit";
          sortDesc = "đúng sức chứa số người";
        } else if (/\b(phu hop nhat|de xuat|ai)\b/.test(normText)) {
          nextSort = "ai";
          sortDesc = "mức độ phù hợp AI";
        }
        if (nextSort) {
          sortSel.value = nextSort;
          navigateWithVoice(`/booking/search?${new URLSearchParams(new FormData(sortForm)).toString()}`, `Đang sắp xếp danh sách phòng theo ${sortDesc}!`);
          return true;
        }
      }
      if (/\b(doc cac phong|doc danh sach phong|co may phong|co bao nhieu phong|tren trang co gi)\b/.test(normText)) {
        const cards = Array.from(document.querySelectorAll(".room-grid-fresh article, .room-card"));
        if (!cards.length) {
          speak("Hiện trên trang chưa có phòng khớp bộ lọc. Bạn có thể nói Xóa bộ lọc hoặc nói điểm đến khác để mình tìm lại nhé!");
          return true;
        }
        const top3 = cards.slice(0, 3).map((c, idx) => {
          const t = c.querySelector("h3, h2")?.textContent?.replace(/\s+/g, " ").trim() || `Phòng ${idx + 1}`;
          const p = (c.textContent.match(/(\d{1,3}(?:\.\d{3})+)\s*(?:đ|₫)/i) || [])[0] || "";
          return `số ${idx + 1} là ${t} giá ${p}`;
        }).join("; ");
        speak(`Trên màn hình hiện có ${cards.length} phòng còn trống. Nổi bật gồm: ${top3}. Bạn muốn nói Đặt phòng số 1, Xem chi tiết phòng số 1, hay So sánh phòng 1 và phòng 2?`);
        return true;
      }
      const detailIdxM = expanded.match(/\b(?:xem\s+)?chi\s+tiet\s+phong\s+(?:so\s+|thu\s+)?(\d{1,2})\b/);
      if (detailIdxM) {
        const idx = Math.max(1, Number(detailIdxM[1])) - 1;
        const detailLinks = Array.from(document.querySelectorAll('main a[href^="/booking/rooms/"][href*="/detail"]'));
        if (detailLinks[idx]) {
          flashElement(detailLinks[idx]);
          navigateWithVoice(detailLinks[idx].getAttribute("href"), `Đang mở trang chi tiết phòng số ${idx + 1} cho bạn.`);
          return true;
        }
      }
      if (/\b(dat phong re nhat|chon phong re nhat)\b/.test(normText)) {
        const cards = Array.from(document.querySelectorAll(".room-grid-fresh article, .room-card"));
        let bestLink = null;
        let bestPrice = Infinity;
        let bestTitle = "";
        for (const c of cards) {
          const pMatch = c.textContent.match(/(\d{1,3}(?:\.\d{3})+)\s*(?:đ|₫)/i);
          const price = pMatch ? Number(pMatch[1].replace(/[^\d]/g, "")) : Infinity;
          const link = c.querySelector('a[href^="/booking/rooms/"]:not([href*="/detail"])');
          if (link && price < bestPrice) {
            bestPrice = price;
            bestLink = link;
            bestTitle = c.querySelector("h3, h2")?.textContent?.replace(/\s+/g, " ").trim() || "phòng rẻ nhất";
          }
        }
        if (bestLink) {
          flashElement(bestLink);
          navigateWithVoice(bestLink.getAttribute("href"), `Đang mở biểu mẫu đặt ${bestTitle} có giá thấp nhất trên trang là ${formatSpokenVnd(bestPrice)} một đêm!`);
          return true;
        }
      }
      // Direct search filter command ("lọc phòng hướng biển", "chỉ hiện resort giường king", "lọc hạng villa dưới 25 nghìn")
      if (sortForm && /\b(loc\s+phong|chi\s+hien|chi\s+xem|loc\s+theo|doi\s+bo\s+loc)\b/.test(normText)) {
        let changed = false;
        const viewInput = sortForm.querySelector('[name="view_phong"]');
        const typeInput = sortForm.querySelector('[name="loai_phong"]');
        const stayInput = sortForm.querySelector('[name="loai_luu_tru"]');
        const bedInput = sortForm.querySelector('[name="loai_giuong"]');
        const guestInput = sortForm.querySelector('[name="so_khach"]');
        const budgetInput = sortForm.querySelector('[name="gia_goi_y"]');
        if (stayInput) {
          if (/\bresort|khu nghi duong\b/.test(normText)) { stayInput.value = "RESORT"; changed = true; }
          else if (/\bhomestay\b/.test(normText)) { stayInput.value = "HOMESTAY"; changed = true; }
          else if (/\bpenthouse\b/.test(normText)) { stayInput.value = "PENTHOUSE"; changed = true; }
          else if (/\bkhach san|hotel\b/.test(normText)) { stayInput.value = "HOTEL"; changed = true; }
        }
        if (viewInput) {
          if (/\bbien\b/.test(normText)) { viewInput.value = "Biển"; changed = true; }
          else if (/\bho boi\b/.test(normText)) { viewInput.value = "Hồ bơi"; changed = true; }
          else if (/\bpho co\b/.test(normText)) { viewInput.value = "Phố cổ"; changed = true; }
          else if (/\bvuon\b/.test(normText)) { viewInput.value = "Vườn"; changed = true; }
          else if (/\bsong\b/.test(normText)) { viewInput.value = "Sông"; changed = true; }
          else if (/\bthanh pho\b/.test(normText)) { viewInput.value = "Thành phố"; changed = true; }
        }
        if (typeInput) {
          if (/\bvilla|biet thu\b/.test(normText)) { typeInput.value = "Villa"; changed = true; }
          else if (/\bsuite\b/.test(normText)) { typeInput.value = "Suite"; changed = true; }
          else if (/\bdeluxe\b/.test(normText)) { typeInput.value = "Deluxe"; changed = true; }
          else if (/\bfamily|gia dinh\b/.test(normText)) { typeInput.value = "Family"; changed = true; }
          else if (/\bstandard|tieu chuan\b/.test(normText)) { typeInput.value = "Standard"; changed = true; }
          else if (/\bvip\b/.test(normText)) { typeInput.value = "VIP"; changed = true; }
          else if (/\bpenthouse\b/.test(normText)) { typeInput.value = "Penthouse"; changed = true; }
        }
        if (bedInput) {
          if (/\bking|co lon\b/.test(normText)) { bedInput.value = "King"; changed = true; }
          else if (/\bqueen\b/.test(normText)) { bedInput.value = "Queen"; changed = true; }
          else if (/\btwin|2 giuong|hai giuong\b/.test(normText)) { bedInput.value = "Twin"; changed = true; }
          else if (/\bgiuong don|single\b/.test(normText)) { bedInput.value = "Single"; changed = true; }
          else if (/\bgiuong doi|double\b/.test(normText)) { bedInput.value = "Double"; changed = true; }
        }
        const gM = expanded.match(/\b(\d{1,2})\s*(?:nguoi|khach)\b/);
        if (gM && guestInput) { guestInput.value = gM[1]; changed = true; }
        const bVal = parseSpokenBudgetVnd(rawText, normText);
        if (bVal > 0 && budgetInput) { budgetInput.value = String(bVal); changed = true; }
        if (changed) {
          navigateWithVoice(`/booking/search?${new URLSearchParams(new FormData(sortForm)).toString()}`, "Đang áp dụng bộ lọc phòng trực tiếp trên danh sách tìm kiếm!");
          return true;
        }
      }
    }

    // C. PROMOTIONS PAGE (/promotions)
    if (pageKind === "promotions") {
      if (/\b(loc|xem|hien)\b.*\b(phan tram|%)\b/.test(normText)) {
        const chip = document.querySelector('[data-promo-filter="PERCENT"]');
        if (chip) { chip.click(); flashElement(chip); speak("Đã lọc các chương trình giảm giá theo phần trăm."); return true; }
      }
      if (/\b(loc|xem|hien)\b.*\b(tien mat|tru thang|co dinh)\b/.test(normText)) {
        const chip = document.querySelector('[data-promo-filter="FIXED"]');
        if (chip) { chip.click(); flashElement(chip); speak("Đã lọc các chương trình trừ thẳng tiền mặt."); return true; }
      }
      if (/\b(tat ca uu dai|hien tat ca)\b/.test(normText)) {
        const chip = document.querySelector('[data-promo-filter="all"]');
        if (chip) { chip.click(); flashElement(chip); speak("Đã hiển thị tất cả ưu đãi đang mở."); return true; }
      }
      if (/\b(doc|co nhung|danh sach)\b.*\b(uu dai|khuyen mai|giam gia)\b/.test(normText)) {
        const cards = Array.from(document.querySelectorAll("[data-promo-card]")).filter((c) => !c.hidden && c.style.display !== "none");
        if (!cards.length) {
          speak("Hiện chưa có chương trình khuyến mãi nào đang mở trong mục này.");
          return true;
        }
        const summary = cards.slice(0, 4).map((c, idx) => {
          const name = c.querySelector("h2, h3")?.textContent?.trim() || `Ưu đãi ${idx + 1}`;
          const disc = c.querySelector(".promo-deal-discount")?.textContent?.trim() || "";
          return `số ${idx + 1} là ${name} (${disc})`;
        }).join("; ");
        speak(`Hiện có ${cards.length} chương trình ưu đãi đang áp dụng: ${summary}. Bạn nói Áp dụng ưu đãi số 1 để đi chọn phòng ngay nhé!`);
        return true;
      }
      const applyM = expanded.match(/\b(?:ap dung|chon|dung)\s+(?:uu dai|khuyen mai|ma)\s+(?:so\s+|thu\s+)?(\d{1,2})\b/);
      if (applyM) {
        const idx = Math.max(1, Number(applyM[1])) - 1;
        const btns = Array.from(document.querySelectorAll("[data-promo-card] a.promo-apply-btn, [data-promo-card] a[href*='/booking/']"));
        if (btns[idx]) {
          flashElement(btns[idx]);
          navigateWithVoice(btns[idx].getAttribute("href"), `Đang chuyển sang chọn phòng kèm ưu đãi số ${idx + 1}!`);
          return true;
        }
      }
    }

    // D. TOURS LIST & TOUR DETAIL (/tours, /tours/:slug)
    if (pageKind === "tours-list") {
      if (/\b(doc|danh sach|co nhung)\b.*\btour\b/.test(normText)) {
        const cards = Array.from(document.querySelectorAll('main a[href^="/tours/"]')).slice(0, 4);
        if (cards.length) {
          const list = cards.map((a, i) => `số ${i + 1}: ${a.textContent.replace(/\s+/g, " ").trim().slice(0, 65)}`).join("; ");
          speak(`Một số gói tour nổi bật trên trang gồm: ${list}. Bạn nói Mở tour số 1 để xem lịch trình và đăng ký nhé!`);
          return true;
        }
      }
      const openTourM = expanded.match(/\b(?:mo|xem|chon|dat)\s+tour\s+(?:so\s+|thu\s+)?(\d{1,2})\b/);
      if (openTourM) {
        const idx = Math.max(1, Number(openTourM[1])) - 1;
        const links = Array.from(new Set(Array.from(document.querySelectorAll('main a[href^="/tours/"]:not([href="/tours"])')).map((a) => a.getAttribute("href"))));
        if (links[idx]) {
          navigateWithVoice(links[idx], `Đang mở chi tiết gói tour số ${idx + 1}.`);
          return true;
        }
      }
    }

    if (pageKind === "tour-detail") {
      const tourForm = document.querySelector("form.tour-form");
      if (/\b(gioi thieu tour|chi tiet tour|tour nay co gi|gia tour)\b/.test(normText)) {
        const title = document.querySelector("main h1")?.textContent?.trim() || "gói tour";
        const price = document.querySelector(".tour-price")?.textContent?.replace(/\s+/g, " ").trim() || "";
        speak(`Đây là ${title}, mức giá ${price}. Bạn có thể đọc Họ tên, Số điện thoại, số người đi và ngày khởi hành để mình điền thẳng vào phiếu đăng ký tour nhé!`);
        return true;
      }
      if (tourForm) {
        const tName = tourForm.querySelector('[name="hoten"]');
        const tPhone = tourForm.querySelector('[name="sdt"]');
        const tGuests = tourForm.querySelector('[name="songuoi"]');
        const tDate = tourForm.querySelector('[name="ngaydi"]');
        const tEmail = tourForm.querySelector('[name="email"]');
        const tNote = tourForm.querySelector('[name="ghichu"]');

        if (/\b(dien thong tin mau|dien mau)\b/.test(normText)) {
          const sfx = String(Math.floor(100000 + (Date.now() % 899999)));
          if (tName && !tName.value.trim()) setInputValue(tName, "Võ Nhật Trường");
          if (tPhone && !tPhone.value.trim()) setInputValue(tPhone, `0968${sfx}`);
          if (tGuests) setInputValue(tGuests, "2");
          if (tDate && !tDate.value) setInputValue(tDate, toIsoDate(addDays(new Date(), 3)));
          if (tEmail && !tEmail.value.trim()) setInputValue(tEmail, `khachtour.${sfx}@gmail.com`);
          speak("Đã điền thông tin đăng ký tour mẫu. Bạn nói Gửi đăng ký đi tour để hoàn tất nhé!");
          return true;
        }

        const filled = [];
        const digits = parseSpokenDigits(rawText);
        const ph = digits.match(/0\d{9}/)?.[0];
        if (ph && tPhone) { setInputValue(tPhone, ph); filled.push(`SĐT ${ph}`); }
        const em = parseSpokenEmail(rawText);
        if (em && tEmail) { setInputValue(tEmail, em); filled.push(`email ${em}`); }
        const gM = expanded.match(/\b(\d{1,2})\s*(?:nguoi|khach)\b/);
        if (gM && tGuests) { setInputValue(tGuests, gM[1]); filled.push(`${gM[1]} người`); }
        const dParsed = parseNaturalStayDates(rawText, normText, "");
        if (dParsed && tDate) { setInputValue(tDate, dParsed.checkin); filled.push(`ngày đi ${formatViDateLabel(dParsed.checkin)}`); }
        const nM = rawText.match(/(?:họ\s*(?:và\s*)?tên|mình\s*tên|\btên(?:\s+(?:tôi|mình|khách))?)\s*(?:là|:)?\s*([A-Za-zÀ-ỹ][^\d,@;]{1,45}?)(?=\s*(?:,|;|\bsố\s*điện\s*thoại\b|\bsđt\b|\bsdt\b|\bemail\b|\bđi\b|\bghi\s*chú\b|$))/i);
        if (nM?.[1] && tName) { const v = toTitleCaseVi(nM[1]); setInputValue(tName, v); filled.push(`tên ${v}`); }
        const noteM = rawText.match(/(?:ghi\s*chú|dặn\s*dò)\s*(?:là|:)?\s*(.+)$/i);
        if (noteM?.[1] && tNote) { setInputValue(tNote, noteM[1].trim()); filled.push("ghi chú"); }

        if (filled.length > 0) {
          speak(`Đã điền vào phiếu đặt tour: ${filled.join(", ")}. Bạn nói Gửi đăng ký đi tour để xác nhận nhé!`);
          return true;
        }
        if (/\b(gui dang ky|dang ky di tour|xac nhan dat tour|gui yeu cau)\b/.test(normText)) {
          if (!tName?.value.trim() || !tPhone?.value.trim()) {
            speak("Phiếu đăng ký tour cần Họ và tên cùng Số điện thoại. Bạn đọc giúp mình hoặc nói Điền thông tin mẫu nhé!");
            return true;
          }
          navigating = true;
          sessionStorage.setItem(ACTIVE_KEY, "1");
          speak("Đang gửi yêu cầu đăng ký đi tour cho bạn!", {
            autoListen: false,
            onDone: () => tourForm.requestSubmit()
          });
          return true;
        }
      }
    }

    // E. NEWS DETAIL (/news/:slug)
    if (pageKind === "news-detail") {
      if (/\b(tom tat|doc bai viet|noi dung bai)\b/.test(normText)) {
        const title = document.querySelector("main h1")?.textContent?.trim() || "";
        const firstP = document.querySelector("article p")?.textContent?.trim() || "";
        speak(`${title}. ${firstP.slice(0, 260)}`);
        return true;
      }
      if (/\b(tha tim|thich bai viet|cam xuc|huu ich)\b/.test(normText)) {
        const reactBtn = document.querySelector(".news-reaction-form button[type='submit']");
        if (reactBtn) {
          flashElement(reactBtn);
          navigating = true;
          sessionStorage.setItem(ACTIVE_KEY, "1");
          speak("Đã gửi biểu tượng cảm xúc cho bài viết!", { autoListen: false, onDone: () => reactBtn.click() });
          return true;
        }
      }
      if (/\b(tim phong gan|xem phong trong)\b/.test(normText)) {
        const cta = document.querySelector(".news-side-cta a[href^='/booking/search']");
        if (cta) {
          navigateWithVoice(cta.getAttribute("href"), "Đang tìm phòng trống gần điểm đến trong bài viết.");
          return true;
        }
      }
      const cmtMatch = rawText.match(/(?:bình\s*luận|nhận\s*xét)\s*(?:là|:)?\s*(.+)$/i);
      if (cmtMatch?.[1]) {
        const cmtForm = document.querySelector("form.news-comment-form");
        const msgBox = cmtForm?.querySelector('textarea[name="message"]');
        const authorBox = cmtForm?.querySelector('input[name="author"]');
        if (msgBox && cmtForm) {
          if (authorBox && !authorBox.value.trim()) setInputValue(authorBox, "Khách du lịch Bento");
          setInputValue(msgBox, cmtMatch[1].trim());
          speak("Đã điền nội dung bình luận. Bạn nói Gửi bình luận để đăng lên nhé!");
          return true;
        }
      }
      if (/\b(gui binh luan|dang binh luan)\b/.test(normText)) {
        const cmtForm = document.querySelector("form.news-comment-form");
        const msgBox = cmtForm?.querySelector('textarea[name="message"]');
        if (cmtForm && msgBox?.value.trim()) {
          navigating = true;
          sessionStorage.setItem(ACTIVE_KEY, "1");
          speak("Đang đăng bình luận của bạn!", { autoListen: false, onDone: () => cmtForm.requestSubmit() });
          return true;
        }
      }
    }

    // F. CUSTOMER PORTAL: BOOKINGS LIST & DETAIL (/customer/bookings, /customer/bookings/:id)
    if (pageKind === "customer-bookings" || pageKind === "customer-booking-detail") {
      if (/\b(doc danh sach don|co don nao|kiem tra don|thong tin don)\b/.test(normText)) {
        const headings = Array.from(document.querySelectorAll("main h2")).filter((h) => /Mã đơn|GD-/i.test(h.textContent || ""));
        if (!headings.length) {
          const singleCode = document.querySelector("main h1, main h2")?.textContent?.replace(/\s+/g, " ").trim() || "";
          speak(singleCode ? `Bạn đang xem ${singleCode}. Bạn có thể nói Đổi ngày, Đặt thêm dịch vụ, Mở hóa đơn hoặc Yêu cầu hủy đơn.` : "Hiện tài khoản của bạn chưa có đơn đặt phòng nào.");
          return true;
        }
        const list = headings.slice(0, 3).map((h, i) => `đơn số ${i + 1} (${h.textContent.trim()})`).join(", ");
        speak(`Bạn đang có ${headings.length} đơn đặt phòng trên trang, gồm: ${list}. Bạn muốn nói Mở chi tiết đơn số 1, Đổi ngày đơn số 1, hay Đặt thêm dịch vụ?`);
        return true;
      }
      const openOrderM = expanded.match(/\b(?:mo|xem)\s+(?:chi tiet\s+)?don\s+(?:so\s+|thu\s+)?(\d{1,2})\b/);
      if (openOrderM) {
        const idx = Math.max(1, Number(openOrderM[1])) - 1;
        const links = Array.from(document.querySelectorAll('main a[href^="/customer/bookings/"]:not([href*="/edit"])'));
        if (links[idx]) {
          navigateWithVoice(links[idx].getAttribute("href"), `Đang mở chi tiết đơn số ${idx + 1}.`);
          return true;
        }
      }
      const editOrderM = expanded.match(/\b(?:doi ngay|sua thong tin|chinh sua)\s*(?:don\s*(?:so\s*|thu\s*)?(\d{1,2}))?\b/);
      if (editOrderM) {
        const idx = editOrderM[1] ? Math.max(1, Number(editOrderM[1])) - 1 : 0;
        const editLinks = Array.from(document.querySelectorAll('main a[href$="/edit"]'));
        if (editLinks[idx]) {
          navigateWithVoice(editLinks[idx].getAttribute("href"), "Đang mở màn hình đổi ngày và chỉnh sửa thông tin đơn đặt phòng.");
          return true;
        }
      }
      if (/\b(mo hoa don|xem hoa don|phieu xac nhan)\b/.test(normText)) {
        const invLink = document.querySelector('main a[href^="/booking/invoice/"]');
        if (invLink) {
          navigateWithVoice(invLink.getAttribute("href"), "Đang mở phiếu xác nhận và hóa đơn của đơn đặt phòng.");
          return true;
        }
      }
      if (/\b(yeu cau huy|huy don nay|yeu cau hoan tien|hoan coc)\b/.test(normText)) {
        const cancelForm = document.querySelector('main form[action*="cancel"], main form[action*="refund"], main details');
        if (cancelForm) {
          if (cancelForm.tagName.toLowerCase() === "details") cancelForm.open = true;
          flashElement(cancelForm);
          speak("Mình đã mở khu vực yêu cầu hủy đơn và hoàn tiền trên màn hình. Bạn kiểm tra lý do và xác nhận nếu chắc chắn muốn gửi yêu cầu nhé!");
          return true;
        }
      }
      if (/\b(dat them dich vu|goi them dich vu)\b/.test(normText)) {
        const svcLink = document.querySelector('main a[href^="/customer/services"]') || { getAttribute: () => "/customer/services" };
        navigateWithVoice(svcLink.getAttribute("href"), "Đang mở trang đặt thêm dịch vụ cho phòng của bạn.");
        return true;
      }
      if (/\b(gui danh gia|viet danh gia|hoi nhan vien|hoi cskh)\b/.test(normText)) {
        navigateWithVoice("/feedback/new", "Đang mở biểu mẫu gửi đánh giá và câu hỏi hỗ trợ khách hàng.");
        return true;
      }
    }

    // G. CUSTOMER EXTRA SERVICES (/customer/services -> #svcOrderForm)
    if (pageKind === "customer-services") {
      const sForm = document.getElementById("svcOrderForm");
      if (sForm) {
        const sBook = document.getElementById("svcBooking");
        const sSvc = document.getElementById("svcService");
        const sQty = document.getElementById("svcQty");
        const sNote = document.getElementById("svcNote");

        if (sBook && !sBook.value && sBook.options.length > 1) {
          sBook.value = sBook.options[1].value;
          sBook.dispatchEvent(new Event("change", { bubbles: true }));
        }

        if (/\b(co dich vu gi|danh sach dich vu|doc dich vu)\b/.test(normText) && sSvc) {
          const opts = Array.from(sSvc.options).filter((o) => o.value && !o.disabled && !o.hidden).slice(0, 6);
          const list = opts.map((o, i) => `số ${i + 1} là ${o.dataset.name || o.textContent.trim()}`).join(", ");
          speak(`Các dịch vụ áp dụng cho phòng của bạn gồm: ${list}. Bạn hãy nói Chọn dịch vụ kèm số suất (ví dụ Chọn 2 suất ăn sáng) nhé!`);
          return true;
        }

        if (sSvc && /\b(chon|dat|them|lay)\b/.test(normText) && !/\b(xac nhan dat dich vu)\b/.test(normText)) {
          const opts = Array.from(sSvc.options).filter((o) => o.value && !o.disabled);
          let matchedOpt = null;
          const ordM = expanded.match(/\bdich vu\s+(?:so\s+|thu\s+)?(\d{1,2})\b/);
          if (ordM && opts[Number(ordM[1]) - 1]) {
            matchedOpt = opts[Number(ordM[1]) - 1];
          } else {
            matchedOpt = opts.find((o) => expanded.includes(normalizeVi(o.dataset.name || "")))
              || (/\b(an sang|buffet)\b/.test(expanded) ? opts.find((o) => /an sang|buffet/i.test(normalizeVi(o.dataset.name || ""))) : null)
              || (/\b(dua don|san bay)\b/.test(expanded) ? opts.find((o) => /dua don|san bay/i.test(normalizeVi(o.dataset.name || ""))) : null)
              || (/\b(spa|massage)\b/.test(expanded) ? opts.find((o) => /spa|massage/i.test(normalizeVi(o.dataset.name || ""))) : null)
              || (/\b(giat)\b/.test(expanded) ? opts.find((o) => /giat/i.test(normalizeVi(o.dataset.name || ""))) : null);
          }
          if (matchedOpt) {
            setInputValue(sSvc, matchedOpt.value);
            const qM = expanded.match(/\b(\d{1,2})\s*(?:suat|xuat|phan|lan|nguoi|chiec|chuyen)\b/);
            if (qM && sQty) setInputValue(sQty, String(Math.max(1, Math.min(20, Number(qM[1])))));
            const noteM = rawText.match(/(?:ghi\s*chú|dặn\s*dò)\s*(?:là|:)?\s*(.+)$/i);
            if (noteM?.[1] && sNote) setInputValue(sNote, noteM[1].trim());
            window.setTimeout(() => {
              const est = document.getElementById("svcTotal")?.textContent?.trim() || "";
              speak(`Đã chọn ${sQty?.value || 1} suất ${matchedOpt.dataset.name || matchedOpt.textContent.trim()}${est ? `, thành tiền ${est}` : ""}. Bạn nói Xác nhận đặt dịch vụ để gửi yêu cầu nhé!`);
            }, 60);
            return true;
          }
        }

        if (/\b(xac nhan dat dich vu|gui don dich vu|hoan tat dat dich vu)\b/.test(normText)) {
          if (!sBook?.value || !sSvc?.value) {
            speak("Bạn hãy chọn phòng và tên dịch vụ muốn đặt trước khi xác nhận nhé!");
            return true;
          }
          navigating = true;
          sessionStorage.setItem(ACTIVE_KEY, "1");
          speak("Đang gửi phiếu đặt dịch vụ bổ sung cho phòng của bạn!", {
            autoListen: false,
            onDone: () => sForm.requestSubmit()
          });
          return true;
        }
      }
    }

    // H. CUSTOMER PROFILE (/customer/profile -> #customerProfileForm)
    if (pageKind === "customer-profile") {
      const pForm = document.getElementById("customerProfileForm");
      if (pForm) {
        const pName = pForm.querySelector('[name="ten_khach_hang"], [name="ho_ten"], [name="ten_khach"]');
        const pPhone = pForm.querySelector('[name="sdt"]');
        const pEmail = pForm.querySelector('[name="email"]');
        const pAddr = pForm.querySelector('[name="dia_chi"]');

        if (/\b(doc ho so|thong tin ca nhan)\b/.test(normText)) {
          speak(`Hồ sơ hiện tại: ${pName?.value || ""}, SĐT ${pPhone?.value || "chưa có"}, Email ${pEmail?.value || "chưa có"}. Bạn có thể đọc thông tin mới để cập nhật rồi nói Lưu hồ sơ nhé!`);
          return true;
        }
        const updates = [];
        const ph = parseSpokenDigits(rawText).match(/0\d{9}/)?.[0];
        if (ph && pPhone) { setInputValue(pPhone, ph); updates.push(`SĐT ${ph}`); }
        const em = parseSpokenEmail(rawText);
        if (em && pEmail) { setInputValue(pEmail, em); updates.push(`email ${em}`); }
        const addrM = rawText.match(/(?:địa\s*chỉ)\s*(?:là|:)?\s*(.+)$/i);
        if (addrM?.[1] && pAddr) { setInputValue(pAddr, addrM[1].trim()); updates.push("địa chỉ"); }
        if (updates.length > 0) {
          speak(`Đã điền cập nhật ${updates.join(", ")}. Bạn nói Lưu hồ sơ để lưu lại nhé!`);
          return true;
        }
        if (/\b(luu ho so|cap nhat ho so)\b/.test(normText)) {
          navigating = true;
          sessionStorage.setItem(ACTIVE_KEY, "1");
          speak("Đang lưu thông tin hồ sơ cá nhân của bạn!", { autoListen: false, onDone: () => pForm.requestSubmit() });
          return true;
        }
      }
    }

    // I. FEEDBACK & ADVISORY FORM (/feedback/new -> #feedbackForm)
    if (pageKind === "feedback-form") {
      const fbForm = document.getElementById("feedbackForm");
      if (fbForm) {
        const fbType = document.getElementById("feedbackServiceType");
        const fbContent = document.getElementById("feedbackContent");
        const updated = [];

        const starM = expanded.match(/\b([12345])\s*sao\b/);
        if (starM) {
          const radio = document.getElementById(`rating${starM[1]}`);
          if (radio) {
            radio.checked = true;
            radio.dispatchEvent(new Event("change", { bubbles: true }));
            updated.push(`${starM[1]} sao`);
          }
        }
        if (fbType && fbType.tagName === "SELECT" && !fbType.value && fbType.options.length > 1) {
          const matchedType = Array.from(fbType.options).find((o) => o.value && expanded.includes(normalizeVi(o.value))) || fbType.options[1];
          if (matchedType) {
            setInputValue(fbType, matchedType.value);
            updated.push(`mục ${matchedType.value}`);
          }
        }
        const contentM = rawText.match(/(?:nội\s*dung|nhận\s*xét|đánh\s*giá|câu\s*hỏi)\s*(?:là|:)\s*(.+)$/i);
        if (contentM?.[1] && fbContent) {
          setInputValue(fbContent, contentM[1].trim());
          updated.push("nội dung chi tiết");
        } else if (!starM && !/\b(gui danh gia|gui cau hoi|xac nhan gui)\b/.test(normText) && rawText.trim().split(/\s+/).length >= 5 && fbContent && !fbContent.value.trim()) {
          setInputValue(fbContent, rawText.trim());
          updated.push("nội dung phản hồi");
        }

        if (updated.length > 0) {
          speak(`Đã ghi nhận ${updated.join(", ")}. Bạn nói Gửi đánh giá ngay để hoàn tất gửi tới bộ phận Chăm sóc khách hàng nhé!`);
          return true;
        }
        if (/\b(gui danh gia|gui cau hoi|xac nhan gui|hoan tat gui)\b/.test(normText)) {
          if (!fbContent?.value.trim()) {
            flashElement(fbContent);
            speak("Bạn hãy đọc nội dung nhận xét hoặc câu hỏi trước khi gửi nhé!");
            return true;
          }
          if (fbType && fbType.tagName === "SELECT" && !fbType.value && fbType.options.length > 1) {
            setInputValue(fbType, fbType.options[1].value);
          }
          navigating = true;
          sessionStorage.setItem(ACTIVE_KEY, "1");
          speak("Đang gửi phản hồi của bạn tới bộ phận Chăm sóc khách hàng!", {
            autoListen: false,
            onDone: () => fbForm.requestSubmit()
          });
          return true;
        }
      }
    }

    return false;
  }

  // ── Central Voice Command Router ────────────────────────────────────────────
  let autoResumeTimer = 0;

  async function handleVoiceCommand(rawTranscript) {
    const raw = String(rawTranscript || "").trim();
    if (!raw) return;
    if (autoResumeTimer) {
      window.clearTimeout(autoResumeTimer);
      autoResumeTimer = 0;
    }
    const myTurn = ++commandTurnSeq;
    lastManualActivityAt = Date.now();
    idleNoSpeechCount = 0;

    const norm = normalizeVi(raw)
      .replace(/^[“"'(,\s]+|[.,!?;:…\s”"')]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    sendVoiceDiag("cmd_exec", raw.slice(0, 80));
    setUserVoiceTranscript(raw, "final");
    if (!isVoiceStopCloseCommand(raw, norm)) logUserVoiceTurn(raw, myTurn);
    setState("thinking", "TRỢ LÝ ĐẶT PHÒNG · ĐANG XỬ LÝ");

    // 0a. In-Page Bento Confirmation Modal Interceptor (#bentoModalOk / #bentoModalCancel)
    const openModalBackdrop = document.querySelector(".bento-modal-backdrop:not([hidden])");
    if (openModalBackdrop) {
      const isYesModal = /^(dong y|ok|oke|oki|xac nhan|chac chan|co|vang|da|duoc|thuc hien|da hieu)(\s+(nhe|nha|di|luon))?$/.test(norm);
      const isNoModal = /^(khong|ko|huy|thoi|bo qua|dong)(\s+(nhe|nha|di))?$/.test(norm);
      if (isYesModal) {
        document.getElementById("bentoModalOk")?.click();
        speak("Đã xác nhận thao tác trên hộp thoại.");
        return;
      }
      if (isNoModal) {
        document.getElementById("bentoModalCancel")?.click();
        speak("Đã đóng hộp thoại và giữ nguyên trạng thái.");
        return;
      }
    }

    // 0b. Pending Voice Confirmation Interceptor
    if (pendingConfirmation) {
      const isYes = /^(dong y|ok|oke|oki|xac nhan|chac chan|dung|dung roi|co|vang|da|u|uh|duoc|thuc hien|huy di|chuyen di|chap nhan)(\s+(nhe|nha|di|a|luon))?$/.test(norm);
      const isNo = /^(khong|ko|thoi|dung huy|giu nguyen|khong huy|quay lai|tiep tuc dat|bo qua|nham)(\s+(nhe|nha|dau|a))?$/.test(norm);
      if (isYes) {
        const action = pendingConfirmation.onConfirm;
        pendingConfirmation = null;
        renderHints();
        if (typeof action === "function") await action();
        return;
      }
      if (isNo) {
        const cancelAction = pendingConfirmation.onCancel;
        pendingConfirmation = null;
        renderHints();
        if (typeof cancelAction === "function") await cancelAction();
        else speak("Ok bạn, mình giữ nguyên bước hiện tại. Mời bạn tiếp tục thao tác nhé!");
        return;
      }
      pendingConfirmation = null;
      renderHints();
    }

    const pageKind = detectPageKind();

    // 1. Immediate Voice Stop / Close Commands ("đóng", "stop", "dừng", "tắt", "thoát"...) -> automatically close Voice Assistant!
    if (isVoiceStopCloseCommand(raw, norm)) {
      deactivateAssistant(false);
      return;
    }

    if (/^(dung doc|ngung doc|khoan|khoan da)(\s+(di|nhe|nha|luon))?$/.test(norm)) {
      cancelAllSpeech();
      setState("listening", "TRỢ LÝ ĐẶT PHÒNG · MỜI BẠN NÓI");
      showTranscript("Mình đã dừng đọc, mời bạn nói yêu cầu nhé…", "Sau khi bạn ngừng nói 5 giây mình sẽ tự xác nhận.");
      startListening();
      return;
    }

    if (/^(mo lich su|xem lich su|lich su giong noi|lich su hoi thoai)$/.test(norm)) {
      if (historyPanel) historyPanel.hidden = false;
      renderVoiceHistoryUi();
      speak("Đã mở lịch sử hội thoại ngay trong Trợ lý giọng nói cho bạn.");
      return;
    }
    if (/^(dong lich su|an lich su)$/.test(norm)) {
      if (historyPanel) historyPanel.hidden = true;
      speak("Đã ẩn bảng lịch sử giọng nói.", { skipHistory: true });
      return;
    }

    pendingLocalUserTurn = raw;

    if (
      /\b(huy dat phong|huy don|bo don nay|khong muon dat|khong dat nua|thoi khong dat|ngung dat|thoat dat phong)\b/.test(norm)
    ) {
      requestUserConfirmation({
        question: "Bạn có chắc muốn hủy phiên đặt phòng hiện tại và quay về trang chủ không? Hãy nói Đồng ý để xác nhận hủy, hoặc nói Không để tiếp tục đặt phòng nhé.",
        display: "Xác nhận hủy thao tác đặt phòng? Nói “Đồng ý” để hủy về Trang chủ, hoặc “Không” để giữ nguyên.",
        onConfirm: () => {
          navigateWithVoice("/", "Đã xác nhận hủy phiên đặt phòng hiện tại và đưa bạn về Trang chủ.");
        },
        onCancel: () => {
          speak("Mình giữ nguyên đơn đặt phòng hiện tại cho bạn. Bạn cần mình hỗ trợ điền hay chỉnh sửa mục nào tiếp theo?");
        }
      });
      return;
    }

    if (/^(tat tieng|im lang|tat loa)$/.test(norm)) {
      isMuted = true;
      localStorage.setItem(MUTE_KEY, "1");
      syncMuteUi();
      showTranscript("Đã tắt tiếng đọc phản hồi.", "Nói “Bật tiếng” bất cứ lúc nào để mở lại giọng đọc.");
      startListening();
      return;
    }
    if (/^(bat tieng|mo tieng|bat loa)$/.test(norm)) {
      isMuted = false;
      localStorage.setItem(MUTE_KEY, "0");
      syncMuteUi();
      speak("Đã bật lại giọng đọc rõ ràng của Trợ lý đặt phòng.");
      return;
    }
    if (/^(thu gon|an bang|nho lai)$/.test(norm)) {
      setMinimized(true);
      speak("Đã thu gọn thanh Trợ lý đặt phòng sang góc màn hình.");
      return;
    }
    if (/^(mo rong|hien day du)$/.test(norm)) {
      setMinimized(false);
      speak("Đã mở rộng thanh Trợ lý đặt phòng.");
      return;
    }

    // Replay last response & Speech speed controls
    if (/^(nhac lai|lap lai|nghe lai|noi lai|doc lai cau vua roi|nhac lai cau vua roi|ban vua noi gi|em vua noi gi)(\s+(nhe|nha|di|giup minh|voi))?$/.test(norm)) {
      replayLastSpeech();
      return;
    }
    if (/^(doc cham lai|noi cham lai|noi cham thoi|doc cham thoi|cham lai mot chut|noi cham hon|doc cham hon)(\s+(nhe|nha|di))?$/.test(norm)) {
      setVoiceRate(0.86);
      speak("Mình đã giảm tốc độ đọc chậm rãi và rõ ràng hơn cho bạn. Bạn nói Nhắc lại nếu muốn nghe lại câu hướng dẫn trước nhé!", { skipHistory: true });
      return;
    }
    if (/^(doc nhanh hon|noi nhanh hon|doc nhanh len|noi nhanh len|nhanh hon mot chut)(\s+(nhe|nha|di))?$/.test(norm)) {
      setVoiceRate(1.18);
      speak("Mình đã tăng tốc độ đọc nhanh gọn hơn cho bạn!", { skipHistory: true });
      return;
    }
    if (/^(toc do binh thuong|toc do mac dinh|doc binh thuong|noi binh thuong)(\s+(nhe|nha|di))?$/.test(norm)) {
      setVoiceRate(1.03);
      speak("Đã đưa tốc độ đọc của Trợ lý đặt phòng về mức tiêu chuẩn.", { skipHistory: true });
      return;
    }

    // Mic check & direct voice greeting on any page (never treated as form field data!)
    if (/^(alo|alo alo|alo nghe ro khong|nghe ro khong|ban nghe ro khong|co nghe minh noi khong|nghe minh noi khong|thu mic|test mic)(\s+(a|oi|nhe|nha))?$/.test(norm)) {
      const missingNow = (pageKind === "booking-form" || pageKind === "multi-form") ? getActiveFormMissingFields() : [];
      const tail = missingNow.length > 0
        ? ` Hiện biểu mẫu đang chờ ${missingNow[0].shortLabel}, mời bạn đọc tiếp nhé!`
        : " Mời bạn nói yêu cầu tìm phòng hoặc câu lệnh thao tác nhé!";
      speak(`Mình đang nghe rất rõ giọng của bạn đây!${tail}`, { skipHistory: true });
      return;
    }

    window.bentoGuestContact?.capture?.(raw);

    // 2. Restore Previous Room ("lấy lại phòng lúc nãy", "quay lại phòng trước")
    if (/\b(lay lai phong truoc|quay lai phong truoc|phong luc nay|chon lai phong cu)\b/.test(norm)) {
      const prev = readPrevRoomSnapshot();
      if (prev && prev.id) {
        navigateWithVoice(
          `/booking/rooms/${prev.id}`,
          `Đang mở lại ${prev.loaiPhong || "phòng"} ${prev.soPhong || ""} tại ${String(prev.khachSan || "").replace(/^Bento Demo\s+/i, "Bento ")} mà bạn đã xem trước đó!`
        );
        return;
      }
    }

    // 3. Scroll & Step Back Navigation (natural Vietnamese phrasing with pronouns/fillers allowed)
    if (/\b(cuon\s+xuong|keo\s+xuong|luot\s+xuong|xem\s+ben\s+duoi|xuong\s+ben\s+duoi|xuong\s+duoi)\b/.test(norm) || norm === "xuong") {
      window.scrollBy({ top: 520, behavior: "smooth" });
      speak("Đã cuộn màn hình xuống dưới.");
      return;
    }
    if (/\b(cuon\s+len|keo\s+len|luot\s+len|xem\s+ben\s+tren|len\s+ben\s+tren)\b/.test(norm)) {
      window.scrollBy({ top: -520, behavior: "smooth" });
      speak("Đã cuộn màn hình lên trên.");
      return;
    }
    if (/\b(len\s+dau\s+trang|ve\s+dau\s+trang|dau\s+trang)\b/.test(norm)) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      speak("Đã đưa màn hình lên đầu trang.");
      return;
    }
    if (/\b(xuong\s+cuoi\s+trang|ve\s+cuoi\s+trang|cuoi\s+trang)\b/.test(norm)) {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
      speak("Đã cuộn xuống cuối trang.");
      return;
    }

    // 3b. Named Step-Back & Multi-Step Navigation ("quay về bước chọn phòng", "quay về bước điền thông tin", "quay về bước kiểm tra", "quay lại")
    if (
      /\b(quay\s+(?:ve|lai)|tro\s+(?:ve|lai)|lui\s+ve|ve\s+lai|ve\s+buoc|chuyen\s+ve\s+buoc)\b.*\b(chon\s+phong|tim\s+phong|danh\s+sach\s+phong|buoc\s*(?:1|mot))\b/.test(
        norm
      ) ||
      /^(?:chon\s+lai\s+phong|tim\s+lai\s+phong|doi\s+sang\s+phong\s+khac)$/.test(norm)
    ) {
      const roomSelectBack =
        document.querySelector('#payPending .pay-actions a[href*="/booking/search"]') ||
        document.querySelector('.review-actions a[href*="/booking/search"]') ||
        document.querySelector('[data-step-back="1"]') ||
        document.querySelector('[data-step-back="2"]');
      const targetHref = roomSelectBack?.getAttribute("href") || "/booking/search";
      if (roomSelectBack) flashElement(roomSelectBack);
      navigateWithVoice(targetHref, "Đang quay về bước chọn phòng.");
      return;
    }

    if (
      /\b(quay\s+(?:ve|lai)|tro\s+(?:ve|lai)|lui\s+ve|ve\s+lai|ve\s+buoc|chuyen\s+ve\s+buoc)\b.*\b(chi\s+tiet\s+phong|xem\s+lai\s+phong|buoc\s*(?:2|hai))\b/.test(
        norm
      )
    ) {
      const detailBack =
        document.querySelector('[data-step-back="2"]') ||
        document.querySelector('#payPending .pay-actions a[href*="/detail"]');
      if (detailBack?.getAttribute("href")) {
        flashElement(detailBack);
        navigateWithVoice(detailBack.getAttribute("href"), "Đang quay về chi tiết phòng.");
        return;
      }
    }

    if (
      /\b(quay\s+(?:ve|lai)|tro\s+(?:ve|lai)|ve\s+lai|ve\s+buoc|chuyen\s+ve\s+buoc)\b.*\b(dien\s+thong\s+tin|nhap\s+thong\s+tin|thong\s+tin\s+don|sua\s+thong\s+tin|bieu\s+mau|buoc\s*(?:3|ba))\b/.test(
        norm
      )
    ) {
      const formStepBack =
        document.querySelector('[data-step-back="3"]') ||
        document.querySelector('#payPending .pay-actions a[href^="/booking/rooms/"]:not([href*="/detail"])') ||
        document.querySelector('#payPending .pay-actions a[href^="/booking/multi"]') ||
        document.querySelector('.review-actions a[href^="/booking/rooms/"]:not([href*="/detail"])');
      if (formStepBack?.getAttribute("href")) {
        flashElement(formStepBack);
        navigateWithVoice(formStepBack.getAttribute("href"), "Đang quay về bước điền thông tin.");
        return;
      }
    }

    if (
      /\b(quay\s+(?:ve|lai)|tro\s+(?:ve|lai)|ve\s+lai|ve\s+buoc|chuyen\s+ve\s+buoc)\b.*\b(kiem\s+tra(?:\s+don|\s+tien)?|xem\s+tong\s+tien|buoc\s*(?:4|bon|tu))\b/.test(
        norm
      )
    ) {
      const reviewStepBack = document.querySelector('[data-step-back="4"]');
      if (reviewStepBack?.getAttribute("href")) {
        flashElement(reviewStepBack);
        navigateWithVoice(reviewStepBack.getAttribute("href"), "Đang quay về bước kiểm tra đơn.");
        return;
      }
    }

    if (
      /\b(quay\s+lai|quay\s+ve|tro\s+lai|tro\s+ve|trang\s+truoc|lui\s+lai|lui\s+buoc|buoc\s+truoc)\b/.test(norm) &&
      !/\b(phong\s+truoc|phong\s+cu|phong\s+luc\s+nay|trang\s+chu)\b/.test(norm) &&
      norm.split(/\s+/).length <= 8
    ) {
      const smartBack = document.querySelector('.booking-page-nav a[href]:not([href="/"])') ||
        Array.from(document.querySelectorAll("[data-step-back]")).pop() ||
        document.querySelector('#payPending .pay-actions a[href^="/booking/"]');
      if (smartBack && smartBack.getAttribute("href")) {
        flashElement(smartBack);
        navigateWithVoice(smartBack.getAttribute("href"), "Đang quay lại bước trước.");
        return;
      }
      navigating = true;
      speak("Đang quay lại trang trước.", { autoListen: false, onDone: () => window.history.back() });
      return;
    }

    // 4. Ask About Services ("có dịch vụ gì", "đọc danh sách dịch vụ")
    if (/\b(co dich vu gi|co nhung dich vu nao|nhung dich vu gi|doc cac dich vu|doc danh sach dich vu|dich vu di kem|dich vu bo sung|co dich vu nao)\b/.test(norm) || /^dich vu(\s+gi)?$/.test(norm)) {
      await handleAskAvailableServices();
      renderHints();
      return;
    }

    // 5. Ask Why Recommended, Compare Alternatives, or Estimate Multi-Night Cost
    if (
      /\b(ly do de xuat|uu diem phong nay|diem manh phong nay)\b/.test(norm) ||
      /\b(?:vi sao|tai sao|sao)\s+(?:ban\s+|minh\s+|he thong\s+|tro ly\s+)?(?:lai\s+|uu tien\s+)?(?:de xuat|chon|goi y)\b/.test(norm) ||
      /\bphong nay co gi\s+(?:hay|noi bat|dac biet)\s+ma\s+(?:de xuat|chon|goi y)\b/.test(norm)
    ) {
      handleExplainRecommendationReason();
      return;
    }

    if (/\b(so sanh|phuong an khac|lua chon khac|con phong nao khac|cac phong thay the)\b/.test(norm)) {
      if (handleCompareOrListAlternatives(norm)) {
        renderHints();
        return;
      }
    }

    // Select an AI alternative ("chọn cho tôi phương án 2", "đặt cái lựa chọn số 1", "lấy cái số 2")
    const expandedNorm = replaceSpokenNumbersInText(norm);
    const luaChonMatch = expandedNorm.match(/\b(chon|dat|doi\s+sang|lay|xem)(?:\s+(?:cho|giup|ho)\s+(?:toi|minh|anh|chi|em))?(?:\s+cai|\s+can)?\s+(?:lua\s+chon|phong\s+khac)\s+(?:so\s+|thu\s+)?(\d{1,2})\b/);
    const phuongAnMatch = expandedNorm.match(/\b(chon|dat|doi\s+sang|lay|xem)(?:\s+(?:cho|giup|ho)\s+(?:toi|minh|anh|chi|em))?(?:\s+cai|\s+can)?\s+(?:phuong\s+an|cai)\s+(?:so\s+|thu\s+)?(\d{1,2})\b/);
    if ((luaChonMatch || phuongAnMatch)) {
      const verb = (luaChonMatch || phuongAnMatch)[1];
      const rawIdx = Number((luaChonMatch || phuongAnMatch)[2]);
      // "Lựa chọn 1 / 2 / 3" maps directly to alternative index 0 / 1 / 2; "Phương án 1" = current top_pick, "Phương án 2" = alternative 0
      const altZeroIdx = luaChonMatch ? rawIdx - 1 : rawIdx - 2;
      if (!luaChonMatch && rawIdx === 1) {
        const href1 = getVoicePrimaryBookHref();
        if (href1 && verb === "dat") {
          navigateWithVoice(href1, "Đang mở biểu mẫu đặt phòng cho phương án số 1!");
          return;
        }
      } else if (altZeroIdx >= 0) {
        const promoted = promoteVoiceAlternative(altZeroIdx);
        if (promoted) {
          renderHints();
          const h = String(promoted.khachSanDisplay || promoted.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "");
          if (verb === "dat") {
            const bookHref = getVoicePrimaryBookHref();
            if (bookHref) {
              navigateWithVoice(bookHref, `Đã chuyển sang ${promoted.loaiPhong || "phòng"} ${promoted.soPhong || ""} tại ${h} và mở ngay biểu mẫu đặt phòng!`);
              return;
            }
          }
          speak(
            `Đã đổi sang ${promoted.loaiPhong || "Phòng"} ${promoted.soPhong || ""} tại ${h}, giá ${formatSpokenVnd(promoted.gia)} một đêm. Bạn nói Đặt ngay để điền thông tin nhé!`,
            { displayText: `✓ Đã chọn: ${promoted.loaiPhong || "Phòng"} ${promoted.soPhong || ""} · ${h} (${Number(promoted.gia || 0).toLocaleString("vi-VN")} đ/đêm).` }
          );
          return;
        }
      }
    }

    if (
      (pageKind === "room-detail" || pageKind === "general" || pageKind === "search") &&
      /\b(het bao nhieu|tong bao nhieu|tinh tien|coc bao nhieu|dat coc bao nhieu)\b/.test(norm)
    ) {
      if (handleEstimateStayCost(norm)) return;
    }

    // 5b. Granular Single & Multi-Field Inspection across all pages when a room context exists
    if (["general", "search", "room-detail", "review", "payment", "invoice"].includes(pageKind)) {
      if (tryAnswerGranularFieldQuestion(raw, norm, pageKind, "")) {
        return;
      }
    }

    // 6. Room Introduction vs Open Visual Detail Page (supports natural Vietnamese sentences like "cho tôi xem chi tiết cái phòng này")
    if (
      !/\b(khong|ko|dung)\b/.test(norm) &&
      /\b(xem\s+chi\s+tiet|mo\s+(?:trang\s+)?chi\s+tiet|vao\s+(?:trang\s+)?chi\s+tiet|coi\s+chi\s+tiet|xem\s+(?:hinh\s+)?anh(?:\s+(?:cua\s+)?(?:phong|can|villa|resort))?|xem\s+ban\s+do(?:\s+phong)?)\b/.test(
        norm
      ) &&
      !/\bdon\b/.test(norm)
    ) {
      const aiDetailHref = getVoiceDetailHref();
      if (aiDetailHref) {
        navigateWithVoice(aiDetailHref, "Đang mở trang chi tiết hình ảnh, tiện nghi và bản đồ của phòng.");
        return;
      }
      const firstDetail = document.querySelector('main a[href*="/detail"]');
      if (firstDetail) {
        flashElement(firstDetail);
        navigateWithVoice(firstDetail.getAttribute("href"), "Đang mở trang chi tiết phòng.");
        return;
      }
    }
    if (
      /^(chi tiet|chi tiet phong|chi tiet phong nay|gioi thieu|gioi thieu phong|gioi thieu chi tiet|gioi thieu chi tiet phong|thong tin phong|phong nay co gi|review phong nay)(\s+(nhe|nha|di|giup minh|giup toi|cho minh|cho toi|voi))?$/.test(norm) ||
      /\b(gioi thieu chi tiet|gioi thieu (?:cho\s+(?:toi|minh)\s+)?(?:ve\s+)?(?:cai\s+|can\s+)?phong|thong tin chi tiet phong|ke chi tiet ve phong|mo ta (?:cai\s+|can\s+)?phong|noi ro hon ve phong|tu van ky hon ve phong|phong nay co tien nghi gi|phong nay co nhung gi)\b/.test(norm)
    ) {
      await handleIntroduceRoomDetail();
      return;
    }

    // 7. Mid-Payment & Mid-Review Smart Field Editing
    if (pageKind === "payment" || pageKind === "review") {
      if (/\b(doi|sua|thay doi|cap nhat|nhap lai)\b.*\b(so dien thoai|dien thoai|sdt)\b/.test(norm)) {
        jumpBackToEditField("sdt", "Số điện thoại", raw, norm);
        return;
      }
      if (/\b(doi|sua|thay doi|cap nhat|nhap lai)\b.*\b(ten|ho ten|nguoi nhan)\b/.test(norm)) {
        jumpBackToEditField("ten_khach", "Họ và tên người nhận phòng", raw, norm);
        return;
      }
      if (/\b(doi|sua|thay doi|cap nhat|nhap lai)\b.*\b(can cuoc|cccd|cmnd|chung minh)\b/.test(norm)) {
        jumpBackToEditField("cccd", "Số căn cước công dân", raw, norm);
        return;
      }
      if (/\b(doi|sua|thay doi|cap nhat|nhap lai)\b.*\b(email|mail|thu dien tu)\b/.test(norm)) {
        jumpBackToEditField("email", "Địa chỉ Email", raw, norm);
        return;
      }
      if (/\b(doi|sua|them|bot|chon|bo|xoa|huy|khong lay|khong dung)\b.*\b(dich vu|dv|an sang|buffet|xe dap|dua don|bbq|spa|giat)\b/.test(norm)) {
        jumpBackToEditField("service", "dịch vụ bổ sung", raw, norm);
        return;
      }
      if (extractSpokenGuestAdjustment(replaceSpokenNumbersInText(norm), 2) > 0) {
        jumpBackToEditField("so_nguoi", "số người lưu trú", raw, norm);
        return;
      }
      if (/\b(doi ngay|doi lich|lui ngay|them dem|doi sang)\b/.test(norm) || parseNaturalStayDates(raw, norm, "")) {
        jumpBackToEditField("ngay_nhan", "ngày nhận và trả phòng", raw, norm);
        return;
      }
      if (/\b(tao ma qr moi|cap lai ma qr|lay lai ma qr|gia han ma qr)\b/.test(norm) && pageKind === "payment") {
        const regenBtn = document.querySelector('#payExpiredMask button[type="submit"], form[action^="/booking/"] button[value="confirm"]');
        if (regenBtn) {
          flashElement(regenBtn);
          navigating = true;
          sessionStorage.setItem(ACTIVE_KEY, "1");
          speak("Đang tạo lại mã VietQR mới giữ phòng thêm 10 phút với đầy đủ thông tin của bạn!", {
            autoListen: false,
            onDone: () => regenBtn.click()
          });
          return;
        }
      }
      if (/\b(doi thong tin|thay doi thong tin|sua thong tin|sua lai thong tin|chinh sua thong tin|chinh sua don|sua don|doi don|lay lai ma qr)\b/.test(norm)) {
        jumpBackToEditField("ten_khach", "thông tin đơn đặt phòng", raw, norm);
        return;
      }
    }

    // 8. Payment Page Commands
    if (pageKind === "payment") {
      if (/\b(xem hoa don|mo hoa don|phieu xac nhan)\b/.test(norm)) {
        const inv = document.getElementById("invoiceLink");
        if (inv && inv.getAttribute("href") && inv.getAttribute("href") !== "#") {
          flashElement(inv);
          navigateWithVoice(inv.getAttribute("href"), "Đang mở phiếu xác nhận và hóa đơn đặt phòng của bạn.");
          return;
        }
        speak("Đang chờ ngân hàng xác nhận cọc, xong mình mở hóa đơn ngay.");
        return;
      }
      if (/\b(sao chep|copy)\b/.test(norm)) {
        const codeText = document.querySelectorAll(".pay-content")?.[1]?.textContent?.trim() || document.querySelector(".pay-content")?.textContent?.trim();
        if (codeText && navigator.clipboard) {
          await navigator.clipboard.writeText(codeText).catch(() => {});
          speak(`Đã sao chép mã ${codeText}.`);
          return;
        }
      }
      if (/\b(doc thong tin|bao nhieu tien|chuyen khoan|ma qr|huong dan thanh toan|lam gi tiep)\b/.test(norm)) {
        const dep = document.querySelector(".pay-line--deposit strong")?.textContent?.trim() || "";
        const codeText = document.querySelectorAll(".pay-content")?.[1]?.textContent?.trim() || document.querySelector(".pay-content")?.textContent?.trim() || "";
        const remainTime = document.getElementById("countdown")?.textContent?.trim() || "10 phút";
        speak(
          `Cọc ${dep}, nội dung ${codeText}, còn ${remainTime}. Mời bạn quét mã QR nhé.`,
          { displayText: `Đặt cọc 50%: ${dep} · Nội dung CK: ${codeText} · Còn ${remainTime}.` }
        );
        return;
      }
    }

    // 9. Review Page Commands
    if (pageKind === "review") {
      if (
        (/\b(lay\s*ma\s*qr|tao\s*ma\s*qr|xuat\s*ma\s*qr|mo\s*ma\s*qr|quet\s*ma|ma\s*qr|xac\s*nhan|dong\s*y|thanh\s*toan|dat\s*coc|tiep\s*(?:tuc|tap|theo)|qua\s*buoc\s*tiep|sang\s*buoc\s*tiep|chot\s*don|chot\s*dat|chot\s*phong|chot\s*luon|chot\s*ngay|dat\s*ngay|dat\s*luon|dat\s*phong|dat\s*cho\s*(?:toi|minh)|ok|oke)\b/.test(norm) ||
          /^(?:tiep|dat|chot|dong\s*y|xac\s*nhan)(?:\s+(?:di|luon|ngay|nhe|nha))*$/.test(norm)) &&
        !/\b(khong|ko|chua|huy|sua|doi)\b/.test(norm)
      ) {
        const confirmBtn = document.querySelector('button[form="reviewBookingForm"][value="confirm"]') ||
          document.querySelector('#reviewBookingForm button[type="submit"]');
        if (confirmBtn) {
          submitFormWithVoice(
            document.getElementById("reviewBookingForm"),
            confirmBtn,
            "Đã xác nhận, đang mở mã VietQR."
          );
          return;
        }
      }
      if (/\b(doc lai|tong tien|bao nhieu tien|kiem tra|chi tiet don|lam gi o buoc nay)\b/.test(norm)) {
        const total = document.querySelector(".review-line--total strong")?.textContent?.trim() || "";
        const dep = document.querySelector(".review-line--deposit strong")?.textContent?.trim() || "";
        const guestBoxes = Array.from(document.querySelectorAll(".review-box")).map((b) => b.textContent.replace(/\s+/g, ": ").trim()).slice(0, 3).join(" · ");
        speak(
          `Tổng đơn ${total}, cọc ${dep}. Nói Lấy mã QR để thanh toán nhé.`,
          { displayText: `${guestBoxes ? guestBoxes + " · " : ""}Tổng: ${total} · Cọc 50%: ${dep}.` }
        );
        return;
      }
    }

    // 10. Switching Room / Changing Destination While Mid-Booking -> Confirm & Assist!
    const wantsSwitchRoomOrArea =
      /\b(doi phong|chon phong khac|tim phong khac|doi khach san|doi dia diem|chuyen dia diem|thap hon|re hon|cao cap hon)\b/.test(norm) ||
      (/\b(di|o|sang|tai)\s+(da nang|vung tau|phu quoc|da lat|nha trang|hoi an|ha long|can tho|ha noi|sai gon|quy nhon|hue|phan thiet|sa pa)\b/.test(norm) && ["booking-form", "multi-form", "review", "payment"].includes(pageKind));

    if (wantsSwitchRoomOrArea && ["booking-form", "multi-form", "review", "payment"].includes(pageKind)) {
      const curRoom = inspectCurrentRoomContext();
      if (curRoom?.gia) savePrevRoomSnapshot(curRoom);

      requestUserConfirmation({
        question: "Bạn muốn đổi sang tìm phòng mới phải không? Nói Đồng ý hoặc Không nhé.",
        display: `Xác nhận đổi phòng theo yêu cầu “${raw}”? (Thông tin Họ tên, SĐT, CCCD, Email vẫn được lưu).`,
        onConfirm: async () => {
          const prevSnap = readPrevRoomSnapshot();
          const payload = await askVoiceConcierge(raw);
          const newHref = getVoicePrimaryBookHref();
          const speech = buildIntelligentAiSpeech(payload, raw, norm, prevSnap);
          if (newHref && payload?.recommendations?.top_pick) {
            navigateWithVoice(newHref, `${speech.spoken.split(".")[0]}. Đang mở biểu mẫu phòng mới.`);
            return;
          }
          const searchBack = document.querySelector('[data-step-back="1"]')?.getAttribute("href") || "/booking/search";
          navigateWithVoice(searchBack, "Đang mở lại danh sách phòng.");
        }
      });
      return;
    }

    // 11. Booking & Edit Form Pages (#bookingForm / #multiBookingForm / #customerBookingEditForm)
    if (pageKind === "booking-form" || pageKind === "multi-form" || pageKind === "customer-booking-edit") {
      if (tryHandleBookingFormVoice(raw, norm)) {
        renderHints();
        return;
      }
    }

    // 11b. Specialized Multi-Page Voice Controllers (Invoice, Search, Promotions, Tours, News, Customer Portal)
    if (handleMultiPageSpecializedVoice(pageKind, raw, norm)) {
      renderHints();
      return;
    }

    // 12. Search Page Sorting & Direct Date Updates
    if (pageKind === "search" && /\b(sap xep|xep theo)\b.*\b(gia thap|re nhat|tang dan)\b/.test(norm)) {
      const sortSel = document.querySelector('#bookingSearchForm select[name="sort_by"]');
      const searchForm = document.getElementById("bookingSearchForm");
      if (sortSel && searchForm) {
        sortSel.value = "price_asc";
        navigateWithVoice(
          `/booking/search?${new URLSearchParams(new FormData(searchForm)).toString()}`,
          "Đang sắp xếp lại danh sách phòng theo mức giá từ thấp đến cao cho bạn!"
        );
        return;
      }
    }

    if (pageKind === "room-detail" || pageKind === "search") {
      const guestInput = document.getElementById("rdGuests") || document.getElementById("search_so_khach");
      const expandedForGuest = replaceSpokenNumbersInText(norm);
      const nextGuestCount = extractSpokenGuestAdjustment(expandedForGuest, Number(guestInput?.value || 0));
      if (
        nextGuestCount > 0 &&
        guestInput &&
        !/\b(da nang|vung tau|phu quoc|da lat|nha trang|hoi an|ha long|can tho|ha noi|sai gon|quy nhon|hue|mui ne|sa pa)\b/.test(norm)
      ) {
        const maxG = Number(guestInput.getAttribute("max") || 99);
        const appliedGuests = Math.min(maxG, nextGuestCount);
        setInputValue(guestInput, String(appliedGuests));
        flashElement(guestInput);
        if (pageKind === "search") {
          const searchForm = guestInput.closest("form");
          if (searchForm) {
            navigateWithVoice(
              `/booking/search?${new URLSearchParams(new FormData(searchForm)).toString()}`,
              `Đã chỉnh lại số người ở thành ${appliedGuests} khách. Đang lọc lại danh sách phòng phù hợp cho bạn!`
            );
            return;
          }
        }
        const capNote = nextGuestCount > maxG
          ? ` Phòng này tối đa ${maxG} người nên mình để mức tối đa ${maxG} khách.`
          : "";
        speak(`Đã chỉnh số người ở thành ${appliedGuests} khách.${capNote} Bạn nói Chọn đặt phòng này để sang bước điền thông tin nhé!`);
        return;
      }

      const curInInput = document.querySelector('input[name="ngay_nhan"]');
      const curOutInput = document.querySelector('input[name="ngay_tra"]');
      const parsedDates = parseNaturalStayDates(raw, norm, curInInput?.value || "");
      if (parsedDates && curInInput && curOutInput && !/\b(da nang|vung tau|phu quoc|da lat|nha trang|hoi an|ha long)\b/.test(norm)) {
        setInputValue(curInInput, parsedDates.checkin);
        setInputValue(curOutInput, parsedDates.checkout);
        const nights = diffNights(parsedDates.checkin, parsedDates.checkout);
        if (pageKind === "search") {
          const searchForm = curInInput.closest("form");
          navigateWithVoice(
            `/booking/search?${new URLSearchParams(new FormData(searchForm)).toString()}`,
            `Đã cập nhật lịch tìm phòng từ ${formatViDateLabel(parsedDates.checkin)} đến ${formatViDateLabel(parsedDates.checkout)} (${nights} đêm). Đang lọc lại phòng trống cho bạn!`
          );
          return;
        }
        speak(`Đã cập nhật ngày nhận phòng ${formatViDateLabel(parsedDates.checkin)} và trả phòng ${formatViDateLabel(parsedDates.checkout)} (${nights} đêm). Bạn nói Chọn đặt phòng này để chuyển sang điền thông tin nhé!`);
        return;
      }
    }

    // 13. Global Navigation & UI Control Shortcuts (flexible natural Vietnamese phrasing)
    if (/\b(mo|hien|bat)\s+(?:khung|hop|cua\s*so)\s+chat\b|^mo lich su chat$/.test(norm)) {
      window.bentoAiConcierge?.open?.();
      speak("Đã mở khung chat Trợ lý đặt phòng.");
      return;
    }
    if (/\b(dong|an|tat)\s+(?:khung|hop|cua\s*so)\s+chat\b/.test(norm)) {
      window.bentoAiConcierge?.close?.();
      speak("Đã đóng khung chat.");
      return;
    }
    if (/^(xem phong trong|mo danh sach phong phu hop|tim theo bo loc tren trang|bam xem phong trong)$/.test(norm) || /\b(xem\s+danh\s+sach\s+phong\s+trong|bam\s+nut\s+xem\s+phong\s+trong)\b/.test(norm)) {
      const liveForm = document.getElementById("homeTravelSearchForm") || document.getElementById("bookingSearchForm");
      const latestCta = (getLatestVoiceRecommendedPayload() || getLatestVoicePayload())?.cta?.href;
      if (latestCta) {
        navigateWithVoice(latestCta, "Đang mở danh sách phòng trống khớp theo các tiêu chí của bạn!");
        return;
      }
      if (liveForm) {
        navigating = true;
        sessionStorage.setItem(ACTIVE_KEY, "1");
        speak("Đang mở danh sách phòng còn trống trên thanh tìm kiếm cho bạn!", {
          autoListen: false,
          onDone: () => liveForm.requestSubmit()
        });
        return;
      }
    }
    if (/\b(ve|mo|ra|quay\s+ve|chuyen\s+ve)\s+trang\s+chu\b|^trang chu$/.test(norm)) {
      navigateWithVoice("/", "Đang đưa bạn về Trang chủ.");
      return;
    }
    if (/\b(mo|vao|chuyen\s+sang)\s+(?:trang\s+)?(?:tim\s+phong|danh\s+sach\s+phong)\b|^danh sach phong$/.test(norm)) {
      navigateWithVoice("/booking/search", "Đang mở trang tìm kiếm danh sách phòng.");
      return;
    }
    if (/\b(xem|mo|vao)\s+(?:trang\s+|danh\s+sach\s+)?(?:khuyen\s+mai|chuong\s+trinh\s+giam\s+gia|ma\s+giam\s+gia)\b|^ma giam gia$/.test(norm)) {
      navigateWithVoice("/promotions", "Đang mở danh sách chương trình khuyến mãi.");
      return;
    }
    if (/\b(xem|mo|vao)\s+(?:trang\s+|danh\s+sach\s+)?tour(\s+du\s+lich|\s+tham\s+quan)?\b|^tour du lich$/.test(norm)) {
      navigateWithVoice("/tours", "Đang mở trang tour trải nghiệm.");
      return;
    }
    if (/\b(xem|mo|vao)\s+(?:trang\s+)?(?:tin\s+tuc|cam\s+nang|diem\s+den|bai\s+viet\s+du\s+lich)\b/.test(norm)) {
      navigateWithVoice("/news", "Đang mở trang điểm đến và kinh nghiệm du lịch.");
      return;
    }
    if (/\b(mo|xem|vao)\s+trang\s+gioi\s+thieu\b|^(gioi thieu he thong|ve chung toi)$/.test(norm)) {
      navigateWithVoice("/about", "Đang mở trang giới thiệu hệ thống.");
      return;
    }
    if (/\b(xem|mo|kiem\s+tra)\s+(?:danh\s+sach\s+)?(?:don\s+da\s+dat|don\s+dat\s+phong\s+cua\s+toi|lich\s+su\s+dat\s+phong)\b|^(don dat phong cua toi|lich su dat phong)$/.test(norm)) {
      navigateWithVoice("/customer/bookings", "Đang mở danh sách đơn đặt phòng của bạn.");
      return;
    }
    if (/\b(dat\s+nhieu\s+phong|dat\s+(?:phong\s+)?(?:theo\s+|cho\s+)?doan|mo\s+dat\s+nhieu\s+phong)\b/.test(norm)) {
      const groupHref = getVoiceGroupBookingHref();
      navigateWithVoice(groupHref, "Đang mở trang đặt gộp nhiều phòng cùng lúc cho đoàn của bạn.");
      return;
    }
    if (/\b(mo|xem|vao)\s+(?:trang\s+)?ho\s+so(\s+ca\s+nhan)?\b|^(ho so ca nhan|thong tin tai khoan)$/.test(norm)) {
      navigateWithVoice("/customer/profile", "Đang mở trang hồ sơ cá nhân của bạn.");
      return;
    }
    if (/\b(mo\s+dat\s+them\s+dich\s+vu|dich\s+vu\s+bo\s+sung\s+cua\s+toi|trang\s+dich\s+vu\s+bo\s+sung)\b/.test(norm)) {
      navigateWithVoice("/customer/services", "Đang mở trang đặt dịch vụ bổ sung.");
      return;
    }
    if (/\b(gui\s+danh\s+gia|viet\s+danh\s+gia|danh\s+gia\s+luu\s+tru)\b/.test(norm) && pageKind !== "feedback-form") {
      navigateWithVoice("/feedback/new", "Đang mở trang gửi đánh giá lưu trú.");
      return;
    }
    if (/\b(yeu\s+cau\s+tu\s+van|gui\s+yeu\s+cau\s+tu\s+van|lien\s+he\s+cham\s+soc\s+khach\s+hang|nhan\s+nhan\s+vien\s+ho\s+tro)\b/.test(norm)) {
      navigateWithVoice("/customer/advisory", "Đang mở trang gửi yêu cầu tư vấn chăm sóc khách hàng.");
      return;
    }
    if (/\b(mo|vao)\s+(?:trang\s+)?dang\s+nhap\b|^dang nhap tai khoan$/.test(norm)) {
      navigateWithVoice("/auth/login", "Đang mở trang đăng nhập.");
      return;
    }
    if (/\b(mo|vao)\s+(?:trang\s+)?dang\s+ky\b|\btao\s+tai\s+khoan\s+moi\b|^dang ky tai khoan$/.test(norm)) {
      navigateWithVoice("/auth/register", "Đang mở trang tạo tài khoản mới.");
      return;
    }
    if (/\b(lam\s+moi\s+hoi\s+thoai|xoa\s+lich\s+su(?:\s+chat|\s+giong\s+noi)?|tao\s+phien\s+moi|bat\s+dau\s+lai\s+tu\s+dau)\b|^phien moi$/.test(norm)) {
      requestUserConfirmation({
        question: "Bạn muốn làm mới toàn bộ hội thoại Trợ lý giọng nói để bắt đầu tìm chuyến đi mới phải không? Nói Đồng ý hoặc Không nhé.",
        onConfirm: () => {
          resetVoiceSession();
          sessionStorage.removeItem(PREV_ROOM_KEY);
          renderHints();
          speak("Đã làm mới phiên Trợ lý giọng nói. Lần này bạn muốn tìm phòng nghỉ ở đâu và đi mấy người?");
        }
      });
      return;
    }

    // 14. Direct Room Selection (by index, by room code on HUD/page, or semantic "Book This Room")
    const nthRoomMatch = replaceSpokenNumbersInText(norm).match(/\b(?:dat|chon|mo|lay)(?:\s+(?:cho|giup|ho)\s+(?:toi|minh|anh|chi|em))?(?:\s+cai|\s+can)?\s+phong\s+(?:so|thu)\s+(\d{1,2})\b/);
    if (nthRoomMatch) {
      const idx = Math.max(1, Number(nthRoomMatch[1])) - 1;
      const searchBookLinks = Array.from(document.querySelectorAll('main a[href^="/booking/rooms/"]:not([href*="/detail"])'));
      if (searchBookLinks[idx]) {
        flashElement(searchBookLinks[idx]);
        navigateWithVoice(searchBookLinks[idx].getAttribute("href"), `Đang mở biểu mẫu đặt phòng lựa chọn số ${idx + 1} cho bạn.`);
        return;
      }
    }

    // Match booking by explicit room code ("đặt cho tôi phòng 105", "đặt căn BVT-V105", "đặt phòng DNS02")
    if (/\b(dat|book|chot)\b/.test(norm) && !/\b(khong|ko|huy|phong\s+khac|doi\s+phong)\b/.test(norm) && !/\?$/.test(raw)) {
      const curTop = getLatestVoiceRecommendedPayload()?.recommendations?.top_pick;
      const topCodeClean = String(curTop?.soPhong || "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const topCodeTailDigits = topCodeClean.match(/(\d{2,4})$/)?.[1] || "";
      const normCompact = norm.replace(/[^a-z0-9\s]/g, " ");
      if (
        curTop?.id &&
        ((topCodeClean.length >= 3 && norm.replace(/[^a-z0-9]/g, "").includes(topCodeClean)) ||
          (topCodeTailDigits && new RegExp(`\\b(?:phong|can|villa|suite)\\s+${topCodeTailDigits}\\b`).test(normCompact)))
      ) {
        const aiBookHref = getVoicePrimaryBookHref();
        if (aiBookHref) {
          navigateWithVoice(aiBookHref, `Tuyệt vời! Mình đang mở biểu mẫu đặt ${curTop.loaiPhong || "phòng"} ${curTop.soPhong || ""} cho bạn ngay.`);
          return;
        }
      }
    }

    const isOnCheckoutFlowStep = /^(booking-form|multi-form|customer-booking-edit|review|payment)$/.test(pageKind);
    const hasActiveRecommendedRoom = Boolean(getVoicePrimaryBookHref()) || pageKind === "room-detail";
    const isDirectBookNow = !isOnCheckoutFlowStep && (() => {
      if (!norm || /\?$/.test(raw)) return false;
      if (/\bđừng\b/iu.test(raw)) return false;
      // Exclude negations, room-switching/comparison, service/tour add-ons, informational Q&A, new destination/guest/budget/date filters, or numbered options
      if (
        /\b(khong|ko|chua|huy|bo|dung\s+(?:dat|book|chot|lay|chon)|phong\s+khac|can\s+khac|cho\s+khac|doi\s+phong|re\s+hon|mem\s+hon|thap\s+hon|cao\s+cap\s+hon|xin\s+hon|dat\s+hon|so\s+sanh|chi\s+tiet|dia\s+chi|o\s+dau|bao\s+nhieu|may\s+gio|dich\s+vu|an\s+sang|buffet|dua\s+don|san\s+bay|spa|massage|tour|khuyen\s+mai|vi\s+sao|tai\s+sao|the\s+nao|la\s+gi|nhieu\s+phong|theo\s+doan)\b/.test(norm) ||
        /\b(da\s+nang|vung\s+tau|phu\s+quoc|da\s+lat|nha\s+trang|hoi\s+an|ha\s+long|can\s+tho|ha\s+noi|sai\s+gon|ho\s+chi\s+minh|quy\s+nhon|hue|phan\s+thiet|mui\s+ne|sa\s+pa|con\s+dao|ho\s+tram|cat\s+ba)\b/.test(norm) ||
        /\b(?:\d+|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)\s+(?:nguoi|khach|dem|ngay|trieu|cu|nghin|ngan)\b/.test(norm) ||
        /\b(?:phong|phuong\s+an|lua\s+chon)\s+(?:so|thu)\s+(?:\d+|mot|hai|ba|bon|nam)\b/.test(norm) ||
        Boolean(parseNaturalStayDates(raw, norm, ""))
      ) {
        return false;
      }

      if (
        hasActiveRecommendedRoom &&
        /\b(?:(?:chuyen\s+sang|sang|vao)\s+(?:buoc\s+)?dien\s+thong\s+tin|xac\s+nhan\s+giu\s+cho|tien\s+hanh\s+giu\s+cho)\b/.test(norm)
      ) {
        return true;
      }

      // Semantic check: Any booking verb ("đặt", "book", "chốt", "lấy", "chọn", "giữ chỗ", "thuê")
      // combined with a demonstrative target ("phòng này", "cái phòng này", "căn này", "villa này", "phòng đó", "phòng gợi ý"...)
      // OR an immediate execution cue ("ngay", "ngay lập tức", "luôn", "liền", "tiến hành", "mở form/biểu mẫu") — regardless of word order!
      const hasBookVerb = /\b(dat|book|chot|lay|chon|giu\s*cho|giu|thue)\b/.test(norm);
      const hasDemonstrativeRoomTarget =
        /\b(?:(?:cai|can|chiec)\s+)?(?:phong|can|villa|biet\s+thu|resort|homestay|penthouse|cho)\s+(?:nay|do|day|vua\s+roi|vua\s+goi\s+y|goi\s+y|de\s+xuat|dang\s+xem|tren)\b/.test(norm) ||
        /\b(?:cai|can)\s+(?:nay|do|day)\b/.test(norm);
      const hasImmediateExecutionCue =
        /\b(dat\s+ngay|dat\s+luon|chot\s+luon|chot\s+ngay|chot\s+don|chot\s+phong|ngay\s+lap\s+tuc|tien\s+hanh\s+dat|mo\s+(?:form|bieu\s+mau)\s+dat)\b/.test(norm) ||
        (hasBookVerb && /\b(ngay|ngay\s+lap\s+tuc|luon|lien)\b/.test(norm));

      if (hasBookVerb && (hasDemonstrativeRoomTarget || hasImmediateExecutionCue)) {
        return true;
      }

      // When a recommended room is ALREADY active on screen/HUD, ANY natural booking confirmation
      // ("đặt", "đặt đi", "đặt phòng", "tôi muốn đặt", "tôi muốn đặt phòng", "ưng ý rồi đặt cho tôi", "đúng rồi chốt đi", "lấy phòng")
      // books that recommended room immediately instead of re-suggesting!
      if (hasActiveRecommendedRoom) {
        if (
          /\b(dat|book|chot|giu\s+cho)\b/.test(norm) ||
          /\b(?:lay|chon|thue)\s+(?:cai\s+|can\s+)?(?:phong|can|villa|resort|homestay|luon|ngay|di|nhe|nha)\b/.test(norm)
        ) {
          return true;
        }
      }
      return false;
    })();

    if (isDirectBookNow) {
      const aiBookHref = getVoicePrimaryBookHref();
      if (pageKind === "room-detail" && (!aiBookHref || window.location.pathname.startsWith(`${aiBookHref.split("?")[0]}/`))) {
        const quickForm = document.getElementById("roomQuickBookForm");
        const submitBtn = quickForm?.querySelector('button[type="submit"]:not(:disabled)');
        if (submitBtn && quickForm) {
          submitFormWithVoice(
            quickForm,
            submitBtn,
            "Tuyệt vời! Mình chuyển sang bước điền thông tin người nhận phòng ngay."
          );
          return;
        }
      }

      if (aiBookHref) {
        navigateWithVoice(aiBookHref, "Đang mở biểu mẫu đặt phòng.");
        return;
      }

      const firstPageRoomLink = document.querySelector('main a[href^="/booking/rooms/"]:not([href*="/detail"])');
      if (firstPageRoomLink) {
        flashElement(firstPageRoomLink);
        navigateWithVoice(firstPageRoomLink.getAttribute("href"), "Đang mở biểu mẫu đặt phòng.");
        return;
      }

      const featuredPayload = await askVoiceConcierge("Tìm phòng nghỉ biển Đà Nẵng cho 2 người", { internal: true });
      renderHints();
      const summary = buildIntelligentAiSpeech(featuredPayload, raw, "toi muon dat phong", null);
      speak(summary.spoken, { displayText: summary.display });
      return;
    }

    // 15. Mid-Form Policy Q&A, Room Switch Pass-Through, & Guard on booking-form / multi-form
    if (pageKind === "booking-form" || pageKind === "multi-form") {
      const missing = getActiveFormMissingFields();
      const nextPromptTail = missing.length > 0
        ? ` Mời đọc tiếp ${missing[0].shortLabel}.`
        : " Nói Tiếp tục nhé.";

      if (/\b(nhan phong may gio|check\s*in may gio|gio nhan phong|tra phong may gio|check\s*out may gio|gio tra phong|nhan phong som|tra phong muon|den khuya|11 gio dem|12 gio dem)\b/.test(norm)) {
        speak(`Nhận phòng từ 14 giờ, trả trước 12 giờ trưa, lễ tân trực 24/7.${nextPromptTail}`);
        return;
      }
      if (/\b(thu cung|cho meo|mang cho|mang meo|mang pet)\b/.test(norm)) {
        speak(`Phòng tiêu chuẩn hạn chế thú cưng; bạn nên chọn Homestay hoặc Villa riêng.${nextPromptTail}`);
        return;
      }
      if (/\b(hut thuoc|thuoc la|vape)\b/.test(norm)) {
        speak(`Trong phòng không hút thuốc; có khu vực ban công hoặc ngoài trời.${nextPromptTail}`);
        return;
      }
      if (/\b(hoa don do|vat\b|xuat hoa don|hoa don cong ty|ma so thue)\b/.test(norm)) {
        speak(`Hỗ trợ xuất hóa đơn VAT tại lễ tân khi trả phòng.${nextPromptTail}`);
        return;
      }
      if (/\b(dat ho|dat gium|dat dum|dien ten ai|nguoi dat khac nguoi o)\b/.test(norm)) {
        speak(`Điền tên và SĐT người nhận phòng, Email của bạn nhận phiếu.${nextPromptTail}`);
        return;
      }
      if (/\b(phu thu tre em|ngu chung|ke them giuong|noi em be)\b/.test(norm)) {
        speak(`Trẻ nhỏ ngủ chung theo sức chứa phòng, hoặc chọn thêm Giường phụ.${nextPromptTail}`);
        return;
      }
      if (/\b(chinh sach huy|huy phong|hoan coc|hoan tien|mat coc|dat coc bao nhieu|coc may phan tram|coc bao nhieu|thanh toan nhu the nao|thanh toan sao|het 10 phut|chuyen khoan nham)\b/.test(norm)) {
        speak(`Cọc trước 50 phần trăm qua VietQR giữ chỗ 10 phút, phần còn lại trả khi trả phòng.${nextPromptTail}`);
        return;
      }
      if (tryAnswerGranularFieldQuestion(raw, norm, pageKind, nextPromptTail)) {
        return;
      }

      const wantsSwitchRoomOrSearch = /\b(doi sang phong|tim phong khac|chon phong khac|doi dia diem|tim phong o|chuyen sang o|tim resort|tim villa|tim homestay|tim khach san|phong re hon|phong rong hon|phong cao cap hon)\b/.test(norm);
      if (!wantsSwitchRoomOrSearch) {
        if (missing.length > 0) {
          expectedSlot = missing[0].key;
          flashElement(missing[0].el);
          speak(
            `Chưa nghe rõ. ${missing[0].prompt}`,
            {
              displayText: `Chưa nhận diện được thông tin · Đang cần: ${missing[0].shortLabel} (hoặc nói “Điền thông tin mẫu”).`
            }
          );
          return;
        }
        const formAlert = document.querySelector(".book-alert, .online-alert")?.textContent?.trim() || "";
        if (formAlert) {
          speak(
            "Vui lòng kiểm tra lại thông tin trên biểu mẫu nhé.",
            {
              displayText: `Biểu mẫu cần chỉnh thông tin: ${formAlert}`
            }
          );
          return;
        }
        speak(
          "Thông tin đã đủ. Nói Tiếp tục để kiểm tra tiền nhé.",
          {
            displayText: "Biểu mẫu đã đủ thông tin · Đọc mục cần sửa, nói “Có dịch vụ gì?” hoặc “Tiếp tục”."
          }
        );
        return;
      }
    }

    // 16. Conversational AI Search / Refinement / Price Comparison / Destination Switch (stored EXCLUSIVELY inside Trợ lý giọng nói!)
    {
      if (isMinimized) setMinimized(false);
      const prevRoom = inspectCurrentRoomContext() || readPrevRoomSnapshot();
      const isBroadBookingIntent = /^(toi |minh |em |anh |chi )?(muon |can |cho )?(dat phong|tim phong|book phong|dat cho|tim khach san|goi y phong|chon phong|tu van dat phong|tu van|chua biet o dau|chua biet di dau)( thoi| giup toi| giup minh| nhe| nha| di| voi)?$/.test(norm);

      let queryToSend = raw;
      const hasVoiceHistory = Boolean(getLatestVoiceRecommendedPayload() || getLatestVoicePayload());
      const isBarePriceCompare = /^(tim\s+(?:phong\s+)?)?(?:gia\s+)?(thap hon|re hon|mem hon|tiet kiem hon|cao cap hon|xin hon)(\s+(?:nua|nhe|nha|di))?$/.test(norm);
      if (!hasVoiceHistory && isBarePriceCompare && prevRoom?.gia) {
        const urlParams = new URLSearchParams(window.location.search);
        const citySeed = urlParams.get("hotel_city") || prevRoom.tinhThanh || "";
        const wantHigher = /cao cap|xin/.test(norm);
        queryToSend = wantHigher
          ? `Tìm phòng${citySeed ? ` ở ${citySeed}` : ""} cao cấp hơn trên ${prevRoom.gia} đồng`
          : `Tìm phòng${citySeed ? ` ở ${citySeed}` : ""} giá rẻ hơn dưới ${Math.max(1000, prevRoom.gia - 1000)} đồng`;
      }

      let payload = await askVoiceConcierge(queryToSend);
      if (myTurn !== commandTurnSeq || !isActive || navigating) return;

      if (isBroadBookingIntent && !payload?.recommendations?.top_pick) {
        const featuredPayload = await askVoiceConcierge("Tìm phòng nghỉ biển Đà Nẵng cho 2 người", { internal: true });
        if (myTurn !== commandTurnSeq || !isActive || navigating) return;
        if (featuredPayload?.recommendations?.top_pick) {
          payload = featuredPayload;
          const top = featuredPayload.recommendations.top_pick;
          savePrevRoomSnapshot(top);
          const hotel = String(top.khachSanDisplay || top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "");
          const roomName = `${top.loaiPhong || "Phòng"} ${top.soPhong || ""}`.trim();
          const spokenPrice = formatSpokenVnd(top.gia);
          renderHints();
          speak(
            `Gợi ý ${roomName} tại ${hotel}, ${spokenPrice} một đêm. Bạn muốn đi đâu và mấy người?`,
            {
              displayText: `Gợi ý mở đầu: ${roomName} · ${hotel} (${Number(top.gia || 0).toLocaleString("vi-VN")} đ/đêm). Hãy nói Điểm đến, Số người, Ngày ở hoặc “Giới thiệu chi tiết phòng”.`
            }
          );
          return;
        }
      }

      renderHints();
      const hasExplicitBookSpecificRoomCode =
        /\b(dat|book|chot)\b/.test(norm) &&
        /\b(?:phong|can|villa|suite)\s+[a-z0-9-]*\d{2,4}\b/.test(norm.replace(/[^a-z0-9\s-]/g, " "));
      const isExpressBookWithCriteria =
        (/\b(dat\s+luon|dat\s+ngay|ngay\s+lap\s+tuc|mo\s+(?:form|bieu\s+mau)\s+dat|tien\s+hanh\s+dat|chot\s+luon|chot\s+ngay|chot\s+don|chot\s+phong|(?:roi|va)\s+dat(?:\s+(?:phong|luon|ngay))?|dat\s+(?:phong\s+)?(?:cho|giup|ho)\s+(?:toi|minh|anh|chi|em)|chot\s+(?:cho|giup)\s+(?:toi|minh|anh|chi|em))\b/.test(
          norm
        ) ||
          hasExplicitBookSpecificRoomCode) &&
        !/\bđừng\b/iu.test(raw) &&
        !/\b(khong|ko|chua|huy|dung\s+(?:dat|book|chot))\b/.test(norm) &&
        payload?.recommendations?.top_pick;
      if (isExpressBookWithCriteria) {
        const directHref = getVoicePrimaryBookHref();
        if (directHref) {
          const top = payload.recommendations.top_pick;
          const hotel = String(top.khachSanDisplay || top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "");
          navigateWithVoice(
            directHref,
            `Đã chọn ${top.loaiPhong || "phòng"} ${top.soPhong || ""}, đang mở biểu mẫu đặt phòng.`
          );
          return;
        }
      }

      const summary = buildIntelligentAiSpeech(payload, raw, norm, prevRoom);
      // Update spokenSummary in Voice History so the live log inside Voice HUD matches the concise concierge speech
      const curVoiceItems = readVoiceHistory();
      if (curVoiceItems.length && curVoiceItems[curVoiceItems.length - 1]?.role === "assistant") {
        curVoiceItems[curVoiceItems.length - 1].spokenSummary = summary.display || summary.spoken;
        writeVoiceHistory(curVoiceItems);
      }
      speak(summary.spoken, { displayText: summary.display });
      return;
    }

    speak("Mình đang sẵn sàng hỗ trợ bạn. Bạn có thể nói Về trang chủ hoặc Mở tìm phòng để bắt đầu chọn phòng nhé!");
  }

  // ── Proactive Idle Check-In ("Chủ động hỏi khách khi treo máy") ─────────────
  function buildIdleCheckInPrompt() {
    const kind = detectPageKind();
    if (kind === "booking-form" || kind === "multi-form") {
      const missing = getActiveFormMissingFields();
      if (missing.length > 0) {
        expectedSlot = missing[0].key;
        flashElement(missing[0].el);
        return {
          spoken: `Đang chờ ${missing[0].shortLabel}, mời bạn đọc tiếp nhé.`,
          display: `Đang chờ bổ sung ${missing[0].shortLabel} · Bạn có thể đọc giọng nói hoặc tự gõ bàn phím.`
        };
      }
      return {
        spoken: "Đã đủ thông tin, bạn nói Tiếp tục nhé.",
        display: "Biểu mẫu đã đủ thông tin · Nói “Có dịch vụ gì?” hoặc “Tiếp tục xem tổng tiền”."
      };
    }
    if (kind === "review") {
      return {
        spoken: "Bạn nói Lấy mã QR để thanh toán cọc nhé.",
        display: "Đang chờ xác nhận đơn · Nói “Lấy mã QR” hoặc “Đổi số điện thoại / Sửa thông tin”."
      };
    }
    if (kind === "payment") {
      const isPaid = document.getElementById("paySuccess")?.classList.contains("is-show");
      if (isPaid) {
        return {
          spoken: "Đã đặt phòng xong! Nói Xem hóa đơn nhé.",
          display: "Đã đặt phòng thành công · Nói “Xem hóa đơn” để mở phiếu xác nhận."
        };
      }
      return {
        spoken: "Mã QR vẫn còn hiệu lực, mời bạn quét mã nhé.",
        display: "Đang giữ phòng chờ quét QR · Nói “Đọc thông tin chuyển khoản” hoặc “Đổi số điện thoại”."
      };
    }
    if (kind === "room-detail") {
      return {
        spoken: "Bạn muốn đặt phòng này hay xem phòng khác?",
        display: "Nói “Giới thiệu chi tiết phòng”, “Tìm phòng giá thấp hơn” hoặc “Chọn đặt phòng này”."
      };
    }
    const latest = getLatestVoiceRecommendedPayload() || getLatestVoicePayload();
    if (latest?.recommendations?.top_pick) {
      return {
        spoken: "Bạn muốn đặt ngay phòng này hay tìm phòng khác?",
        display: "Nói “Giới thiệu chi tiết”, “Vì sao đề xuất?”, “Giá thấp hơn” hoặc “Đặt ngay”."
      };
    }
    return {
      spoken: "Bạn muốn tìm phòng ở đâu và mấy người?",
      display: "Gợi ý nhanh: Nói “Tìm phòng biển Đà Nẵng 2 người” hoặc “Tôi muốn đặt phòng”."
    };
  }

  // ── Pause-Tolerant Cross-Chunk SpeechRecognition Lifecycle ──────────────────
  function getFullAccumulatedSpeech() {
    return [...pendingSpeechChunks, currentLiveChunk]
      .map((s) => String(s || "").trim())
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function computeNaturalPauseDelayMs(fullText, normFull, allFinal) {
    if (allFinal && isVoiceStopCloseCommand(fullText, normFull)) return 650;
    if (!allFinal) {
      // On real browsers, Chrome continuous SpeechRecognition often leaves isFinal=false for 6-8s after the user stops speaking!
      // While the user IS speaking, onresult fires every ~200-400ms and resets this timer; 2.2s of zero new words means they finished!
      return isTestSpeechMockActive() ? INTERIM_STREAM_SAFETY_MS : 2200;
    }
    return 1350;
  }

  function commitFinalizedUtterance() {
    window.clearTimeout(flushFallbackTimer);
    flushFallbackTimer = 0;
    isFlushingFinalTurn = false;
    if (!isActive || navigating) {
      clearPendingSpeechBuffer();
      return;
    }
    const clean = getFullAccumulatedSpeech();
    const normClean = normalizeVi(clean);
    clearPendingSpeechBuffer();
    if (clean.length < 2 || isLikelySpeakerEcho(normClean, false)) {
      if (isActive && state === "listening" && !navigating && !recognition) {
        startListening();
      }
      return;
    }
    stopRecognition();
    idleNoSpeechCount = 0;
    idleCheckInDoneForTurn = false;
    if (isVoiceStopCloseCommand(clean, normClean)) {
      deactivateAssistant(false);
      return;
    }
    handleVoiceCommand(clean);
  }

  function finalizeAccumulatedUtterance(forceImmediate = false) {
    window.clearTimeout(utteranceSettleTimer);
    utteranceSettleTimer = 0;
    if (!isActive || navigating) {
      clearPendingSpeechBuffer();
      return;
    }
    if (!forceImmediate) {
      const elapsedSinceLastSpeech = Date.now() - lastSpeechEventAt;
      if (lastSpeechEventAt > 0 && elapsedSinceLastSpeech < activeRequiredSilenceMs - 100) {
        const remaining = Math.max(300, activeRequiredSilenceMs - elapsedSinceLastSpeech);
        utteranceSettleTimer = window.setTimeout(() => finalizeAccumulatedUtterance(false), remaining);
        return;
      }
    }
    // Flush any pending words still inside Chrome's SpeechRecognition decoder via `.stop()` (NEVER `.abort()`!)
    if (recognition && !isFlushingFinalTurn) {
      isFlushingFinalTurn = true;
      window.clearTimeout(flushFallbackTimer);
      flushFallbackTimer = window.setTimeout(() => {
        commitFinalizedUtterance();
      }, 420);
      try {
        recognition.stop();
        return;
      } catch {
        window.clearTimeout(flushFallbackTimer);
        flushFallbackTimer = 0;
        isFlushingFinalTurn = false;
      }
    }
    commitFinalizedUtterance();
  }

  function ensureListenWatchdog() {
    // Intentionally disabled: 950ms polling raced with native Chromium SpeechRecognition session transitions;
    // `rec.onend` handles continuous session rotation cleanly without interrupting active audio streams.
  }

  function clearListenWatchdog() {
    if (listenWatchdogTimer) {
      window.clearInterval(listenWatchdogTimer);
      listenWatchdogTimer = 0;
    }
  }

  function startListening(listenOpts = {}) {
    if (!isActive || navigating) return;
    if (useHardwareNeuralStt()) {
      void startHardwareListening(listenOpts);
      return;
    }
    if (listenOpts.fromUserGesture) {
      pageHasUserGesture = true;
      micBlockedUntilGesture = false;
      transientMicErrorRetries = 0;
    } else if (micBlockedUntilGesture) {
      return;
    }
    const preservePending = Boolean(listenOpts.preservePending);
    const waitRetry = Number(listenOpts.waitRetry || 0);
    // Never open SpeechRecognition while TTS is actively presenting
    if (state === "speaking") {
      return;
    }
    if (!listenOpts.fromUserGesture && window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
      if (waitRetry < 4) {
        try { window.speechSynthesis.cancel(); } catch {}
        restartTimer = window.setTimeout(() => {
          restartTimer = 0;
          startListening({ ...listenOpts, waitRetry: waitRetry + 1 });
        }, 120);
        return;
      }
      try { window.speechSynthesis.cancel(); } catch {}
    } else if (window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
    if (!SpeechRecognition) {
      setState("thinking", "TRÌNH DUYỆT CHƯA HỖ TRỢ NHẬN GIỌNG NÓI");
      showTranscript("Trình duyệt hiện tại chưa hỗ trợ Web Speech API. Bạn vui lòng mở bằng Google Chrome hoặc Microsoft Edge nhé.");
      return;
    }

    window.bentoAiConcierge?.stopDrawerMic?.();
    // Ensure zero getUserMedia AudioContext contention while native streaming SpeechRecognition runs!
    releaseHardwareMicNodes();
    stopRecognition({ preservePending });
    setState("listening", "● ĐANG NGHE BẠN");
    if (!preservePending) {
      setUserVoiceTranscript("", "waiting");
    }
    attachAudioMeter();

    const rec = new SpeechRecognition();
    recognition = rec;
    rec.lang = "vi-VN";
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let gotAnySpeechInThisSession = false;

    rec.onstart = () => {
      if (recognition !== rec) return;
      speechRecUnlockedOnPage = true;
      window.clearTimeout(startAckTimer);
      startAckTimer = 0;
      if (state === "speaking" || state === "paused") {
        try { rec.abort(); } catch {}
        return;
      }
      transientMicErrorRetries = 0;
      sendVoiceDiag("rec_onstart");
      setState("listening", "● ĐANG NGHE BẠN");
      if (!preservePending && !gotAnySpeechInThisSession && !getFullAccumulatedSpeech()) {
        setUserVoiceTranscript("", "waiting");
      }
      maxListenTimer = window.setTimeout(() => {
        if (recognition === rec && !gotAnySpeechInThisSession && pendingSpeechChunks.length === 0 && !currentLiveChunk) {
          if (state !== "speaking") idleNoSpeechCount += 1;
          try { rec.stop(); } catch {}
        }
      }, 30000);
    };

    rec.onaudiostart = () => {
      if (recognition !== rec || state === "speaking" || state === "paused") return;
      speechRecUnlockedOnPage = true;
      sendVoiceDiag("rec_onaudiostart");
      setState("listening", "● ĐANG NGHE BẠN");
    };

    rec.onsoundstart = () => {
      if (recognition !== rec || state === "speaking" || state === "paused") return;
      liveSoundDetected = true;
    };

    rec.onsoundend = () => {
      liveSoundDetected = false;
    };

    rec.onspeechstart = () => {
      if (recognition !== rec || state === "speaking" || state === "paused") return;
      liveSoundDetected = true;
      lastSpeechEventAt = Date.now();
      sendVoiceDiag("rec_onspeechstart");
      // Whenever voice resumes during a pause window, reset the full silence patience so user is NEVER cut off mid-sentence!
      if ((pendingSpeechChunks.length > 0 || currentLiveChunk) && !isFlushingFinalTurn) {
        window.clearTimeout(utteranceSettleTimer);
        utteranceSettleTimer = window.setTimeout(
          () => finalizeAccumulatedUtterance(false),
          Math.max(USER_SILENCE_CONFIRM_MS, activeRequiredSilenceMs)
        );
      }
    };

    rec.onresult = (event) => {
      if (recognition !== rec) return;
      transientMicErrorRetries = 0;
      liveSoundDetected = true;
      const results = Array.from(event.results || []);
      const currentlySpeaking = state === "speaking";

      if (currentlySpeaking) {
        const rawAll = results.map((r) => r[0]?.transcript || "").join(" ").replace(/\s+/g, " ").trim();
        if (!rawAll) return;
        const verified = extractVerifiedHandsFreeBargeIn(rawAll, normalizeVi(rawAll));
        if (!verified) return;
        triggerHandsFreeBargeIn(verified.cleanText || "");
        if (!verified.cleanText) return;
      }

      const cleanedParts = [];
      let allActiveFinal = true;
      for (let i = 0; i < results.length; i += 1) {
        const segRaw = String(results[i]?.[0]?.transcript || "").trim();
        if (!segRaw) continue;
        // SpeechRecognition is strictly OFF during TTS + 420ms speaker drain, so 100% of words captured in listening state are the user's real voice!
        // Only filter verbatim assistant self-greeting phrases if any room reverb leaked.
        if (ASSISTANT_SELF_PHRASE_PATTERNS.some((re) => re.test(normalizeVi(segRaw)))) {
          continue;
        }
        if (!results[i]?.isFinal) allActiveFinal = false;
        cleanedParts.push(segRaw);
      }

      const chunkText = cleanedParts.join(" ").replace(/\s+/g, " ").trim();
      if (!chunkText) {
        return;
      }

      window.clearTimeout(maxListenTimer);
      maxListenTimer = 0;

      if (!gotAnySpeechInThisSession) {
        sendVoiceDiag("rec_first_result", chunkText.slice(0, 50));
      }
      currentLiveChunk = chunkText;
      hasUnfinalizedInterimSpeech = !allActiveFinal;
      gotAnySpeechInThisSession = true;
      lastSpeechEventAt = Date.now();
      idleNoSpeechCount = 0;
      idleCheckInDoneForTurn = false;

      const combinedDisplay = getFullAccumulatedSpeech();
      const normCombined = normalizeVi(combinedDisplay);
      if (allActiveFinal && isVoiceStopCloseCommand(combinedDisplay, normCombined)) {
        setUserVoiceTranscript(combinedDisplay, "final");
        deactivateAssistant(false);
        return;
      }
      setUserVoiceTranscript(combinedDisplay, "live");
      syncFocusActionButton();

      if (isFlushingFinalTurn) {
        return;
      }

      activeRequiredSilenceMs = computeNaturalPauseDelayMs(combinedDisplay, normCombined, allActiveFinal);
      window.clearTimeout(utteranceSettleTimer);
      utteranceSettleTimer = window.setTimeout(() => finalizeAccumulatedUtterance(false), activeRequiredSilenceMs);
    };

    rec.onerror = (event) => {
      if (recognition !== rec) return;
      sendVoiceDiag("rec_onerror", event.error || "");
      if (event.error === "no-speech") {
        if (pendingSpeechChunks.length === 0 && !currentLiveChunk) {
          idleNoSpeechCount += 1;
          // Self-Healing Hardware Fallback: if the user explicitly clicked "Tạm dừng · Để nói" / "Bấm để nói" (or 2 consecutive no-speech timeouts occur)
          // and Chrome's cloud SpeechRecognition failed to deliver audio, switch directly to getUserMedia + local Metal GPU Whisper (/api/ai/stt)!
          if (
            !isTestSpeechMockActive() &&
            (userFocusedMicManually || idleNoSpeechCount >= 2) &&
            navigator.mediaDevices &&
            typeof navigator.mediaDevices.getUserMedia === "function"
          ) {
            sendVoiceDiag("rec_nospeech_auto_hw_whisper", userFocusedMicManually ? "manual" : "idle2");
            // The browser recognizer is returning nothing for this user: prefer local Whisper for the next 5 minutes.
            browserAsrBadUntil = Date.now() + 300000;
            localSttUnhealthyUntil = 0;
            hwNeuralFallbackForced = true;
            recognition = null;
            void startHardwareListening({ fromUserGesture: userFocusedMicManually });
            return;
          }
        }
        return;
      }
      if (event.error === "aborted") {
        return;
      }
      // If browser cloud SpeechRecognition is unreachable or blocked by browser vendor (e.g. Brave/Safari/offline),
      // seamlessly switch to direct getUserMedia + local Apple Metal GPU Whisper (/api/ai/stt)!
      if (
        (event.error === "network" || event.error === "service-not-allowed" || event.error === "language-not-supported") &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === "function"
      ) {
        sendVoiceDiag("rec_fallback_to_hw_whisper", event.error);
        // Browser recognizer is unreachable: stop avoiding local Whisper for a while, even if it was flagged slow.
        browserAsrBadUntil = Date.now() + 60000;
        localSttUnhealthyUntil = 0;
        hwNeuralFallbackForced = true;
        recognition = null;
        void startHardwareListening({ fromUserGesture: userFocusedMicManually });
        return;
      }
      if (handleFatalMicError(event.error)) return;
      if (pendingSpeechChunks.length > 0 || currentLiveChunk) {
        return;
      }
      if (isActive && state !== "paused" && !navigating) {
        window.clearTimeout(restartTimer);
        restartTimer = window.setTimeout(() => {
          restartTimer = 0;
          if (isActive && state !== "speaking" && state !== "paused" && !navigating) startListening({ preservePending: true });
        }, 260);
      }
    };

    rec.onend = () => {
      window.clearTimeout(maxListenTimer);
      if (recognition !== rec) return;
      recognition = null;
      hasUnfinalizedInterimSpeech = false;

      if (currentLiveChunk.trim()) {
        pendingSpeechChunks.push(currentLiveChunk.trim());
        currentLiveChunk = "";
      }

      if (isFlushingFinalTurn) {
        commitFinalizedUtterance();
        return;
      }

      // If user already spoke and we are still inside the post-speech pause window,
      // DO NOT cut them off immediately! Reopen SpeechRecognition seamlessly until the full silence pause elapses.
      if (pendingSpeechChunks.length > 0 && isActive && !navigating) {
        activeRequiredSilenceMs = USER_SILENCE_CONFIRM_MS;
        const elapsed = Date.now() - lastSpeechEventAt;
        const remaining = activeRequiredSilenceMs - elapsed;
        if (remaining > 180) {
          window.clearTimeout(utteranceSettleTimer);
          utteranceSettleTimer = window.setTimeout(() => finalizeAccumulatedUtterance(false), remaining);
          startSilenceCountdownTicker();
          window.clearTimeout(restartTimer);
          if (isActive && state === "listening" && !navigating) {
            startListening({ preservePending: true });
          }
          return;
        }
        commitFinalizedUtterance();
        return;
      }

      if (state === "speaking" || state === "paused" || conciergeRequestInFlight || micBlockedUntilGesture) {
        return;
      }

      if (isActive && !navigating) {
        const recentlyTyped = Date.now() - lastTypingAt < 8000;
        const holdingPatience = Date.now() < extraHoldPatienceUntil;
        if (recentlyTyped || holdingPatience) {
          idleNoSpeechCount = 0;
          window.clearTimeout(restartTimer);
          restartTimer = window.setTimeout(() => {
            restartTimer = 0;
            if (isActive && state !== "speaking" && state !== "paused" && !navigating) startListening();
          }, 220);
          return;
        }

        // Proactive idle check-in once after ~30-45s of genuine silence ("chủ động hỏi khách khi treo máy"), echo-protected
        if (idleNoSpeechCount >= 2 && !idleCheckInDoneForTurn) {
          idleCheckInDoneForTurn = true;
          idleNoSpeechCount = 0;
          const prompt = buildIdleCheckInPrompt();
          speak(prompt.spoken, {
            displayText: prompt.display,
            isIdleCheckIn: true
          });
          return;
        }

        // Reopen microphone within 65ms when in active listening mode so there is zero deaf window between stream rotations!
        window.clearTimeout(restartTimer);
        restartTimer = window.setTimeout(() => {
          restartTimer = 0;
          if (isActive && state !== "speaking" && state !== "paused" && !navigating) startListening();
        }, 65);
      }
    };

    try {
      sendVoiceDiag("rec_start", listenOpts.fromUserGesture ? "gesture" : "auto");
      rec.start();
    } catch (err) {
      sendVoiceDiag("rec_start_throw", err?.message || err?.name || "err");
      window.clearTimeout(startAckTimer);
      startAckTimer = 0;
      recognition = null;
      if (isActive && state !== "paused" && !navigating && !micBlockedUntilGesture) {
        window.clearTimeout(restartTimer);
        restartTimer = window.setTimeout(() => {
          restartTimer = 0;
          if (isActive && state !== "speaking" && state !== "paused" && !navigating) startListening({ preservePending });
        }, 240);
      }
    }
  }

  // ── Step-by-Step Guided Onboarding Greeting ─────────────────────────────────
  function buildStepGreeting() {
    const kind = detectPageKind();

    if (kind === "booking-form" || kind === "multi-form") {
      let editTarget = "";
      try {
        editTarget = sessionStorage.getItem(EDIT_TARGET_KEY) || "";
        if (editTarget) sessionStorage.removeItem(EDIT_TARGET_KEY);
      } catch {}

      const form = document.getElementById("bookingForm") || document.getElementById("multiBookingForm");
      if (editTarget && form) {
        if (editTarget === "service") {
          const detailsBox = form.querySelector("details.book-service-box, details");
          if (detailsBox) {
            detailsBox.open = true;
            flashElement(detailsBox);
          }
          expectedSlot = "service";
          return {
            spoken: "Mời bạn chọn dịch vụ bổ sung.",
            display: "Cập nhật dịch vụ bổ sung · Nói “Có dịch vụ gì?” hoặc đọc tên dịch vụ kèm số suất."
          };
        }
        const targetEl = form.querySelector(`[name="${editTarget}"]`);
        const fieldNamesMap = {
          sdt: "Số điện thoại",
          ten_khach: "Họ và tên",
          cccd: "Số căn cước",
          email: "Email",
          ngay_nhan: "Ngày nhận và trả phòng"
        };
        const friendly = fieldNamesMap[editTarget] || "thông tin";
        if (targetEl) {
          expectedSlot = editTarget;
          window.setTimeout(() => {
            flashElement(targetEl);
            targetEl.focus();
          }, 180);
          const curVal = targetEl.value?.trim();
          return {
            spoken: `Mời bạn đọc ${friendly} mới.`,
            display: `Chỉnh sửa ${friendly}${curVal ? ` (hiện tại: ${curVal})` : ""} · Đọc giá trị mới hoặc tự nhập rồi nói “Tiếp tục”.`
          };
        }
      }

      const alertBox = document.querySelector(".book-alert, .online-alert");
      if (alertBox && alertBox.textContent.trim()) {
        const err = alertBox.textContent.trim();
        return {
          spoken: `Lưu ý trên biểu mẫu: ${err} Bạn hãy đọc lại thông tin cần chỉnh để mình điền giúp nhé.`,
          display: `Lưu ý: ${err}`
        };
      }

      const missing = getActiveFormMissingFields();
      if (missing.length === 0) {
        expectedSlot = null;
        return {
          spoken: "Thông tin nhận phòng đã đủ. Nói Tiếp tục để kiểm tra tiền nhé.",
          display: "Bước 3: Đã điền sẵn đủ thông tin · Nói “Có dịch vụ gì?” hoặc “Tiếp tục xem tổng tiền”."
        };
      }

      expectedSlot = missing[0].key;
      window.setTimeout(() => {
        flashElement(missing[0].el);
        missing[0].el.focus?.();
      }, 220);
      return {
        spoken: missing[0].prompt,
        display: `Bước 3 · Cần điền: ${missing.map((m) => m.shortLabel).join(", ")} (hoặc nói “Điền thông tin mẫu”).`
      };
    }

    if (kind === "review") {
      expectedSlot = null;
      const total = document.querySelector(".review-line--total strong")?.textContent?.trim() || "";
      const dep = document.querySelector(".review-line--deposit strong")?.textContent?.trim() || "";
      return {
        spoken: `Tổng đơn ${total}, cọc ${dep}. Nói Lấy mã QR để thanh toán nhé.`,
        display: `Bước 4 · Kiểm tra đơn: Tổng ${total} · Cọc 50%: ${dep}. Nói “Lấy mã QR” hoặc “Đổi số điện thoại”.`
      };
    }

    if (kind === "payment") {
      expectedSlot = null;
      const dep = document.querySelector(".pay-line--deposit strong")?.textContent?.trim() || "";
      return {
        spoken: `Mã QR cọc ${dep} đã sẵn sàng, mời bạn quét mã nhé.`,
        display: `Bước 5: Quét mã VietQR đặt cọc ${dep} · Nói “Đổi số điện thoại” nếu cần sửa lại thông tin.`
      };
    }

    if (kind === "invoice") {
      expectedSlot = null;
      const code = document.querySelector(".invoice-code-box strong")?.textContent?.trim() || "đơn đặt phòng";
      return {
        spoken: `Đã đặt thành công đơn ${code}.`,
        display: `Hoàn tất đơn ${code} · Đã gửi xác nhận qua Email.`
      };
    }

    if (kind === "room-detail") {
      expectedSlot = null;
      const ctx = inspectCurrentRoomContext();
      return {
        spoken: `Chi tiết ${ctx?.title || "phòng"}. Nói Đặt phòng này hoặc Giới thiệu chi tiết nhé.`,
        display: `Bước 2: Chi tiết phòng · Nói “Giới thiệu chi tiết phòng” hoặc “Chọn đặt phòng này”.`
      };
    }

    if (kind === "search") {
      expectedSlot = null;
      return {
        spoken: "Trang tìm phòng. Mời bạn nói điểm đến hoặc Đặt phòng số 1.",
        display: "Trang tìm phòng · Nói điểm đến, ngày ở, tầm giá hoặc “Đặt phòng số 1”."
      };
    }

    if (kind === "customer-booking-edit") {
      expectedSlot = null;
      return {
        spoken: "Mời bạn nói ngày ở mới hoặc Lưu cập nhật.",
        display: "Đổi lịch & sửa đơn · Nói ngày ở mới hoặc “Lưu cập nhật”."
      };
    }
    if (kind === "customer-services") {
      expectedSlot = null;
      return {
        spoken: "Mời bạn nói tên dịch vụ muốn đặt thêm.",
        display: "Đặt thêm dịch vụ · Nói “Có dịch vụ gì?” hoặc tên dịch vụ kèm số suất."
      };
    }
    if (kind === "customer-bookings" || kind === "customer-booking-detail") {
      expectedSlot = null;
      return {
        spoken: "Quản lý đơn đặt phòng. Nói Đọc danh sách đơn hoặc Mở đơn số 1.",
        display: "Đơn đặt phòng của tôi · Nói “Đọc danh sách đơn” hoặc “Đổi ngày đơn số 1”."
      };
    }
    if (kind === "promotions") {
      expectedSlot = null;
      return {
        spoken: "Trang khuyến mãi. Nói Đọc ưu đãi hoặc Áp dụng ưu đãi số 1.",
        display: "Trang Khuyến mãi · Nói “Đọc các ưu đãi đang mở” hoặc “Áp dụng ưu đãi số 1”."
      };
    }
    if (kind === "tour-detail" || kind === "tours-list") {
      expectedSlot = null;
      return {
        spoken: kind === "tour-detail" ? "Chi tiết tour. Nói Giới thiệu tour hoặc Điền thông tin mẫu." : "Danh sách tour. Nói Đọc danh sách tour hoặc Mở tour số 1.",
        display: "Tour & Trải nghiệm · Nói “Giới thiệu tour này” hoặc điền thông tin đăng ký bằng giọng nói."
      };
    }
    if (kind === "feedback-form") {
      expectedSlot = null;
      return {
        spoken: "Mời bạn nói số sao kèm nhận xét.",
        display: "Đánh giá & Tư vấn CSKH · Nói số sao + nhận xét rồi nói “Gửi đánh giá ngay”."
      };
    }

    expectedSlot = null;
    return {
      spoken: "Chào bạn, bạn muốn tìm phòng ở đâu và mấy người?",
      display: "Xin chào! Nói điểm đến, ngày đi, số người hoặc mức giá mong muốn."
    };
  }

  function activateAssistant(isResumeFromNavigation = false) {
    if (autoResumeTimer) {
      window.clearTimeout(autoResumeTimer);
      autoResumeTimer = 0;
    }
    isActive = true;
    navigating = false;
    if (!isResumeFromNavigation) {
      primeSpeechRecognitionOnUserGesture();
    }
    micBlockedUntilGesture = false;
    transientMicErrorRetries = 0;
    idleNoSpeechCount = 0;
    idleCheckInDoneForTurn = false;
    lastManualActivityAt = Date.now();
    sessionStorage.setItem(ACTIVE_KEY, "1");
    hud.hidden = false;
    ensureListenWatchdog();
    renderHints();
    if (IS_LOCAL_METAL_HOST) {
      // Know BEFORE the first utterance whether local Whisper is warm; if not, start on the browser recognizer.
      void pollLocalSttHealth();
      startLocalSttHealthPoll();
    }
    if (!isResumeFromNavigation) {
      lastFinalUserSpeech = "";
      try { sessionStorage.removeItem(LAST_USER_SPEECH_KEY); } catch {}
    }
    setUserVoiceTranscript("", "waiting");
    const greeting = buildStepGreeting();
    speak(greeting.spoken, {
      displayText: greeting.display
    });
  }

  function deactivateAssistant(silent = false) {
    if (autoResumeTimer) {
      window.clearTimeout(autoResumeTimer);
      autoResumeTimer = 0;
    }
    isActive = false;
    navigating = false;
    micBlockedUntilGesture = false;
    transientMicErrorRetries = 0;
    clearListenWatchdog();
    pendingConfirmation = null;
    expectedSlot = null;
    partialDigitsBuffer = "";
    sessionStorage.removeItem(ACTIVE_KEY);
    cancelHardwareSttInFlight();
    window.clearInterval(hwHealthPollTimer);
    hwHealthPollTimer = 0;
    window.clearInterval(hwMicWatchdogTimer);
    hwMicWatchdogTimer = 0;
    cancelAllSpeech();
    stopRecognition();
    stopAudioMeter(true);
    hud.hidden = true;
    setState("idle");
    if (!silent && window.bentoToast) {
      window.bentoToast("Đã tắt chế độ giọng nói Trợ lý đặt phòng.", "info", 2400);
    }
  }

  // Watch #paySuccess and #countdown for live SePay confirmation or hold expiry!
  const paySuccessEl = document.getElementById("paySuccess");
  if (paySuccessEl) {
    let announcedPaid = paySuccessEl.classList.contains("is-show");
    const observer = new MutationObserver(() => {
      if (!announcedPaid && paySuccessEl.classList.contains("is-show")) {
        announcedPaid = true;
        if (isActive) {
          if (isMinimized) setMinimized(false);
          renderHints();
          speak(
            "Đặt phòng thành công! Nói Xem hóa đơn để mở phiếu nhé.",
            {
              displayText: "✓ Hoàn tất đặt phòng thành công! Nói “Xem hóa đơn” để mở phiếu xác nhận."
            }
          );
        }
      }
    });
    observer.observe(paySuccessEl, { attributes: true, attributeFilter: ["class"] });
  }

  const countdownEl = document.getElementById("countdown");
  if (countdownEl) {
    let announcedExpired = false;
    const expObserver = new MutationObserver(() => {
      if (!announcedExpired && /hết thời gian/i.test(countdownEl.textContent || "")) {
        announcedExpired = true;
        if (isActive) {
          if (isMinimized) setMinimized(false);
          speak(
            "Mã QR đã hết hạn. Nói Lấy lại mã QR để tạo mã mới nhé.",
            { displayText: "Phiên giữ chỗ đã hết hạn · Nói “Lấy lại mã QR” để tạo lại mã giữ phòng mới." }
          );
        }
      }
    });
    expObserver.observe(countdownEl, { childList: true, characterData: true, subtree: true });
  }

  // ── UI Event Listeners ──────────────────────────────────────────────────────
  fabBtn.addEventListener("click", () => {
    window.bentoAssistantHub?.close?.();
    if (isActive) deactivateAssistant(false);
    else {
      unlockNeuralAudioOnGesture();
      activateAssistant(false);
    }
  });

  hudOrb?.addEventListener("click", () => {
    handlePrimaryVoiceFocusAction("orb");
  });

  pauseBtn?.addEventListener("click", () => {
    handlePrimaryVoiceFocusAction("pauseBtn");
  });

  sendNowBtn?.addEventListener("click", () => {
    handlePrimaryVoiceFocusAction("sendBtn");
  });

  historyBtn?.addEventListener("click", () => {
    if (!historyPanel) return;
    if (isMinimized) setMinimized(false);
    historyPanel.hidden = !historyPanel.hidden;
    if (!historyPanel.hidden) renderVoiceHistoryUi();
  });

  newSessionBtn?.addEventListener("click", () => {
    resetVoiceSession();
    if (historyPanel) historyPanel.hidden = true;
    showTranscript("Đã tạo phiên hội thoại giọng nói mới.", "Mời bạn nói yêu cầu đặt phòng mới…");
  });

  historyListEl?.addEventListener("click", async (event) => {
    const delBtn = event.target.closest("[data-voice-delete-sid]");
    if (delBtn) {
      event.stopPropagation();
      const sid = delBtn.getAttribute("data-voice-delete-sid") || "";
      if (!sid) return;
      voiceAccountSessions = voiceAccountSessions.filter((s) => s.sessionId !== sid);
      if (activeVoiceSessionId === sid) {
        activeVoiceSessionId = voiceAccountSessions[0]?.sessionId || generateVoiceSessionId();
      }
      saveLocalVoiceSessions();
      renderVoiceHistoryUi();
      renderHints();
      if (IS_VOICE_LOGGED_IN) {
        try {
          const headers = await fetchVoiceCsrfHeaders();
          await fetch(`/api/ai/history/${encodeURIComponent(sid)}`, { method: "DELETE", headers, credentials: "same-origin" });
        } catch {}
      }
      return;
    }
    const selBtn = event.target.closest("[data-voice-select-sid]");
    if (selBtn) {
      const sid = selBtn.getAttribute("data-voice-select-sid") || "";
      if (!sid) return;
      activeVoiceSessionId = sid;
      voiceAmbientSuppressed = false;
      saveLocalVoiceSessions();
      if (historyPanel) historyPanel.hidden = true;
      renderVoiceHistoryUi();
      renderHints();
    }
  });

  replayBtn?.addEventListener("click", () => {
    replayLastSpeech();
  });

  cmdToggleBtn?.addEventListener("click", () => {
    if (!quickFormEl) return;
    if (isMinimized) setMinimized(false);
    quickFormEl.hidden = !quickFormEl.hidden;
    if (!quickFormEl.hidden) {
      window.setTimeout(() => quickInputEl?.focus(), 30);
    }
  });

  quickFormEl?.addEventListener("submit", (event) => {
    event.preventDefault();
    const cmd = quickInputEl?.value?.trim() || "";
    if (!cmd) return;
    if (quickInputEl) quickInputEl.value = "";
    primeSpeechRecognitionOnUserGesture();
    cancelAllSpeech();
    stopRecognition();
    stopAudioMeter();
    handleVoiceCommand(cmd);
  });

  contentArea?.addEventListener("click", () => {
    if (isMinimized) {
      setMinimized(false);
      return;
    }
    if (isActive && state === "speaking") {
      interruptSpeakingAndListen();
    }
  });

  muteBtn?.addEventListener("click", () => {
    isMuted = !isMuted;
    localStorage.setItem(MUTE_KEY, isMuted ? "1" : "0");
    syncMuteUi();
    if (isMuted) {
      if (isActive && state === "speaking") {
        interruptSpeakingAndListen();
      } else {
        cancelAllSpeech();
      }
    }
  });

  minBtn?.addEventListener("click", () => {
    setMinimized(!isMinimized);
  });

  closeBtn?.addEventListener("click", () => deactivateAssistant(false));

  roomCardEl?.addEventListener("click", (event) => {
    const link = event.target.closest("a[href]");
    if (link) {
      sessionStorage.setItem(ACTIVE_KEY, "1");
      sessionStorage.removeItem("abc_ai_widget_open_v1");
      sessionStorage.removeItem("abc_ai_widget_open_guest_v1");
    }
  });

  hintsEl?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-voice-hint]");
    if (!chip) return;
    const cmd = chip.getAttribute("data-voice-hint") || "";
    if (!cmd) return;
    primeSpeechRecognitionOnUserGesture();
    cancelAllSpeech();
    stopRecognition();
    stopAudioMeter();
    handleVoiceCommand(cmd);
  });

  document.addEventListener("keydown", (event) => {
    if (event.altKey && (event.code === "KeyS" || event.key.toLowerCase() === "s")) {
      event.preventDefault();
      if (isActive) deactivateAssistant(false);
      else activateAssistant(false);
      return;
    }
    if (!isActive || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape" && isActive) {
      if (state === "speaking" || state === "listening") {
        event.preventDefault();
        pauseVoiceListening();
        return;
      }
      event.preventDefault();
      deactivateAssistant(false);
      return;
    }
    const tag = (event.target?.tagName || "").toLowerCase();
    const isTypingField = tag === "input" || tag === "textarea" || tag === "select" || event.target?.isContentEditable;
    if (!isTypingField && event.code === "Space") {
      if (state === "speaking" || state === "paused") {
        event.preventDefault();
        handlePrimaryVoiceFocusAction();
      }
    }
  });

  window.addEventListener("pagehide", () => {
    clearListenWatchdog();
    cancelAllSpeech();
    stopRecognition();
    stopAudioMeter(true);
  });

  window.bentoVoiceAssistant = {
    isActive: () => isActive,
    getState: () => state,
    isSpeaking: () => state === "speaking",
    getVoiceRate: () => voiceRate,
    getLastSpoken: () => ({ ...lastSpokenPayload }),
    getVoiceHistory: () => readVoiceHistory(),
    getSavedVoiceSessions: () => (IS_VOICE_LOGGED_IN ? [...voiceAccountSessions] : []),
    getLatestPayload: () => getLatestVoicePayload(),
    getLatestRecommendedPayload: () => getLatestVoiceRecommendedPayload(),
    resetVoiceHistory: () => resetVoiceSession(),
    humanizeTts: (text) => humanizeForVietnameseTts(text),
    replayLast: () => replayLastSpeech(),
    isEchoOfAssistant: (rawText) => isLikelySpeakerEcho(normalizeVi(String(rawText || "")), state === "speaking" || Boolean(window.speechSynthesis?.speaking)),
    stopSpeakingForDrawerMic: () => {
      if (isActive) {
        pauseVoiceListening("TRỢ LÝ ĐẶT PHÒNG · ĐANG NHƯỜNG MICRO CHO KHUNG CHAT");
      } else {
        cancelAllSpeech();
        stopRecognition();
        stopAudioMeter();
      }
    },
    pauseListening: () => pauseVoiceListening(),
    resumeListening: () => resumeFocusedListening(),
    interruptAndListen: () => interruptSpeakingAndListen(),
    bargeInWithSpeech: (text) => {
      const rawClean = String(text || "").trim();
      const normClean = normalizeVi(rawClean);
      if (isVoiceStopCloseCommand(rawClean, normClean)) {
        deactivateAssistant(false);
        return true;
      }
      if (state === "speaking") {
        triggerHandsFreeBargeIn(text);
      }
      if (/^(dung doc|ngung doc|khoan)$/.test(normClean)) {
        return true;
      }
      return handleVoiceCommand(text);
    },
    runCommand: (text) => handleVoiceCommand(text)
  };

  if (isActive) {
    autoResumeTimer = window.setTimeout(() => {
      autoResumeTimer = 0;
      if (isActive && commandTurnSeq === 0) {
        activateAssistant(true);
      }
    }, 260);
  }
})();
