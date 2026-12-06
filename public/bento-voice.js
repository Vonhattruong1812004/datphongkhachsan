(function initBentoVoiceAssistantController() {
  if (window.__bentoVoiceLoaded) return;
  window.__bentoVoiceLoaded = true;

  const ACTIVE_KEY = "bento_voice_active_v1";
  const MUTE_KEY = "bento_voice_muted_v1";
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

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
    window.setTimeout(() => el.classList.remove("bento-voice-flash"), 1500);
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
    khong: "0", zero: "0",
    mot: "1",
    hai: "2",
    ba: "3",
    bon: "4", tu: "4",
    nam: "5", lam: "5",
    sau: "6",
    bay: "7",
    tam: "8",
    chin: "9"
  };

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

  function detectPageKind() {
    if (document.getElementById("payPending") || document.getElementById("paySuccess")) return "payment";
    if (document.getElementById("reviewBookingForm")) return "review";
    if (document.getElementById("bookingForm")) return "booking-form";
    if (document.getElementById("roomQuickBookForm")) return "room-detail";
    if (window.location.pathname.startsWith("/booking/search")) return "search";
    return "general";
  }

  function getContextHints() {
    const kind = detectPageKind();
    if (kind === "booking-form") {
      return [
        "Điền thông tin mẫu",
        "Tên Võ Nhật Trường SĐT 0912345678",
        "Thêm thuê xe đạp",
        "Tiếp tục xem tổng tiền"
      ];
    }
    if (kind === "review") {
      return [
        "Lấy mã QR đặt cọc",
        "Đọc lại tổng tiền",
        "Sửa lại thông tin",
        "Đổi sang phòng khác"
      ];
    }
    if (kind === "payment") {
      const isPaid = document.getElementById("paySuccess")?.classList.contains("is-show");
      return isPaid
        ? ["Xem hóa đơn", "Xem đơn đã đặt", "Về trang chủ"]
        : ["Đọc thông tin chuyển khoản", "Sao chép nội dung", "Về trang chủ"];
    }
    if (kind === "room-detail") {
      return [
        "Chọn đặt phòng này",
        "Cuộn xuống xem bản đồ",
        "Quay lại tìm phòng"
      ];
    }
    const latest = window.bentoAiConcierge?.getLatestPayload?.();
    if (latest?.recommendations?.top_pick) {
      return [
        "Đặt ngay phòng này",
        "Tìm phòng giá thấp hơn",
        "Đổi phòng khác",
        "Đổi sang 3 đêm và thêm thuê xe đạp"
      ];
    }
    return [
      "Tìm phòng 2 người ở Đà Nẵng từ 20/12/2026 đến 22/12/2026 khoảng 24 nghìn hướng biển có ăn sáng",
      "Tìm phòng gia đình ở Vũng Tàu cuối tuần này",
      "Xem khuyến mãi",
      "Mở trang tìm phòng"
    ];
  }

  // Mount Trợ lý Bento Voice FAB button & Floating HUD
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
        </div>
        <p class="bento-voice-hud__text" id="bentoVoiceText">Hãy nói yêu cầu tìm phòng hoặc khẩu lệnh thao tác…</p>
        <p class="bento-voice-hud__sub" id="bentoVoiceSub" hidden></p>
      </div>
      <div class="bento-voice-hud__tools">
        <button type="button" class="bento-voice-skip" id="bentoVoiceSkipSpeakBtn" hidden title="Ngắt lời để bạn nói ngay (Phím cách Space)">⏹ Dừng nói · Trả lời</button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceMuteBtn" title="Bật/tắt giọng đọc phản hồi" aria-label="Bật hoặc tắt giọng đọc">🔊</button>
        <button type="button" class="bento-voice-tool" id="bentoVoiceCloseBtn" title="Tắt Trợ lý Bento giọng nói (Alt + S)" aria-label="Đóng Trợ lý Bento">✕</button>
      </div>
    </div>
    <div class="bento-voice-hints" id="bentoVoiceHints"></div>
  `;
  document.body.appendChild(hud);

  const hudOrb = document.getElementById("bentoVoiceHudOrb");
  const contentArea = document.getElementById("bentoVoiceContentArea");
  const statusEl = document.getElementById("bentoVoiceStatus");
  const textEl = document.getElementById("bentoVoiceText");
  const subEl = document.getElementById("bentoVoiceSub");
  const skipSpeakBtn = document.getElementById("bentoVoiceSkipSpeakBtn");
  const muteBtn = document.getElementById("bentoVoiceMuteBtn");
  const closeBtn = document.getElementById("bentoVoiceCloseBtn");
  const hintsEl = document.getElementById("bentoVoiceHints");

  let isActive = sessionStorage.getItem(ACTIVE_KEY) === "1";
  let isMuted = localStorage.getItem(MUTE_KEY) === "1";
  let state = "idle"; // idle | listening | thinking | speaking | paused
  let recognition = null;
  let audioContext = null;
  let mediaStream = null;
  let meterFrame = 0;
  let restartTimer = 0;
  let speakPollTimer = 0;
  let speakHardCapTimer = 0;
  let speakSeq = 0;
  let lastSpokenNorm = "";
  let lastSpeakEndedAt = 0;
  let idleNoSpeechCount = 0;
  let navigating = false;

  function syncMuteUi() {
    if (!muteBtn) return;
    muteBtn.textContent = isMuted ? "🔇" : "🔊";
    muteBtn.classList.toggle("is-muted", isMuted);
    muteBtn.title = isMuted ? "Đang tắt giọng đọc · Bấm để bật" : "Đang bật giọng đọc · Bấm để tắt";
  }
  syncMuteUi();

  function setState(nextState, statusLabel) {
    state = nextState;
    hud.dataset.state = nextState;
    fabBtn.dataset.state = isActive ? nextState : "idle";
    if (skipSpeakBtn) skipSpeakBtn.hidden = nextState !== "speaking";
    if (statusLabel && statusEl) statusEl.textContent = statusLabel;
  }

  function renderHints() {
    if (!hintsEl) return;
    const hints = getContextHints();
    hintsEl.innerHTML = hints
      .map((item) => `<button type="button" class="bento-voice-hint" data-voice-hint="${escapeHtml(item)}">🎙️ ${escapeHtml(item)}</button>`)
      .join("");
  }

  function showTranscript(mainText, subText = "") {
    if (textEl) textEl.textContent = mainText;
    if (subEl) {
      subEl.textContent = subText;
      subEl.hidden = !subText;
    }
  }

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
    } catch {
      // SpeechRecognition handles permission reporting cleanly on its own
    }
  }

  function stopRecognition() {
    window.clearTimeout(restartTimer);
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

  function pickVietnameseVoice() {
    if (!window.speechSynthesis) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    return (
      voices.find((v) => /^vi(-|_|$)/i.test(v.lang) && /linh|natural|premium|enhanced|google/i.test(v.name)) ||
      voices.find((v) => /^vi(-|_|$)/i.test(v.lang)) ||
      null
    );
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
    showTranscript("Mình đang nghe đây, mời bạn nói…", "Ngừng nói 1 nhịp để Trợ lý Bento thực thi.");
    restartTimer = window.setTimeout(() => {
      if (isActive && !navigating) startListening();
    }, 180);
  }

  function formatSpokenVnd(amount) {
    const num = Number(amount || 0);
    if (!(num > 0)) return "";
    if (num >= 1000000) {
      const tr = Math.round((num / 1000000) * 10) / 10;
      return `${String(tr).replace(".", " phẩy ")} triệu`;
    }
    return `${Math.round(num / 1000)} nghìn`;
  }

  function toConciseSpokenText(raw, maxLen = 92) {
    const clean = String(raw || "")
      .replace(/[*#`_~•]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean) return "";
    const firstSentence = clean.match(/^[^.!?]+[.!?]/)?.[0]?.trim() || clean;
    if (firstSentence.length <= maxLen) return firstSentence;
    const clipped = firstSentence.slice(0, maxLen);
    const lastSpace = clipped.lastIndexOf(" ");
    return `${(lastSpace > 40 ? clipped.slice(0, lastSpace) : clipped).trim()}…`;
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
      if (matched / heardWords.length >= 0.7) return true;
    }
    return false;
  }

  function scheduleListenAfterSpeech(token) {
    window.clearTimeout(restartTimer);
    let waitChecks = 0;
    const checkSilent = () => {
      if (token !== speakSeq || !isActive || navigating) return;
      const synthBusy = Boolean(window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending));
      if (synthBusy && waitChecks < 15) {
        waitChecks += 1;
        restartTimer = window.setTimeout(checkSilent, 150);
        return;
      }
      if (synthBusy) {
        try { window.speechSynthesis.cancel(); } catch {}
      }
      lastSpeakEndedAt = Date.now();
      // Wait 480ms acoustic room-echo tail before opening microphone
      restartTimer = window.setTimeout(() => {
        if (token !== speakSeq || !isActive || navigating) return;
        idleNoSpeechCount = 0;
        startListening();
      }, 480);
    };
    checkSilent();
  }

  function speak(text, options = {}) {
    const displayClean = String(options.displayText || text || "").replace(/[*#`_~]/g, "").replace(/\s+/g, " ").trim();
    const spokenClean = options.keepFullSpeech
      ? String(text || "").replace(/[*#`_~]/g, "").replace(/\s+/g, " ").trim()
      : toConciseSpokenText(text, options.maxSpokenLen || 96);

    cancelAllSpeech();
    const token = speakSeq;

    const afterSpeak = () => {
      if (token !== speakSeq) return;
      lastSpeakEndedAt = Date.now();
      if (typeof options.onDone === "function") {
        options.onDone();
      } else if (isActive && !navigating && options.autoListen !== false) {
        scheduleListenAfterSpeech(token);
      }
    };

    showTranscript(displayClean || spokenClean, options.subText || "Bấm “Dừng nói · Trả lời” hoặc phím Space để nói ngay.");
    if (!spokenClean || isMuted || !window.speechSynthesis) {
      afterSpeak();
      return;
    }

    stopRecognition();
    stopAudioMeter();

    lastSpokenNorm = normalizeVi(spokenClean);
    setState("speaking", "TRỢ LÝ BENTO · ĐANG PHẢN HỒI NGẮN");

    const utterance = new SpeechSynthesisUtterance(spokenClean);
    utterance.lang = "vi-VN";
    utterance.rate = 1.1;
    utterance.pitch = 1.02;
    const viVoice = pickVietnameseVoice();
    if (viVoice) utterance.voice = viVoice;

    let settled = false;
    const finish = (forceCancel = false) => {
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

    utterance.onend = () => finish(false);
    utterance.onerror = () => finish(true);

    let silentTicks = 0;
    const startedAt = Date.now();
    speakPollTimer = window.setInterval(() => {
      if (token !== speakSeq) {
        window.clearInterval(speakPollTimer);
        return;
      }
      if (Date.now() - startedAt < 450) return;
      const busy = Boolean(window.speechSynthesis.speaking || window.speechSynthesis.pending);
      if (!busy) {
        silentTicks += 1;
        if (silentTicks >= 2) finish(false);
      } else {
        silentTicks = 0;
      }
    }, 180);

    speakHardCapTimer = window.setTimeout(() => finish(true), 7500);

    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      finish(true);
    }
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
      showTranscript(announcement, `Đang chuyển tới ${href.split("?")[0]}…`);
      speak(announcement, { autoListen: false, onDone: go });
      window.setTimeout(go, 1600);
    } else {
      go();
    }
  }

  // ── Page-Specific Voice Dictation & Form Control ────────────────────────────
  function tryHandleBookingFormVoice(rawText, normText) {
    const form = document.getElementById("bookingForm");
    if (!form) return false;

    const fName = document.getElementById("ten_khach");
    const fCccd = document.getElementById("cccd");
    const fPhone = document.getElementById("sdt");
    const fEmail = document.getElementById("email");
    const fGuests = document.getElementById("so_nguoi");
    const fCheckin = document.getElementById("ngay_nhan");
    const fCheckout = document.getElementById("ngay_tra");

    // 1. Quick Demo Auto-Fill Command
    if (/\b(dien thong tin mau|dien nhanh|tu dien thong tin|dung thong tin mau|dien giup toi|dien ho toi)\b/.test(normText)) {
      const suffix6 = String(Math.floor(100000 + (Date.now() % 899999)));
      if (fName && !fName.value.trim()) setInputValue(fName, "Võ Nhật Trường");
      if (fPhone && !fPhone.value.trim()) setInputValue(fPhone, `0968${suffix6}`);
      if (fCccd && !fCccd.value.trim()) setInputValue(fCccd, `079204${suffix6}`);
      if (fEmail && !fEmail.value.trim()) setInputValue(fEmail, `khachdemo.${suffix6}@gmail.com`);
      if (fGuests && (!fGuests.value || Number(fGuests.value) < 1)) setInputValue(fGuests, "2");
      speak("Đã điền xong thông tin mẫu. Bạn nói Tiếp tục nhé!", {
        displayText: "Đã điền đầy đủ thông tin người nhận phòng mẫu hợp lệ. Bạn hãy nói “Tiếp tục” để sang bước kiểm tra đơn."
      });
      return true;
    }

    const filledLabels = [];

    // 2. Parse Name
    const nameMatch = rawText.match(/(?:họ\s*(?:và\s*)?tên|tên\s*(?:người\s*nhận|khách)?\s*là|họ\s*tên\s*là|\btên\b)\s*(?:là\s*)?([^\d,@;]+?)(?=\s+(?:số\s*điện\s*thoại|sđt|điện\s*thoại|căn\s*cước|cccd|cmnd|chứng\s*minh|email|thư\s*điện\s*tử|số\s*người|$))/i);
    if (nameMatch && nameMatch[1]) {
      const candidateName = toTitleCaseVi(nameMatch[1].replace(/\b(la|là)\b/gi, "").trim());
      if (candidateName.length >= 2 && fName) {
        setInputValue(fName, candidateName);
        filledLabels.push(`họ tên ${candidateName}`);
      }
    }

    // 3. Parse Phone Number
    const phoneMatch = rawText.match(/(?:số\s*điện\s*thoại|điện\s*thoại|sđt|alo)\s*(?:là\s*)?([0-9a-zA-ZÀ-ỹ\s.-]{8,45}?)(?=\s*(?:căn\s*cước|cccd|cmnd|email|họ\s*tên|số\s*người|$))/i);
    if (phoneMatch && phoneMatch[1]) {
      const digits = parseSpokenDigits(phoneMatch[1]);
      if (/^0\d{8,10}$/.test(digits) && fPhone) {
        setInputValue(fPhone, digits);
        filledLabels.push(`số điện thoại ${digits}`);
      }
    }

    // 4. Parse CCCD / CMND
    const cccdMatch = rawText.match(/(?:căn\s*cước(?:\s*công\s*dân)?|cccd|cmnd|chứng\s*minh(?:\s*nhân\s*dân)?)\s*(?:số\s*|là\s*)?([0-9a-zA-ZÀ-ỹ\s.-]{8,60}?)(?=\s*(?:số\s*điện\s*thoại|điện\s*thoại|sđt|email|họ\s*tên|số\s*người|$))/i);
    if (cccdMatch && cccdMatch[1]) {
      const digits = parseSpokenDigits(cccdMatch[1]);
      if ((digits.length === 9 || digits.length === 12) && fCccd) {
        setInputValue(fCccd, digits);
        filledLabels.push(`CCCD ${digits}`);
      }
    }

    // 5. Parse Email
    const emailMatch = rawText.match(/(?:email|e-mail|thư\s*điện\s*tử|gmail)\s*(?:là\s*)?(.+?)(?=\s+(?:số\s*điện\s*thoại|căn\s*cước|cccd|họ\s*tên|tiếp\s*tục|$))/i);
    if (emailMatch && emailMatch[1]) {
      const parsedEmail = parseSpokenEmail(emailMatch[1]);
      if (parsedEmail && fEmail) {
        setInputValue(fEmail, parsedEmail);
        filledLabels.push(`email ${parsedEmail}`);
      }
    } else if (/@|a\s*còng|a\s*cong/i.test(rawText) && rawText.split(/\s+/).length <= 8) {
      const parsedEmail = parseSpokenEmail(rawText);
      if (parsedEmail && fEmail) {
        setInputValue(fEmail, parsedEmail);
        filledLabels.push(`email ${parsedEmail}`);
      }
    }

    // 6. Parse Guest Count on Form
    const guestMatch = normText.match(/\b(?:so nguoi|doi thanh|doi sang|o)\s*(?:la\s*)?(\d+)\s*(?:nguoi|khach)?\b/);
    if (guestMatch && fGuests) {
      const maxG = Number(fGuests.getAttribute("max") || 10);
      const gVal = Math.max(1, Math.min(maxG, Number(guestMatch[1])));
      setInputValue(fGuests, String(gVal));
      filledLabels.push(`${gVal} người ở`);
    }

    // 7. Parse Service Add/Remove right on #bookingForm
    const serviceRows = Array.from(document.querySelectorAll("[data-service-row]"));
    if (serviceRows.length && /\b(them|chon|dat them|bo|xoa|khong dung)\b/.test(normText)) {
      const isRemove = /\b(bo|xoa|khong dung|huy dich vu)\b/.test(normText);
      const qtyMatch = normText.match(/\b(\d+)\s*(?:suat|phan|chiec|lan|cai)?\b/);
      const desiredQty = isRemove ? 0 : Math.max(1, Number(qtyMatch?.[1] || 1));
      const serviceKeywords = [
        { pattern: /an sang|buffet/, match: /buffet|an sang/ },
        { pattern: /hai san|bbq|nuong|bua toi/, match: /hai san|bbq/ },
        { pattern: /tai phong|do an|phuc vu/, match: /tai phong|an uong/ },
        { pattern: /xe dap/, match: /xe dap/ },
        { pattern: /giuong phu|extra bed/, match: /giuong phu|extra/ },
        { pattern: /nhan phong som|tra phong muon|check in som|check out muon/, match: /nhan phong som|tra phong muon/ },
        { pattern: /dua don|san bay/, match: /dua don|san bay/ },
        { pattern: /giat/, match: /giat/ },
        { pattern: /spa|massage/, match: /spa|massage/ }
      ];
      for (const item of serviceKeywords) {
        if (!item.pattern.test(normText)) continue;
        const targetRow = serviceRows.find((row) => item.match.test(normalizeVi(row.dataset.serviceName || "")));
        const qtyInput = targetRow?.querySelector("[data-service-qty]");
        if (targetRow && qtyInput) {
          const detailsBox = targetRow.closest("details");
          if (detailsBox) detailsBox.open = true;
          setInputValue(qtyInput, String(desiredQty));
          filledLabels.push(isRemove ? `bỏ ${targetRow.dataset.serviceName}` : `thêm ${targetRow.dataset.serviceName}`);
        }
      }
    }

    if (filledLabels.length > 0) {
      const missing = [];
      if (fName && !fName.value.trim()) missing.push("họ tên");
      if (fPhone && !fPhone.value.trim()) missing.push("số điện thoại");
      if (fCccd && !fCccd.value.trim()) missing.push("số CCCD");
      if (fEmail && !fEmail.value.trim()) missing.push("email");
      if (fCheckin && !fCheckin.value) missing.push("ngày nhận");
      if (fCheckout && !fCheckout.value) missing.push("ngày trả");

      const displayMsg = missing.length
        ? `Đã cập nhật ${filledLabels.join(", ")}. Bạn đọc thêm ${missing.join(", ")} hoặc nói “Điền thông tin mẫu” nhé.`
        : `Đã điền đủ ${filledLabels.join(", ")}. Bạn nói “Tiếp tục” để xem tổng tiền nhé!`;
      const shortSpoken = missing.length
        ? `Đã ghi nhận. Mời bạn đọc tiếp ${missing.slice(0, 2).join(" và ")}.`
        : "Đã đủ thông tin, bạn nói Tiếp tục nhé!";
      speak(shortSpoken, { displayText: displayMsg });
      return true;
    }

    // 8. Submit Booking Form ("Tiếp tục", "Xem tổng tiền", "Kiểm tra đơn", "Lấy mã QR")
    if (/\b(tiep tuc|xem tong tien|kiem tra don|xac nhan|hoan tat|xong roi|lay ma qr|dat coc)\b/.test(normText)) {
      const missingField =
        (fName && !fName.value.trim() && { el: fName, label: "họ và tên người nhận phòng" }) ||
        (fCccd && !/^(?:\d{9}|\d{12})$/.test(fCccd.value.trim()) && { el: fCccd, label: "số căn cước 9 hoặc 12 chữ số" }) ||
        (fPhone && !/^0\d{8,10}$/.test(fPhone.value.trim()) && { el: fPhone, label: "số điện thoại hợp lệ" }) ||
        (fEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(fEmail.value.trim()) && { el: fEmail, label: "địa chỉ email nhận phiếu" }) ||
        (fCheckin && !fCheckin.value && { el: fCheckin, label: "ngày nhận phòng" }) ||
        (fCheckout && !fCheckout.value && { el: fCheckout, label: "ngày trả phòng" });

      if (missingField) {
        flashElement(missingField.el);
        missingField.el.focus();
        speak(`Bạn cần bổ sung ${missingField.label}, hoặc nói Điền thông tin mẫu nhé.`);
        return true;
      }

      const submitBtn = form.querySelector('button[type="submit"]');
      flashElement(submitBtn || form);
      navigating = true;
      sessionStorage.setItem(ACTIVE_KEY, "1");
      speak("Thông tin đã hợp lệ! Đang chuyển sang bước kiểm tra tổng tiền.", {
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

  function summarizeAiPayloadForSpeech(payload) {
    if (!payload) {
      return {
        spoken: "Mình chưa nghe rõ, mời bạn nói lại nhé.",
        display: "Mình chưa nhận được phản hồi từ hệ thống, mời bạn nói lại yêu cầu nhé."
      };
    }
    const top = payload.recommendations?.top_pick;
    const services = Array.isArray(payload.service_requests) ? payload.service_requests : [];
    const servicePhrase = services.length ? ` · Gắn ${services.length} dịch vụ` : "";

    if (top && (payload.intent === "booking" || payload.intent === "general")) {
      const score = top.recommendation?.score ? ` (${top.recommendation.score}/99)` : "";
      const fullPrice = `${Number(top.gia || 0).toLocaleString("vi-VN")}đ/đêm`;
      const spokenPrice = formatSpokenVnd(top.gia);
      const hotel = String(top.khachSan || "khách sạn").replace(/^Bento Demo\s+/i, "Bento ");
      const roomLabel = String(top.loaiPhong || "phòng phù hợp").trim();
      return {
        spoken: `Có ${roomLabel}${spokenPrice ? ` giá ${spokenPrice}` : ""}, bạn muốn Đặt ngay hay Đổi phòng?`,
        display: `Đề xuất: ${roomLabel} ${top.soPhong || ""} · ${hotel} · ${fullPrice}${score}${servicePhrase}. Nói “Đặt ngay”, “Xem chi tiết” hoặc “Giá thấp hơn”.`
      };
    }

    const title = payload.answer?.title || "";
    const body = payload.answer?.body || payload.faq?.answer || "";
    const combined = [title, body].filter(Boolean).join(". ") || "Đã cập nhật kết quả trên màn hình.";
    const spokenSource = body || title || combined;
    return {
      spoken: toConciseSpokenText(spokenSource, 88),
      display: combined.slice(0, 220)
    };
  }

  // ── Central Voice Command Router ────────────────────────────────────────────
  async function handleVoiceCommand(rawTranscript) {
    const raw = String(rawTranscript || "").trim();
    if (!raw) return;
    window.bentoGuestContact?.capture?.(raw);
    const norm = normalizeVi(raw);
    showTranscript(`“${raw}”`, "Đang phân tích khẩu lệnh…");
    setState("thinking", "TRỢ LÝ BENTO · ĐANG XỬ LÝ");

    // 1. Exit / Mute / Audio Controls
    if (/^(tat tro ly|dung tro ly|dong tro ly|tam biet tro ly|tat tro ly bento|ngung lang nghe|tat giong noi|dung giong noi)$/.test(norm)) {
      speak("Đã tắt chế độ điều khiển giọng nói Trợ lý Bento. Hẹn gặp lại bạn!", {
        autoListen: false,
        onDone: () => deactivateAssistant(true)
      });
      return;
    }
    if (/^(tat tieng|im lang|tat loa)$/.test(norm)) {
      isMuted = true;
      localStorage.setItem(MUTE_KEY, "1");
      syncMuteUi();
      showTranscript("Đã tắt giọng đọc phản hồi (chế độ im lặng).", "Nói “Bật tiếng” bất cứ lúc nào để mở lại loa.");
      startListening();
      return;
    }
    if (/^(bat tieng|mo tieng|bat loa)$/.test(norm)) {
      isMuted = false;
      localStorage.setItem(MUTE_KEY, "0");
      syncMuteUi();
      speak("Đã bật lại giọng nói phản hồi của Trợ lý Bento.");
      return;
    }

    // 2. Scroll & Browser History Actions
    if (/^(cuon xuong|keo xuong|xem ben duoi|xuong duoi)$/.test(norm) || norm === "xuong") {
      window.scrollBy({ top: 520, behavior: "smooth" });
      speak("Đã cuộn xuống.");
      return;
    }
    if (/^(cuon len|keo len|xem ben tren)$/.test(norm)) {
      window.scrollBy({ top: -520, behavior: "smooth" });
      speak("Đã cuộn lên.");
      return;
    }
    if (/\b(len dau trang|dau trang)\b/.test(norm)) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      speak("Đã lên đầu trang.");
      return;
    }
    if (/\b(xuong cuoi trang|cuoi trang)\b/.test(norm)) {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
      speak("Đã xuống cuối trang.");
      return;
    }
    const stepJumpMatch = norm.match(/\b(?:ve|quay lai|lui ve)\s+buoc\s+(1|2|3|mot|hai|ba|tim phong|chon phong|nhap thong tin)\b/);
    if (stepJumpMatch) {
      const token = stepJumpMatch[1];
      const stepNum = token === "1" || token === "mot" || token === "tim phong" ? "1"
        : token === "2" || token === "hai" || token === "chon phong" ? "2" : "3";
      const stepLink = document.querySelector(`[data-step-back="${stepNum}"]`);
      if (stepLink && stepLink.getAttribute("href")) {
        flashElement(stepLink);
        navigateWithVoice(stepLink.getAttribute("href"), `Đang lùi về bước ${stepNum}.`);
        return;
      }
    }
    if (/^(quay lai|tro lai|trang truoc|lui lai|lui buoc|quay lai buoc truoc|sua thong tin|sua lai thong tin)$/.test(norm)) {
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

    // 3. Global Page Navigation
    if (/^(ve trang chu|mo trang chu|trang chu)$/.test(norm)) {
      navigateWithVoice("/", "Đang đưa bạn về Trang chủ.");
      return;
    }
    if (/^(mo trang tim phong|mo tim phong|danh sach phong)$/.test(norm)) {
      navigateWithVoice("/booking/search", "Đang mở trang tìm kiếm danh sách phòng.");
      return;
    }
    if (/^(xem khuyen mai|mo khuyen mai|ma giam gia)$/.test(norm)) {
      navigateWithVoice("/promotions", "Đang mở trang chương trình khuyến mãi.");
      return;
    }
    if (/^(xem tour|mo tour|tour du lich)$/.test(norm)) {
      navigateWithVoice("/tours", "Đang mở danh sách tour trải nghiệm.");
      return;
    }
    if (/^(xem don da dat|don dat phong cua toi|lich su dat phong)$/.test(norm)) {
      navigateWithVoice("/customer/bookings", "Đang mở danh sách đơn đặt phòng của bạn.");
      return;
    }
    if (/^(lam moi hoi thoai|xoa lich su chat|bat dau lai tu dau)$/.test(norm)) {
      window.bentoAiConcierge?.reset?.();
      renderHints();
      speak("Đã làm mới hội thoại, bạn muốn tìm phòng ở đâu?");
      return;
    }

    // 4. Page-Specific Handlers: Payment Page
    const pageKind = detectPageKind();
    if (pageKind === "payment") {
      if (/\b(xem hoa don|mo hoa don|phieu xac nhan)\b/.test(norm)) {
        const inv = document.getElementById("invoiceLink");
        if (inv && inv.getAttribute("href") && inv.getAttribute("href") !== "#") {
          flashElement(inv);
          navigateWithVoice(inv.getAttribute("href"), "Đang mở phiếu xác nhận và hóa đơn đặt phòng.");
          return;
        }
        speak("Đang chờ ngân hàng xác nhận, nhận được tiền mình sẽ mở hóa đơn ngay nhé.");
        return;
      }
      if (/\b(sao chep|copy)\b/.test(norm)) {
        const codeText = document.querySelector(".pay-content")?.textContent?.trim();
        if (codeText && navigator.clipboard) {
          await navigator.clipboard.writeText(codeText).catch(() => {});
          speak(`Đã sao chép mã ${codeText}.`, {
            displayText: `Đã sao chép nội dung chuyển khoản ${codeText}.`
          });
          return;
        }
      }
      if (/\b(doc thong tin|bao nhieu tien|chuyen khoan nhu nao|ma qr)\b/.test(norm)) {
        const dep = document.querySelector(".pay-line--deposit strong")?.textContent?.trim() || "";
        const codeText = document.querySelector(".pay-content")?.textContent?.trim() || "";
        speak(`Cần đặt cọc ${dep}, mời bạn quét mã QR trên màn hình.`, {
          displayText: `Số tiền cần đặt cọc là ${dep}, nội dung chuyển khoản ${codeText}. Mở app ngân hàng quét mã QR bên phải màn hình.`
        });
        return;
      }
    }

    // 5. Page-Specific Handlers: Review Page
    if (pageKind === "review") {
      if (/\b(lay ma qr|xac nhan|dong y|thanh toan|dat coc|tiep tuc|ok|chot don)\b/.test(norm)) {
        const confirmBtn = document.querySelector('button[form="reviewBookingForm"][value="confirm"]') ||
          document.querySelector('#reviewBookingForm button[type="submit"]');
        if (confirmBtn) {
          flashElement(confirmBtn);
          navigating = true;
          sessionStorage.setItem(ACTIVE_KEY, "1");
          speak("Đang tạo phiên giữ phòng và lấy mã VietQR đặt cọc!", {
            autoListen: false,
            onDone: () => confirmBtn.click()
          });
          return;
        }
      }
      if (/\b(sua thong tin|sua lai|chinh lai)\b/.test(norm)) {
        const editLink = document.querySelector('.review-actions a[href^="/booking/rooms/"]');
        if (editLink) {
          flashElement(editLink);
          navigateWithVoice(editLink.getAttribute("href"), "Đang quay lại biểu mẫu để bạn sửa thông tin.");
          return;
        }
      }
      if (/\b(doc lai|tong tien|bao nhieu tien|kiem tra)\b/.test(norm)) {
        const total = document.querySelector(".review-line--total strong")?.textContent?.trim() || "";
        const dep = document.querySelector(".review-line--deposit strong")?.textContent?.trim() || "";
        speak(`Tổng đơn ${total}, cần đặt cọc ${dep}. Bạn nói Lấy mã QR nhé.`, {
          displayText: `Tổng hóa đơn trọn gói ${total}, đặt cọc 50% là ${dep}. Nói “Lấy mã QR” để thanh toán.`
        });
        return;
      }
    }

    // 6. Page-Specific Handlers: Booking Form Page
    if (pageKind === "booking-form") {
      if (tryHandleBookingFormVoice(raw, norm)) {
        renderHints();
        return;
      }
    }

    // 7. Direct Room Action Commands
    const nthRoomMatch = norm.match(/\b(?:dat|chon|mo)\s+phong\s+(?:so|thu)\s+(\d+)\b/);
    if (nthRoomMatch) {
      const idx = Math.max(1, Number(nthRoomMatch[1])) - 1;
      const searchBookLinks = Array.from(document.querySelectorAll('main a[href^="/booking/rooms/"]:not([href*="/detail"])'));
      if (searchBookLinks[idx]) {
        flashElement(searchBookLinks[idx]);
        navigateWithVoice(searchBookLinks[idx].getAttribute("href"), `Đang mở đặt phòng lựa chọn số ${idx + 1}.`);
        return;
      }
    }

    if (/^(dat ngay|dat ngay phong nay|dat phong nay|chot phong nay|chon phong nay|chon dat phong nay|dat phong de xuat|chot phong|tien hanh dat phong)$/.test(norm)) {
      if (pageKind === "room-detail") {
        const quickForm = document.getElementById("roomQuickBookForm");
        const submitBtn = quickForm?.querySelector('button[type="submit"]:not(:disabled)');
        if (submitBtn && quickForm) {
          flashElement(submitBtn);
          navigating = true;
          sessionStorage.setItem(ACTIVE_KEY, "1");
          speak("Đang chuyển sang bước điền thông tin nhận phòng.", {
            autoListen: false,
            onDone: () => submitBtn.click()
          });
          return;
        }
      }

      const aiBookHref = window.bentoAiConcierge?.getPrimaryBookHref?.();
      if (aiBookHref) {
        navigateWithVoice(aiBookHref, "Đang mở biểu mẫu đặt phòng với ngày ở và dịch vụ bạn đã chọn.");
        return;
      }

      const firstPageRoomLink = document.querySelector('main a[href^="/booking/rooms/"]:not([href*="/detail"])');
      if (firstPageRoomLink) {
        flashElement(firstPageRoomLink);
        navigateWithVoice(firstPageRoomLink.getAttribute("href"), "Đang mở biểu mẫu đặt phòng đầu tiên trên danh sách.");
        return;
      }

      speak("Chưa có phòng nào đang chọn, mời bạn nói điểm đến và số người trước nhé!");
      return;
    }

    if (/^(xem chi tiet|xem chi tiet phong|mo chi tiet phong|chi tiet phong nay)$/.test(norm)) {
      const aiDetailHref = window.bentoAiConcierge?.getDetailHref?.();
      if (aiDetailHref) {
        navigateWithVoice(aiDetailHref, "Đang mở trang chi tiết phòng và bản đồ vị trí.");
        return;
      }
      const firstDetail = document.querySelector('main a[href*="/detail"]');
      if (firstDetail) {
        flashElement(firstDetail);
        navigateWithVoice(firstDetail.getAttribute("href"), "Đang mở chi tiết phòng.");
        return;
      }
    }

    // 8. Conversational AI Search / Refinement / Travel Advisory
    if (window.bentoAiConcierge?.ask) {
      const payload = await window.bentoAiConcierge.ask(raw);
      renderHints();
      const summary = summarizeAiPayloadForSpeech(payload);
      speak(summary.spoken, { displayText: summary.display });
      return;
    }

    speak("Bạn có thể nói Về trang chủ hoặc Mở tìm phòng nhé.");
  }

  // ── SpeechRecognition Lifecycle ─────────────────────────────────────────────
  function startListening() {
    if (!isActive || navigating) return;
    if (window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
      restartTimer = window.setTimeout(() => startListening(), 220);
      return;
    }
    if (!SpeechRecognition) {
      setState("paused", "TRÌNH DUYỆT CHƯA HỖ TRỢ NHẬN GIỌNG NÓI");
      showTranscript("Trình duyệt hiện tại không hỗ trợ Web Speech API. Bạn hãy mở bằng Google Chrome hoặc Microsoft Edge nhé.");
      return;
    }

    window.bentoAiConcierge?.stopDrawerMic?.();
    stopRecognition();
    attachAudioMeter();

    const rec = new SpeechRecognition();
    recognition = rec;
    rec.lang = "vi-VN";
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let finalSpoken = "";
    let interimSpoken = "";
    let gotAnySpeech = false;

    rec.onstart = () => {
      if (recognition !== rec) return;
      setState("listening", "TRỢ LÝ BENTO · MỜI BẠN NÓI");
    };

    rec.onresult = (event) => {
      if (recognition !== rec) return;
      const results = Array.from(event.results || []);
      finalSpoken = results.filter((r) => r.isFinal).map((r) => r[0]?.transcript || "").join(" ").trim();
      interimSpoken = results.map((r) => r[0]?.transcript || "").join(" ").trim();
      const display = finalSpoken || interimSpoken;
      if (display) {
        if (isLikelySpeakerEcho(normalizeVi(display))) {
          finalSpoken = "";
          interimSpoken = "";
          return;
        }
        gotAnySpeech = true;
        idleNoSpeechCount = 0;
        showTranscript(`“${display}”`, "Ngừng nói 1 nhịp để Trợ lý Bento thực thi…");
      }
    };

    rec.onerror = (event) => {
      if (recognition !== rec) return;
      if (event.error === "no-speech") {
        idleNoSpeechCount += 1;
        return;
      }
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        stopAudioMeter();
        setState("paused", "CHẠM QUẢ CẦU ĐỂ CẤP QUYỀN MICRO");
        if (subEl) {
          subEl.textContent = "Cho phép quyền Micro trên trình duyệt Chrome rồi bấm vào quả cầu Trợ lý Bento để nói tiếp.";
          subEl.hidden = false;
        }
        return;
      }
      stopAudioMeter();
      setState("paused", "BẤM QUẢ CẦU ĐỂ TIẾP TỤC NÓI");
    };

    rec.onend = () => {
      if (recognition !== rec) return;
      recognition = null;
      const utteranceText = (finalSpoken || interimSpoken).trim();
      const normUtterance = normalizeVi(utteranceText);
      if (gotAnySpeech && utteranceText.length >= 2 && !isLikelySpeakerEcho(normUtterance)) {
        idleNoSpeechCount = 0;
        stopAudioMeter();
        handleVoiceCommand(utteranceText);
      } else if (isActive && state === "listening" && !navigating) {
        if (idleNoSpeechCount >= 2) {
          stopAudioMeter();
          setState("paused", "ĐANG CHỜ BẠN · CHẠM QUẢ CẦU ĐỂ NÓI TIẾP");
          showTranscript("Mình đang tạm chờ bạn trả lời.", "Chạm quả cầu Trợ lý Bento hoặc nhấn phím Space để nói tiếp.");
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

  function buildStepGreeting() {
    const kind = detectPageKind();
    if (kind === "booking-form") {
      const alertBox = document.querySelector(".book-alert");
      if (alertBox && alertBox.textContent.trim()) {
        const err = alertBox.textContent.trim();
        return { spoken: toConciseSpokenText(err, 80), display: `Lưu ý: ${err}` };
      }
      const fName = document.getElementById("ten_khach");
      const hasName = Boolean(fName && fName.value.trim());
      return hasName
        ? {
            spoken: "Đã điền sẵn thông tin, mời bạn nói Tiếp tục.",
            display: "Đã điền sẵn thông tin của bạn. Nói “Tiếp tục” để xem tổng tiền hoặc đọc thêm dịch vụ."
          }
        : {
            spoken: "Mời bạn đọc tên và số điện thoại, hoặc nói Điền thông tin mẫu.",
            display: "Mời bạn đọc họ tên, SĐT, CCCD, email hoặc nói “Điền thông tin mẫu”."
          };
    }
    if (kind === "review") {
      const total = document.querySelector(".review-line--total strong")?.textContent?.trim() || "";
      const dep = document.querySelector(".review-line--deposit strong")?.textContent?.trim() || "";
      return {
        spoken: "Mời bạn kiểm tra đơn rồi nói Lấy mã QR nhé.",
        display: `Tổng cộng ${total}, đặt cọc ${dep}. Nói “Lấy mã QR” để chuyển sang quét mã hoặc “Sửa thông tin”.`
      };
    }
    if (kind === "payment") {
      const dep = document.querySelector(".pay-line--deposit strong")?.textContent?.trim() || "";
      return {
        spoken: "Mã QR đã sẵn sàng, mời bạn quét mã đặt cọc.",
        display: `Mã VietQR giữ phòng đã sẵn sàng (cọc ${dep}). Mở app ngân hàng quét mã để hoàn tất.`
      };
    }
    if (kind === "room-detail") {
      return {
        spoken: "Bạn muốn Đặt phòng này hay Xem bản đồ?",
        display: "Trang chi tiết phòng · Nói “Chọn đặt phòng này” hoặc “Cuộn xuống xem bản đồ”."
      };
    }
    return {
      spoken: "Mình là Trợ lý Bento, bạn muốn đặt phòng ở đâu?",
      display: "Xin chào! Mình là Trợ lý Bento. Hãy nói điểm đến, ngày đi, số người hoặc khẩu lệnh thao tác."
    };
  }

  function activateAssistant(isResumeFromNavigation = false) {
    isActive = true;
    navigating = false;
    idleNoSpeechCount = 0;
    sessionStorage.setItem(ACTIVE_KEY, "1");
    hud.hidden = false;
    renderHints();
    const greeting = buildStepGreeting();
    speak(greeting.spoken, {
      displayText: greeting.display,
      subText: isResumeFromNavigation
        ? "Trợ lý Bento nói ngắn rồi dừng ngay để nghe bạn · Bấm Space để nói liền."
        : "Trợ lý Bento trả lời ngắn gọn rồi tự dừng để nghe bạn trả lời."
    });
  }

  function deactivateAssistant(silent = false) {
    isActive = false;
    navigating = false;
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

  // Watch #paySuccess for live SePay webhook confirmation
  const paySuccessEl = document.getElementById("paySuccess");
  if (paySuccessEl) {
    let announcedPaid = paySuccessEl.classList.contains("is-show");
    const observer = new MutationObserver(() => {
      if (!announcedPaid && paySuccessEl.classList.contains("is-show")) {
        announcedPaid = true;
        if (isActive) {
          renderHints();
          speak("Đã nhận tiền cọc thành công! Bạn nói Xem hóa đơn để mở phiếu xác nhận nhé.", {
            displayText: "Chúc mừng bạn! Hệ thống đã nhận tiền cọc qua SePay và xác nhận đặt phòng thành công. Nói “Xem hóa đơn” để mở phiếu ngay."
          });
        }
      }
    });
    observer.observe(paySuccessEl, { attributes: true, attributeFilter: ["class"] });
  }

  // Event Listeners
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
      showTranscript("Micro đang tạm dừng.", "Bấm lại quả cầu Trợ lý Bento hoặc phím Space khi bạn muốn nói tiếp.");
    } else {
      idleNoSpeechCount = 0;
      startListening();
    }
  });

  skipSpeakBtn?.addEventListener("click", () => {
    interruptSpeakingAndListen();
  });

  contentArea?.addEventListener("click", () => {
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

  closeBtn?.addEventListener("click", () => deactivateAssistant(false));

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
        startListening();
      }
    }
  });

  window.addEventListener("pagehide", () => {
    cancelAllSpeech();
    stopRecognition();
    stopAudioMeter();
  });

  // Auto-resume seamlessly if Trợ lý Bento was active on the previous page
  if (isActive) {
    window.setTimeout(() => activateAssistant(true), 280);
  }
})();
