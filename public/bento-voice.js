(function initBentoVoiceAssistantController() {
  if (window.__bentoVoiceLoaded) return;
  window.__bentoVoiceLoaded = true;

  const ACTIVE_KEY = "bento_voice_active_v1";
  const MUTE_KEY = "bento_voice_muted_v1";
  const MIN_KEY = "bento_voice_minimized_v1";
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

  // ── Vietnamese Text, Number, Currency & TTS Pronunciation Helpers ───────────
  function normalizeVi(raw) {
    return String(raw || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/gi, "d")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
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

  function replaceSpokenNumbersInText(normStr) {
    let s = ` ${String(normStr || "")} `;
    s = s.replace(/\b(hai|ba)\s+muoi\s+(mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin)\b/g, (_, tens, ones) => {
      const t = tens === "hai" ? 20 : 30;
      const o = SPOKEN_SMALL_NUMBERS[ones] || 0;
      return String(t + o);
    });
    s = s.replace(/\b(hai|ba)\s+muoi\b/g, (_, tens) => (tens === "hai" ? "20" : "30"));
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
    const raw = String(segment || "");
    const tokens = normalizeVi(raw).replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
    let out = "";
    for (const token of tokens) {
      if (/^\d+$/.test(token)) {
        out += token;
      } else if (Object.prototype.hasOwnProperty.call(SPOKEN_DIGITS, token)) {
        out += SPOKEN_DIGITS[token];
      }
    }
    return out;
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

  // Normalizes abbreviations, dates, currencies, and symbols into smooth spoken Vietnamese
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
    let expanded = replaceSpokenNumbersInText(normText);
    expanded = expanded.replace(
      /\b(mot|hai|ba|bon|nam|lam|sau|bay|tam|chin)\b(?=\s*(?:ngay|dem|tuan)\b)/g,
      (m) => String(SPOKEN_SMALL_NUMBERS[m] || m)
    );
    expanded = expanded.replace(
      /(?<=\b(?:ngay|mung|tu|den|toi)\s)(mot|hai|ba|bon|nam|lam|sau|bay|tam|chin)\b/g,
      (m) => String(SPOKEN_SMALL_NUMBERS[m] || m)
    );

    const resolveMonthDay = (day, explicitMonth, explicitYear) => {
      if (explicitMonth) {
        const y = explicitYear || today.getFullYear();
        let d = buildValidDate(y, explicitMonth, day);
        if (d && !explicitYear && d < today) d = buildValidDate(y + 1, explicitMonth, day);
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
      return { checkin: isoMatches[0], checkout: isoMatches[1] };
    }

    const sharedMonth = expanded.match(/\b(?:tu\s+)?(?:ngay\s+|mung\s+)?(\d{1,2})\s*(?:den|toi|-|~)\s*(?:ngay\s+|mung\s+)?(\d{1,2})\s*(?:thang|\/)\s*(\d{1,2})(?:\s*(?:nam|\/|-)\s*(\d{4}))?\b/);
    if (sharedMonth) {
      const ci = resolveMonthDay(Number(sharedMonth[1]), Number(sharedMonth[3]), Number(sharedMonth[4] || 0));
      if (ci) {
        let co = buildValidDate(ci.getFullYear(), Number(sharedMonth[3]), Number(sharedMonth[2]));
        if (!co || co <= ci) co = buildValidDate(ci.getFullYear() + 1, Number(sharedMonth[3]), Number(sharedMonth[2]));
        if (co && co > ci) return { checkin: toIsoDate(ci), checkout: toIsoDate(co) };
      }
    }

    const slashDates = [...expanded.matchAll(/(?<![\d\/])(?:ngay\s+|mung\s+)?(\d{1,2})\s*(?:thang|\/)\s*(\d{1,2})(?:\s*(?:nam|\/|-)\s*(\d{4}))?(?![\d\/])/g)];
    if (slashDates.length >= 2) {
      const d1 = slashDates[0];
      const d2 = slashDates[1];
      const ci = resolveMonthDay(Number(d1[1]), Number(d1[2]), Number(d1[3] || d2[3] || 0));
      if (ci) {
        let co = buildValidDate(Number(d2[3] || ci.getFullYear()), Number(d2[2]), Number(d2[1]));
        if (!co || co <= ci) co = buildValidDate(ci.getFullYear() + 1, Number(d2[2]), Number(d2[1]));
        if (co && co > ci) return { checkin: toIsoDate(ci), checkout: toIsoDate(co) };
      }
    }

    const durThenStart = expanded.match(/\b(\d{1,2})\s*(?:ngay|dem)\s*(?:bat\s*dau\s*)?(?:tu\s*|ke\s*tu\s*)?(?:ngay|mung)\s*(\d{1,2})(?:\s*(?:thang|\/)\s*(\d{1,2}))?(?:\s*(?:nam|\/)\s*(\d{4}))?\b/);
    if (durThenStart) {
      const span = Math.max(1, Math.min(30, Number(durThenStart[1])));
      const ci = resolveMonthDay(Number(durThenStart[2]), Number(durThenStart[3] || 0), Number(durThenStart[4] || 0));
      if (ci) return { checkin: toIsoDate(ci), checkout: toIsoDate(addDays(ci, span)) };
    }

    const startThenDur = expanded.match(/\b(?:bat\s*dau\s*)?(?:tu\s*)?(?:ngay|mung)\s*(\d{1,2})(?:\s*(?:thang|\/)\s*(\d{1,2}))?(?:\s*(?:nam|\/)\s*(\d{4}))?\s*(?:o|luu\s*tru|trong|keo\s*dai)?\s*(\d{1,2})\s*(?:ngay|dem)\b/);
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

    if (/\b(ngay mai)\b/.test(expanded)) {
      const nightsMatch = expanded.match(/\b(\d{1,2})\s*(?:dem|ngay)\b/);
      const nights = nightsMatch ? Math.max(1, Number(nightsMatch[1])) : 1;
      const ci = addDays(today, 1);
      return { checkin: toIsoDate(ci), checkout: toIsoDate(addDays(ci, nights)) };
    }
    if (/\b(cuoi tuan nay)\b/.test(expanded)) {
      const daysUntilSat = (6 - today.getDay() + 7) % 7 || 7;
      const ci = addDays(today, daysUntilSat);
      return { checkin: toIsoDate(ci), checkout: toIsoDate(addDays(ci, 2)) };
    }
    const changeNights = expanded.match(/\b(?:doi sang|doi thanh|chuyen sang|o|luu tru)\s+(\d{1,2})\s*(?:dem)\b/);
    if (changeNights && referenceCheckinIso) {
      const nights = Math.max(1, Math.min(30, Number(changeNights[1])));
      const ci = new Date(`${referenceCheckinIso}T00:00:00`);
      if (!Number.isNaN(ci.getTime())) {
        return { checkin: toIsoDate(ci), checkout: toIsoDate(addDays(ci, nights)) };
      }
    }
    const addMoreNights = expanded.match(/\b(?:them|tang them|lui ngay tra)\s+(\d{1,2})\s*(?:dem|ngay)\b/);
    if (addMoreNights && referenceCheckinIso) {
      const curOutEl = document.querySelector('[name="ngay_tra"]');
      const baseOut = curOutEl?.value ? new Date(`${curOutEl.value}T00:00:00`) : addDays(new Date(`${referenceCheckinIso}T00:00:00`), 1);
      if (!Number.isNaN(baseOut.getTime())) {
        return { checkin: referenceCheckinIso, checkout: toIsoDate(addDays(baseOut, Math.max(1, Number(addMoreNights[1])))) };
      }
    }

    return null;
  }

  // ── Page Detection & Active Room / Form Inspection ──────────────────────────
  function detectPageKind() {
    if (window.location.pathname.startsWith("/booking/invoice/")) return "invoice";
    if (document.getElementById("payPending") || document.getElementById("paySuccess")) return "payment";
    if (document.getElementById("reviewBookingForm")) return "review";
    if (document.getElementById("bookingForm")) return "booking-form";
    if (document.getElementById("multiBookingForm")) return "multi-form";
    if (document.getElementById("roomQuickBookForm")) return "room-detail";
    if (window.location.pathname.startsWith("/booking/search")) return "search";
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
    if (kind === "room-detail") {
      const heading = document.querySelector(".rd-head h1")?.textContent?.trim() || "";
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
      return {
        source: "page",
        id: roomIdMatch ? Number(roomIdMatch[1]) : 0,
        title: `${title}${chip ? ` tại ${chip}` : ""}`,
        priceLabel: priceTxt,
        gia: numericPrice,
        description: meta,
        highlights: [],
        facts: []
      };
    }
    const payload = window.bentoAiConcierge?.getLatestPayload?.();
    const top = payload?.recommendations?.top_pick;
    if (top) {
      const hotel = String(top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "Bento ");
      const city = String(top.tinhThanh || "");
      return {
        source: "ai",
        id: top.id,
        imageUrl: top.imageUrl || "/icons/app-icon-192.png",
        loaiPhong: top.loaiPhong || "Phòng nghỉ",
        soPhong: top.soPhong || "",
        khachSan: hotel,
        tinhThanh: city,
        title: `${top.loaiPhong || "Phòng"} ${top.soPhong || ""} · ${hotel}`.replace(/\s+/g, " ").trim(),
        priceLabel: `${Number(top.gia || 0).toLocaleString("vi-VN")} đ/đêm`,
        gia: Number(top.gia || 0),
        soKhachToiDa: top.soKhachToiDa || 2,
        loaiGiuong: top.loaiGiuong || "Giường tiêu chuẩn",
        viewPhong: top.viewPhong || "Thoáng mát",
        description: String(top.ghichu || "").trim(),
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
    const form = document.getElementById("bookingForm") || document.getElementById("multiBookingForm");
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

  // ── Mount Trợ lý Bento FAB & HUD ────────────────────────────────────────────
  const fabStack = document.querySelector(".floating-assist__fab-stack");
  if (!fabStack && !document.body) return;

  const fabBtn = document.createElement("button");
  fabBtn.type = "button";
  fabBtn.id = "bentoVoiceOrb";
  fabBtn.className = "bento-voice-fab";
  fabBtn.dataset.state = "idle";
  fabBtn.setAttribute("aria-label", "Bật Trợ lý Bento giọng nói (Alt + S)");
  fabBtn.title = "Điều khiển đặt phòng bằng giọng nói · Trợ lý Bento (Alt + S)";
  fabBtn.innerHTML = `
    <span class="bento-voice-fab__tag">Trợ lý Bento · Alt+S</span>
    <span class="bento-voice-fab__core" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none">
        <path d="M12 3.5a3.5 3.5 0 0 0-3.5 3.5v5a3.5 3.5 0 1 0 7 0V7A3.5 3.5 0 0 0 12 3.5Z" stroke="currentColor" stroke-width="2"/>
        <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5M9 20.5h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
      </svg>
    </span>
  `;

  if (fabStack) {
    const aiToggle = document.getElementById("floatingAiToggle");
    if (aiToggle) fabStack.insertBefore(fabBtn, aiToggle);
    else fabStack.appendChild(fabBtn);
  }

  const hud = document.createElement("section");
  hud.id = "bentoVoiceHud";
  hud.className = "bento-voice-hud";
  hud.dataset.state = "idle";
  hud.hidden = true;
  hud.setAttribute("role", "region");
  hud.setAttribute("aria-label", "Điều khiển giọng nói Trợ lý Bento");
  hud.innerHTML = `
    <div class="bento-voice-hud__main">
      <button type="button" class="bento-voice-orb" id="bentoVoiceHudOrb" title="Bấm để nói hoặc tạm dừng">
        <span class="bento-voice-bars" aria-hidden="true">
          <span></span><span></span><span></span><span></span>
        </span>
      </button>
      <div class="bento-voice-hud__content" id="bentoVoiceContentArea" title="Chạm để ngắt lời và trả lời ngay">
        <div class="bento-voice-hud__meta">
          <span id="bentoVoiceStatus">TRỢ LÝ BENTO · ĐANG LẮNG NGHE</span>
          <span class="bento-voice-step-pill" id="bentoVoiceStepPill"></span>
        </div>
        <p class="bento-voice-hud__text" id="bentoVoiceText">Hãy nói yêu cầu tìm phòng hoặc khẩu lệnh thao tác…</p>
        <p class="bento-voice-hud__sub" id="bentoVoiceSub" hidden></p>
      </div>
      <div class="bento-voice-hud__tools">
        <button type="button" class="bento-voice-skip" id="bentoVoiceSkipSpeakBtn" hidden title="Ngắt lời để bạn nói ngay (Phím cách Space)">⏹ Dừng nói · Trả lời</button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceMuteBtn" title="Bật/tắt giọng đọc phản hồi" aria-label="Bật hoặc tắt giọng đọc">🔊</button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceMinBtn" title="Thu gọn / Mở rộng thanh Trợ lý Bento" aria-label="Thu gọn hoặc mở rộng">–</button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceCloseBtn" title="Tắt Trợ lý Bento giọng nói (Alt + S)" aria-label="Đóng Trợ lý Bento">✕</button>
      </div>
    </div>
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
  const skipSpeakBtn = document.getElementById("bentoVoiceSkipSpeakBtn");
  const muteBtn = document.getElementById("bentoVoiceMuteBtn");
  const minBtn = document.getElementById("bentoVoiceMinBtn");
  const closeBtn = document.getElementById("bentoVoiceCloseBtn");
  const hintsEl = document.getElementById("bentoVoiceHints");

  // ── Runtime State & Dialogue Memory ─────────────────────────────────────────
  let isActive = sessionStorage.getItem(ACTIVE_KEY) === "1";
  let isMuted = localStorage.getItem(MUTE_KEY) === "1";
  let isMinimized = sessionStorage.getItem(MIN_KEY) === "1";
  let state = "idle"; // idle | listening | thinking | speaking | paused
  let recognition = null;
  let audioContext = null;
  let mediaStream = null;
  let meterFrame = 0;
  let restartTimer = 0;
  let utteranceSettleTimer = 0;
  let maxListenTimer = 0;
  let speakPollTimer = 0;
  let speakHardCapTimer = 0;
  let speakSeq = 0;
  let lastSpokenNorm = "";
  let lastSpeakEndedAt = 0;
  let idleNoSpeechCount = 0;
  let idleCheckInDoneForTurn = false;
  let extraHoldPatienceUntil = 0;
  let lastManualActivityAt = Date.now();
  let lastTypingAt = 0;
  let manualTypingTimer = 0;
  let partialDigitsBuffer = "";
  let partialDigitsAt = 0;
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
      minBtn.title = isMinimized ? "Mở rộng thanh Trợ lý Bento" : "Thu gọn thanh Trợ lý Bento";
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
    const payload = window.bentoAiConcierge?.getLatestPayload?.();
    const top = payload?.recommendations?.top_pick;
    if (!top || !top.id) {
      roomCardEl.hidden = true;
      return;
    }
    const bookHref = window.bentoAiConcierge?.getPrimaryBookHref?.() || `/booking/rooms/${top.id}`;
    const detailHref = window.bentoAiConcierge?.getDetailHref?.() || `/booking/rooms/${top.id}/detail`;
    const hotel = String(top.khachSan || "Khách sạn").replace(/^Bento Demo\s+/i, "Bento ");
    const city = top.tinhThanh ? ` · ${top.tinhThanh}` : "";
    const price = `${Number(top.gia || 0).toLocaleString("vi-VN")} đ/đêm`;
    const score = top.recommendation?.score ? `<span>★ ${top.recommendation.score}/99</span>` : "";
    const imgSrc = top.imageUrl || "/icons/app-icon-192.png";

    roomCardEl.innerHTML = `
      <img class="bento-voice-room-card__img" src="${escapeHtml(imgSrc)}" alt="" />
      <div class="bento-voice-room-card__info">
        <div class="bento-voice-room-card__title">${escapeHtml(`${top.loaiPhong || "Phòng"} ${top.soPhong || ""} · ${hotel}`)}</div>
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
    if (skipSpeakBtn) skipSpeakBtn.hidden = nextState !== "speaking";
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
        { text: "Đổi sang 3 đêm" }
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
      return isPaid
        ? [{ text: "Xem hóa đơn" }, { text: "Xem đơn đã đặt" }, { text: "Về trang chủ" }]
        : [
            { text: "Đọc thông tin chuyển khoản" },
            { text: "Đổi số điện thoại" },
            { text: "Sao chép nội dung" },
            { text: "Hủy đặt phòng" }
          ];
    }
    if (kind === "room-detail") {
      return [
        { text: "Giới thiệu chi tiết phòng" },
        { text: "Chọn đặt phòng này" },
        { text: "Tìm phòng giá thấp hơn" },
        { text: "Quay lại tìm phòng" }
      ];
    }
    const latest = window.bentoAiConcierge?.getLatestPayload?.();
    if (latest?.recommendations?.top_pick) {
      return [
        { text: "Giới thiệu chi tiết phòng" },
        { text: "Vì sao đề xuất phòng này?" },
        { text: "Tìm phòng giá thấp hơn" },
        { text: "Có dịch vụ gì?" },
        { text: "Đặt ngay phòng này" }
      ];
    }
    return [
      { text: "Tôi muốn đặt phòng" },
      { text: "Tìm phòng 2 người ở Đà Nẵng hướng biển" },
      { text: "Tìm phòng gia đình ở Vũng Tàu cuối tuần này" },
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

  // ── Audio Meter & Echo-Protected Natural TTS Engine ─────────────────────────
  function stopAudioMeter() {
    if (meterFrame) window.cancelAnimationFrame(meterFrame);
    meterFrame = 0;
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

  async function attachAudioMeter() {
    if (mediaStream || !navigator.mediaDevices?.getUserMedia) return;
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audioContext = new Ctx();
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      audioContext.createMediaStreamSource(mediaStream).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      const tick = () => {
        if (!isActive || !mediaStream) return;
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (let i = 0; i < samples.length; i++) {
          const d = (samples[i] - 128) / 128;
          sum += d * d;
        }
        const rms = Math.min(1, Math.sqrt(sum / samples.length) * 5.2);
        hud.style.setProperty("--bento-voice-level", rms.toFixed(2));
        meterFrame = window.requestAnimationFrame(tick);
      };
      tick();
    } catch {}
  }

  function stopRecognition() {
    window.clearTimeout(restartTimer);
    window.clearTimeout(utteranceSettleTimer);
    window.clearTimeout(maxListenTimer);
    if (recognition) {
      try {
        recognition.onend = null;
        recognition.onerror = null;
        recognition.onresult = null;
        recognition.abort();
      } catch {}
      recognition = null;
    }
  }

  function cancelAllSpeech() {
    speakSeq += 1;
    window.clearInterval(speakPollTimer);
    window.clearTimeout(speakHardCapTimer);
    speakPollTimer = 0;
    speakHardCapTimer = 0;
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
    showTranscript("Mình đang nghe đây, mời bạn nói…", "Bạn cứ nói tự nhiên (có thể ngắt nhịp) hoặc tự nhập trên màn hình.");
    restartTimer = window.setTimeout(() => {
      if (isActive && !navigating) startListening();
    }, 180);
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

  function isLikelySpeakerEcho(normTranscript) {
    if (!normTranscript || !lastSpokenNorm) return false;
    const elapsed = Date.now() - lastSpeakEndedAt;
    if (elapsed > 2600) return false;
    if (normTranscript.length >= 5 && lastSpokenNorm.includes(normTranscript)) return true;
    const spokenSet = new Set(lastSpokenNorm.split(" ").filter((w) => w.length >= 2));
    const heardWords = normTranscript.split(" ").filter((w) => w.length >= 2);
    if (heardWords.length >= 3 && spokenSet.size > 0) {
      const matched = heardWords.filter((w) => spokenSet.has(w)).length;
      if (matched / heardWords.length >= 0.72) return true;
    }
    return false;
  }

  function scheduleListenAfterSpeech(token) {
    window.clearTimeout(restartTimer);
    let waitChecks = 0;
    const checkSilent = () => {
      if (token !== speakSeq || !isActive || navigating) return;
      const synthBusy = Boolean(window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending));
      if (synthBusy && waitChecks < 20) {
        waitChecks += 1;
        restartTimer = window.setTimeout(checkSilent, 150);
        return;
      }
      if (synthBusy) {
        try { window.speechSynthesis.cancel(); } catch {}
      }
      lastSpeakEndedAt = Date.now();
      restartTimer = window.setTimeout(() => {
        if (token !== speakSeq || !isActive || navigating) return;
        idleNoSpeechCount = 0;
        startListening();
      }, 480);
    };
    checkSilent();
  }

  function speak(text, options = {}) {
    const rawClean = String(text || "").replace(/[*#`_~•]/g, " ").replace(/\s+/g, " ").trim();
    const displayClean = String(options.displayText || rawClean).replace(/\.\s*\./g, ".").replace(/\s+/g, " ").trim();

    cancelAllSpeech();
    const token = speakSeq;
    if (!options.isIdleCheckIn) {
      idleCheckInDoneForTurn = false;
    }

    const afterSpeak = () => {
      if (token !== speakSeq) return;
      lastSpeakEndedAt = Date.now();
      if (typeof options.onDone === "function") {
        options.onDone();
      } else if (isActive && !navigating && options.autoListen !== false) {
        scheduleListenAfterSpeech(token);
      }
    };

    showTranscript(
      displayClean || rawClean,
      options.subText || "Đọc xong mình sẽ tự mở micro chờ bạn trả lời · Nhấn phím Space nếu muốn nói liền."
    );
    if (!rawClean || isMuted || !window.speechSynthesis) {
      afterSpeak();
      return;
    }

    stopRecognition();
    stopAudioMeter();

    const chunks = splitSpeechChunks(rawClean);
    if (!chunks.length) {
      afterSpeak();
      return;
    }

    lastSpokenNorm = normalizeVi(chunks.join(" "));
    setState("speaking", "TRỢ LÝ BENTO · ĐANG TRÌNH BÀY");

    try {
      window.speechSynthesis.resume?.();
    } catch {}

    const viVoice = refreshVietnameseVoice();
    let chunkIdx = 0;
    let settled = false;

    const finishAll = (forceCancel = false) => {
      if (settled || token !== speakSeq) return;
      settled = true;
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
      const utterance = new SpeechSynthesisUtterance(chunkText);
      utterance.lang = "vi-VN";
      utterance.rate = 1.04;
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
      if (!busy && chunkIdx >= chunks.length) {
        silentTicks += 1;
        if (silentTicks >= 2) finishAll(false);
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

  function tryMatchAndApplyDomServices(rawText, normText) {
    const domServices = getDomServicesList();
    if (!domServices.length) return false;

    const expanded = replaceSpokenNumbersInText(normText);
    const isRemoveAll = /\b(bo het|xoa het|huy het|khong dung)\s+(?:cac\s+|tat ca\s+)?dich vu\b/.test(expanded);
    if (isRemoveAll) {
      domServices.forEach((s) => {
        if (s.qtyInput && Number(s.qtyInput.value) > 0) applyServiceRowQuantity(s, 0);
      });
      speak("Đã xóa toàn bộ các dịch vụ bổ sung khỏi đơn. Bạn nói Tiếp tục nếu muốn kiểm tra tổng tiền nhé.");
      return true;
    }

    const isRemove = /\b(bo|xoa|khong lay|khong can|huy)\b/.test(expanded);
    const applied = [];

    const ordinalMatches = [...expanded.matchAll(/\b(?:dich vu|muc|so)\s*(?:so\s*|thu\s*)?(\d{1,2})(?:\s+(?:voi\s+|so luong\s+|x\s*)?(\d{1,2}|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin)\s*(?:suat|xuat|phan|chiec|lan|cai|nguoi|goi)?)?/g)];
    for (const m of ordinalMatches) {
      const idx = Number(m[1]);
      const target = domServices.find((s) => s.index === idx);
      if (target && target.qtyInput) {
        const qtyRaw = m[2] ? parseSpokenWordOrInt(m[2]) : 1;
        const finalQty = isRemove ? 0 : Math.max(1, Math.min(20, qtyRaw || 1));
        applyServiceRowQuantity(target, finalQty);
        applied.push(isRemove ? `bỏ ${target.name}` : `${finalQty} suất ${target.name}`);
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
      { test: /\b(dua don|san bay|airport)\b/, match: /dua don|san bay/ },
      { test: /\b(giat|ui do)\b/, match: /giat/ },
      { test: /\b(spa|massage|mat xa)\b/, match: /spa|massage/ },
      { test: /\b(tra chieu)\b/, match: /tra chieu/ },
      { test: /\b(trang tri)\b/, match: /trang tri/ }
    ];

    const extractQtyAroundPhrase = (phraseIdx, phraseLen) => {
      if (isRemove) return 0;
      const before = expanded.slice(Math.max(0, phraseIdx - 24), phraseIdx);
      const after = expanded.slice(phraseIdx + phraseLen, phraseIdx + phraseLen + 26);
      const afterM = after.match(/^\s*(?:x\s*|so luong\s*|voi\s*)?(\d{1,2}|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin)\s*(?:suat|xuat|phan|chiec|lan|cai|nguoi|goi|bo|chai|ly)?\b/);
      if (afterM) return Math.max(1, Math.min(20, parseSpokenWordOrInt(afterM[1]) || 1));
      const beforeM = before.match(/(\d{1,2}|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin)\s*(?:suat|xuat|phan|chiec|lan|cai|nguoi|goi|bo|chai|ly)?\s*(?:dich vu\s*)?$/);
      if (beforeM) return Math.max(1, Math.min(20, parseSpokenWordOrInt(beforeM[1]) || 1));
      const anyUnitM = expanded.match(/\b(\d{1,2}|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin)\s*(?:suat|xuat|phan|chiec|lan|goi)\b/);
      if (anyUnitM) return Math.max(1, Math.min(20, parseSpokenWordOrInt(anyUnitM[1]) || 1));
      return 1;
    };

    if (!applied.length) {
      for (const svc of [...domServices].sort((a, b) => b.normName.length - a.normName.length)) {
        if (svc.normName.length < 4) continue;
        const pos = expanded.indexOf(svc.normName);
        if (pos >= 0 && svc.qtyInput) {
          const qty = extractQtyAroundPhrase(pos, svc.normName.length);
          applyServiceRowQuantity(svc, qty);
          applied.push(isRemove ? `bỏ ${svc.name}` : `${qty} suất ${svc.name}`);
        }
      }
    }

    if (!applied.length) {
      for (const syn of conceptSynonyms) {
        const m = expanded.match(syn.test);
        if (!m) continue;
        const target = domServices.find((s) => syn.match.test(s.normName));
        if (target && target.qtyInput) {
          const pos = m.index || 0;
          const qty = extractQtyAroundPhrase(pos, m[0].length);
          applyServiceRowQuantity(target, qty);
          applied.push(isRemove ? `bỏ ${target.name}` : `${qty} suất ${target.name}`);
        }
      }
    }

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

  // ── Page-Specific Voice Dictation & Form Control (#bookingForm + #multiBookingForm) ─
  function tryHandleBookingFormVoice(rawText, normText) {
    const form = document.getElementById("bookingForm") || document.getElementById("multiBookingForm");
    if (!form) return false;

    const fName = form.querySelector('[name="ten_khach"]');
    const fCccd = form.querySelector('[name="cccd"]');
    const fPhone = form.querySelector('[name="sdt"]');
    const fEmail = form.querySelector('[name="email"]');
    const fGuests = form.querySelector('[name="so_nguoi"]');
    const fCheckin = form.querySelector('[name="ngay_nhan"]');
    const fCheckout = form.querySelector('[name="ngay_tra"]');

    // 0a. Courtesy "Wait a moment" ("chờ chút", "đợi mình tìm CCCD", "từ từ nhé")
    if (/\b(cho minh|doi minh|cho chut|doi chut|doi xiu|cho xiu|tu tu|de minh tim|de toi tim)\b/.test(normText)) {
      extraHoldPatienceUntil = Date.now() + 45000;
      idleCheckInDoneForTurn = false;
      speak(
        "Dạ vâng, mình đợi bạn nhé! Khi nào sẵn sàng bạn cứ đọc tiếp thông tin hoặc tự gõ lên màn hình.",
        { displayText: "Đang chờ bạn chuẩn bị thông tin · Bạn cứ nói hoặc gõ khi sẵn sàng." }
      );
      return true;
    }

    // 0b. Read back all currently filled information on the form!
    if (/\b(doc lai thong tin|kiem tra thong tin da dien|da dien gi|doc lai don|xem lai thong tin)\b/.test(normText)) {
      const summaryParts = [];
      if (fName?.value.trim()) summaryParts.push(`Họ tên là ${fName.value.trim()}`);
      if (fPhone?.value.trim()) summaryParts.push(`Số điện thoại ${fPhone.value.trim()}`);
      if (fCccd?.value.trim()) summaryParts.push(`Căn cước ${fCccd.value.trim()}`);
      if (fEmail?.value.trim()) summaryParts.push(`Email ${fEmail.value.trim()}`);
      if (fCheckin?.value && fCheckout?.value) {
        summaryParts.push(`Nhận phòng ${formatViDateLabel(fCheckin.value)} đến ${formatViDateLabel(fCheckout.value)}`);
      }
      const totalTxt = getLiveEstimateTotalText();
      if (totalTxt) summaryParts.push(`Tổng tạm tính ${totalTxt}`);
      const missing = getActiveFormMissingFields();
      const tail = missing.length
        ? `Hiện bạn còn thiếu ${missing.map((m) => m.shortLabel).join(", ")}.`
        : "Tất cả thông tin bắt buộc đã đầy đủ, bạn có thể nói Tiếp tục để sang bước kiểm tra đơn!";
      speak(`${summaryParts.length ? summaryParts.join(", ") + ". " : "Biểu mẫu hiện chưa có thông tin cá nhân. "}${tail}`);
      return true;
    }

    // 0c. Ask about promotion / discount on the form
    if (/\b(khuyen mai|ma giam gia|uu dai)\b/.test(normText) && !/\b(xem trang|mo trang)\b/.test(normText)) {
      const promoHint = document.getElementById("promoAutoHint")?.textContent?.trim();
      const promoSel = document.getElementById("promotionSelect");
      const chosenOpt = promoSel?.selectedOptions?.[0]?.textContent?.trim();
      if (promoHint) {
        speak(`Thông tin ưu đãi trên đơn của bạn: ${promoHint}`);
      } else if (chosenOpt) {
        speak(`Hệ thống đang để chế độ ưu đãi: ${chosenOpt}. Khi đủ điều kiện ngày ở và giá trị đơn, mức giảm tốt nhất sẽ tự động được trừ trực tiếp cho bạn.`);
      } else {
        speak("Hệ thống sẽ tự động áp dụng chương trình giảm giá tốt nhất đủ điều kiện cho đơn của bạn.");
      }
      return true;
    }

    // 0d. Ask for explanation of form fields / buttons
    if (/\b(can dien gi|dien nhung gi|truong gi|huong dan buoc nay|lam gi o buoc nay|nhan nut gi|bam nut nao)\b/.test(normText)) {
      const missing = getActiveFormMissingFields();
      const missingText = missing.length
        ? `Hiện bạn còn thiếu ${missing.map((m) => m.shortLabel).join(", ")}.`
        : "Hiện tất cả các ô bắt buộc của bạn đã được điền đầy đủ!";
      speak(
        `Ở bước này bạn cần kiểm tra 4 thông tin người nhận phòng gồm: Họ và tên, Số căn cước 9 hoặc 12 số, Số điện thoại 10 số, và Email nhận hóa đơn, cùng Ngày đến, Ngày về và Dịch vụ đi kèm nếu cần. ${missingText} Sau khi điền xong, bạn nhấn nút màu xanh Tiếp tục xem tổng tiền hoặc chỉ cần nói Tiếp tục với mình nhé!`
      );
      if (missing[0]?.el) {
        expectedSlot = missing[0].key;
        flashElement(missing[0].el);
        missing[0].el.focus();
      }
      return true;
    }

    // 0e. Multi-room checkbox selection on multi.ejs ("chọn phòng số 1", "bỏ chọn phòng 2")
    if (form.id === "multiBookingForm") {
      const roomCheckMatches = [...replaceSpokenNumbersInText(normText).matchAll(/\b(bo chon|chon|them)\s+phong\s+(?:so\s+|thu\s+)?(\d{1,2})\b/g)];
      if (roomCheckMatches.length > 0) {
        const roomChecks = Array.from(form.querySelectorAll("input[data-room-id]"));
        const toggled = [];
        for (const m of roomCheckMatches) {
          const uncheck = m[1].includes("bo");
          const idx = Math.max(1, Number(m[2])) - 1;
          const targetCheck = roomChecks[idx];
          if (targetCheck) {
            targetCheck.checked = !uncheck;
            targetCheck.dispatchEvent(new Event("change", { bubbles: true }));
            flashElement(targetCheck.closest(".room-card") || targetCheck);
            toggled.push(`${uncheck ? "bỏ chọn" : "chọn"} ${targetCheck.dataset.roomName || `phòng số ${idx + 1}`}`);
          }
        }
        if (toggled.length > 0) {
          const totalTxt = getLiveEstimateTotalText();
          speak(`Đã ${toggled.join(", ")}${totalTxt ? `, tổng tạm tính hiện là ${totalTxt}` : ""}. Bạn muốn chọn thêm phòng hay điền tiếp thông tin người nhận?`);
          return true;
        }
      }
    }

    // 1. Quick Demo Auto-Fill Command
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
      speak(
        "Mình đã điền đầy đủ Họ tên, Số điện thoại, Căn cước và Email mẫu hợp lệ cho bạn. Bạn có muốn hỏi thêm dịch vụ đi kèm không, hay nói Tiếp tục để sang bước kiểm tra tổng tiền?",
        {
          displayText: "Đã điền đầy đủ thông tin người nhận phòng mẫu. Nói “Có dịch vụ gì?” hoặc nói “Tiếp tục” để sang bước kiểm tra đơn."
        }
      );
      return true;
    }

    // 2. Natural Stay Dates Update right on the Form!
    const parsedDates = parseNaturalStayDates(rawText, normText, fCheckin?.value || "");
    if (parsedDates && fCheckin && fCheckout) {
      setInputValue(fCheckin, parsedDates.checkin);
      setInputValue(fCheckout, parsedDates.checkout);
      const nights = diffNights(parsedDates.checkin, parsedDates.checkout);
      window.setTimeout(() => {
        const totalTxt = getLiveEstimateTotalText();
        const missing = getActiveFormMissingFields();
        const followUp = missing.length
          ? `Tiếp theo mời bạn cho mình xin ${missing[0].shortLabel} nhé.`
          : "Thông tin đã đầy đủ, bạn có thể nói Tiếp tục để xem tổng tiền!";
        if (missing[0]) expectedSlot = missing[0].key;
        speak(
          `Đã cập nhật lịch lưu trú từ ngày ${formatViDateLabel(parsedDates.checkin)} đến ngày ${formatViDateLabel(parsedDates.checkout)}, tổng cộng ${nights} đêm${totalTxt ? `, tạm tính ${totalTxt}` : ""}. ${followUp}`
        );
      }, 80);
      return true;
    }

    // 3. Add / Remove Services right on the Form
    if (!/\b(co dich vu gi|nhung dich vu nao|danh sach dich vu)\b/.test(normText)) {
      if (tryMatchAndApplyDomServices(rawText, normText)) {
        return true;
      }
    }

    const filledLabels = [];

    // 4a. Email
    const emailMatch = rawText.match(/(?:email|e-mail|thư\s*điện\s*tử|mail)\s*(?:là|:)?\s*(.+?)(?=\s+(?:số\s*điện\s*thoại|căn\s*cước|cccd|họ\s*tên|tiếp\s*tục|$))/i);
    const bareEmailCandidate = !emailMatch && (/@|a\s*còng|a\s*cong|gmail\s*(?:chấm|cham|\.)\s*com/i.test(rawText))
      ? parseSpokenEmail(rawText)
      : "";
    const finalEmail = emailMatch?.[1] ? parseSpokenEmail(emailMatch[1]) : bareEmailCandidate;
    if (finalEmail && fEmail) {
      setInputValue(fEmail, finalEmail);
      window.bentoGuestContact?.save?.({ email: finalEmail });
      filledLabels.push(`email ${finalEmail}`);
    }

    // 4b. CCCD & Phone (with smart partial-digit stitching if user paused mid-number!)
    const cccdMatch = rawText.match(/(?:căn\s*cước(?:\s*công\s*dân)?|cccd|cmnd|chứng\s*minh(?:\s*nhân\s*dân)?)\s*(?:số\s*|là\s*)?([0-9a-zA-ZÀ-ỹ\s.-]{8,65}?)(?=\s*(?:số\s*điện\s*thoại|điện\s*thoại|sđt|email|họ\s*tên|số\s*người|$))/i);
    if (cccdMatch && cccdMatch[1] && fCccd) {
      const digits = parseSpokenDigits(cccdMatch[1]);
      if (digits.length === 9 || digits.length === 12) {
        setInputValue(fCccd, digits);
        window.bentoGuestContact?.save?.({ cccd: digits });
        partialDigitsBuffer = "";
        filledLabels.push(`căn cước ${digits}`);
      }
    }

    const phoneMatch = rawText.match(/(?:số\s*điện\s*thoại|điện\s*thoại|sđt|sdt|liên\s*hệ)\s*(?:là\s*)?([0-9a-zA-ZÀ-ỹ\s.-]{8,50}?)(?=\s*(?:căn\s*cước|cccd|cmnd|email|họ\s*tên|số\s*người|$))/i);
    if (phoneMatch && phoneMatch[1] && fPhone) {
      const digits = parseSpokenDigits(phoneMatch[1]);
      if (/^0\d{8,10}$/.test(digits)) {
        setInputValue(fPhone, digits);
        window.bentoGuestContact?.save?.({ sdt: digits });
        partialDigitsBuffer = "";
        filledLabels.push(`số điện thoại ${digits}`);
      }
    }

    if (!cccdMatch && !phoneMatch) {
      const rawDigits = parseSpokenDigits(rawText);
      const combinedDigits = (Date.now() - partialDigitsAt < 18000 && partialDigitsBuffer)
        ? `${partialDigitsBuffer}${rawDigits}`
        : rawDigits;
      const wordCount = normText.split(/\s+/).length;

      if (wordCount <= 16 && rawDigits.length >= 3) {
        if (combinedDigits.length === 12 && fCccd) {
          setInputValue(fCccd, combinedDigits);
          window.bentoGuestContact?.save?.({ cccd: combinedDigits });
          partialDigitsBuffer = "";
          filledLabels.push(`căn cước ${combinedDigits}`);
        } else if (/^0\d{9}$/.test(combinedDigits) && expectedSlot !== "cccd" && fPhone) {
          setInputValue(fPhone, combinedDigits);
          window.bentoGuestContact?.save?.({ sdt: combinedDigits });
          partialDigitsBuffer = "";
          filledLabels.push(`số điện thoại ${combinedDigits}`);
        } else if (rawDigits.length === 12 && fCccd) {
          setInputValue(fCccd, rawDigits);
          window.bentoGuestContact?.save?.({ cccd: rawDigits });
          partialDigitsBuffer = "";
          filledLabels.push(`căn cước ${rawDigits}`);
        } else if (/^0\d{9}$/.test(rawDigits) && expectedSlot !== "cccd" && fPhone) {
          setInputValue(fPhone, rawDigits);
          window.bentoGuestContact?.save?.({ sdt: rawDigits });
          partialDigitsBuffer = "";
          filledLabels.push(`số điện thoại ${rawDigits}`);
        } else if (rawDigits.length === 9 && fCccd && expectedSlot === "cccd") {
          setInputValue(fCccd, rawDigits);
          window.bentoGuestContact?.save?.({ cccd: rawDigits });
          partialDigitsBuffer = "";
          filledLabels.push(`CMND ${rawDigits}`);
        } else if (rawDigits.length >= 3 && rawDigits.length <= 11 && !/[a-z]{4}/.test(normText.replace(/\b(khong|mot|hai|ba|bon|tu|nam|lam|sau|bay|tam|chin|linh|le|so|dien|thoai|cccd|can|cuoc)\b/g, ""))) {
          // User spoke partial digits (e.g. first half of phone/CCCD) -> buffer & coach instead of sending to travel search!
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

    // 4c. Guest Name (labeled OR bare Vietnamese full name when expectedSlot === "ten_khach" / empty)
    const nameMatch = rawText.match(/(?:họ\s*(?:và\s*)?tên|tên\s*(?:người\s*nhận|khách|tôi|mình)?\s*là|mình\s*tên\s*(?:là)?|\btên\b|đổi\s*tên\s*(?:thành|sang)?)\s*(?:là\s*)?([^\d,@;]+?)(?=\s+(?:số\s*điện\s*thoại|sđt|điện\s*thoại|căn\s*cước|cccd|cmnd|chứng\s*minh|email|thư\s*điện\s*tử|số\s*người|$))/i);
    if (nameMatch && nameMatch[1] && fName) {
      const candidateName = toTitleCaseVi(nameMatch[1].replace(/\b(la|là|cua toi|của tôi|thanh|thành|sang)\b/gi, "").trim());
      if (candidateName.length >= 2) {
        setInputValue(fName, candidateName);
        window.bentoGuestContact?.save?.({ ten_khach: candidateName });
        filledLabels.push(`họ tên ${candidateName}`);
      }
    } else if (
      !filledLabels.length &&
      fName &&
      (expectedSlot === "ten_khach" || !fName.value.trim())
    ) {
      const reservedPhrases = /\b(tim phong|dat phong|dat ngay|tiep tuc|quay lai|dich vu|gia thap|thap hon|cao hon|chi tiet|gioi thieu|huy dat|huy don|khong muon|dong y|xac nhan|trang chu|khuyen mai|doi sang|doi phong|sua thong tin|dien thong tin|dien mau|lay ma|tong tien|da nang|vung tau|phu quoc|da lat|nha trang|hoi an|ha long|ha noi|sai gon|khach san|resort)\b/;
      const words = String(rawText || "").trim().replace(/[.!?,]/g, "").split(/\s+/).filter(Boolean);
      const allLetters = words.length >= 2 && words.length <= 5 && words.every((w) => /^[A-Za-zÀ-ỹ]+$/.test(w));
      if (allLetters && !reservedPhrases.test(normText)) {
        const candidateName = toTitleCaseVi(words.join(" "));
        setInputValue(fName, candidateName);
        window.bentoGuestContact?.save?.({ ten_khach: candidateName });
        filledLabels.push(`họ tên ${candidateName}`);
      }
    }

    // 5. Guest Count on Form
    const guestMatch = replaceSpokenNumbersInText(normText).match(/\b(?:so nguoi|doi thanh|doi sang|di|o)\s*(?:la\s*)?(\d{1,2})\s*(?:nguoi|khach)\b/);
    if (guestMatch && fGuests) {
      const maxG = Number(fGuests.getAttribute("max") || 20);
      const gVal = Math.max(1, Math.min(maxG, Number(guestMatch[1])));
      setInputValue(fGuests, String(gVal));
      filledLabels.push(`${gVal} người ở`);
    }

    if (filledLabels.length > 0) {
      const missing = getActiveFormMissingFields();
      if (missing.length > 0) {
        expectedSlot = missing[0].key;
        flashElement(missing[0].el);
        missing[0].el.focus?.();
        speak(
          `Đã điền ${filledLabels.join(", ")}. ${missing[0].prompt}`,
          {
            displayText: `✓ Đã điền: ${filledLabels.join(", ")} · Còn cần: ${missing.map((m) => m.shortLabel).join(", ")}.`
          }
        );
      } else {
        expectedSlot = null;
        const submitBtn = form.querySelector('button[type="submit"]');
        flashElement(submitBtn);
        speak(
          `Đã cập nhật ${filledLabels.join(", ")}. Tất cả các trường bắt buộc đã đầy đủ rồi! Bạn muốn hỏi thêm dịch vụ đi kèm, hay nói Tiếp tục để nhấn nút Xem tổng tiền?`,
          {
            displayText: `✓ Hoàn tất điền biểu mẫu (${filledLabels.join(", ")}). Nói “Có dịch vụ gì?” hoặc “Tiếp tục xem tổng tiền”.`
          }
        );
      }
      return true;
    }

    // 6. Submit Booking Form ("Tiếp tục", "Xem tổng tiền", "Kiểm tra đơn", "Lấy mã QR")
    if (/\b(tiep tuc|xem tong tien|kiem tra don|xac nhan|hoan tat|xong roi|lay ma qr|dat coc|qua buoc tiep)\b/.test(normText)) {
      const missing = getActiveFormMissingFields();
      if (missing.length > 0) {
        const firstMiss = missing[0];
        expectedSlot = firstMiss.key;
        flashElement(firstMiss.el);
        firstMiss.el.focus?.();
        speak(`Trước khi sang bước kiểm tra tiền, bạn cần bổ sung ${firstMiss.label}. Bạn hãy đọc lên cho mình điền, tự gõ vào ô đang sáng, hoặc nói Điền thông tin mẫu nhé.`);
        return true;
      }

      const submitBtn = form.querySelector('button[type="submit"]');
      flashElement(submitBtn || form);
      navigating = true;
      sessionStorage.setItem(ACTIVE_KEY, "1");
      speak("Thông tin người nhận phòng đã đầy đủ và hợp lệ! Mình chuyển sang bước kiểm tra bảng tính tiền cho bạn nhé.", {
        autoListen: false,
        onDone: () => {
          if (submitBtn) submitBtn.click();
          else form.requestSubmit();
        }
      });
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
              "Bạn có thể tự gõ tiếp hoặc đọc lên cho Trợ lý Bento điền."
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
      const hotel = String(top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "Bento ");
      return {
        spoken: `Đã ghi nhận thêm ${addedText} vào yêu cầu đặt phòng của bạn! Khi mở biểu mẫu đặt phòng ${top.loaiPhong || ""} ${top.soPhong || ""} tại ${hotel}, hệ thống sẽ tự điền sẵn số lượng này. Bạn muốn nói Đặt ngay hay điều chỉnh thêm gì không?`,
        display: `✓ Đã gắn dịch vụ: ${addedText} · Phòng đề xuất: ${top.loaiPhong || ""} ${top.soPhong || ""} (${hotel}). Nói “Đặt ngay” để sang điền thông tin.`
      };
    }

    if (top && (payload.intent === "booking" || payload.intent === "general")) {
      const hotel = String(top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "Bento ");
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
            spoken: `Mình đã tìm được phương án giá thấp hơn cho bạn: ${roomName} tại ${hotel}${city ? ` ở ${city}` : ""}, giá chỉ ${spokenPrice} một đêm, thấp hơn phòng trước ${formatSpokenVnd(diff)} mỗi đêm. Mình chọn phòng này vì ${primaryReason}${top.recommendation?.score ? `, đạt điểm phù hợp ${top.recommendation.score} trên 99` : ""}. Bạn muốn chốt đặt phòng này, nghe giới thiệu chi tiết, hay tìm mức giá thấp hơn nữa?`,
            display: `Tiết kiệm hơn ${diff.toLocaleString("vi-VN")} đ/đêm → ${roomName} · ${hotel} · ${fullPrice}${score ? ` (${score})` : ""}. Lý do: ${primaryReason}.`
          };
        }
        return {
          spoken: `Hiện tại ${roomName} tại ${hotel} với mức giá ${spokenPrice} một đêm đã là lựa chọn tiết kiệm và phù hợp nhất trong khu vực bạn chọn, vì ${primaryReason}. Bạn muốn đặt phòng này, hay muốn đổi sang khu vực khác để có mức giá mềm hơn?`,
          display: `Phương án tối ưu giá hiện tại: ${roomName} · ${hotel} · ${fullPrice}. Nói “Đặt ngay” hoặc “Đổi địa điểm”.`
        };
      }

      if (isAskingHigher && prevRoom && newPrice > Number(prevRoom.gia || 0)) {
        const diffUp = newPrice - Number(prevRoom.gia || 0);
        return {
          spoken: `Mình đã nâng cấp lên hạng phòng cao cấp hơn cho bạn: ${roomName} tại ${hotel}, giá ${spokenPrice} một đêm (cao hơn phương án trước ${formatSpokenVnd(diffUp)}), nổi bật bởi ${primaryReason}. Bạn muốn đặt ngay hay nghe giới thiệu chi tiết phòng này?`,
          display: `Nâng cấp hạng phòng: ${roomName} · ${hotel} · ${fullPrice}${score ? ` (${score})` : ""}.`
        };
      }

      const filters = payload.extracted_filters || {};
      const hasSpecificArea = Boolean(filters.hotel_city || filters.dia_diem);
      if (isVagueBookingOnly && !hasSpecificArea) {
        return {
          spoken: `Rất sẵn lòng hỗ trợ bạn đặt phòng! Hiện trên hệ thống có gợi ý nổi bật là ${roomName} tại ${hotel}${city ? ` (${city})` : ""}, giá ${spokenPrice} một đêm. Để mình lọc đúng ý nhất, bạn muốn nghỉ ở biển Đà Nẵng, Vũng Tàu, Phú Quốc hay Đà Lạt, đi mấy người và dự định ở từ ngày nào? Hoặc bạn nói Giới thiệu chi tiết phòng vừa rồi nhé!`,
          display: `Gợi ý mở đầu: ${roomName} · ${hotel} · ${fullPrice}. Hãy nói Điểm đến, Số người, Ngày ở hoặc “Giới thiệu chi tiết phòng”.`
        };
      }

      const missingSignals = Array.isArray(decision?.requiredNextInputs) ? decision.requiredNextInputs : [];
      const dateFollowUp = (!filters.ngay_nhan || !filters.ngay_tra)
        ? " Bạn có thể nói luôn ngày nhận trả (ví dụ từ ngày 11 đến 15), nghe giới thiệu chi tiết, hỏi lý do đề xuất, hoặc nói Đặt ngay nhé!"
        : " Bạn muốn nói Đặt ngay để sang điền thông tin, nghe Giới thiệu chi tiết phòng, hay tìm Giá thấp hơn?";

      return {
        spoken: `Mình đề xuất ${roomName} tại ${hotel}${city ? ` (${city})` : ""}, giá ${spokenPrice} một đêm${top.recommendation?.score ? `, điểm phù hợp ${top.recommendation.score} trên 99` : ""} vì ${primaryReason}.${dateFollowUp}`,
        display: `Đề xuất: ${roomName} · ${hotel} · ${fullPrice}${score ? ` (${score})` : ""}${services.length ? ` · +${services.length} dịch vụ` : ""}${missingSignals.length ? ` · Có thể bổ sung: ${missingSignals.join(", ")}` : ""}.`
      };
    }

    const title = String(payload.answer?.title || "").replace(/[.!?]+$/, "");
    const body = String(payload.answer?.body || payload.faq?.answer || "").replace(/[.!?]+$/, "");
    const fullSpoken = [title, body].filter(Boolean).join(". ") + ".";
    return {
      spoken: fullSpoken.replace(/\.\s*\./g, "."),
      display: [title, body].filter(Boolean).join(" — ").slice(0, 240) || fullSpoken.slice(0, 240)
    };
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
    const payload = window.bentoAiConcierge?.getLatestPayload?.();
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

    const hotel = String(top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "Bento ");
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

  // ── Central Voice Command Router ────────────────────────────────────────────
  async function handleVoiceCommand(rawTranscript) {
    const raw = String(rawTranscript || "").trim();
    if (!raw) return;
    lastManualActivityAt = Date.now();
    idleNoSpeechCount = 0;

    const norm = normalizeVi(raw);
    showTranscript(`“${raw}”`, "Đang phân tích ngữ cảnh…");
    setState("thinking", "TRỢ LÝ BENTO · ĐANG XỬ LÝ");

    // 0. Pending Confirmation Interceptor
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

    // 1. Turn off voice mode vs Cancel booking confirmation
    if (/^(tat tro ly|tat tro ly bento|dong tro ly|tat giong noi|ngung giong noi)$/.test(norm)) {
      speak("Đã tắt chế độ điều khiển giọng nói Trợ lý Bento. Bất cứ khi nào cần hỗ trợ lại, bạn bấm biểu tượng micro góc phải nhé!", {
        autoListen: false,
        onDone: () => deactivateAssistant(true)
      });
      return;
    }

    if (
      /\b(huy dat phong|huy don|bo don nay|khong muon dat|khong dat nua|thoi khong dat|ngung dat|thoat dat phong)\b/.test(norm) ||
      (/^(dung|dung lai|huy|khong muon|thoi)$/.test(norm) && ["booking-form", "multi-form", "review", "payment"].includes(pageKind))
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
      speak("Đã bật lại giọng đọc rõ ràng của Trợ lý Bento.");
      return;
    }
    if (/^(thu gon|an bang|nho lai)$/.test(norm)) {
      setMinimized(true);
      speak("Đã thu gọn thanh Trợ lý Bento sang góc màn hình.");
      return;
    }
    if (/^(mo rong|hien day du)$/.test(norm)) {
      setMinimized(false);
      speak("Đã mở rộng thanh Trợ lý Bento.");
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

    // 5. Ask Why Recommended
    if (/\b(ly do de xuat|vi sao de xuat|tai sao de xuat|vi sao chon|tai sao chon|vi sao goi y|tai sao goi y|uu diem phong nay|sao chon phong nay)\b/.test(norm)) {
      handleExplainRecommendationReason();
      return;
    }

    // 6. Room Introduction vs Open Visual Detail Page
    if (/^(mo trang chi tiet|mo chi tiet phong|xem anh phong|xem ban do phong)$/.test(norm)) {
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
      /^(chi tiet|chi tiet phong|chi tiet phong nay|gioi thieu|gioi thieu phong|gioi thieu chi tiet|gioi thieu chi tiet phong|thong tin phong|phong nay co gi|review phong nay)$/.test(norm) ||
      /\b(gioi thieu chi tiet|gioi thieu ve phong|thong tin chi tiet phong)\b/.test(norm)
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
      if (/\b(doi|sua|them|bot|chon)\b.*\b(dich vu|an sang|buffet|xe dap|dua don|bbq|spa|giat)\b/.test(norm)) {
        jumpBackToEditField("service", "dịch vụ bổ sung", raw, norm);
        return;
      }
      if (/\b(doi ngay|doi lich|lui ngay|them dem|doi sang)\b/.test(norm) || parseNaturalStayDates(raw, norm, "")) {
        jumpBackToEditField("ngay_nhan", "ngày nhận và trả phòng", raw, norm);
        return;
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

    // 11. Booking Form Page (#bookingForm / #multiBookingForm)
    if (pageKind === "booking-form" || pageKind === "multi-form") {
      if (tryHandleBookingFormVoice(raw, norm)) {
        renderHints();
        return;
      }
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

    // 13. Global Navigation Shortcuts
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
    if (/^(xem don da dat|don dat phong cua toi|lich su dat phong)$/.test(norm)) {
      navigateWithVoice("/customer/bookings", "Đang mở danh sách đơn đặt phòng của bạn.");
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

    // 15. Guard unrecognised utterances on booking-form from accidentally triggering a travel chat query
    if (pageKind === "booking-form" || pageKind === "multi-form") {
      const missing = getActiveFormMissingFields();
      if (missing.length > 0) {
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
      const isBroadBookingIntent = /^(toi |minh |em |anh |chi )?(muon |can |cho )?(dat phong|tim phong|book phong|dat cho|tim khach san|goi y phong|tu van dat phong|chua biet o dau|chua biet di dau)( thoi| giup toi| giup minh| nhe| nha| di| voi)?$/.test(norm);

      let payload = await window.bentoAiConcierge.ask(raw);

      if (isBroadBookingIntent && !payload?.recommendations?.top_pick) {
        const featuredPayload = await window.bentoAiConcierge.ask("Tìm phòng nghỉ biển Đà Nẵng cho 2 người");
        if (featuredPayload?.recommendations?.top_pick) {
          payload = featuredPayload;
          const top = featuredPayload.recommendations.top_pick;
          savePrevRoomSnapshot(top);
          const hotel = String(top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "Bento ");
          const roomName = `${top.loaiPhong || "Phòng"} ${top.soPhong || ""}`.trim();
          const spokenPrice = formatSpokenVnd(top.gia);
          renderHints();
          speak(
            `Rất sẵn lòng hỗ trợ bạn chọn và đặt phòng! Nếu bạn chưa quyết định đi đâu, mình gợi ý mở đầu phương án đang được đánh giá rất cao là ${roomName} tại ${hotel} (Đà Nẵng), giá ${spokenPrice} một đêm. Bạn thích nghỉ biển Đà Nẵng, Vũng Tàu, Phú Quốc hay thích không khí mát mẻ Đà Lạt, đi mấy người và từ ngày nào để mình lọc đúng ý bạn nhất?`,
            {
              displayText: `Gợi ý mở đầu: ${roomName} · ${hotel} (${Number(top.gia || 0).toLocaleString("vi-VN")} đ/đêm). Hãy nói Điểm đến, Số người, Ngày ở hoặc “Giới thiệu chi tiết phòng”.`
            }
          );
          return;
        }
      }

      renderHints();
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
    const latest = window.bentoAiConcierge?.getLatestPayload?.();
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

  // ── Pause-Tolerant SpeechRecognition Lifecycle ──────────────────────────────
  function startListening() {
    if (!isActive || navigating) return;
    if (window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
      restartTimer = window.setTimeout(() => startListening(), 220);
      return;
    }
    if (!SpeechRecognition) {
      setState("paused", "TRÌNH DUYỆT CHƯA HỖ TRỢ NHẬN GIỌNG NÓI");
      showTranscript("Trình duyệt hiện tại chưa hỗ trợ Web Speech API. Bạn vui lòng mở bằng Google Chrome hoặc Microsoft Edge nhé.");
      return;
    }

    window.bentoAiConcierge?.stopDrawerMic?.();
    stopRecognition();
    attachAudioMeter();

    const rec = new SpeechRecognition();
    recognition = rec;
    rec.lang = "vi-VN";
    // continuous=true + 1050ms settle timer lets users pause naturally while dictating phone/CCCD/dates!
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let combinedTranscript = "";
    let gotAnySpeech = false;
    let committed = false;

    const commitSpokenIfValid = () => {
      if (committed || recognition !== rec) return;
      const clean = combinedTranscript.trim();
      const normClean = normalizeVi(clean);
      if (!gotAnySpeech || clean.length < 2 || isLikelySpeakerEcho(normClean)) return;
      committed = true;
      window.clearTimeout(utteranceSettleTimer);
      window.clearTimeout(maxListenTimer);
      recognition = null;
      try { rec.stop(); } catch {}
      idleNoSpeechCount = 0;
      idleCheckInDoneForTurn = false;
      stopAudioMeter();
      handleVoiceCommand(clean);
    };

    rec.onstart = () => {
      if (recognition !== rec) return;
      setState("listening", "TRỢ LÝ BENTO · MỜI BẠN NÓI");
      // Recycle recognition session cleanly every 14s if no speech occurred
      maxListenTimer = window.setTimeout(() => {
        if (recognition === rec && !gotAnySpeech) {
          idleNoSpeechCount += 1;
          try { rec.stop(); } catch {}
        } else if (recognition === rec && gotAnySpeech) {
          commitSpokenIfValid();
        }
      }, 14000);
    };

    rec.onresult = (event) => {
      if (recognition !== rec || committed) return;
      const results = Array.from(event.results || []);
      const fullText = results.map((r) => r[0]?.transcript || "").join(" ").replace(/\s+/g, " ").trim();
      if (!fullText) return;
      if (isLikelySpeakerEcho(normalizeVi(fullText))) {
        combinedTranscript = "";
        return;
      }
      combinedTranscript = fullText;
      gotAnySpeech = true;
      idleNoSpeechCount = 0;
      idleCheckInDoneForTurn = false;
      const allFinal = results.every((r) => r.isFinal);
      showTranscript(`“${fullText}”`, "Đang lắng nghe trọn câu nói của bạn…");

      // Give user ~1050ms (or 1300ms while dictating digits/emails) so natural breathing pauses never cut off!
      const isDictatingDigits = /\d/.test(fullText) || expectedSlot === "sdt" || expectedSlot === "cccd" || expectedSlot === "email";
      const settleDelay = isDictatingDigits ? 1300 : (allFinal ? 950 : 1200);
      window.clearTimeout(utteranceSettleTimer);
      utteranceSettleTimer = window.setTimeout(commitSpokenIfValid, settleDelay);
    };

    rec.onerror = (event) => {
      if (recognition !== rec || committed) return;
      if (event.error === "no-speech") {
        idleNoSpeechCount += 1;
        return;
      }
      if (event.error === "aborted") return;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        stopAudioMeter();
        setState("paused", "CHẠM QUẢ CẦU ĐỂ CẤP QUYỀN MICRO");
        if (subEl) {
          subEl.textContent = "Hãy cho phép quyền Micro trên trình duyệt Chrome rồi bấm quả cầu Trợ lý Bento để nói tiếp.";
          subEl.hidden = false;
        }
        return;
      }
      stopAudioMeter();
      setState("paused", "BẤM QUẢ CẦU ĐỂ TIẾP TỤC NÓI");
    };

    rec.onend = () => {
      window.clearTimeout(utteranceSettleTimer);
      window.clearTimeout(maxListenTimer);
      if (recognition !== rec || committed) return;
      recognition = null;
      const utteranceText = combinedTranscript.trim();
      const normUtterance = normalizeVi(utteranceText);
      if (gotAnySpeech && utteranceText.length >= 2 && !isLikelySpeakerEcho(normUtterance)) {
        idleNoSpeechCount = 0;
        idleCheckInDoneForTurn = false;
        stopAudioMeter();
        handleVoiceCommand(utteranceText);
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

        if (idleNoSpeechCount >= 2 && !idleCheckInDoneForTurn && (Date.now() - lastManualActivityAt > 18000)) {
          idleCheckInDoneForTurn = true;
          idleNoSpeechCount = 0;
          stopAudioMeter();
          const checkIn = buildIdleCheckInPrompt();
          speak(checkIn.spoken, {
            displayText: checkIn.display,
            isIdleCheckIn: true,
            subText: "Mình vẫn đang đồng hành cùng bạn · Nói hoặc gõ trực tiếp bất cứ lúc nào."
          });
          return;
        }

        if (idleNoSpeechCount >= 2 && idleCheckInDoneForTurn) {
          stopAudioMeter();
          setState("paused", "ĐANG ĐỒNG HÀNH · CHẠM QUẢ CẦU HOẶC SPACE ĐỂ NÓI TIẾP");
          showTranscript(
            "Mình đang tạm chờ bạn xem thông tin hoặc nhập liệu.",
            "Bạn vẫn có thể tự gõ trên trang, hoặc chạm quả cầu / nhấn phím Space để nói tiếp bất cứ lúc nào."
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

    expectedSlot = null;
    return {
      spoken: "Xin chào! Mình là Trợ lý Bento đồng hành đặt phòng cùng bạn từ lúc chọn phòng đến khi thanh toán xong. Bạn muốn đặt phòng ở khu vực nào, đi mấy người, hay muốn mình gợi ý ngay những phòng tốt nhất hôm nay?",
      display: "Xin chào! Nói “Tôi muốn đặt phòng”, điểm đến, ngày đi, số người hoặc mức giá mong muốn."
    };
  }

  function activateAssistant(isResumeFromNavigation = false) {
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
        ? "Trợ lý Bento đang tiếp tục đồng hành bước đặt phòng của bạn · Có thể nói hoặc tự gõ bàn phím."
        : "Sau khi đọc xong mình sẽ tự mở micro chờ bạn trả lời · Nhấn phím Space nếu muốn nói ngay."
    });
  }

  function deactivateAssistant(silent = false) {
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
      window.bentoToast("Đã tắt chế độ giọng nói Trợ lý Bento.", "info", 2400);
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
      stopRecognition();
      stopAudioMeter();
      setState("paused", "ĐÃ TẠM DỪNG MICRO · BẤM QUẢ CẦU ĐỂ NÓI TIẾP");
      showTranscript("Micro đang tạm dừng (bạn vẫn có thể tự gõ trên trang).", "Bấm lại quả cầu Trợ lý Bento hoặc phím Space khi muốn nói tiếp.");
    } else {
      idleNoSpeechCount = 0;
      idleCheckInDoneForTurn = false;
      startListening();
    }
  });

  skipSpeakBtn?.addEventListener("click", () => {
    interruptSpeakingAndListen();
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
    runCommand: (text) => handleVoiceCommand(text)
  };

  if (isActive) {
    window.setTimeout(() => activateAssistant(true), 260);
  }
})();
