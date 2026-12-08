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
      .replace(/\bquy\s*rờ\b/gi, "QR")
      .replace(/\bxê\s*xê\s*xê\s*đê\b/gi, "CCCD")
      .replace(/\bét\s*đê\s*tê\b/gi, "SĐT")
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
    nam: "5", lam: "5",
    sau: "6",
    bay: "7",
    tam: "8",
    chin: "9"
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

    let norm = normalizeVi(segment)
      // Strip conversational preamble before "là" when followed by leading zero/digit ("số thứ hai của anh Ba là không chín...")
      .replace(/^.*\bla\s+(?=(?:\d|khong|zero)\b)/, "")
      .replace(/^\+?84\b/, "0 ")
      .replace(/\b(?:hai\s+so|cap|kep)\s+(\d|khong|zero|linh|le|mot|nhat|hai|nhi|ba|bon|tu|nam|lam|sau|bay|tam|chin)\b/g, "$1 $1")
      .replace(/\b(?:ba\s+so)\s+(\d|khong|zero|linh|le|mot|nhat|hai|nhi|ba|bon|tu|nam|lam|sau|bay|tam|chin)\b/g, "$1 $1 $1")
      .replace(/\b(?:bon\s+so|tu\s+quy)\s+(\d|khong|zero|linh|le|mot|nhat|hai|nhi|ba|bon|tu|nam|lam|sau|bay|tam|chin)\b/g, "$1 $1 $1 $1");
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
      .replace(/\s*(?:a\s*còng|a\s*cong|a\s*móc|a\s*moc|\bat\b)\s*/gi, "@")
      .replace(/\s*(?:chấm|cham|\bdot\b)\s*/gi, ".")
      .replace(/\s*(?:gạch\s*dưới|gach\s*duoi)\s*/gi, "_")
      .replace(/\s*(?:gạch\s*ngang|gach\s*ngang)\s*/gi, "-")
      .replace(/\b(?:gờ\s*mail|go\s*mail|g\s*mail)\b/gi, "gmail")
      .replace(/\s+/g, "");
    cleaned = cleaned
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/gi, "d")
      .replace(/[^a-z0-9@._+-]/g, "");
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

  // Normalizes abbreviations, dates, currencies, phone/CCCD digit groups, and codes into smooth spoken Vietnamese
  function humanizeForVietnameseTts(rawText) {
    let s = String(rawText || "")
      .replace(/[*#`_~•]/g, " ")
      .replace(/→/g, " đến ")
      .replace(/\bSĐT\b/gi, "số điện thoại")
      .replace(/\bCCCD\b/gi, "căn cước công dân")
      .replace(/\bCMND\b/gi, "chứng minh nhân dân")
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
      .replace(/;\s*/g, ", ")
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
    const hasTop = Boolean(window.bentoAiConcierge?.getLatestPayload?.()?.recommendations?.top_pick);
    return hasTop ? "Đã có phòng gợi ý" : "Tư vấn chọn phòng";
  }

  function readPrevRoomSnapshot() {
    try {
      const parsed = JSON.parse(sessionStorage.getItem(PREV_ROOM_KEY) || "null");
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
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
      const addrTxt = document.querySelector(".rd-address span")?.textContent?.replace(/^📍\s*/, "").trim() || "";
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
      const aiPayload = window.bentoAiConcierge?.getLatestRecommendedPayload?.() || window.bentoAiConcierge?.getLatestPayload?.();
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
    const payload = window.bentoAiConcierge?.getLatestRecommendedPayload?.() || window.bentoAiConcierge?.getLatestPayload?.();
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
      { key: "ten_khach", label: "Họ và tên người nhận phòng", shortLabel: "họ và tên", prompt: "Bạn cho mình xin Họ và tên người nhận phòng nhé (hoặc bạn có thể tự gõ trực tiếp vào ô Họ và tên).", valid: (v) => v.trim().length >= 2 },
      { key: "sdt", label: "Số điện thoại 10 số", shortLabel: "số điện thoại", prompt: "Tiếp theo bạn đọc giúp mình Số điện thoại liên hệ 10 số nhé.", valid: (v) => /^0\d{8,10}$/.test(v.trim()) },
      { key: "cccd", label: "Số căn cước công dân 9 hoặc 12 số", shortLabel: "số căn cước", prompt: "Bạn cho mình xin thêm Số căn cước công dân (9 hoặc 12 chữ số) để đối chiếu khi nhận phòng nhé.", valid: (v) => /^(?:\d{9}|\d{12})$/.test(v.trim()) },
      { key: "email", label: "Địa chỉ Email nhận phiếu xác nhận", shortLabel: "địa chỉ email", prompt: "Cuối cùng bạn đọc địa chỉ Email để hệ thống gửi hóa đơn và phiếu xác nhận đặt phòng nhé.", valid: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) },
      { key: "ngay_nhan", label: "Ngày nhận phòng", shortLabel: "ngày nhận phòng", prompt: "Bạn muốn nhận phòng từ ngày mấy đến ngày mấy?", valid: (v) => Boolean(v.trim()) },
      { key: "ngay_tra", label: "Ngày trả phòng", shortLabel: "ngày trả phòng", prompt: "Bạn dự định trả phòng vào ngày nào?", valid: (v) => Boolean(v.trim()) }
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
      <button type="button" class="bento-voice-orb" id="bentoVoiceHudOrb" title="Bấm để nói hoặc tạm dừng">
        <span class="bento-voice-bars" aria-hidden="true">
          <span></span><span></span><span></span><span></span>
        </span>
      </button>
      <div class="bento-voice-hud__content" id="bentoVoiceContentArea" title="Chạm để ngắt lời và trả lời ngay">
        <div class="bento-voice-hud__meta">
          <span id="bentoVoiceStatus">TRỢ LÝ ĐẶT PHÒNG · ĐANG LẮNG NGHE</span>
          <span class="bento-voice-step-pill" id="bentoVoiceStepPill"></span>
        </div>
        <p class="bento-voice-hud__text" id="bentoVoiceText">Hãy nói yêu cầu tìm phòng hoặc khẩu lệnh thao tác…</p>
        <p class="bento-voice-hud__sub" id="bentoVoiceSub" hidden></p>
      </div>
      <div class="bento-voice-hud__tools">
        <button type="button" class="bento-voice-tool" id="bentoVoiceReplayBtn" title="Nghe lại câu hướng dẫn vừa rồi (Nói: Nhắc lại)" aria-label="Nghe lại câu vừa rồi">↺</button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceCmdToggleBtn" title="Gõ nhanh câu lệnh cho Trợ lý đặt phòng" aria-label="Gõ câu lệnh nhanh">⌨</button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceMuteBtn" title="Bật/tắt giọng đọc phản hồi" aria-label="Bật hoặc tắt giọng đọc">🔊</button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceMinBtn" title="Thu gọn / Mở rộng thanh Trợ lý đặt phòng" aria-label="Thu gọn hoặc mở rộng">–</button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceCloseBtn" title="Tắt Trợ lý đặt phòng giọng nói (Alt + S)" aria-label="Đóng Trợ lý đặt phòng">✕</button>
      </div>
    </div>
    <form class="bento-voice-quickform" id="bentoVoiceQuickForm" hidden data-no-loading>
      <input type="text" class="bento-voice-quickinput" id="bentoVoiceQuickInput" placeholder="Gõ câu lệnh như nói giọng (VD: Điền tên Nguyễn Văn An sđt 0912345678, thêm 2 ăn sáng rồi tiếp tục)…" autocomplete="off" />
      <button type="submit" class="bento-voice-quicksend">Thực hiện →</button>
    </form>
    <div class="bento-voice-room-card" id="bentoVoiceRoomCard" hidden></div>
    <div class="bento-voice-hints" id="bentoVoiceHints"></div>
  `;
  document.body.appendChild(hud);

  const hudOrb = document.getElementById("bentoVoiceHudOrb");
  const contentArea = document.getElementById("bentoVoiceContentArea");
  const statusEl = document.getElementById("bentoVoiceStatus");
  const stepPillEl = document.getElementById("bentoVoiceStepPill");
  const textEl = document.getElementById("bentoVoiceText");
  const subEl = document.getElementById("bentoVoiceSub");
  const roomCardEl = document.getElementById("bentoVoiceRoomCard");
  const replayBtn = document.getElementById("bentoVoiceReplayBtn");
  const cmdToggleBtn = document.getElementById("bentoVoiceCmdToggleBtn");
  const quickFormEl = document.getElementById("bentoVoiceQuickForm");
  const quickInputEl = document.getElementById("bentoVoiceQuickInput");
  const muteBtn = document.getElementById("bentoVoiceMuteBtn");
  const minBtn = document.getElementById("bentoVoiceMinBtn");
  const closeBtn = document.getElementById("bentoVoiceCloseBtn");
  const hintsEl = document.getElementById("bentoVoiceHints");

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
  let meterFrame = 0;
  let restartTimer = 0;
  let utteranceSettleTimer = 0;
  let maxListenTimer = 0;
  let speakPollTimer = 0;
  let speakHardCapTimer = 0;
  let speakSeq = 0;
  let commandTurnSeq = 0;
  let activeUtterance = null;
  let currentSpeakStartedAt = 0;
  let bargeInListenTimer = 0;
  let ambientRmsFloor = 0.03;
  let sustainedVoiceFrames = 0;
  let lastSpokenNorm = "";
  let recentSpokenNorms = [];
  let lastSpeakEndedAt = 0;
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
  let activeRequiredSilenceMs = 2100;
  let navigating = false;

  let expectedSlot = null;
  let pendingConfirmation = null;

  function syncMuteUi() {
    if (!muteBtn) return;
    muteBtn.textContent = isMuted ? "🔇" : "🔊";
    muteBtn.classList.toggle("is-muted", isMuted);
    muteBtn.title = isMuted ? "Đang tắt giọng đọc · Bấm để bật" : "Đang bật giọng đọc · Bấm để tắt";
  }

  function syncMinimizedUi() {
    hud.classList.toggle("is-minimized", isMinimized);
    if (minBtn) {
      minBtn.textContent = isMinimized ? "▢" : "–";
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
    const payload = window.bentoAiConcierge?.getLatestRecommendedPayload?.() || window.bentoAiConcierge?.getLatestPayload?.();
    const top = payload?.recommendations?.top_pick;
    if (!top || !top.id) {
      roomCardEl.hidden = true;
      return;
    }
    const bookHref = window.bentoAiConcierge?.getPrimaryBookHref?.() || `/booking/rooms/${top.id}`;
    const detailHref = window.bentoAiConcierge?.getDetailHref?.() || `/booking/rooms/${top.id}/detail`;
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
        ${addr ? `<div class="bento-voice-room-card__meta" style="font-size:11.5px;opacity:0.9;">📍 ${escapeHtml(addr)}</div>` : ""}
        <div class="bento-voice-room-card__meta">
          <span class="bento-voice-room-card__price">${escapeHtml(price)}</span>
          ${score}
          <span>👥 Tối đa ${Number(top.soKhachToiDa || 2)} khách${escapeHtml(city)}</span>
        </div>
      </div>
      <div class="bento-voice-room-card__actions">
        <a class="bento-voice-room-btn" href="${escapeHtml(detailHref)}">Chi tiết</a>
        <a class="bento-voice-room-btn bento-voice-room-btn--primary" href="${escapeHtml(bookHref)}">Đặt ngay →</a>
      </div>
    `;
    roomCardEl.hidden = false;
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
    const latest = window.bentoAiConcierge?.getLatestRecommendedPayload?.() || window.bentoAiConcierge?.getLatestPayload?.();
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
        return `<button type="button" class="bento-voice-hint${extraCls}" data-voice-hint="${escapeHtml(cmd)}">🎙️ ${escapeHtml(label)}</button>`;
      })
      .join("");
  }

  function showTranscript(mainText, subText = "") {
    if (textEl) textEl.textContent = mainText;
    if (subEl) {
      subEl.textContent = subText;
      subEl.hidden = !subText;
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
  function stopAudioMeter() {
    if (meterFrame) window.cancelAnimationFrame(meterFrame);
    meterFrame = 0;
    sustainedVoiceFrames = 0;
    hud.style.setProperty("--bento-voice-level", "0");
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
    }
    if (audioContext) {
      audioContext.close().catch(() => {});
      audioContext = null;
    }
  }

  function stopBargeInWatcher() {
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
    /(?:(?:tôi|mình|em|anh|chị)\s+(?:muốn|cần|định|tính|hỏi|chọn|lấy|đặt|đổi)|cho\s+(?:tôi|mình|em|anh|chị|xin|xem|biết|hỏi)|giúp\s+(?:tôi|mình)|tìm\s+(?:phòng|khách\s*sạn|resort|villa|homestay|chỗ\s*nghỉ|giúp|ở|tại|gần)|(?<!trợ\s+lý\s+)đặt\s+(?:phòng|ngay|luôn|chỗ|giúp)|chốt\s+(?:phòng|luôn|đơn)|chọn\s+(?:phòng|phương\s*án|lựa\s*chọn|cái\s*số|dịch\s*vụ|ưu\s*đãi)|lấy\s+(?:phòng|phương\s*án|lựa\s*chọn|cái\s*số|mã\s*qr|lại\s*phòng)|đổi\s+(?:phòng|khách\s*sạn|địa\s*điểm|sang|thành|lại|ngày|lịch|số|tên|email|cccd|giường|view)|phòng\s+khác|(?:giá\s+)?(?:rẻ\s+hơn|thấp\s+hơn|mềm\s+hơn|tiết\s+kiệm\s+hơn|cao\s+cấp\s+hơn|xịn\s+hơn|đắt\s+hơn|rộng\s+hơn|gần\s+hơn)|chỉnh\s+(?:lại|số|ngày|tên|thông\s*tin|giá)|sửa\s+(?:lại|thông\s*tin|số|tên|ngày|email|cccd|đơn)|cập\s+nhật|thêm\s+(?:\d+|một|hai|ba|bốn|năm|sáu|dịch\s*vụ|ăn\s*sáng|buffet|đêm|ngày|người|khách)|bỏ\s+(?:dịch\s*vụ|ăn\s*sáng|hết|toàn\s*bộ|ra)|xóa\s+(?:dịch\s*vụ|ô|thông\s*tin|lịch\s*sử)|không\s+(?:lấy|dùng|cần|đặt)|điền\s+(?:thông\s*tin|mẫu|nhanh|giúp|tên|họ\s*tên|số|sđt|cccd|email)|(?:họ\s*tên|tên\s*(?:tôi|mình|khách)|số\s*điện\s*thoại|sđt|căn\s*cước|cccd|cmnd|email)\s+là|địa\s*chỉ(?:\s+ở\s+đâu|\s+khách\s+sạn|\s+phòng)?|(?:nằm\s+)?ở\s+(?:đâu|chỗ\s*nào|đường\s*nào|khách\s*sạn\s*nào|cái\s*khách\s*sạn\s*nào)|thuộc\s+khách\s+sạn\s+nào|khách\s+sạn\s+nào|diện\s*tích(?:\s+bao\s+nhiêu)?|bao\s+nhiêu\s+(?:mét\s*vuông|m2|tiền|một\s*đêm|đêm|người|khách)|loại\s+giường|giường\s+gì|hướng\s+nhìn|view\s+(?:gì|nào|biển)|tối\s+đa\s+(?:mấy|bao\s+nhiêu)|ở\s+được\s+(?:mấy|bao\s+nhiêu)|giá\s+(?:bao\s+nhiêu|sao|thế\s+nào|phòng)|hết\s+bao\s+nhiêu|cọc\s+bao\s+nhiêu|có\s+(?:dịch\s*vụ|những\s*dịch\s*vụ|ăn\s*sáng|hồ\s*bơi|wifi|bãi\s*đậu\s*xe)|dịch\s*vụ\s+bổ\s+sung|(?:tại\s+sao|vì\s+sao)\s+(?:đề\s*xuất|chọn|gợi\s*ý)|so\s+sánh|giới\s+thiệu\s+chi\s+tiết|nói\s+rõ\s+hơn|(?:phương\s*án|lựa\s*chọn|cái)\s+(?:số\s+|thứ\s+)?(?:\d+|một|hai|ba|bốn)|xem\s+(?:chi\s*tiết|hóa\s*đơn|phòng\s*trống|khuyến\s*mãi|tour|đơn)|tiếp\s+tục|quay\s+lại|về\s+trang\s+chủ|hủy\s+(?:đặt\s*phòng|đơn)|đồng\s+ý|(?<!gợi\s+ý\s+phòng\s+)(?:đi|ở|tại|sang|ra|vào)\s+(?:đà\s*nẵng|vũng\s*tàu|phú\s*quốc|đà\s*lạt|nha\s*trang|hội\s*an|hạ\s*long|cần\s*thơ|hà\s*nội|sài\s*gòn|hồ\s*chí\s*minh|quy\s*nhơn|huế|phan\s*thiết|mũi\s*né|sa\s*pa|côn\s*đảo|hồ\s*tràm|cát\s*bà))/giu;

  function expandPhoneticEchoPool(normStr) {
    if (!normStr) return "";
    return `${normStr} ${normStr
      .replace(/\bvilla\b/g, "vi la bi la")
      .replace(/\bsuite\b/g, "suyt ship sup")
      .replace(/\bdeluxe\b/g, "do lac di lac")
      .replace(/\bresort\b/g, "ri sot")
      .replace(/\bhomestay\b/g, "hom tay ho may")
      .replace(/\bbvt\b/g, "bo voi")
      .replace(/\bmercure\b/g, "mo cua me cua")}`;
  }

  function extractVerifiedHandsFreeBargeIn(rawTranscript, normTranscript) {
    if (!normTranscript) return null;
    const rawWords = String(rawTranscript || "").trim().split(/\s+/).filter(Boolean);
    const tailRaw = rawWords.slice(-14).join(" ");
    const tailNorm = normalizeVi(tailRaw);
    if (!tailNorm) return null;

    // 1. Explicit human stop / wake / attention cues (phrases the assistant never speaks itself!)
    if (/^(dung|khoan|ngung|alo|alo alo)$/.test(tailNorm) || HUMAN_BARGE_IN_STOP_RE.test(tailNorm)) {
      return { kind: "stop_only", cleanText: "" };
    }

    // 2. Build active spoken pool from currently playing & very recent TTS chunks (including STT homophone variants)
    const activeSpokenSegments = [];
    if (lastSpokenNorm) activeSpokenSegments.push(expandPhoneticEchoPool(lastSpokenNorm));
    for (let i = recentSpokenNorms.length - 1; i >= 0; i -= 1) {
      if (Date.now() - recentSpokenNorms[i].at <= 8000) {
        activeSpokenSegments.push(expandPhoneticEchoPool(recentSpokenNorms[i].text));
      }
    }
    const activeSpokenJoined = activeSpokenSegments.join("  ");
    const poolWords = [];
    activeSpokenJoined.split(/\s+/).forEach((w) => {
      const cleanW = w.replace(/[^a-z0-9]/g, "");
      if (cleanW.length >= 2) poolWords.push(cleanW);
    });
    const exactPool = new Set(poolWords);
    const matchesSpokenWord = (w) => {
      if (exactPool.has(w)) return true;
      // Only use 1-edit fuzzy matching on 6+ char foreign proper nouns (never on 3-5 char Vietnamese syllables where toi!=tai, dia!=gia, chi!=cho!)
      if (w.length >= 6) {
        for (let k = 0; k < poolWords.length; k += 1) {
          if (isOneEditOrPrefixMatch(w, poolWords[k])) return true;
        }
      }
      return false;
    };

    const noiseFillers = new Set(["a", "o", "u", "e", "i", "uh", "um", "hm", "hmm", "ha", "ho", "hi", "he", "er", "ah", "oh", "de", "la"]);
    const tailTokens = tailNorm.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
    const meaningfulTail = tailTokens.filter((w) => !noiseFillers.has(w) && (/[a-z]{2,}/.test(w) || /^\d+$/.test(w)));
    // Isolated ambient noise, cough, clap, or single stray syllable NEVER interrupts TTS!
    if (meaningfulTail.length < 2) return null;

    // 3. Scan candidate human command/question anchors in the tail window (stripping any preceding speaker TTS words)
    HUMAN_BARGE_IN_ANCHOR_GLOBAL_RE.lastIndex = 0;
    const matches = [...tailRaw.matchAll(HUMAN_BARGE_IN_ANCHOR_GLOBAL_RE)];
    for (const m of matches) {
      if (typeof m.index !== "number") continue;
      const beforeWord = normalizeVi(tailRaw.slice(0, m.index)).split(/\s+/).filter(Boolean).slice(-1)[0] || "";
      const anchorHeadNorm = normalizeVi(m[0]);
      // If "[prevWord] [anchorHead]" is verbatim inside the speaker's current TTS chunk, this anchor belonged to the speaker prefix -> keep scanning!
      if (beforeWord && anchorHeadNorm && activeSpokenJoined.includes(`${beforeWord} ${anchorHeadNorm}`)) {
        continue;
      }
      const candidateRaw = tailRaw.slice(m.index).trim();
      const candidateNorm = normalizeVi(candidateRaw);
      if (!candidateNorm || ASSISTANT_SELF_PHRASE_PATTERNS.some((re) => re.test(candidateNorm))) {
        continue;
      }
      // Reject verbatim echo of the assistant's own prompt
      if (activeSpokenJoined.includes(candidateNorm)) {
        continue;
      }
      const candWords = candidateNorm
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => !noiseFillers.has(w) && (/[a-z]{2,}/.test(w) || /^\d+$/.test(w)));
      if (candWords.length < 2) continue;
      const novelCandWords = candWords.filter((w) => !matchesSpokenWord(w));
      const novelRatio = novelCandWords.length / candWords.length;
      if (novelCandWords.length >= 2 || (novelCandWords.length >= 1 && novelRatio >= 0.34)) {
        return { kind: "command", cleanText: candidateRaw };
      }
    }
    return null;
  }

  function startBargeInWatcher(expectedToken) {
    stopBargeInWatcher();
    if (!SpeechRecognition || !isActive || navigating || state !== "speaking" || expectedToken !== speakSeq) return;
    const bRec = new SpeechRecognition();
    bRec.__isBargeInWatcher = true;
    bargeInRecognition = bRec;
    bRec.lang = "vi-VN";
    bRec.continuous = true;
    bRec.interimResults = true;
    bRec.maxAlternatives = 1;

    bRec.onresult = (event) => {
      if (bargeInRecognition !== bRec || expectedToken !== speakSeq || state !== "speaking" || !isActive || navigating) {
        return;
      }
      const results = Array.from(event.results || []);
      const chunkText = results.map((r) => r[0]?.transcript || "").join(" ").replace(/\s+/g, " ").trim();
      if (!chunkText) return;
      const normChunk = normalizeVi(chunkText);
      const verified = extractVerifiedHandsFreeBargeIn(chunkText, normChunk);
      if (!verified) return;

      // Genuine human voice interruption confirmed -> stop TTS immediately without touching any button!
      stopBargeInWatcher();
      cancelAllSpeech();
      idleNoSpeechCount = 0;
      idleCheckInDoneForTurn = false;
      setState("listening", "TRỢ LÝ ĐẶT PHÒNG · ĐANG NGHE BẠN");

      if (verified.kind === "stop_only" || !verified.cleanText) {
        clearPendingSpeechBuffer();
        showTranscript("Mình đã dừng đọc, mời bạn nói yêu cầu…", "Bạn cứ nói tự nhiên, mình đang nghe đây.");
        restartTimer = window.setTimeout(() => {
          if (isActive && !navigating) startListening();
        }, 200);
        return;
      }

      pendingSpeechChunks = [verified.cleanText];
      currentLiveChunk = "";
      lastSpeechEventAt = Date.now();
      activeRequiredSilenceMs = Math.max(3600, computeNaturalPauseDelayMs(verified.cleanText, normalizeVi(verified.cleanText), true));
      showTranscript(`“${verified.cleanText}”`, "Đã tự động dừng đọc để nghe trọn câu nói của bạn…");
      window.clearTimeout(utteranceSettleTimer);
      utteranceSettleTimer = window.setTimeout(finalizeAccumulatedUtterance, activeRequiredSilenceMs);
      restartTimer = window.setTimeout(() => {
        if (isActive && !navigating && pendingSpeechChunks.length > 0) {
          startListening({ preservePending: true });
        }
      }, 190);
    };

    bRec.onerror = () => {};
    bRec.onend = () => {
      if (bargeInRecognition !== bRec) return;
      bargeInRecognition = null;
      if (isActive && !navigating && state === "speaking" && expectedToken === speakSeq) {
        bargeInListenTimer = window.setTimeout(() => startBargeInWatcher(expectedToken), 260);
      }
    };

    try {
      bRec.start();
    } catch {
      bargeInRecognition = null;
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
      restartTimer = window.setTimeout(() => {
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

  function attachAudioMeter() {
    if (meterFrame) return;
    const tick = (ts) => {
      if (!isActive || (state !== "listening" && state !== "speaking")) {
        meterFrame = 0;
        hud.style.setProperty("--bento-voice-level", "0");
        return;
      }
      const activeSpeech = pendingSpeechChunks.length > 0 || Boolean(currentLiveChunk) || state === "speaking";
      const uiLevel = activeSpeech
        ? 0.38 + 0.34 * Math.abs(Math.sin(ts / 140))
        : 0.12 + 0.1 * Math.abs(Math.sin(ts / 310));
      hud.style.setProperty("--bento-voice-level", uiLevel.toFixed(2));
      meterFrame = window.requestAnimationFrame(tick);
    };
    meterFrame = window.requestAnimationFrame(tick);
  }

  function clearPendingSpeechBuffer() {
    window.clearTimeout(utteranceSettleTimer);
    utteranceSettleTimer = 0;
    pendingSpeechChunks = [];
    currentLiveChunk = "";
    lastSpeechEventAt = 0;
  }

  function stopRecognition(opts = {}) {
    window.clearTimeout(restartTimer);
    window.clearTimeout(maxListenTimer);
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

  function cancelAllSpeech() {
    speakSeq += 1;
    activeUtterance = null;
    stopBargeInWatcher();
    window.clearInterval(speakPollTimer);
    window.clearTimeout(speakHardCapTimer);
    window.clearTimeout(bargeInListenTimer);
    speakPollTimer = 0;
    speakHardCapTimer = 0;
    bargeInListenTimer = 0;
    sustainedVoiceFrames = 0;
    try {
      window.speechSynthesis?.cancel();
    } catch {}
    lastSpeakEndedAt = Date.now();
  }

  function interruptSpeakingAndListen() {
    if (!isActive || navigating) return;
    cancelAllSpeech();
    stopRecognition();
    idleNoSpeechCount = 0;
    idleCheckInDoneForTurn = false;
    setState("listening", "TRỢ LÝ ĐẶT PHÒNG · MỜI BẠN NÓI");
    showTranscript("Mình đang nghe đây, mời bạn nói…", "Bạn cứ nói tự nhiên (có thể ngắt nhịp) hoặc tự nhập trên màn hình.");
    restartTimer = window.setTimeout(() => {
      if (isActive && !navigating) startListening();
    }, 220);
  }

  function splitSpeechChunks(fullText) {
    const clean = humanizeForVietnameseTts(fullText);
    if (!clean) return [];
    const parts = clean.split(/(?<!\d)(?<=[.!?])\s+(?!\d)/).filter(Boolean);
    const chunks = [];
    let current = "";
    for (const seg of parts) {
      const s = seg.trim();
      if (!s) continue;
      if (!current) {
        current = s;
      } else if ((current + " " + s).length <= 185) {
        current += " " + s;
      } else {
        chunks.push(current);
        current = s;
      }
    }
    if (current) chunks.push(current);
    return chunks;
  }

  const ASSISTANT_SELF_PHRASE_PATTERNS = [
    /\bminh la tro ly\b/,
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

  function recordSpokenHistory(normStr) {
    if (!normStr) return;
    lastSpokenNorm = normStr;
    recentSpokenNorms.push({ text: normStr, at: Date.now() });
    if (recentSpokenNorms.length > 6) {
      recentSpokenNorms = recentSpokenNorms.slice(-6);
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
    let waitChecks = 0;
    const checkSilent = () => {
      if (token !== speakSeq || !isActive || navigating) return;
      const synthBusy = Boolean(window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending));
      if (synthBusy && waitChecks < 30) {
        waitChecks += 1;
        restartTimer = window.setTimeout(checkSilent, 150);
        return;
      }
      if (synthBusy) {
        try { window.speechSynthesis.cancel(); } catch {}
      }
      lastSpeakEndedAt = Date.now();
      // Wait 1000ms after OS speaker finishes so room echo/reverb completely decays before mic opens!
      restartTimer = window.setTimeout(() => {
        if (token !== speakSeq || !isActive || navigating) return;
        if (window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) return;
        idleNoSpeechCount = 0;
        startListening();
      }, 1000);
    };
    checkSilent();
  }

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
    }

    cancelAllSpeech();
    const token = speakSeq;
    if (!options.isIdleCheckIn) {
      idleCheckInDoneForTurn = false;
    }

    const afterSpeak = () => {
      if (token !== speakSeq) return;
      stopBargeInWatcher();
      lastSpeakEndedAt = Date.now();
      if (typeof options.onDone === "function") {
        options.onDone();
      } else if (isActive && !navigating && options.autoListen !== false) {
        if (recognition) {
          stopRecognition();
        }
        setState("thinking", "TRỢ LÝ ĐẶT PHÒNG · ĐANG MỞ MICRO…");
        scheduleListenAfterSpeech(token);
      }
    };

    showTranscript(
      displayClean || rawClean,
      options.subText || "Bạn cứ nói trực tiếp bất cứ lúc nào — Trợ lý đặt phòng sẽ tự động dừng đọc để lắng nghe."
    );
    if (!rawClean || isMuted || !window.speechSynthesis) {
      afterSpeak();
      return;
    }

    stopBargeInWatcher();
    stopRecognition();
    window.bentoAiConcierge?.stopDrawerMic?.();
    if (options.autoListen === false) {
      stopAudioMeter();
    } else {
      attachAudioMeter();
    }

    const chunks = splitSpeechChunks(rawClean);
    if (!chunks.length) {
      afterSpeak();
      return;
    }

    recordSpokenHistory(normalizeVi(chunks[0]));
    currentSpeakStartedAt = Date.now();
    sustainedVoiceFrames = 0;
    setState("speaking", "TRỢ LÝ ĐẶT PHÒNG · ĐANG ĐỌC (NÓI ĐỂ NGẮT LỜI)");
    if (isActive && !navigating && options.autoListen !== false) {
      bargeInListenTimer = window.setTimeout(() => startBargeInWatcher(token), 320);
    }

    try {
      window.speechSynthesis.resume?.();
    } catch {}

    const viVoice = refreshVietnameseVoice();
    let chunkIdx = 0;
    let settled = false;

    const finishAll = (forceCancel = false) => {
      if (settled || token !== speakSeq) return;
      settled = true;
      activeUtterance = null;
      window.clearInterval(speakPollTimer);
      window.clearTimeout(speakHardCapTimer);
      speakPollTimer = 0;
      speakHardCapTimer = 0;
      if (forceCancel) {
        try { window.speechSynthesis.cancel(); } catch {}
      }
      afterSpeak();
    };

    const speakNextChunk = () => {
      if (settled || token !== speakSeq) return;
      if (chunkIdx >= chunks.length) {
        finishAll(false);
        return;
      }
      const chunkText = chunks[chunkIdx++];
      recordSpokenHistory(normalizeVi(chunkText));
      const utterance = new SpeechSynthesisUtterance(chunkText);
      activeUtterance = utterance;
      utterance.lang = "vi-VN";
      utterance.rate = voiceRate;
      utterance.pitch = 1.01;
      if (viVoice) utterance.voice = viVoice;

      utterance.onend = () => {
        if (token !== speakSeq || settled) return;
        speakNextChunk();
      };
      utterance.onerror = () => {
        finishAll(true);
      };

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
          speakNextChunk();
        }
      } else {
        silentTicks = 0;
      }
    }, 220);

    const maxDurationMs = Math.min(30000, Math.max(8500, rawClean.length * 110));
    speakHardCapTimer = window.setTimeout(() => finishAll(true), maxDurationMs);

    speakNextChunk();
  }

  function navigateWithVoice(href, announcement) {
    if (!href) return;
    navigating = true;
    sessionStorage.setItem(ACTIVE_KEY, "1");
    sessionStorage.removeItem("abc_ai_widget_open_v1");
    window.bentoAiConcierge?.close?.();
    stopRecognition();
    stopAudioMeter();
    const go = () => {
      window.location.href = href;
    };
    if (announcement) {
      showTranscript(announcement, "Đang chuyển sang bước kế tiếp…");
      speak(announcement, { autoListen: false, onDone: go });
      window.setTimeout(go, 2800);
    } else {
      go();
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
      const spokenItems = topItems
        .map((s) => `số ${s.index} là ${s.name} giá ${formatSpokenVnd(s.price)}`)
        .join(", ");
      const moreNote = domServices.length > 6 ? ` và ${domServices.length - 6} dịch vụ khác trên màn hình` : "";
      speak(
        `Hiện khách sạn có các dịch vụ bổ sung sau: ${spokenItems}${moreNote}. Bạn muốn chọn dịch vụ nào và bao nhiêu suất? Ví dụ bạn nói Dịch vụ số 1 ba suất nhé!`,
        {
          displayText: `Dịch vụ hiện có: ${topItems.map((s) => `${s.index}) ${s.name} (${s.priceText})`).join(" · ")}. Nói tên dịch vụ kèm số suất để mình tự điền!`
        }
      );
      return true;
    }

    let payload = window.bentoAiConcierge?.getLatestPayload?.();
    let suggestions = payload?.recommendations?.booking_decision?.serviceSuggestions || [];
    if (!suggestions.length && window.bentoAiConcierge?.ask) {
      payload = await window.bentoAiConcierge.ask("Khách sạn có những dịch vụ bổ sung nào?");
      suggestions = payload?.recommendations?.booking_decision?.serviceSuggestions || [];
    }
    expectedSlot = "service";
    if (suggestions.length > 0) {
      const spokenList = suggestions
        .slice(0, 5)
        .map((s, idx) => `số ${idx + 1} là ${s.name} giá ${formatSpokenVnd(s.price)}`)
        .join(", ");
      speak(
        `Các dịch vụ bổ sung được ưa chuộng gồm: ${spokenList}. Bạn muốn gắn sẵn dịch vụ nào và mấy suất vào đơn đặt phòng?`,
        {
          displayText: `Dịch vụ gợi ý: ${suggestions.slice(0, 5).map((s) => `${s.name} (${s.priceFormatted || formatSpokenVnd(s.price)})`).join(" · ")}.`
        }
      );
      return true;
    }

    speak("Tại bước điền thông tin đặt phòng, bạn có thể chọn thêm ăn sáng buffet, xe đưa đón sân bay, thuê xe đạp, tiệc BBQ hải sản, giặt ủi hoặc spa. Bạn cứ nói tên dịch vụ kèm số suất để mình ghi nhớ sẵn nhé!");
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
      speak(`Đã bỏ toàn bộ các dịch vụ bổ sung ra khỏi đơn${totalTxt ? `, tổng tạm tính hiện còn ${totalTxt}` : ""}. Bạn nói Tiếp tục nếu muốn kiểm tra tổng tiền nhé.`);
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
      { test: /\b(an sang|bua sang|buffet)\b/, match: /buffet|an sang|bua sang/ },
      { test: /\b(hai san|bbq|tiec nuong|nuong)\b/, match: /hai san|bbq|nuong/ },
      { test: /\b(tai phong|phuc vu an uong|do an)\b/, match: /tai phong|an uong|thuc an/ },
      { test: /\b(xe dap)\b/, match: /xe dap/ },
      { test: /\b(xe may|tay ga)\b/, match: /xe may/ },
      { test: /\b(giuong phu|extra bed|them giuong)\b/, match: /giuong phu|extra/ },
      { test: /\b(nhan phong som|tra phong muon|check in som|check out muon)\b/, match: /nhan phong som|tra phong muon/ },
      { test: /\b(dua don|san bay|airport|xe don)\b/, match: /dua don|san bay/ },
      { test: /\b(giat|ui do|giat ui)\b/, match: /giat/ },
      { test: /\b(spa|massage|mat xa|xong hoi)\b/, match: /spa|massage/ },
      { test: /\b(tra chieu)\b/, match: /tra chieu/ },
      { test: /\b(trang tri|hoa tuoi|sinh nhat)\b/, match: /trang tri/ }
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
          `Đã bỏ toàn bộ dịch vụ bổ sung ra khỏi đơn đặt phòng${totalTxt ? `, tổng tạm tính hiện còn ${totalTxt}` : ""}. Bạn cần điều chỉnh gì thêm hay nói Tiếp tục nhé?`,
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
          ? `Bạn nhớ bổ sung tiếp ${missing[0].shortLabel} nhé.`
          : "Thông tin người nhận đã đủ, bạn có thể nói Tiếp tục để sang bước kiểm tra tổng tiền.";
        speak(
          `Đã cập nhật ${applied.join(", ")} vào đơn${totalTxt ? `, tổng tạm tính mới là ${totalTxt}` : ""}. ${nextHint}`,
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
    }

    const editLinkEl =
      document.querySelector('[data-step-back="3"]') ||
      document.querySelector('.pay-actions a[href^="/booking/rooms/"]') ||
      document.querySelector('.pay-actions a[href^="/booking/multi"]') ||
      document.querySelector('.review-actions a[href^="/booking/rooms/"]');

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
      `Mình đang mở lại biểu mẫu thông tin để bạn cập nhật ${fieldLabel} ngay nhé!`
    );
  }

  // ── Unified Multi-Slot & Compound Voice Execution (#bookingForm + #multiBookingForm + #customerBookingEditForm) ─
  function tryHandleBookingFormVoice(rawText, normText) {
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
      speak("Đã bật tùy chọn khách từng đặt phòng để tự động đồng bộ hồ sơ khách hàng cũ của bạn!");
      return true;
    }

    // 0a. Courtesy "Wait a moment"
    if (/^(cho minh|doi minh|cho chut|doi chut|doi xiu|cho xiu|tu tu|de minh tim|de toi tim)(\s+(nhe|nha|chut|xiu|cccd|so dien thoai))?$/.test(normText)) {
      extraHoldPatienceUntil = Date.now() + 45000;
      idleCheckInDoneForTurn = false;
      speak(
        "Dạ vâng, mình đợi bạn nhé! Khi nào sẵn sàng bạn cứ đọc tiếp thông tin hoặc tự gõ lên màn hình.",
        { displayText: "Đang chờ bạn chuẩn bị thông tin · Bạn cứ nói hoặc gõ khi sẵn sàng." }
      );
      return true;
    }

    // 0b. Read back all currently filled information on the form!
    if (/\b(doc lai thong tin|kiem tra thong tin da dien|da dien gi|doc lai don|xem lai thong tin|con thieu gi|con thieu o nao)\b/.test(normText)) {
      const summaryParts = [];
      if (fName?.value.trim()) summaryParts.push(`Họ tên là ${fName.value.trim()}`);
      if (fPhone?.value.trim()) summaryParts.push(`Số điện thoại ${fPhone.value.trim()}`);
      if (fCccd?.value.trim()) summaryParts.push(`Căn cước ${fCccd.value.trim()}`);
      if (fEmail?.value.trim()) summaryParts.push(`Email ${fEmail.value.trim()}`);
      if (fGuests?.value) summaryParts.push(`${fGuests.value} khách`);
      if (fCheckin?.value && fCheckout?.value) {
        summaryParts.push(`Nhận phòng ${formatViDateLabel(fCheckin.value)} đến ${formatViDateLabel(fCheckout.value)}`);
      }
      const totalTxt = getLiveEstimateTotalText();
      if (totalTxt) summaryParts.push(`Tổng tạm tính ${totalTxt}`);
      const missing = getActiveFormMissingFields();
      const tail = missing.length
        ? `Hiện bạn còn thiếu ${missing.map((m) => m.shortLabel).join(", ")}.`
        : isEditBookingForm
          ? "Thông tin đã hợp lệ, bạn có thể nói Lưu cập nhật để hoàn tất đổi lịch!"
          : "Tất cả thông tin bắt buộc đã đầy đủ, bạn có thể nói Tiếp tục để sang bước kiểm tra đơn!";
      speak(`${summaryParts.length ? summaryParts.join(", ") + ". " : "Biểu mẫu hiện chưa có thông tin cá nhân. "}${tail}`);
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
        ? `Hiện bạn còn thiếu ${missing.map((m) => m.shortLabel).join(", ")}.`
        : "Hiện tất cả các ô bắt buộc của bạn đã được điền đầy đủ!";
      speak(
        `Ở bước này bạn có thể đọc liền một câu gồm Họ tên, Số điện thoại, Căn cước, Email, ngày nhận trả và dịch vụ đi kèm — mình sẽ tự tách và điền hết cùng lúc cho bạn! ${missingText}`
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
    const wantsChainedSubmit =
      !isPolicyOrQuestion &&
      /\b(tiep tuc|xem tong tien|kiem tra don|hoan tat|xong roi|lay ma qr|dat coc|qua buoc tiep|luu cap nhat|luu don)\b/.test(normText);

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
        flashElement(submitBtn || form);
        navigating = true;
        sessionStorage.setItem(ACTIVE_KEY, "1");
        speak("Đã điền đầy đủ thông tin mẫu và chuyển sang bước kiểm tra tổng tiền cho bạn ngay!", {
          autoListen: false,
          onDone: () => (submitBtn ? submitBtn.click() : form.requestSubmit())
        });
        return true;
      }
      speak(
        "Mình đã điền đầy đủ Họ tên, Số điện thoại, Căn cước và Email mẫu hợp lệ cho bạn. Bạn có muốn thêm dịch vụ đi kèm không, hay nói Tiếp tục để sang bước kiểm tra tổng tiền?",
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

    // B. Field Clearing ("xóa ô email", "xóa số điện thoại", "xóa họ tên")
    if (/\b(xoa|lam trong)\s+(?:o\s+)?(ho ten|ten nguoi nhan)\b/.test(normText) && fName) {
      setInputValue(fName, "");
      expectedSlot = "ten_khach";
      speak("Đã xóa ô Họ và tên. Mời bạn đọc Họ và tên mới nhé!");
      return true;
    }
    if (/\b(xoa|lam trong)\s+(?:o\s+)?(so dien thoai|sdt|dien thoai)\b/.test(normText) && fPhone) {
      setInputValue(fPhone, "");
      expectedSlot = "sdt";
      speak("Đã xóa ô Số điện thoại. Mời bạn đọc 10 chữ số điện thoại mới nhé!");
      return true;
    }
    if (/\b(xoa|lam trong)\s+(?:o\s+)?(can cuoc|cccd|cmnd)\b/.test(normText) && fCccd) {
      setInputValue(fCccd, "");
      expectedSlot = "cccd";
      speak("Đã xóa ô Căn cước công dân. Mời bạn đọc lại dãy số căn cước nhé!");
      return true;
    }
    if (/\b(xoa|lam trong)\s+(?:o\s+)?(email|mail)\b/.test(normText) && fEmail) {
      setInputValue(fEmail, "");
      expectedSlot = "email";
      speak("Đã xóa ô Email. Mời bạn đọc địa chỉ Email mới nhé!");
      return true;
    }

    const correctionSegments = splitClientSelfCorrectionSegments(rawText);
    for (let segIdx = 0; segIdx < correctionSegments.length; segIdx += 1) {
      const segRaw = correctionSegments[segIdx];
      const segNorm = normalizeVi(segRaw);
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
      const emailMatch = segRaw.match(/(?:email|e-mail|thư\s*điện\s*tử|mail)\s*(?:là|:)?\s*(.+?)(?=\s*(?:,|;|\bsố\s*điện\s*thoại\b|\bsđt\b|\bsdt\b|\bcăn\s*cước\b|\bcccd\b|\bhọ\s*tên\b|\bthêm\b|\bở\s*từ\b|\btừ\s*ngày\b|\btiếp\s*tục\b|\bxong\b|$))/i);
      const bareEmailCandidate = !emailMatch && (/@|a\s*còng|a\s*cong|gmail\s*(?:chấm|cham|\.)\s*com/i.test(segRaw))
        ? parseSpokenEmail(segRaw.split(/[,;]/).find((part) => /@|a\s*còng|a\s*cong|gmail/i.test(part)) || segRaw)
        : "";
      const finalEmail = emailMatch?.[1] ? parseSpokenEmail(emailMatch[1]) : bareEmailCandidate;
      if (finalEmail && fEmail) {
        setInputValue(fEmail, finalEmail);
        window.bentoGuestContact?.save?.({ email: finalEmail });
        labelMap.set("email", `email ${finalEmail}`);
        lastTouchedSlot = "email";
        segFilledCount += 1;
      }

      // F. CCCD & Phone
      const cccdMatch = segRaw.match(/(?:căn\s*cước(?:\s*công\s*dân)?|cccd|cmnd|chứng\s*minh(?:\s*nhân\s*dân)?)\s*(?:số\s*|là\s*|:)?\s*([0-9a-zA-ZÀ-ỹ\s.-]{8,75}?)(?=\s*(?:,|;|\bsố\s*điện\s*thoại\b|\bđiện\s*thoại\b|\bsđt\b|\bsdt\b|\bemail\b|\bmail\b|\bhọ\s*tên\b|\bsố\s*người\b|\bthêm\b|\btừ\s*ngày\b|\btiếp\s*tục\b|$))/i);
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

      const phoneMatch = segRaw.match(/(?:số\s*điện\s*thoại|điện\s*thoại|sđt|sdt|liên\s*hệ)\s*(?:là\s*|số\s*|:)?\s*([0-9a-zA-ZÀ-ỹ\s+.-]{8,65}?)(?=\s*(?:,|;|\bcăn\s*cước\b|\bcccd\b|\bcmnd\b|\bemail\b|\bmail\b|\bhọ\s*tên\b|\bsố\s*người\b|\bthêm\b|\btừ\s*ngày\b|\btiếp\s*tục\b|$))/i);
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

      if (!cccdMatch && fCccd) {
        const bare12 = segRaw.match(/\b(\d{12})\b/);
        if (bare12) {
          setInputValue(fCccd, bare12[1]);
          window.bentoGuestContact?.save?.({ cccd: bare12[1] });
          labelMap.set("cccd", `căn cước ${bare12[1]}`);
          lastTouchedSlot = "cccd";
          segFilledCount += 1;
        }
      }
      if (!phoneMatch && fPhone) {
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
            const targetLabel = expectedSlot === "cccd" ? "12 chữ số căn cước" : "10 chữ số điện thoại";
            speak(
              `Mình đã ghi nhận ${partialDigitsBuffer.length} số đầu là ${partialDigitsBuffer.split("").join(" ")}. Bạn đọc tiếp các số còn lại cho đủ ${targetLabel} nhé!`,
              { displayText: `Đang ghép dãy số: ${partialDigitsBuffer}… (Cần đủ ${targetLabel})` }
            );
            return true;
          }
        }
      }

      // G. Guest Name (labeled, repair-followup leading name, OR strictly validated Vietnamese surname full name)
      const reservedPhrases = /\b(tim phong|dat phong|dat ngay|tiep tuc|quay lai|dich vu|gia thap|thap hon|cao hon|chi tiet|gioi thieu|huy dat|huy don|khong muon|dong y|xac nhan|trang chu|khuyen mai|doi sang|doi phong|sua thong tin|dien thong tin|dien mau|lay ma|tong tien|da nang|vung tau|phu quoc|da lat|nha trang|hoi an|ha long|ha noi|sai gon|khach san|resort|luu cap nhat|nhan phong|tra phong|may gio|chinh sach|hoan coc|so nguoi|so khach|luong khach|nguoi o|chinh lai|sua lai)\b/;
      const nonNameTokensRe = /\b(khong|ko|chua|sao|gi|nao|may|dau|bao|nhieu|vay|nhi|alo|hello|xin|chao|cam|oi|nhe|nha|vang|ok|oke|oki|khoan|doi|nghe|ro|thay|biet|co|cua|voi|di|den|ve|tai|can|muon|tim|dat|chon|lay|xem|mo|dong|tat|bat|xoa|sua|huy|giu|doc|noi|nhac|hoi|giup|phong|giuong|bien|boi|trua|toi|dem|ngay|thang|tuan|gio|phut|tien|gia|coc|wifi|voucher|buoi|san)\b/;
      const viSurnameStartRe = /^(nguyen|tran|le|pham|hoang|huynh|phan|vu|vo|dang|bui|do|ho|ngo|duong|ly|dinh|doan|truong|luong|trinh|mai|dao|cao|ta|to|thai|chau|ha|kieu|lam|phung|quach|tu|vuong|tang|luu|nghiem|mac|diep|dam|la|ton|trieu|chu|au|bach|khong|banh|cat|chung|cu|danh|giang|giap|han|hua|khuat|kim|lac|lai|lieu|lo|luc|ma|manh|ninh|nong|ong|phi|pho|phu|quan|quang|sam|su|thach|than|thieu|thoi|tieu|tong|trang|uong|van|vi|vien)\b/;

      const nameMatch = segRaw.match(/(?:họ\s*(?:và\s*)?tên|mình\s*tên|đổi\s*tên\s*(?:thành|sang)?|\btên(?:\s+(?:người\s*nhận|khách|tôi|mình))?)\s*(?:là|:)?\s*([A-Za-zÀ-ỹ][^\d,@;]{1,45}?)(?=\s*(?:,|;|\bsố\s*điện\s*thoại\b|\bsđt\b|\bsdt\b|\bđiện\s*thoại\b|\bcăn\s*cước\b|\bcccd\b|\bcmnd\b|\bchứng\s*minh\b|\bemail\b|\bmail\b|\bthư\s*điện\s*tử\b|\bsố\s*người\b|\bở\s*từ\b|\btừ\s*ngày\b|\bthêm\b|\btiếp\s*tục\b|$))/i);
      const repairLeadingNameM = (!nameMatch && isRepairFollowup && prevSegSlot === "ten_khach")
        ? segRaw.match(/^([A-Za-zÀ-ỹ]+(?:\s+[A-Za-zÀ-ỹ]+){1,4})(?=\s*(?:,|;|\bsố\s*điện\s*thoại\b|\bsđt\b|\bsdt\b|\bcăn\s*cước\b|\bcccd\b|\bemail\b|$))/i)
        : null;
      if ((nameMatch?.[1] || repairLeadingNameM?.[1]) && fName) {
        const rawCandidate = (nameMatch?.[1] || repairLeadingNameM?.[1] || "")
          .replace(/(?:^|\s)(?:la|là|cua\s+toi|của\s+tôi|thanh|thành|sang|nhé|nha)(?=\s|$)/giu, " ")
          .replace(/\s+/g, " ")
          .trim();
        const candNorm = normalizeVi(rawCandidate);
        const isQuestionClause =
          /\?/.test(rawCandidate) ||
          /\b(la gi|la ai|ten gi|dang dien|da dien|dien chua|co chua|bao nhieu|so may|o dau|the nao|nhu the nao|gi|chua)\b/.test(candNorm);
        const candidateName = toTitleCaseVi(rawCandidate);
        if (candidateName.length >= 2 && !isQuestionClause && !reservedPhrases.test(candNorm)) {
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
          (viSurnameStartRe.test(segNorm) || (isRepairFollowup && prevSegSlot === "ten_khach"));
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
          capacityWarning = ` Lưu ý phòng này tối đa ${maxG} người nên mình để mức tối đa ${maxG} khách; nếu đoàn bạn đi ${requestedGuests} người, bạn có thể nói Đặt nhiều phòng hoặc Tìm phòng gia đình rộng hơn nhé.`;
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

    // Summary & Optional Chained Submit!
    if (filledLabels.length > 0) {
      window.setTimeout(() => {
        const totalTxt = getLiveEstimateTotalText();
        const missing = getActiveFormMissingFields();
        if (wantsChainedSubmit && missing.length === 0) {
          const submitBtn = form.querySelector('button[type="submit"]');
          flashElement(submitBtn || form);
          navigating = true;
          sessionStorage.setItem(ACTIVE_KEY, "1");
          speak(
            `Đã cập nhật ${filledLabels.join(", ")}${totalTxt ? `, tạm tính ${totalTxt}` : ""}. Thông tin đã hợp lệ, mình chuyển sang bước kế tiếp cho bạn ngay!`,
            {
              autoListen: false,
              onDone: () => (submitBtn ? submitBtn.click() : form.requestSubmit())
            }
          );
          return;
        }

        if (missing.length > 0) {
          expectedSlot = missing[0].key;
          flashElement(missing[0].el);
          missing[0].el.focus?.();
          speak(
            `Đã cập nhật ${filledLabels.join(", ")}${totalTxt ? `, tổng tạm tính ${totalTxt}` : ""}.${capacityWarning} ${missing[0].prompt}`,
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
            `Đã cập nhật ${filledLabels.join(", ")}${totalTxt ? `, tổng tạm tính hiện là ${totalTxt}` : ""}.${capacityWarning} Tất cả thông tin bắt buộc đã đầy đủ! Bạn có muốn điều chỉnh thêm gì không, hay nói ${nextActionLabel} để hoàn tất bước này?`,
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
        speak(`Trước khi chuyển bước, bạn cần bổ sung ${firstMiss.label}. Bạn hãy đọc lên cho mình điền, tự gõ vào ô đang sáng, hoặc nói Điền thông tin mẫu nhé.`);
        return true;
      }

      const submitBtn = form.querySelector('button[type="submit"]');
      flashElement(submitBtn || form);
      navigating = true;
      sessionStorage.setItem(ACTIVE_KEY, "1");
      speak(
        isEditBookingForm
          ? "Thông tin chỉnh sửa đơn đặt phòng đã hợp lệ! Mình đang lưu cập nhật đơn cho bạn."
          : "Thông tin người nhận phòng đã đầy đủ và hợp lệ! Mình chuyển sang bước kiểm tra bảng tính tiền cho bạn nhé.",
        {
          autoListen: false,
          onDone: () => {
            if (submitBtn) submitBtn.click();
            else form.requestSubmit();
          }
        }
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
            speak("Mình thấy bạn vừa nhập đầy đủ các trường thông tin rồi! Bạn có thể chọn thêm dịch vụ, hoặc nói Tiếp tục để sang bước kiểm tra tổng tiền nhé.");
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
        spoken: `Đã ghi nhận thêm ${addedText} vào yêu cầu đặt phòng của bạn! Khi mở biểu mẫu đặt phòng ${top.loaiPhong || ""} ${top.soPhong || ""} tại ${hotel}, hệ thống sẽ tự điền sẵn số lượng này. Bạn muốn nói Đặt ngay hay điều chỉnh thêm gì không?`,
        display: `✓ Đã gắn dịch vụ: ${addedText} · Phòng đề xuất: ${top.loaiPhong || ""} ${top.soPhong || ""} (${hotel}). Nói “Đặt ngay” để sang điền thông tin.`
      };
    }

    if (top && (payload.intent === "booking" || payload.intent === "general")) {
      const hotel = String(top.khachSanDisplay || top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "");
      const city = String(top.tinhThanh || "").trim();
      const roomName = `${top.loaiPhong || "Phòng"} ${top.soPhong || ""}`.trim();
      const newPrice = Number(top.gia || 0);
      const spokenPrice = formatSpokenVnd(newPrice);
      const fullPrice = `${newPrice.toLocaleString("vi-VN")} đ/đêm`;
      const score = top.recommendation?.score ? `${top.recommendation.score}/99` : "";
      const reasons = Array.isArray(top.recommendation?.reasons) ? top.recommendation.reasons.filter(Boolean) : [];
      const primaryReason = String(reasons[0] || `đáp ứng tốt sức chứa tối đa ${top.soKhachToiDa || 2} khách và đang sẵn sàng nhận khách`).replace(/[.]+$/, "");

      if (isAskingCheaper) {
        const oldPrice = Number(prevRoom?.gia || 0);
        const diff = oldPrice > newPrice ? oldPrice - newPrice : 0;
        if (diff > 0) {
          return {
            spoken: `Mình tìm được ${roomName} tại ${hotel} giá ${spokenPrice} một đêm, thấp hơn phòng trước ${formatSpokenVnd(diff)}, được chọn vì ${primaryReason}. Bạn muốn đặt ngay hay tìm giá thấp hơn nữa?`,
            display: `Tiết kiệm hơn ${diff.toLocaleString("vi-VN")} đ/đêm → ${roomName} · ${hotel} · ${fullPrice}${score ? ` (${score})` : ""}. Lý do: ${primaryReason}.`
          };
        }
        return {
          spoken: `${roomName} tại ${hotel} giá ${spokenPrice} một đêm hiện đã là phương án tiết kiệm nhất ở khu vực này. Bạn muốn đặt phòng này hay đổi địa điểm?`,
          display: `Phương án tối ưu giá hiện tại: ${roomName} · ${hotel} · ${fullPrice}. Nói “Đặt ngay” hoặc “Đổi địa điểm”.`
        };
      }

      if (isAskingHigher && prevRoom && newPrice > Number(prevRoom.gia || 0)) {
        const diffUp = newPrice - Number(prevRoom.gia || 0);
        return {
          spoken: `Mình nâng cấp lên ${roomName} tại ${hotel}, giá ${spokenPrice} một đêm (cao hơn ${formatSpokenVnd(diffUp)}). Bạn muốn đặt ngay hay xem chi tiết?`,
          display: `Nâng cấp hạng phòng: ${roomName} · ${hotel} · ${fullPrice}${score ? ` (${score})` : ""}.`
        };
      }

      const filters = payload.extracted_filters || {};
      const hasSpecificArea = Boolean(filters.hotel_city || filters.dia_diem);
      if (isVagueBookingOnly && !hasSpecificArea) {
        return {
          spoken: `Mình gợi ý ${roomName} tại ${hotel}${city ? ` (${city})` : ""}, giá ${spokenPrice} một đêm. Bạn muốn nghỉ ở khu vực nào và đi mấy người để mình lọc chuẩn nhất?`,
          display: `Gợi ý mở đầu: ${roomName} · ${hotel} · ${fullPrice}. Hãy nói Điểm đến, Số người, Ngày ở hoặc “Giới thiệu chi tiết phòng”.`
        };
      }

      const missingSignals = Array.isArray(decision?.requiredNextInputs) ? decision.requiredNextInputs : [];
      const altCount = Array.isArray(payload.recommendations?.alternatives) ? payload.recommendations.alternatives.length : 0;
      const guestNote = Number(filters.so_khach) > 0 ? ` cho ${Number(filters.so_khach)} khách` : "";
      const nextStepShort = (!filters.ngay_nhan || !filters.ngay_tra)
        ? " Bạn muốn ở ngày nào, hay nói Đặt ngay luôn?"
        : " Bạn muốn nói Đặt ngay, xem phòng rẻ hơn, hay chỉnh lại yêu cầu?";

      return {
        spoken: `Mình gợi ý ${roomName} tại ${hotel}${city ? ` (${city})` : ""}${guestNote}, giá ${spokenPrice} một đêm.${nextStepShort}`,
        display: `Đề xuất: ${roomName} · ${hotel} · ${fullPrice}${score ? ` (${score})` : ""}${altCount ? ` · +${altCount} lựa chọn khác` : ""}${services.length ? ` · +${services.length} dịch vụ` : ""}${missingSignals.length ? ` · Có thể bổ sung: ${missingSignals.join(", ")}` : ""}.`
      };
    }

    const title = String(payload.answer?.title || "").replace(/[.!?]+$/, "");
    const body = String(payload.answer?.body || payload.faq?.answer || "").replace(/[.!?]+$/, "");
    const bullets = Array.isArray(payload.answer?.bullets)
      ? payload.answer.bullets.slice(0, 2).map((b) => String(b || "").replace(/[.!?]+$/, "").trim()).filter(Boolean)
      : [];
    // Never read clarification bullet lists out loud like a menu; keep conversational replies crisp and natural!
    const includeBulletsInSpeech = payload.intent !== "conversation" && bullets.length > 0 && (title.length + body.length < 110);
    const bulletSpeech = includeBulletsInSpeech ? ` Cụ thể: ${bullets.join("; ")}.` : "";
    const fullSpoken = ([title, body].filter(Boolean).join(". ") + "." + bulletSpeech).replace(/\.\s*\./g, ".");
    return {
      spoken: fullSpoken,
      display: [title, body, bullets[0] || ""].filter(Boolean).join(" — ").slice(0, 260) || fullSpoken.slice(0, 260)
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
    if (!ctx && window.bentoAiConcierge?.ask) {
      await window.bentoAiConcierge.ask("Gợi ý phòng nổi bật cho tôi");
      ctx = inspectCurrentRoomContext();
    }
    if (!ctx) {
      speak("Hiện bạn chưa chọn phòng nào. Bạn hãy nói điểm đến hoặc số người ở để mình gợi ý phòng phù hợp rồi giới thiệu chi tiết cho bạn nhé!");
      return;
    }

    if (ctx.source === "ai") {
      const descPart = ctx.description
        ? ctx.description
        : `Phòng trang bị ${ctx.loaiGiuong}, hướng nhìn ${ctx.viewPhong}, ở thoải mái tối đa ${ctx.soKhachToiDa} khách.`;
      const promoPart = ctx.deal?.hasPromotion
        ? ` Đặc biệt đang có ưu đãi ${ctx.deal.label} giúp tiết kiệm ${ctx.deal.savingLabel}.`
        : "";
      speak(
        `Mình xin giới thiệu chi tiết về thông tin phòng nhé: Đây là hạng ${ctx.loaiPhong} mã phòng ${ctx.soPhong} thuộc ${ctx.khachSan}${ctx.tinhThanh ? ` tại ${ctx.tinhThanh}` : ""}, mức giá ${formatSpokenVnd(ctx.gia)} một đêm. ${descPart}${promoPart} Khi đặt trực tuyến bạn chỉ cần đặt cọc trước 50 phần trăm qua VietQR. Bạn muốn nói Đặt ngay phòng này, Mở trang chi tiết xem ảnh, hỏi dịch vụ đi kèm, hay tìm phòng giá thấp hơn?`,
        {
          displayText: `Chi tiết ${ctx.title} · Giá ${ctx.priceLabel} · Tối đa ${ctx.soKhachToiDa} khách · ${ctx.loaiGiuong} · View ${ctx.viewPhong}.`
        }
      );
      return;
    }

    const factsSummary = ctx.facts?.length ? ctx.facts.slice(0, 4).join(", ") + ". " : "";
    const hlSummary = ctx.highlights?.length ? `Tiện nghi nổi bật gồm: ${ctx.highlights.join(", ")}. ` : "";
    speak(
      `Mình xin giới thiệu chi tiết về phòng trên màn hình: ${ctx.title}, giá niêm yết ${formatSpokenVnd(ctx.gia) || ctx.priceLabel} một đêm. ${factsSummary}${ctx.description ? ctx.description + " " : ""}${hlSummary}Bạn muốn chốt đặt phòng này, hỏi các dịch vụ đi kèm, hay tìm phòng giá thấp hơn?`,
      {
        displayText: `Giới thiệu: ${ctx.title} · ${ctx.priceLabel}. ${ctx.description ? ctx.description.slice(0, 140) : ""}`
      }
    );
  }

  function handleExplainRecommendationReason() {
    const payload = window.bentoAiConcierge?.getLatestRecommendedPayload?.() || window.bentoAiConcierge?.getLatestPayload?.();
    const top = payload?.recommendations?.top_pick;
    if (!top) {
      const ctx = inspectCurrentRoomContext();
      if (ctx) {
        speak(
          `Phòng ${ctx.title} có mức giá ${formatSpokenVnd(ctx.gia) || ctx.priceLabel} một đêm, hiện đang còn trống, tình trạng phòng tốt và đầy đủ tiện nghi lưu trú tiêu chuẩn, chỉ cần cọc 50 phần trăm để giữ chỗ ngay. Bạn muốn đặt phòng này hay để mình so sánh thêm phòng khác?`
        );
        return;
      }
      speak("Mình chưa có phương án đề xuất nào đang mở. Bạn hãy nói điểm đến, số người hoặc ngân sách để mình chấm điểm và giải thích lý do chọn phòng cho bạn nhé!");
      return;
    }

    const hotel = String(top.khachSanDisplay || top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "");
    const reasons = Array.isArray(top.recommendation?.reasons) ? top.recommendation.reasons.filter(Boolean) : [];
    const badges = Array.isArray(top.recommendation?.badges) ? top.recommendation.badges.filter(Boolean) : [];
    const score = top.recommendation?.score || 85;
    const reasonSpeech = reasons.length
      ? reasons.slice(0, 3).map((r, idx) => `thứ ${idx + 1} là ${String(r).replace(/[.]+$/, "")}`).join(", ")
      : `phòng đáp ứng đúng sức chứa tối đa ${top.soKhachToiDa || 2} người, giá ${formatSpokenVnd(top.gia)} cân đối và tình trạng phòng sẵn sàng phục vụ`;
    const promoSpeech = top.recommendation?.deal?.hasPromotion
      ? ` Ngoài ra phòng còn áp dụng được ưu đãi ${top.recommendation.deal.label} giảm ${top.recommendation.deal.savingLabel}.`
      : "";

    speak(
      `Lý do hệ thống ưu tiên đề xuất phòng ${top.loaiPhong || ""} ${top.soPhong || ""} tại ${hotel} với điểm phù hợp ${score} trên 99 là vì: ${reasonSpeech}.${promoSpeech} Bạn thấy phương án này hợp lý để Đặt ngay chưa, hay muốn mình tìm phòng giá thấp hơn?`,
      {
        displayText: `Lý do đề xuất (${score}/99): ${reasons.slice(0, 3).join(" · ") || badges.join(" · ") || "Khớp tiêu chí lưu trú & sẵn sàng nhận phòng"}.`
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
      `Với mức giá ${formatSpokenVnd(ctx.gia)} một đêm của ${ctx.title}, nếu ở ${nights} đêm thì tiền phòng tạm tính là ${formatSpokenVnd(gross)} (chưa trừ mã ưu đãi nếu có), và số tiền đặt cọc trước 50 phần trăm qua VietQR chỉ là ${formatSpokenVnd(deposit)}. Bạn muốn chốt đặt phòng này luôn không?`,
      {
        displayText: `Tạm tính ${nights} đêm: ${gross.toLocaleString("vi-VN")} đ · Đặt cọc 50%: ${deposit.toLocaleString("vi-VN")} đ.`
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
          const diff = Math.abs(r1.numPrice - r2.numPrice);
          const cheaperNote = diff > 0
            ? (r1.numPrice < r2.numPrice
                ? `Lựa chọn ${i1 + 1} tiết kiệm hơn ${formatSpokenVnd(diff)} mỗi đêm.`
                : `Lựa chọn ${i2 + 1} tiết kiệm hơn ${formatSpokenVnd(diff)} mỗi đêm.`)
            : "Hai phòng có mức giá ngang nhau.";
          flashElement(c1);
          speak(
            `So sánh trên danh sách: Lựa chọn số ${i1 + 1} là ${r1.title} giá ${formatSpokenVnd(r1.numPrice) || r1.priceTxt} một đêm; còn lựa chọn số ${i2 + 1} là ${r2.title} giá ${formatSpokenVnd(r2.numPrice) || r2.priceTxt} một đêm. ${cheaperNote} Bạn muốn Đặt phòng số ${i1 + 1} hay Đặt phòng số ${i2 + 1}?`,
            {
              displayText: `So sánh: #${i1 + 1} ${r1.title} (${r1.priceTxt}) vs #${i2 + 1} ${r2.title} (${r2.priceTxt}).`
            }
          );
          return true;
        }
      }
    }

    // 2. Compare AI top_pick vs alternatives
    const payload = window.bentoAiConcierge?.getLatestRecommendedPayload?.() || window.bentoAiConcierge?.getLatestPayload?.();
    const top = payload?.recommendations?.top_pick;
    const alts = window.bentoAiConcierge?.getAlternatives?.() || [];
    if (!top || !alts.length) return false;

    const topHotel = String(top.khachSanDisplay || top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "");
    const altListSpeech = alts.slice(0, 3).map((a, idx) => {
      const h = String(a.khachSanDisplay || a.khachSan || "").replace(/^Bento Demo\s+/i, "");
      const diff = Number(a.gia || 0) - Number(top.gia || 0);
      const diffTxt = diff < 0 ? `rẻ hơn ${formatSpokenVnd(Math.abs(diff))}` : diff > 0 ? `cao hơn ${formatSpokenVnd(diff)}` : "cùng mức giá";
      return `phương án ${idx + 2} là ${a.loaiPhong || "Phòng"} ${a.soPhong || ""} tại ${h}, tối đa ${a.soKhachToiDa || 2} khách, giá ${formatSpokenVnd(a.gia)} (${diffTxt})`;
    }).join("; ");

    speak(
      `So với phương án số 1 đang đề xuất là ${top.loaiPhong || ""} ${top.soPhong || ""} tại ${topHotel} giá ${formatSpokenVnd(top.gia)}, hệ thống còn có: ${altListSpeech}. Bạn muốn giữ phương án 1 hay nói Chọn phương án 2, Chọn phương án 3 để mình đổi sang nhé?`,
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

    const norm = normalizeVi(raw);
    showTranscript(`“${raw}”`, "Đang phân tích ngữ cảnh…");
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

    // 1. Immediate Voice Stop / Pause / Turn-Off (zero extra TTS chatter, never re-opens mic!)
    if (/^(tat tro ly|tat tro ly dat phong|tat tro ly bento|dong tro ly|tat giong noi|ngung giong noi|thoat giong noi|ket thuc giong noi)(\s+(di|nhe|nha|luon))?$/.test(norm)) {
      deactivateAssistant(false);
      return;
    }

    if (
      /^(dung|dung lai|dung doc|dung noi|ngung|ngung lai|ngung doc|ngung noi|im|im di|thoi|thoi dung|tat mic|tat micro|tam dung|nghi|nghi di|khoan|khoan da|stop)(\s+(di|nhe|nha|luon))?$/.test(
        norm
      )
    ) {
      cancelAllSpeech();
      stopRecognition();
      stopAudioMeter();
      setState("paused", "ĐÃ DỪNG MICRO · BẤM QUẢ CẦU ĐỂ NÓI TIẾP");
      showTranscript(
        "Đã dừng micro theo yêu cầu của bạn.",
        "Micro đang tắt hoàn toàn. Khi nào cần nói tiếp, bạn bấm quả cầu Trợ lý hoặc nhấn phím Space nhé."
      );
      return;
    }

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

    // 3. Scroll & Step Back Navigation
    if (/^(cuon xuong|keo xuong|xem ben duoi|xuong duoi)$/.test(norm) || norm === "xuong") {
      window.scrollBy({ top: 520, behavior: "smooth" });
      speak("Đã cuộn màn hình xuống dưới.");
      return;
    }
    if (/^(cuon len|keo len|xem ben tren)$/.test(norm)) {
      window.scrollBy({ top: -520, behavior: "smooth" });
      speak("Đã cuộn màn hình lên trên.");
      return;
    }
    if (/\b(len dau trang|dau trang)\b/.test(norm)) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      speak("Đã đưa màn hình lên đầu trang.");
      return;
    }
    if (/\b(xuong cuoi trang|cuoi trang)\b/.test(norm)) {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
      speak("Đã cuộn xuống cuối trang.");
      return;
    }

    const stepJumpMatch = replaceSpokenNumbersInText(norm).match(/\b(?:ve|quay lai|lui ve)\s+buoc\s+(1|2|3|tim phong|chon phong|nhap thong tin)\b/);
    if (stepJumpMatch) {
      const token = stepJumpMatch[1];
      const stepNum = token === "1" || token === "tim phong" ? "1"
        : token === "2" || token === "chon phong" ? "2" : "3";
      const stepLink = document.querySelector(`[data-step-back="${stepNum}"]`);
      if (stepLink && stepLink.getAttribute("href")) {
        flashElement(stepLink);
        navigateWithVoice(stepLink.getAttribute("href"), `Đang lùi về bước ${stepNum} và giữ nguyên dữ liệu của bạn.`);
        return;
      }
    }

    if (/^(quay lai|tro lai|trang truoc|lui lai|lui buoc|quay lai buoc truoc)$/.test(norm)) {
      const smartBack = document.querySelector('.booking-page-nav a[href]:not([href="/"])') ||
        Array.from(document.querySelectorAll("[data-step-back]")).pop();
      if (smartBack && smartBack.getAttribute("href")) {
        flashElement(smartBack);
        navigateWithVoice(smartBack.getAttribute("href"), "Đang lùi lại bước trước và giữ nguyên thông tin bạn đã nhập.");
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

    // Select an AI alternative ("chọn phương án 2", "chọn lựa chọn 1", "lấy cái số 2")
    const expandedNorm = replaceSpokenNumbersInText(norm);
    const luaChonMatch = expandedNorm.match(/\b(chon|dat|doi sang|lay|xem)\s+(?:lua\s+chon|phong\s+khac)\s+(?:so\s+|thu\s+)?(\d{1,2})\b/);
    const phuongAnMatch = expandedNorm.match(/\b(chon|dat|doi sang|lay|xem)\s+(?:phuong\s+an|cai)\s+(?:so\s+|thu\s+)?(\d{1,2})\b/);
    if ((luaChonMatch || phuongAnMatch) && window.bentoAiConcierge?.promoteAlternative) {
      const verb = (luaChonMatch || phuongAnMatch)[1];
      const rawIdx = Number((luaChonMatch || phuongAnMatch)[2]);
      // "Lựa chọn 1 / 2 / 3" maps directly to alternative index 0 / 1 / 2; "Phương án 1" = current top_pick, "Phương án 2" = alternative 0
      const altZeroIdx = luaChonMatch ? rawIdx - 1 : rawIdx - 2;
      if (!luaChonMatch && rawIdx === 1) {
        const href1 = window.bentoAiConcierge.getPrimaryBookHref?.();
        if (href1 && verb === "dat") {
          navigateWithVoice(href1, "Đang mở biểu mẫu đặt phòng cho phương án số 1!");
          return;
        }
      } else if (altZeroIdx >= 0) {
        const promoted = window.bentoAiConcierge.promoteAlternative(altZeroIdx);
        if (promoted) {
          renderHints();
          const h = String(promoted.khachSanDisplay || promoted.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "");
          if (verb === "dat") {
            const bookHref = window.bentoAiConcierge.getPrimaryBookHref?.();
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

    // 6. Room Introduction vs Open Visual Detail Page
    if (
      /^(?:bam\s+(?:vo|vao)\s+)?(?:mo\s+|vao\s+)?(?:trang\s+)?(?:xem\s+chi\s+tiet|mo\s+chi\s+tiet|xem\s+anh\s+phong|xem\s+ban\s+do\s+phong)(?:\s+phong(?:\s+nay)?)?(?:\s+(?:di|nhe|nha|luon))?$/.test(
        norm
      )
    ) {
      const aiDetailHref = window.bentoAiConcierge?.getDetailHref?.();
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
      /^(chi tiet|chi tiet phong|chi tiet phong nay|gioi thieu|gioi thieu phong|gioi thieu chi tiet|gioi thieu chi tiet phong|thong tin phong|phong nay co gi|review phong nay)(\s+(nhe|nha|di|giup minh|voi))?$/.test(norm) ||
      /\b(gioi thieu chi tiet|gioi thieu ve phong|gioi thieu phong nay|gioi thieu phong vua roi|thong tin chi tiet phong|ke chi tiet ve phong|mo ta phong nay|noi ro hon ve phong|phong nay co tien nghi gi|phong nay co nhung gi)\b/.test(norm)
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
      if (/\b(sua thong tin|sua lai thong tin|chinh sua don|sua don|lay lai ma qr)\b/.test(norm)) {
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
        speak("Hiện hệ thống đang chờ ngân hàng xác nhận giao dịch đặt cọc. Ngay khi nhận được tiền, màn hình sẽ báo thành công và mình sẽ mở hóa đơn cho bạn ngay nhé!");
        return;
      }
      if (/\b(sao chep|copy)\b/.test(norm)) {
        const codeText = document.querySelectorAll(".pay-content")?.[1]?.textContent?.trim() || document.querySelector(".pay-content")?.textContent?.trim();
        if (codeText && navigator.clipboard) {
          await navigator.clipboard.writeText(codeText).catch(() => {});
          speak(`Đã sao chép nội dung chuyển khoản ${codeText}. Bạn có thể dán vào ứng dụng ngân hàng nhé.`);
          return;
        }
      }
      if (/\b(doc thong tin|bao nhieu tien|chuyen khoan|ma qr|huong dan thanh toan|lam gi tiep)\b/.test(norm)) {
        const dep = document.querySelector(".pay-line--deposit strong")?.textContent?.trim() || "";
        const codeText = document.querySelectorAll(".pay-content")?.[1]?.textContent?.trim() || document.querySelector(".pay-content")?.textContent?.trim() || "";
        const remainTime = document.getElementById("countdown")?.textContent?.trim() || "10 phút";
        speak(
          `Ở bước thanh toán này, số tiền bạn cần đặt cọc 50 phần trăm là ${dep}, nội dung chuyển khoản là ${codeText}, thời gian giữ chỗ còn ${remainTime}. Bạn mở ứng dụng ngân hàng quét mã QR bên phải màn hình, hoặc nếu cần sửa số điện thoại hay đổi phòng thì cứ nói với mình nhé!`
        );
        return;
      }
    }

    // 9. Review Page Commands
    if (pageKind === "review") {
      if (/\b(lay ma qr|xac nhan|dong y|thanh toan|dat coc|tiep tuc|ok|oke|chot don)\b/.test(norm)) {
        const confirmBtn = document.querySelector('button[form="reviewBookingForm"][value="confirm"]') ||
          document.querySelector('#reviewBookingForm button[type="submit"]');
        if (confirmBtn) {
          flashElement(confirmBtn);
          navigating = true;
          sessionStorage.setItem(ACTIVE_KEY, "1");
          speak("Đã xác nhận thông tin! Mình đang tạo phiên giữ phòng 10 phút và mở mã VietQR đặt cọc cho bạn ngay.", {
            autoListen: false,
            onDone: () => confirmBtn.click()
          });
          return;
        }
      }
      if (/\b(doc lai|tong tien|bao nhieu tien|kiem tra|chi tiet don|lam gi o buoc nay)\b/.test(norm)) {
        const total = document.querySelector(".review-line--total strong")?.textContent?.trim() || "";
        const dep = document.querySelector(".review-line--deposit strong")?.textContent?.trim() || "";
        const guestBoxes = Array.from(document.querySelectorAll(".review-box")).map((b) => b.textContent.replace(/\s+/g, ": ").trim()).slice(0, 3).join(", ");
        speak(
          `Đây là bước kiểm tra lại toàn bộ đơn trước khi thanh toán: ${guestBoxes}. Tổng hóa đơn trọn gói là ${total}, số tiền cần đặt cọc trước 50 phần trăm là ${dep}. Nếu thông tin đã chính xác, bạn nhấn nút màu xanh hoặc nói Lấy mã QR; nếu cần sửa số điện thoại hay ngày ở thì nói Sửa thông tin nhé!`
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
        question: "Bạn đang trong quá trình hoàn tất đặt phòng hiện tại. Bạn có chắc muốn đổi sang tìm phương án phòng mới theo yêu cầu vừa nói không? Thông tin cá nhân bạn đã nhập vẫn sẽ được giữ nguyên. Nói Đồng ý hoặc Không nhé.",
        display: `Xác nhận đổi phòng theo yêu cầu “${raw}”? (Thông tin Họ tên, SĐT, CCCD, Email vẫn được lưu).`,
        onConfirm: async () => {
          if (window.bentoAiConcierge?.ask) {
            const prevSnap = readPrevRoomSnapshot();
            const payload = await window.bentoAiConcierge.ask(raw);
            const newHref = window.bentoAiConcierge.getPrimaryBookHref?.();
            const speech = buildIntelligentAiSpeech(payload, raw, norm, prevSnap);
            if (newHref && payload?.recommendations?.top_pick) {
              navigateWithVoice(newHref, `${speech.spoken.split(".")[0]}. Mình chuyển thẳng sang biểu mẫu của phòng mới và giữ sẵn thông tin cá nhân cho bạn nhé!`);
              return;
            }
          }
          const searchBack = document.querySelector('[data-step-back="1"]')?.getAttribute("href") || "/booking/search";
          navigateWithVoice(searchBack, "Đang mở lại danh sách phòng để bạn chọn phương án mới.");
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

    // 13. Global Navigation & UI Control Shortcuts
    if (/^(mo khung chat|hien khung chat|mo hop chat|mo lich su chat)$/.test(norm)) {
      window.bentoAiConcierge?.open?.();
      speak("Đã mở khung chat Trợ lý đặt phòng.");
      return;
    }
    if (/^(dong khung chat|an khung chat|dong hop chat|tat khung chat)$/.test(norm)) {
      window.bentoAiConcierge?.close?.();
      speak("Đã đóng khung chat.");
      return;
    }
    if (/^(xem phong trong|mo danh sach phong phu hop|tim theo bo loc tren trang|bam xem phong trong)$/.test(norm)) {
      const liveForm = document.getElementById("homeTravelSearchForm") || document.getElementById("bookingSearchForm");
      const latestCta = (window.bentoAiConcierge?.getLatestRecommendedPayload?.() || window.bentoAiConcierge?.getLatestPayload?.())?.cta?.href;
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
    if (/^(ve trang chu|mo trang chu|trang chu)$/.test(norm)) {
      navigateWithVoice("/", "Đang đưa bạn về Trang chủ.");
      return;
    }
    if (/^(mo trang tim phong|mo tim phong|danh sach phong)$/.test(norm)) {
      navigateWithVoice("/booking/search", "Đang mở trang tìm kiếm danh sách phòng.");
      return;
    }
    if (/^(xem khuyen mai|mo khuyen mai|ma giam gia)$/.test(norm)) {
      navigateWithVoice("/promotions", "Đang mở danh sách chương trình khuyến mãi.");
      return;
    }
    if (/^(xem tour|mo tour|tour du lich)$/.test(norm)) {
      navigateWithVoice("/tours", "Đang mở trang tour trải nghiệm.");
      return;
    }
    if (/^(xem tin tuc|mo tin tuc|cam nang diem den|mo diem den|xem bai viet du lich)$/.test(norm)) {
      navigateWithVoice("/news", "Đang mở trang điểm đến và kinh nghiệm du lịch.");
      return;
    }
    if (/^(mo trang gioi thieu|gioi thieu he thong|ve chung toi)$/.test(norm)) {
      navigateWithVoice("/about", "Đang mở trang giới thiệu hệ thống.");
      return;
    }
    if (/^(xem don da dat|don dat phong cua toi|lich su dat phong)$/.test(norm)) {
      navigateWithVoice("/customer/bookings", "Đang mở danh sách đơn đặt phòng của bạn.");
      return;
    }
    if (/^(dat nhieu phong|dat phong theo doan|dat phong doan|mo dat nhieu phong)$/.test(norm)) {
      const groupHref = window.bentoAiConcierge?.getGroupBookingHref?.() || "/booking/multi";
      navigateWithVoice(groupHref, "Đang mở trang đặt gộp nhiều phòng cùng lúc cho đoàn của bạn.");
      return;
    }
    if (/^(mo ho so|ho so ca nhan|thong tin tai khoan)$/.test(norm)) {
      navigateWithVoice("/customer/profile", "Đang mở trang hồ sơ cá nhân của bạn.");
      return;
    }
    if (/^(mo dat them dich vu|dich vu bo sung cua toi|trang dich vu bo sung)$/.test(norm)) {
      navigateWithVoice("/customer/services", "Đang mở trang đặt dịch vụ bổ sung.");
      return;
    }
    if (/^(gui danh gia|viet danh gia|danh gia luu tru)$/.test(norm) && pageKind !== "feedback-form") {
      navigateWithVoice("/feedback/new", "Đang mở trang gửi đánh giá lưu trú.");
      return;
    }
    if (/^(yeu cau tu van|gui yeu cau tu van|lien he cham soc khach hang|nhan nhan vien ho tro)$/.test(norm)) {
      navigateWithVoice("/customer/advisory", "Đang mở trang gửi yêu cầu tư vấn chăm sóc khách hàng.");
      return;
    }
    if (/^(mo trang dang nhap|dang nhap tai khoan)$/.test(norm)) {
      navigateWithVoice("/auth/login", "Đang mở trang đăng nhập.");
      return;
    }
    if (/^(mo trang dang ky|dang ky tai khoan|tao tai khoan moi)$/.test(norm)) {
      navigateWithVoice("/auth/register", "Đang mở trang tạo tài khoản mới.");
      return;
    }
    if (/^(lam moi hoi thoai|xoa lich su chat|bat dau lai tu dau)$/.test(norm)) {
      requestUserConfirmation({
        question: "Bạn muốn làm mới toàn bộ hội thoại tư vấn để bắt đầu tìm chuyến đi mới phải không? Nói Đồng ý hoặc Không nhé.",
        onConfirm: () => {
          window.bentoAiConcierge?.reset?.();
          sessionStorage.removeItem(PREV_ROOM_KEY);
          renderHints();
          speak("Đã làm mới cuộc trò chuyện. Lần này bạn muốn tìm phòng nghỉ ở đâu và đi mấy người?");
        }
      });
      return;
    }

    // 14. Direct Room Selection & Proceed to Booking
    const nthRoomMatch = replaceSpokenNumbersInText(norm).match(/\b(?:dat|chon|mo)\s+phong\s+(?:so|thu)\s+(\d{1,2})\b/);
    if (nthRoomMatch) {
      const idx = Math.max(1, Number(nthRoomMatch[1])) - 1;
      const searchBookLinks = Array.from(document.querySelectorAll('main a[href^="/booking/rooms/"]:not([href*="/detail"])'));
      if (searchBookLinks[idx]) {
        flashElement(searchBookLinks[idx]);
        navigateWithVoice(searchBookLinks[idx].getAttribute("href"), `Đang mở biểu mẫu đặt phòng lựa chọn số ${idx + 1} cho bạn.`);
        return;
      }
    }

    if (/^(dat ngay|dat ngay phong nay|dat phong nay|chot phong nay|chon phong nay|chon dat phong nay|dat phong de xuat|chot phong|tien hanh dat phong|dat luon|ok dat phong nay)$/.test(norm)) {
      if (pageKind === "room-detail") {
        const quickForm = document.getElementById("roomQuickBookForm");
        const submitBtn = quickForm?.querySelector('button[type="submit"]:not(:disabled)');
        if (submitBtn && quickForm) {
          flashElement(submitBtn);
          navigating = true;
          sessionStorage.setItem(ACTIVE_KEY, "1");
          speak("Tuyệt vời! Mình chuyển sang bước điền thông tin người nhận phòng và sẽ hướng dẫn bạn từng ô nhé.", {
            autoListen: false,
            onDone: () => submitBtn.click()
          });
          return;
        }
      }

      const aiBookHref = window.bentoAiConcierge?.getPrimaryBookHref?.();
      if (aiBookHref) {
        navigateWithVoice(aiBookHref, "Tuyệt vời! Mình đang mở biểu mẫu đặt phòng với ngày ở và dịch vụ bạn đã chọn.");
        return;
      }

      const firstPageRoomLink = document.querySelector('main a[href^="/booking/rooms/"]:not([href*="/detail"])');
      if (firstPageRoomLink) {
        flashElement(firstPageRoomLink);
        navigateWithVoice(firstPageRoomLink.getAttribute("href"), "Đang mở biểu mẫu đặt phòng đầu tiên trên danh sách cho bạn.");
        return;
      }

      if (window.bentoAiConcierge?.ask) {
        const featuredPayload = await window.bentoAiConcierge.ask("Tìm phòng nghỉ biển Đà Nẵng cho 2 người");
        renderHints();
        const summary = buildIntelligentAiSpeech(featuredPayload, raw, "toi muon dat phong", null);
        speak(summary.spoken, { displayText: summary.display });
        return;
      }
    }

    // 15. Mid-Form Policy Q&A, Room Switch Pass-Through, & Guard on booking-form / multi-form
    if (pageKind === "booking-form" || pageKind === "multi-form") {
      const missing = getActiveFormMissingFields();
      const nextPromptTail = missing.length > 0
        ? ` Hiện biểu mẫu còn cần ${missing[0].shortLabel}, bạn đọc tiếp để mình điền luôn nhé!`
        : " Các ô bắt buộc đã đủ, bạn nói Tiếp tục để sang bước kiểm tra đơn nhé!";

      if (/\b(nhan phong may gio|check\s*in may gio|gio nhan phong|tra phong may gio|check\s*out may gio|gio tra phong|nhan phong som|tra phong muon|den khuya|11 gio dem|12 gio dem)\b/.test(norm)) {
        speak(`Giờ nhận phòng tiêu chuẩn từ 14 giờ chiều, trả phòng trước 12 giờ trưa, và lễ tân trực 24 trên 7 nên bạn đến khuya vẫn được giữ phòng đảm bảo sau khi đặt cọc.${nextPromptTail}`);
        return;
      }
      if (/\b(thu cung|cho meo|mang cho|mang meo|mang pet)\b/.test(norm)) {
        speak(`Đa số phòng khách sạn tiêu chuẩn hạn chế thú cưng để đảm bảo vệ sinh chung; nếu đi cùng chó mèo bạn nên chọn Homestay hoặc Villa riêng và nhắn CSKH xác nhận trước nhé.${nextPromptTail}`);
        return;
      }
      if (/\b(hut thuoc|thuoc la|vape)\b/.test(norm)) {
        speak(`Không gian kín trong phòng ngủ áp dụng quy định không hút thuốc; quý khách có thể sử dụng khu vực ngoài trời hoặc ban công thoáng theo hướng dẫn lễ tân.${nextPromptTail}`);
        return;
      }
      if (/\b(hoa don do|vat\b|xuat hoa don|hoa don cong ty|ma so thue)\b/.test(norm)) {
        speak(`Hệ thống cấp ngay phiếu xác nhận điện tử sau khi đặt cọc và hỗ trợ xuất hóa đơn VAT công ty tại quầy lễ tân khi bạn cung cấp mã số thuế lúc trả phòng.${nextPromptTail}`);
        return;
      }
      if (/\b(dat ho|dat gium|dat dum|dien ten ai|nguoi dat khac nguoi o)\b/.test(norm)) {
        speak(`Nếu đặt hộ người thân, bạn hãy điền Họ tên, Số điện thoại và Căn cước của người trực tiếp đến nhận phòng, còn ô Email có thể điền của bạn để nhận phiếu xác nhận.${nextPromptTail}`);
        return;
      }
      if (/\b(phu thu tre em|ngu chung|ke them giuong|noi em be)\b/.test(norm)) {
        speak(`Trẻ nhỏ ngủ chung giường với bố mẹ được hỗ trợ theo sức chứa phòng; nếu cần rộng rãi hơn bạn có thể chọn thêm dịch vụ Giường phụ ngay bên dưới biểu mẫu.${nextPromptTail}`);
        return;
      }
      if (/\b(chinh sach huy|huy phong|hoan coc|hoan tien|mat coc|dat coc bao nhieu|coc may phan tram|coc bao nhieu|thanh toan nhu the nao|thanh toan sao|het 10 phut|chuyen khoan nham)\b/.test(norm)) {
        speak(`Đơn đặt phòng giữ chỗ độc quyền 10 phút bằng đặt cọc 50 phần trăm qua mã VietQR tự động, 50 phần trăm còn lại thanh toán khi trả phòng. Nếu thay đổi kế hoạch trước ngày nhận phòng hoặc cần đối soát chuyển khoản, hệ thống hỗ trợ trực tuyến minh bạch trong mục Đơn đã đặt.${nextPromptTail}`);
        return;
      }
      if (tryAnswerGranularFieldQuestion(raw, norm, pageKind, nextPromptTail)) {
        return;
      }

      const wantsSwitchRoomOrSearch = /\b(doi sang phong|tim phong khac|chon phong khac|doi dia diem|tim phong o|chuyen sang o|tim resort|tim villa|tim homestay|tim khach san|phong re hon|phong rong hon|phong cao cap hon)\b/.test(norm);
      if (!wantsSwitchRoomOrSearch && missing.length > 0) {
        expectedSlot = missing[0].key;
        flashElement(missing[0].el);
        speak(
          `Mình chưa nghe rõ thông tin vừa rồi. Hiện biểu mẫu đang cần ${missing[0].label}, bạn đọc lại chậm rãi từng cụm hoặc nói Điền thông tin mẫu giúp mình nhé!`
        );
        return;
      }
    }

    // 16. Conversational AI Search / Refinement / Price Comparison / Destination Switch
    if (window.bentoAiConcierge?.ask) {
      if (isMinimized) setMinimized(false);
      const prevRoom = inspectCurrentRoomContext() || readPrevRoomSnapshot();
      const isBroadBookingIntent = /^(toi |minh |em |anh |chi )?(muon |can |cho )?(dat phong|tim phong|book phong|dat cho|tim khach san|goi y phong|chon phong|tu van dat phong|tu van|chua biet o dau|chua biet di dau)( thoi| giup toi| giup minh| nhe| nha| di| voi)?$/.test(norm);

      // If user says bare "thấp hơn" / "rẻ hơn" / "cao cấp hơn" on a room detail or search page before any chat history exists, seed context from the visible room/URL!
      let queryToSend = raw;
      const hasChatHistory = Boolean(window.bentoAiConcierge.getLatestRecommendedPayload?.() || window.bentoAiConcierge.getLatestPayload?.());
      const isBarePriceCompare = /^(tim\s+(?:phong\s+)?)?(?:gia\s+)?(thap hon|re hon|mem hon|tiet kiem hon|cao cap hon|xin hon)(\s+(?:nua|nhe|nha|di))?$/.test(norm);
      if (!hasChatHistory && isBarePriceCompare && prevRoom?.gia) {
        const urlParams = new URLSearchParams(window.location.search);
        const citySeed = urlParams.get("hotel_city") || prevRoom.tinhThanh || "";
        const wantHigher = /cao cap|xin/.test(norm);
        queryToSend = wantHigher
          ? `Tìm phòng${citySeed ? ` ở ${citySeed}` : ""} cao cấp hơn trên ${prevRoom.gia} đồng`
          : `Tìm phòng${citySeed ? ` ở ${citySeed}` : ""} giá rẻ hơn dưới ${Math.max(1000, prevRoom.gia - 1000)} đồng`;
      }

      let payload = await window.bentoAiConcierge.ask(queryToSend);
      if (myTurn !== commandTurnSeq || !isActive || navigating) return;

      if (isBroadBookingIntent && !payload?.recommendations?.top_pick) {
        const featuredPayload = await window.bentoAiConcierge.ask("Tìm phòng nghỉ biển Đà Nẵng cho 2 người");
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
            `Mình gợi ý mở đầu ${roomName} tại ${hotel} (Đà Nẵng), giá ${spokenPrice} một đêm. Bạn muốn đi khu vực nào và mấy người để mình lọc chuẩn nhất?`,
            {
              displayText: `Gợi ý mở đầu: ${roomName} · ${hotel} (${Number(top.gia || 0).toLocaleString("vi-VN")} đ/đêm). Hãy nói Điểm đến, Số người, Ngày ở hoặc “Giới thiệu chi tiết phòng”.`
            }
          );
          return;
        }
      }

      renderHints();
      // Express One-Shot Booking: if user explicitly said "đặt luôn phòng ... ở ..." / "mở form đặt luôn ...", jump straight to booking form!
      const isExpressBookWithCriteria = /\b(dat luon|mo form dat|tien hanh dat luon|chot luon)\b/.test(norm) && payload?.recommendations?.top_pick;
      if (isExpressBookWithCriteria) {
        const directHref = window.bentoAiConcierge.getPrimaryBookHref?.();
        if (directHref) {
          const top = payload.recommendations.top_pick;
          const hotel = String(top.khachSanDisplay || top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "");
          navigateWithVoice(
            directHref,
            `Đã tìm được ${top.loaiPhong || "phòng"} ${top.soPhong || ""} tại ${hotel} giá ${formatSpokenVnd(top.gia)} một đêm và chuyển thẳng sang biểu mẫu đặt phòng cho bạn!`
          );
          return;
        }
      }

      const summary = buildIntelligentAiSpeech(payload, raw, norm, prevRoom);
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
          spoken: `Bạn ơi, hiện biểu mẫu còn thiếu ${missing[0].shortLabel}. Bạn có thể đọc lên để mình điền giúp, tự gõ vào màn hình, hoặc nói Điền thông tin mẫu nhé.`,
          display: `Đang chờ bổ sung ${missing[0].shortLabel} · Bạn có thể đọc giọng nói hoặc tự gõ bàn phím.`
        };
      }
      return {
        spoken: "Thông tin trên biểu mẫu đã đầy đủ rồi. Bạn muốn hỏi thêm dịch vụ đi kèm, hay nói Tiếp tục để sang bước kiểm tra tổng tiền nhé?",
        display: "Biểu mẫu đã đủ thông tin · Nói “Có dịch vụ gì?” hoặc “Tiếp tục xem tổng tiền”."
      };
    }
    if (kind === "review") {
      return {
        spoken: "Bạn đã kiểm tra xong bảng tổng tiền chưa? Nếu thông tin đã đúng, bạn nói Lấy mã QR để giữ phòng, hoặc nói Sửa thông tin nếu muốn thay đổi nhé.",
        display: "Đang chờ xác nhận đơn · Nói “Lấy mã QR” hoặc “Đổi số điện thoại / Sửa thông tin”."
      };
    }
    if (kind === "payment") {
      const isPaid = document.getElementById("paySuccess")?.classList.contains("is-show");
      if (isPaid) {
        return {
          spoken: "Đơn đặt phòng của bạn đã hoàn tất đặt cọc! Bạn có muốn mình mở phiếu xác nhận hóa đơn cho bạn lưu lại không?",
          display: "Đã đặt phòng thành công · Nói “Xem hóa đơn” để mở phiếu xác nhận."
        };
      }
      return {
        spoken: "Mã VietQR vẫn đang giữ phòng cho bạn. Bạn có cần mình đọc lại số tiền chuyển khoản, hay muốn đổi số điện thoại người nhận không?",
        display: "Đang giữ phòng chờ quét QR · Nói “Đọc thông tin chuyển khoản” hoặc “Đổi số điện thoại”."
      };
    }
    if (kind === "room-detail") {
      return {
        spoken: "Bạn có muốn nghe mình giới thiệu chi tiết tiện nghi phòng này, tìm phòng giá thấp hơn, hay chọn đặt phòng này luôn không?",
        display: "Nói “Giới thiệu chi tiết phòng”, “Tìm phòng giá thấp hơn” hoặc “Chọn đặt phòng này”."
      };
    }
    const latest = window.bentoAiConcierge?.getLatestRecommendedPayload?.() || window.bentoAiConcierge?.getLatestPayload?.();
    if (latest?.recommendations?.top_pick) {
      return {
        spoken: "Bạn thấy phương án phòng mình vừa gợi ý thế nào? Bạn có thể nói Giới thiệu chi tiết phòng, Hỏi lý do đề xuất, Tìm giá thấp hơn, hoặc nói Đặt ngay nhé.",
        display: "Nói “Giới thiệu chi tiết”, “Vì sao đề xuất?”, “Giá thấp hơn” hoặc “Đặt ngay”."
      };
    }
    return {
      spoken: "Bạn đang phân vân chưa biết chọn phòng ở đâu phải không? Bạn chỉ cần nói thích đi biển Đà Nẵng, Vũng Tàu hay đi nghỉ mát Đà Lạt và đi mấy người, mình sẽ chọn sẵn phòng tốt nhất cho bạn nhé!",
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
    const isStopOnly =
      /^(dung|dung lai|dung doc|dung noi|ngung|ngung lai|ngung doc|ngung noi|im|im di|thoi|thoi dung|tat mic|tat micro|tam dung|tat giong noi|tat tro ly|stop)$/.test(
        normFull
      );
    if (isStopOnly) return 900;
    // While Chrome is still actively streaming interim results, NEVER cut off the speaker early!
    if (!allFinal) return 4200;

    const hasDanglingConnector =
      /\b(o|tai|(?:muon|dinh|can|tinh|sap)\s+di|den|tu|ngay|mung|thang|nam|cho|len|xuong|thanh|sang|la|vi la|y|y la|y minh|y toi|con|duoi|tren|tam|khoang|gia|them|xoa|bo|kem|voi|va|hoac|nhung|ma|a|a nham|a quen|o nham|sua lai|chinh lai|doi|doi sang|doi thanh|chon|lay|dat|phong|ma|so|phuong an|lua chon|cai|thu|villa|suite|ship|suyt|deluxe|resort|khach san|sdt|dien thoai|can cuoc|cccd|email|mail|ten|ho ten|loai|view|huong|bvt|bdn|bhcm|bhn|bkh|bkg|bld)\s*$/.test(
        normFull
      ) ||
      /\b(?:bvt|bdn|bhcm|bhn|bkh|bkg|bld|[rvph])[-.\s]*\d{0,3}$/i.test(normFull) ||
      /\d{1,2}\s*$/.test(normFull);
    const isDictatingContactOrMultiDigits =
      /\d{3,}/.test(fullText) ||
      /\b(so dien thoai|dien thoai|sdt|can cuoc|cccd|cmnd|email|mail|a cong)\b/.test(normFull) ||
      expectedSlot === "sdt" ||
      expectedSlot === "cccd" ||
      expectedSlot === "email";
    if (hasDanglingConnector || isDictatingContactOrMultiDigits) return 3800;
    return 2650;
  }

  function finalizeAccumulatedUtterance() {
    utteranceSettleTimer = 0;
    if (!isActive || navigating) {
      clearPendingSpeechBuffer();
      return;
    }
    const elapsedSinceLastSpeech = Date.now() - lastSpeechEventAt;
    if (lastSpeechEventAt > 0 && elapsedSinceLastSpeech < activeRequiredSilenceMs - 100) {
      const remaining = Math.max(300, activeRequiredSilenceMs - elapsedSinceLastSpeech);
      utteranceSettleTimer = window.setTimeout(finalizeAccumulatedUtterance, remaining);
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
    if (
      /^(dung|dung lai|dung doc|dung noi|ngung|ngung lai|ngung doc|ngung noi|im|im di|thoi|thoi dung|tat mic|tat micro|tam dung|nghi|nghi di|khoan|stop)(\s+(di|nhe|nha|luon))?$/.test(
        normClean
      )
    ) {
      cancelAllSpeech();
      stopAudioMeter();
      setState("paused", "ĐÃ DỪNG MICRO · BẤM QUẢ CẦU ĐỂ NÓI TIẾP");
      showTranscript(
        "Đã dừng micro theo yêu cầu của bạn.",
        "Micro đang tắt hoàn toàn. Khi nào cần nói tiếp, bạn bấm quả cầu Trợ lý hoặc nhấn phím Space nhé."
      );
      return;
    }
    handleVoiceCommand(clean);
  }

  function startListening(listenOpts = {}) {
    if (!isActive || navigating) return;
    const preservePending = Boolean(listenOpts.preservePending);
    const waitRetry = Number(listenOpts.waitRetry || 0);
    // Never open SpeechRecognition while TTS is actively presenting
    if (state === "speaking") {
      return;
    }
    if (window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
      if (waitRetry < 6) {
        try { window.speechSynthesis.cancel(); } catch {}
        restartTimer = window.setTimeout(() => startListening({ ...listenOpts, waitRetry: waitRetry + 1 }), 180);
        return;
      }
      try { window.speechSynthesis.cancel(); } catch {}
    }
    if (!SpeechRecognition) {
      setState("paused", "TRÌNH DUYỆT CHƯA HỖ TRỢ NHẬN GIỌNG NÓI");
      showTranscript("Trình duyệt hiện tại chưa hỗ trợ Web Speech API. Bạn vui lòng mở bằng Google Chrome hoặc Microsoft Edge nhé.");
      return;
    }

    window.bentoAiConcierge?.stopDrawerMic?.();
    stopRecognition({ preservePending });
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
      if (state === "speaking") {
        try { rec.abort(); } catch {}
        return;
      }
      setState("listening", "TRỢ LÝ ĐẶT PHÒNG · MỜI BẠN NÓI");
      // Recycle recognition ONLY when completely idle (never cut off an active or paused speaker!)
      maxListenTimer = window.setTimeout(() => {
        if (recognition === rec && !gotAnySpeechInThisSession && pendingSpeechChunks.length === 0 && !currentLiveChunk) {
          if (state !== "speaking") idleNoSpeechCount += 1;
          try { rec.stop(); } catch {}
        }
      }, 15000);
    };

    rec.onspeechstart = () => {
      if (recognition !== rec || state === "speaking") return;
      // User just started vocalizing again during a thinking pause -> extend settle timer so we never cut them off!
      if (pendingSpeechChunks.length > 0 || currentLiveChunk) {
        lastSpeechEventAt = Date.now();
        activeRequiredSilenceMs = Math.max(activeRequiredSilenceMs, 2200);
        window.clearTimeout(utteranceSettleTimer);
        utteranceSettleTimer = window.setTimeout(finalizeAccumulatedUtterance, activeRequiredSilenceMs);
      }
    };

    rec.onresult = (event) => {
      if (recognition !== rec) return;
      const results = Array.from(event.results || []);
      const chunkText = results.map((r) => r[0]?.transcript || "").join(" ").replace(/\s+/g, " ").trim();
      if (!chunkText) return;
      const normChunk = normalizeVi(chunkText);
      const currentlySpeaking = state === "speaking";

      if (currentlySpeaking) {
        // Require verified spoken Vietnamese words (never interrupt on ambient noise, coughs, or echo!)
        if (!isGenuineHumanSpeechBargeIn(chunkText, normChunk, results)) {
          return;
        }
        triggerHandsFreeBargeIn(chunkText);
      } else if (isLikelySpeakerEcho(normChunk, false)) {
        currentLiveChunk = "";
        return;
      }

      // Never allow idle recycle timer to interrupt once user has begun speaking
      window.clearTimeout(maxListenTimer);
      maxListenTimer = 0;

      currentLiveChunk = chunkText;
      gotAnySpeechInThisSession = true;
      lastSpeechEventAt = Date.now();
      idleNoSpeechCount = 0;
      idleCheckInDoneForTurn = false;

      const combinedDisplay = getFullAccumulatedSpeech();
      const normCombined = normalizeVi(combinedDisplay);
      const allFinal = results.every((r) => r.isFinal);
      showTranscript(
        `“${combinedDisplay}”`,
        "Bạn cứ nói tiếp thoải mái — khi bạn ngừng nói một nhịp mình mới phản hồi."
      );

      activeRequiredSilenceMs = computeNaturalPauseDelayMs(combinedDisplay, normCombined, allFinal);
      window.clearTimeout(utteranceSettleTimer);
      utteranceSettleTimer = window.setTimeout(finalizeAccumulatedUtterance, activeRequiredSilenceMs);
    };

    rec.onerror = (event) => {
      if (recognition !== rec) return;
      if (event.error === "no-speech") {
        if (pendingSpeechChunks.length === 0 && !currentLiveChunk) {
          idleNoSpeechCount += 1;
        }
        return;
      }
      if (event.error === "aborted") return;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        clearPendingSpeechBuffer();
        stopAudioMeter();
        setState("paused", "CHẠM QUẢ CẦU ĐỂ CẤP QUYỀN MICRO");
        if (subEl) {
          subEl.textContent = "Hãy cho phép quyền Micro trên trình duyệt Chrome rồi bấm quả cầu Trợ lý đặt phòng để nói tiếp.";
          subEl.hidden = false;
        }
        return;
      }
      if (pendingSpeechChunks.length > 0 || currentLiveChunk) {
        return;
      }
      stopAudioMeter();
      setState("paused", "BẤM QUẢ CẦU ĐỂ TIẾP TỤC NÓI");
    };

    rec.onend = () => {
      window.clearTimeout(maxListenTimer);
      if (recognition !== rec) return;
      recognition = null;

      if (currentLiveChunk.trim()) {
        pendingSpeechChunks.push(currentLiveChunk.trim());
        currentLiveChunk = "";
      }

      // If user already spoke and we are still inside the post-speech pause window,
      // DO NOT cut them off immediately! Keep listening seamlessly until the full silence pause elapses.
      if (pendingSpeechChunks.length > 0 && isActive && !navigating) {
        const elapsed = Date.now() - lastSpeechEventAt;
        const remaining = activeRequiredSilenceMs - elapsed;
        if (remaining > 180) {
          window.clearTimeout(utteranceSettleTimer);
          utteranceSettleTimer = window.setTimeout(finalizeAccumulatedUtterance, remaining);
          restartTimer = window.setTimeout(() => {
            if (isActive && !navigating && pendingSpeechChunks.length > 0) {
              startListening({ preservePending: true });
            }
          }, 80);
          return;
        }
        finalizeAccumulatedUtterance();
        return;
      }

      if (state === "speaking") {
        return;
      }

      if (isActive && state === "listening" && !navigating) {
        const recentlyTyped = Date.now() - lastTypingAt < 8000;
        const holdingPatience = Date.now() < extraHoldPatienceUntil;
        if (recentlyTyped || holdingPatience) {
          idleNoSpeechCount = 0;
          restartTimer = window.setTimeout(() => {
            if (isActive && state === "listening" && !navigating) startListening();
          }, 500);
          return;
        }

        // Proactive idle check-in once after ~30s of genuine silence ("chủ động hỏi khách khi treo máy"), echo-protected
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

        if (idleNoSpeechCount >= 6) {
          stopAudioMeter();
          setState("paused", "ĐANG CHỜ BẠN · CHẠM QUẢ CẦU ĐỂ NÓI TIẾP");
          showTranscript(
            "Micro đang nghỉ chờ lệnh tiếp theo của bạn.",
            "Chạm quả cầu Trợ lý đặt phòng hoặc nhấn phím Space khi muốn nói tiếp."
          );
          return;
        }

        restartTimer = window.setTimeout(() => {
          if (isActive && state === "listening" && !navigating) startListening();
        }, 320);
      }
    };

    try {
      rec.start();
    } catch {
      stopAudioMeter();
      setState("paused", "BẤM QUẢ CẦU ĐỂ TIẾP TỤC NÓI");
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
            spoken: "Đã mở mục Dịch vụ bổ sung cho bạn! Bạn muốn thêm dịch vụ nào và mấy suất, hoặc nói Có dịch vụ gì để mình đọc danh sách lên nhé?",
            display: "Cập nhật dịch vụ bổ sung · Nói “Có dịch vụ gì?” hoặc đọc tên dịch vụ kèm số suất."
          };
        }
        const targetEl = form.querySelector(`[name="${editTarget}"]`);
        const fieldNamesMap = {
          sdt: "Số điện thoại",
          ten_khach: "Họ và tên người nhận phòng",
          cccd: "Số căn cước công dân",
          email: "Địa chỉ Email",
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
            spoken: `Đã mở lại bước thông tin tại ô ${friendly}${curVal ? ` (hiện đang là ${curVal})` : ""}. Bạn hãy đọc ${friendly} mới hoặc tự gõ vào ô đang sáng, sau đó nói Tiếp tục để lấy lại mã QR nhé!`,
            display: `Chỉnh sửa ${friendly} · Đọc giá trị mới hoặc tự nhập rồi nói “Tiếp tục”.`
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
          spoken: "Chào mừng bạn đến Bước 3: Điền thông tin nhận phòng. Hiện Họ tên, Số điện thoại, Căn cước, Email và ngày ở của bạn đã được điền sẵn đầy đủ! Bạn có thể nói Có dịch vụ gì để chọn thêm dịch vụ, đổi ngày lưu trú, hoặc nói Tiếp tục để nhấn nút Xem tổng tiền nhé.",
          display: "Bước 3: Đã điền sẵn đủ thông tin · Nói “Có dịch vụ gì?” hoặc “Tiếp tục xem tổng tiền”."
        };
      }

      expectedSlot = missing[0].key;
      window.setTimeout(() => {
        flashElement(missing[0].el);
        missing[0].el.focus?.();
      }, 220);
      return {
        spoken: `Đây là Bước 3: Điền thông tin người nhận phòng (gồm Họ tên, Số điện thoại, Căn cước, Email, ngày ở và dịch vụ thêm). Bạn có thể đọc từng mục hoặc tự gõ trực tiếp. Trước tiên, ${missing[0].prompt}`,
        display: `Bước 3 · Cần điền: ${missing.map((m) => m.shortLabel).join(", ")} (hoặc nói “Điền thông tin mẫu”).`
      };
    }

    if (kind === "review") {
      expectedSlot = null;
      const total = document.querySelector(".review-line--total strong")?.textContent?.trim() || "";
      const dep = document.querySelector(".review-line--deposit strong")?.textContent?.trim() || "";
      return {
        spoken: `Đây là Bước 4: Kiểm tra lại đơn trước khi thanh toán. Tổng hóa đơn của bạn là ${total}, số tiền cần đặt cọc 50 phần trăm là ${dep}. Nếu thông tin đã đúng, bạn nhấn nút màu xanh hoặc nói Lấy mã QR; nếu cần sửa số điện thoại hay thêm dịch vụ thì cứ nói với mình nhé!`,
        display: `Bước 4 · Kiểm tra đơn: Tổng ${total} · Cọc 50%: ${dep}. Nói “Lấy mã QR” hoặc “Đổi số điện thoại”.`
      };
    }

    if (kind === "payment") {
      expectedSlot = null;
      const dep = document.querySelector(".pay-line--deposit strong")?.textContent?.trim() || "";
      return {
        spoken: `Đây là Bước 5: Quét mã VietQR đặt cọc giữ phòng trong 10 phút với số tiền ${dep}. Bạn mở ứng dụng ngân hàng quét mã bên phải màn hình nhé. Nếu phát hiện sai số điện thoại, ngày ở hay muốn hủy đơn, bạn cứ nói Đổi số điện thoại hoặc Hủy đặt phòng mình sẽ xử lý ngay!`,
        display: `Bước 5: Quét mã VietQR đặt cọc ${dep} · Nói “Đổi số điện thoại” nếu cần sửa lại thông tin.`
      };
    }

    if (kind === "invoice") {
      expectedSlot = null;
      const code = document.querySelector(".invoice-code-box strong")?.textContent?.trim() || "đơn đặt phòng";
      return {
        spoken: `Đơn đặt phòng mã ${code} của bạn đã hoàn tất và gửi xác nhận qua Email! Bạn có thể bấm In hoặc Lưu phiếu PDF, hoặc nói Về trang chủ nhé.`,
        display: `Hoàn tất đơn ${code} · Đã gửi xác nhận qua Email.`
      };
    }

    if (kind === "room-detail") {
      expectedSlot = null;
      const ctx = inspectCurrentRoomContext();
      return {
        spoken: `Bạn đang ở Bước 2: Xem chi tiết ${ctx?.title || "phòng"}. Bạn có thể nói Giới thiệu chi tiết phòng để mình thuyết minh đầy đủ, nói Chọn đặt phòng này để sang bước điền thông tin, hoặc nói Tìm phòng giá thấp hơn nhé!`,
        display: `Bước 2: Chi tiết phòng · Nói “Giới thiệu chi tiết phòng” hoặc “Chọn đặt phòng này”.`
      };
    }

    if (kind === "search") {
      expectedSlot = null;
      return {
        spoken: "Bạn đang ở trang Danh sách tìm kiếm phòng. Bạn có thể nói điểm đến, ngày nhận trả (ví dụ từ ngày 11 đến 15), sắp xếp giá thấp đến cao, hoặc nói Đặt phòng số 1 nhé!",
        display: "Trang tìm phòng · Nói điểm đến, ngày ở, tầm giá hoặc “Đặt phòng số 1”."
      };
    }

    if (kind === "customer-booking-edit") {
      expectedSlot = null;
      return {
        spoken: "Bạn đang ở trang Chỉnh sửa đơn đặt phòng. Bạn có thể nói ngày nhận trả mới (ví dụ thêm 1 đêm hoặc từ ngày 20 đến 23), đổi số người, rồi nói Lưu cập nhật nhé!",
        display: "Đổi lịch & sửa đơn · Nói ngày ở mới hoặc “Lưu cập nhật”."
      };
    }
    if (kind === "customer-services") {
      expectedSlot = null;
      return {
        spoken: "Bạn đang ở trang Đặt thêm dịch vụ cho phòng. Bạn có thể nói Có dịch vụ gì, hoặc nói Chọn 2 suất ăn sáng rồi nói Xác nhận đặt dịch vụ nhé!",
        display: "Đặt thêm dịch vụ · Nói “Có dịch vụ gì?” hoặc tên dịch vụ kèm số suất."
      };
    }
    if (kind === "customer-bookings" || kind === "customer-booking-detail") {
      expectedSlot = null;
      return {
        spoken: "Bạn đang ở mục Quản lý đơn đặt phòng của tôi. Bạn có thể nói Đọc danh sách đơn, Mở chi tiết đơn số 1, Đổi ngày đơn số 1, hoặc Đặt thêm dịch vụ nhé!",
        display: "Đơn đặt phòng của tôi · Nói “Đọc danh sách đơn” hoặc “Đổi ngày đơn số 1”."
      };
    }
    if (kind === "promotions") {
      expectedSlot = null;
      return {
        spoken: "Bạn đang ở trang Chương trình khuyến mãi. Bạn có thể nói Đọc các ưu đãi đang mở, Lọc giảm theo phần trăm, hoặc Áp dụng ưu đãi số 1 nhé!",
        display: "Trang Khuyến mãi · Nói “Đọc các ưu đãi đang mở” hoặc “Áp dụng ưu đãi số 1”."
      };
    }
    if (kind === "tour-detail" || kind === "tours-list") {
      expectedSlot = null;
      return {
        spoken: kind === "tour-detail"
          ? "Bạn đang xem chi tiết gói Tour trải nghiệm. Bạn có thể nói Giới thiệu tour này, đọc Họ tên và Số điện thoại để đăng ký, hoặc nói Điền thông tin mẫu nhé!"
          : "Bạn đang ở trang Danh sách Tour trải nghiệm. Bạn có thể nói Đọc danh sách tour hoặc Mở tour số 1 nhé!",
        display: "Tour & Trải nghiệm · Nói “Giới thiệu tour này” hoặc điền thông tin đăng ký bằng giọng nói."
      };
    }
    if (kind === "feedback-form") {
      expectedSlot = null;
      return {
        spoken: "Bạn đang ở trang Gửi đánh giá và Câu hỏi hỗ trợ. Bạn có thể nói số sao kèm nhận xét (ví dụ 5 sao phòng sạch đẹp nhân viên nhiệt tình) rồi nói Gửi đánh giá ngay nhé!",
        display: "Đánh giá & Tư vấn CSKH · Nói số sao + nhận xét rồi nói “Gửi đánh giá ngay”."
      };
    }

    expectedSlot = null;
    return {
      spoken: "Chào bạn, mình là Trợ lý đặt phòng. Bạn muốn tìm phòng ở đâu và đi mấy người?",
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
    idleNoSpeechCount = 0;
    idleCheckInDoneForTurn = false;
    lastManualActivityAt = Date.now();
    sessionStorage.setItem(ACTIVE_KEY, "1");
    hud.hidden = false;
    renderHints();
    const greeting = buildStepGreeting();
    speak(greeting.spoken, {
      displayText: greeting.display,
      subText: isResumeFromNavigation
        ? "Trợ lý đặt phòng đang tiếp tục đồng hành bước đặt phòng của bạn · Có thể nói hoặc tự gõ bàn phím."
        : "Sau khi đọc xong mình sẽ tự mở micro chờ bạn trả lời · Nhấn phím Space nếu muốn nói ngay."
    });
  }

  function deactivateAssistant(silent = false) {
    if (autoResumeTimer) {
      window.clearTimeout(autoResumeTimer);
      autoResumeTimer = 0;
    }
    isActive = false;
    navigating = false;
    pendingConfirmation = null;
    expectedSlot = null;
    partialDigitsBuffer = "";
    sessionStorage.removeItem(ACTIVE_KEY);
    cancelAllSpeech();
    stopRecognition();
    stopAudioMeter();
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
            "Chúc mừng bạn! Hệ thống đã nhận đủ tiền đặt cọc qua SePay và hoàn tất đặt phòng thành công, đồng thời gửi phiếu xác nhận tới Email của bạn. Bạn có thể nói Xem hóa đơn để mở phiếu xác nhận ngay nhé!",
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
            "Thời gian giữ chỗ 10 phút của mã QR này vừa kết thúc. Bạn chỉ cần nói Lấy lại mã QR, mình sẽ mở lại đơn với đầy đủ thông tin để cấp mã mới cho bạn ngay nhé!",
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
    else activateAssistant(false);
  });

  hudOrb?.addEventListener("click", () => {
    if (!isActive) {
      activateAssistant(false);
      return;
    }
    if (state === "speaking") {
      interruptSpeakingAndListen();
    } else if (state === "listening") {
      const spokenSoFar = getFullAccumulatedSpeech();
      if (spokenSoFar.length >= 2) {
        lastSpeechEventAt = 0;
        activeRequiredSilenceMs = 0;
        finalizeAccumulatedUtterance();
        return;
      }
      cancelAllSpeech();
      stopRecognition();
      stopAudioMeter();
      setState("paused", "ĐÃ DỪNG MICRO · CHẠM QUẢ CẦU ĐỂ NÓI TIẾP");
      showTranscript(
        "Đã tắt micro tạm thời.",
        "Chạm lại quả cầu Trợ lý đặt phòng hoặc nhấn phím Space bất cứ khi nào bạn muốn nói tiếp."
      );
    } else {
      idleNoSpeechCount = 0;
      idleCheckInDoneForTurn = false;
      startListening();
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
    }
  });

  hintsEl?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-voice-hint]");
    if (!chip) return;
    const cmd = chip.getAttribute("data-voice-hint") || "";
    if (!cmd) return;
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
        cancelAllSpeech();
        stopRecognition();
        stopAudioMeter();
        setState("paused", "ĐÃ DỪNG MICRO · BẤM QUẢ CẦU ĐỂ NÓI TIẾP");
        showTranscript("Đã dừng đọc và tắt micro.", "Bấm quả cầu Trợ lý hoặc nhấn phím Space khi muốn nói tiếp.");
        return;
      }
    }
    const tag = (event.target?.tagName || "").toLowerCase();
    const isTypingField = tag === "input" || tag === "textarea" || tag === "select" || event.target?.isContentEditable;
    if (!isTypingField && event.code === "Space") {
      if (state === "speaking") {
        event.preventDefault();
        interruptSpeakingAndListen();
      } else if (state === "paused") {
        event.preventDefault();
        idleNoSpeechCount = 0;
        idleCheckInDoneForTurn = false;
        startListening();
      }
    }
  });

  window.addEventListener("pagehide", () => {
    cancelAllSpeech();
    stopRecognition();
    stopAudioMeter();
  });

  window.bentoVoiceAssistant = {
    isActive: () => isActive,
    getState: () => state,
    isSpeaking: () => state === "speaking",
    getVoiceRate: () => voiceRate,
    getLastSpoken: () => ({ ...lastSpokenPayload }),
    humanizeTts: (text) => humanizeForVietnameseTts(text),
    replayLast: () => replayLastSpeech(),
    isEchoOfAssistant: (rawText) => isLikelySpeakerEcho(normalizeVi(String(rawText || "")), state === "speaking" || Boolean(window.speechSynthesis?.speaking)),
    stopSpeakingForDrawerMic: () => {
      cancelAllSpeech();
      stopRecognition();
      stopAudioMeter();
      if (isActive) {
        setState("paused", "ĐANG DÙNG MICRO KHUNG CHAT");
        showTranscript("Đang nhường micro cho khung chat…", "Bấm lại quả cầu Trợ lý đặt phòng khi muốn dùng điều khiển giọng nói.");
      }
    },
    bargeInWithSpeech: (text) => {
      if (state === "speaking") {
        triggerHandsFreeBargeIn(text);
      }
      const normClean = normalizeVi(String(text || "").trim());
      if (/^(dung|dung doc|dung noi|im|thoi dung|ngung doc)$/.test(normClean)) {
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
